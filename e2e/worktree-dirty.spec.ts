/**
 * 후속-미커밋표시: 사이드바 `미커밋`(`.wt-dirty`)과 보드 `· 미커밋` 은 실제 git 상태를 따른다(결정 D1~D5).
 * main 이 선택된 그룹의 워크트리를 주기적으로 훑고(테스트는 `GP_DIRTY_POLL_MS=300`), 값이 바뀔 때만 전체 맵을 보낸다.
 * 추적하지 않는 파일이 생기면 나타나고, 커밋하거나 지우면 사라진다. git 저장소가 아닌 폴더는 표시하지 않는다.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { writeProjectGroups } from './project-fixture.ts'

async function launch(env: Record<string, string>): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ...env, NODE_ENV: 'production' } })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1240, height: 860 })
  await expect(page.locator('.app')).toBeVisible()
  return { app, page }
}

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], {
    cwd,
    stdio: 'ignore',
    windowsHide: true,
  })
}

type Seed = { base: string; cwd: string; cwd2: string; env: Record<string, string> }

/**worktree-delete.spec 과 같은 픽스처: 그룹 `del` 하나와 워크트리 `wt-1`(브랜치 `main`)을 만든다. `second` 를 주면 `wt-2`(브랜치 `feat/b`)를 더한다. */
function seedGroup(gitKind: 'init' | 'none', second?: 'init' | 'none'): Seed {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-dirty-'))
  const cwd = join(base, 'repo')
  const cwd2 = join(base, 'repo2')
  const data = join(base, 'data')
  mkdirSync(cwd, { recursive: true })
  mkdirSync(join(data, 'projects', 'e2e', 'group_del', '.graph-pi'), { recursive: true })
  if (gitKind === 'init') execFileSync('git', ['init', '-q', '-b', 'main', cwd], { windowsHide: true })
  if (second !== undefined) {
    mkdirSync(cwd2, { recursive: true })
    if (second === 'init') execFileSync('git', ['init', '-q', '-b', 'feat/b', cwd2], { windowsHide: true })
  }
  const at = new Date().toISOString()

  writeProjectGroups(data, [
    {
      id: 'del',
      name: 'Del',
      note: '',
      preset: 'manual',
      firstPrompt: '',
      hubSessionId: null,
      parentRepo: cwd,
      createdAt: at,
      worktreeIds: second === undefined ? ['wt-1'] : ['wt-1', 'wt-2'],
      worktreePaths: second === undefined ? { 'wt-1': cwd } : { 'wt-1': cwd, 'wt-2': cwd2 },
      worktreeNames: {},
      sessionNames: {},
      worktreeTerminals: {},
      hubTerminalId: null,
      hubCwd: cwd,
    },
  ])
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'del', view: 'board', listFilter: 'all', inspectorTab: 'goal', inspectorHeight: 260 }),
  )
  writeFileSync(
    join(data, 'orca.json'),
    JSON.stringify({
      reachable: true,
      projects: [{ id: 'p-1', displayName: 'Del', path: cwd, repoIds: ['r-1'] }],
      worktrees: [
        { id: 'wt-1', displayName: 'del-main', branch: 'main', path: cwd, repoId: 'p-1', parentWorktreeId: null },
        ...(second === undefined
          ? []
          : [{ id: 'wt-2', displayName: 'del-b', branch: 'feat/b', path: cwd2, repoId: 'p-1', parentWorktreeId: null }]),
      ],
    }),
  )
  writeFileSync(join(data, 'projects', 'e2e', 'group_del', '.graph-pi', 'state.jsonl'), '')
  return {
    base,
    cwd,
    cwd2,
    env: { GRAPH_PI_DATA_DIR: data, PI_SESSIONS_DIR: join(base, 'sessions'), GP_ORCA_FIXTURE: join(data, 'orca.json') },
  }
}

function sidebarRow(page: Page, branch: string) {
  return page.locator('.wt-item').filter({ hasText: branch })
}

test('미커밋 표시: 추적하지 않는 파일이 생기면 사이드바와 보드에 나타나고, 커밋하거나 지우면 사라진다', async () => {
  const { base, cwd, env } = seedGroup('init')
  writeFileSync(join(cwd, 'scratch.txt'), 'draft\n')

  const { app, page } = await launch({ ...env, GP_DIRTY_POLL_MS: '300' })

  try {
    const badge = sidebarRow(page, 'main').locator('.wt-dirty')
    const card = page.locator('[data-wt="wt-1"]')
    await expect(badge).toHaveCount(1, { timeout: 20_000 })
    await expect(badge).toHaveText('미커밋')
    await expect(card).toContainText('· 미커밋', { timeout: 20_000 })

    git(cwd, 'add', '-A')
    git(cwd, 'commit', '-q', '-m', 'scratch')
    await expect(badge).toHaveCount(0, { timeout: 20_000 })
    await expect(card).not.toContainText('· 미커밋', { timeout: 20_000 })

    writeFileSync(join(cwd, 'again.txt'), 'x\n')
    await expect(badge).toHaveCount(1, { timeout: 20_000 })

    unlinkSync(join(cwd, 'again.txt'))
    await expect(badge).toHaveCount(0, { timeout: 20_000 })
    await expect(card).not.toContainText('· 미커밋')
  } finally {
    await app.close()
    rmSync(base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('미커밋 표시: git 저장소가 아닌 폴더는 폴링이 돈 뒤에도 표시하지 않는다', async () => {
  const { base, cwd, cwd2, env } = seedGroup('init', 'none')
  writeFileSync(join(cwd, 'scratch.txt'), 'draft\n')
  writeFileSync(join(cwd2, 'loose.txt'), 'x\n')

  const { app, page } = await launch({ ...env, GP_DIRTY_POLL_MS: '300' })

  try {
    // git 워크트리에 표시가 나타난 것이 곧 폴링이 돌았다는 증거다. 그 뒤에도 git 이 아닌 워크트리는 조용해야 한다.
    await expect(sidebarRow(page, 'main').locator('.wt-dirty')).toHaveCount(1, { timeout: 20_000 })
    await expect(sidebarRow(page, 'feat/b').locator('.wt-dirty')).toHaveCount(0)
    await expect(page.locator('[data-wt="wt-2"]')).not.toContainText('· 미커밋')
  } finally {
    await app.close()
    rmSync(base, { recursive: true, force: true, maxRetries: 10 })
  }
})
