/**
 * 수용기준 19(SPEC-graph-pi-ade 198): 워크트리 삭제는 확인 대화상자 없이 실행되지 않는다.
 * 취소/Esc 는 아무것도 지우지 않고, `삭제` 는 worktree:remove 를 실제로 호출한다.
 * 픽스처 워크트리는 실제 git 워크트리가 아니므로 호출 결과는 실패 문구로 나타난다(호출 자체의 증거).
 *
 * UX-12(SPEC-graph-pi-ade §6 8번): 확인 대화상자는 열릴 때 main 이 그 워크트리 폴더의 `git status` 를 읽어
 * 미커밋 변경을 보인다. 실제 임시 git 저장소로 확인하고, 확인 중·거부 같은 시간 의존 경로는 main 의 IPC 핸들러를 바꿔 확정한다.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { worktreeIdOfPath, writeProjectGroups } from './project-fixture.ts'

async function launch(env: Record<string, string>): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ...env, NODE_ENV: 'production' } })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1240, height: 860 })
  await expect(page.locator('.app')).toBeVisible()
  return { app, page }
}

type Seed = { base: string; cwd: string; cwd2: string; wt1: string; wt2: string; env: Record<string, string> }

/**
 * 그룹 `del` 하나와 그 워크트리 `wt-1`(폴더 `<base>/repo`, 브랜치 `main`)을 가진 격리 데이터 폴더를 만든다.
 * `git: 'init'` 이면 그 폴더를 빈 git 저장소로 만들고, `'none'` 이면 git 저장소가 아닌 폴더로 둔다.
 * `second` 를 주면 같은 그룹에 둘째 워크트리 `wt-2`(폴더 `<base>/repo2`, 브랜치 `feat/b`)를 더한다. `cwd2` 는 그 폴더다.
 */
function seedGroup(git: 'init' | 'none', second?: 'init' | 'none'): Seed {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-del-'))
  const mainRepo = join(base, 'main')
  const cwd = join(base, 'repo')
  const cwd2 = join(base, 'repo2')
  const data = join(base, 'data')
  mkdirSync(mainRepo, { recursive: true })
  mkdirSync(join(data, 'projects', 'e2e', 'group_del', '.graph-pi'), { recursive: true })
  const runGit = (cwd: string, ...args: string[]): void => {
    execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], {
      cwd,
      stdio: 'ignore',
      windowsHide: true,
    })
  }
  runGit(mainRepo, 'init', '-q', '-b', 'base')
  runGit(mainRepo, 'commit', '-q', '--allow-empty', '-m', 'init')
  const entries = [
    { path: cwd, branch: 'main', kind: git },
    ...(second === undefined ? [] : [{ path: cwd2, branch: 'feat/b', kind: second }]),
  ]
  for (const entry of entries) runGit(mainRepo, 'worktree', 'add', '-q', '-b', entry.branch, entry.path)
  // `.git` 이 없는 워크트리도 `git worktree list` 에는 남는다. git 저장소가 아닌 폴더를 같은 행으로 시험하기 위한 것이다.
  for (const entry of entries) if (entry.kind === 'none') unlinkSync(join(entry.path, '.git'))
  const at = new Date().toISOString()
  const wt1 = worktreeIdOfPath(cwd)
  const wt2 = worktreeIdOfPath(cwd2)

  writeProjectGroups(data, [
    {
      id: 'del',
      name: 'Del',
      note: '',
      preset: 'manual',
      firstPrompt: '',
      hubSessionId: null,
      parentRepo: mainRepo,
      createdAt: at,
      worktreeIds: second === undefined ? [wt1] : [wt1, wt2],
      worktreePaths: second === undefined ? { [wt1]: cwd } : { [wt1]: cwd, [wt2]: cwd2 },
      worktreeNames: {},
      sessionNames: {},
      worktreeTerminals: {},
      hubTerminalId: null,
      hubCwd: cwd,
    },
  ])
  const projectFile = join(data, 'projects.json')
  const projectStore = JSON.parse(readFileSync(projectFile, 'utf8')) as { projects: { repos: { path: string }[] }[] }
  projectStore.projects[0]!.repos = [{ path: mainRepo }]
  writeFileSync(projectFile, JSON.stringify(projectStore))
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'del', view: 'board', listFilter: 'all', inspectorTab: 'goal', inspectorHeight: 260 }),
  )
  writeFileSync(join(data, 'projects', 'e2e', 'group_del', '.graph-pi', 'state.jsonl'), '')
  return {
    base,
    cwd,
    cwd2,
    wt1,
    wt2,
    env: { GRAPH_PI_DATA_DIR: data, PI_SESSIONS_DIR: join(base, 'sessions') },
  }
}

/** 삭제 대화상자를 연다. 보드의 워크트리 줄에서 `.wt-del` 을 누른다. */
async function openDeleteDialog(page: Page): Promise<void> {
  const trigger = page.locator('.wt-item .wt-del')
  await expect(trigger).toHaveCount(1, { timeout: 20_000 })
  await trigger.click()
  await expect(page.locator('.dialog')).toBeVisible({ timeout: 10_000 })
}

/** 둘째 워크트리까지 있는 그룹에서 브랜치 이름으로 고른 줄의 삭제 버튼. */
function deleteTriggerOf(page: Page, branch: string): Locator {
  return page.locator('.wt-item').filter({ hasText: branch }).locator('.wt-del')
}

test('삭제는 확인 다이얼로그를 거치고, 취소는 아무것도 지우지 않는다', async () => {
  const { env } = seedGroup('none')

  const { app, page } = await launch(env)

  try {
    const trigger = page.locator('.wt-item .wt-del')
    await expect(trigger).toHaveCount(1, { timeout: 20_000 })
    await trigger.click()

    const dialog = page.locator('.dialog')
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await expect(dialog).toContainText('워크트리를 삭제합니다')
    await expect(dialog).toContainText('되돌릴 수 없습니다')

    await dialog.locator('.btn.ghost').click()
    await expect(page.locator('.dialog')).toHaveCount(0)
    await expect(page.locator('.wt-item')).toHaveCount(1)

    await trigger.click()
    await expect(page.locator('.dialog')).toBeVisible()
    await page.locator('.dialog .btn.danger').click()

    // 픽스처 워크트리는 실제 git 워크트리가 아니므로 호출은 실패 문구로 끝나거나, 오류가 없으면 닫힌다.
    await expect(async () => {
      const alert = await page.locator('.dialog [role="alert"]').count()
      const open = await page.locator('.dialog').count()
      expect(alert > 0 || open === 0).toBe(true)
    }).toPass({ timeout: 30_000 })
    await expect(page.locator('.app')).toBeVisible()
  } finally {
    await app.close()
  }
})

test('UX-12: 미커밋 파일이 있는 워크트리의 삭제 확인에 `미커밋 변경이 있습니다` 가 보인다', async () => {
  const seed = seedGroup('init')
  writeFileSync(join(seed.cwd, 'untracked.txt'), 'x')
  const { app, page } = await launch(seed.env)
  try {
    await openDeleteDialog(page)
    const dialog = page.locator('.dialog')
    await expect(dialog.getByText('미커밋 변경이 있습니다. 이 상태에서는 삭제가 거부될 수 있으니 먼저 커밋하거나 정리하세요.')).toBeVisible({ timeout: 20_000 })
    await expect(dialog).not.toContainText('확인하는 중')
    await expect(dialog.locator('.btn.danger')).toBeEnabled()
  } finally {
    await app.close()
    rmSync(seed.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('UX-12: 미커밋 워크트리의 확인을 취소하고 깨끗한 워크트리의 확인을 열면 앞의 경고가 남지 않는다', async () => {
  const seed = seedGroup('init', 'init')
  writeFileSync(join(seed.cwd, 'untracked.txt'), 'x')
  const { app, page } = await launch(seed.env)
  try {
    const dialog = page.locator('.dialog')
    await expect(page.locator('.wt-item')).toHaveCount(2, { timeout: 20_000 })

    await deleteTriggerOf(page, 'main').click()
    await expect(dialog.getByText('미커밋 변경이 있습니다.')).toBeVisible({ timeout: 20_000 })
    await dialog.locator('.btn.ghost').click()
    await expect(page.locator('.dialog')).toHaveCount(0)

    await deleteTriggerOf(page, 'feat/b').click()
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    // 확인이 끝난 뒤(status 영역이 빔)에 단언한다. 확인 중 문구도 경고도 없는 순간에 우연히 통과하지 않도록.
    await expect(dialog.locator('.dlg-body [role="status"]')).toBeEmpty({ timeout: 20_000 })
    await expect(dialog).not.toContainText('미커밋 변경')
    await expect(dialog.locator('.btn.danger')).toBeEnabled()
  } finally {
    await app.close()
    rmSync(seed.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('UX-12: 열려 있는 확인이 다른 워크트리의 확인으로 바뀌면 앞의 경고를 지우고 새 확인이 끝날 때까지 삭제를 막는다', async () => {
  const seed = seedGroup('none', 'none')
  const { app, page } = await launch(seed.env)
  try {
    // 첫째(wt-1)는 바로 dirty, 둘째(wt-2)는 사용자가 풀 때까지 답하지 않고 clean 이다. 바뀐 직후 앞의 답이 남아 있는지 확정해서 본다.
    await app.evaluate(({ ipcMain }, wt2) => {
      let release: () => void = () => undefined
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      Object.defineProperty(globalThis, 'releaseWorktreeChanges', { value: release })
      ipcMain.removeHandler('worktree:changes')
      ipcMain.handle('worktree:changes', async (_event, request: { worktreeId: string }) => {
        if (request.worktreeId !== wt2) return { ok: true, changes: { kind: 'dirty' } }
        await gate
        return { ok: true, changes: { kind: 'clean' } }
      })
    }, seed.wt2)
    const dialog = page.locator('.dialog')
    await expect(page.locator('.wt-item')).toHaveCount(2, { timeout: 20_000 })
    await deleteTriggerOf(page, 'main').click()
    await expect(dialog.getByText('미커밋 변경이 있습니다.')).toBeVisible({ timeout: 20_000 })

    // 열림 이벤트는 열려 있는 대화상자를 교체한다(대화상자가 떠 있는 동안 화면 뒤쪽은 inert 라 사용자가 직접 바꾸지는 못한다).
    await page.evaluate((worktreeId) => {
      window.dispatchEvent(new CustomEvent('graph-pi:dialog', { detail: { kind: 'worktree-delete', worktreeId } }))
    }, seed.wt2)
    await expect(dialog).toContainText('feat/b')
    await expect(dialog.getByText('미커밋 변경을 확인하는 중입니다…')).toBeVisible()
    await expect(dialog).not.toContainText('미커밋 변경이 있습니다')
    await expect(dialog.locator('.btn.danger')).toBeDisabled()

    await app.evaluate(() => {
      const release: unknown = Reflect.get(globalThis, 'releaseWorktreeChanges')
      if (typeof release !== 'function') throw new Error('릴리스 함수가 없습니다')
      release()
    })
    await expect(dialog.locator('.dlg-body [role="status"]')).toBeEmpty()
    await expect(dialog).not.toContainText('미커밋 변경')
    await expect(dialog.locator('.btn.danger')).toBeEnabled()
  } finally {
    await app.close()
    rmSync(seed.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('UX-12: 변경이 없는 워크트리의 삭제 확인에는 미커밋 경고가 없고 삭제할 수 있다', async () => {
  const seed = seedGroup('init')
  const { app, page } = await launch(seed.env)
  try {
    await openDeleteDialog(page)
    const dialog = page.locator('.dialog')
    // 확인 중 문구는 status 영역 안에만 있다. 영역이 비면 확인이 끝난 것이고, 그 뒤에야 "경고가 없다" 를 단언한다.
    await expect(dialog.locator('.dlg-body [role="status"]')).toBeEmpty({ timeout: 20_000 })
    await expect(dialog).not.toContainText('미커밋 변경')
    await expect(dialog.locator('.btn.danger')).toBeEnabled()
  } finally {
    await app.close()
    rmSync(seed.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('UX-12: git 저장소가 아니어서 읽지 못하면 깨끗하다고 하지 않고 확인하지 못했다고 알린다', async () => {
  const seed = seedGroup('none')
  const { app, page } = await launch(seed.env)
  try {
    await openDeleteDialog(page)
    const dialog = page.locator('.dialog')
    await expect(dialog.getByText('미커밋 변경을 확인하지 못했습니다(워크트리 폴더가 git 저장소가 아닙니다)')).toBeVisible({ timeout: 20_000 })
    await expect(dialog).toContainText('변경이 있으면 삭제가 거부될 수 있습니다.')
    await expect(dialog).not.toContainText('미커밋 변경이 있습니다')
    await expect(dialog.locator('.btn.danger')).toBeEnabled()
  } finally {
    await app.close()
    rmSync(seed.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('UX-12: 확인이 끝나기 전에는 삭제를 누를 수 없고, 끝나면 결과가 보인다', async () => {
  const seed = seedGroup('none')
  const { app, page } = await launch(seed.env)
  try {
    // main 의 핸들러를 사용자가 풀 때까지 답하지 않는 것으로 바꿔 "확인 중" 을 확정한다.
    await app.evaluate(({ ipcMain }) => {
      let release: () => void = () => undefined
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      Object.defineProperty(globalThis, 'releaseWorktreeChanges', { value: release })
      ipcMain.removeHandler('worktree:changes')
      ipcMain.handle('worktree:changes', async () => {
        await gate
        return { ok: true, changes: { kind: 'dirty' } }
      })
    })
    await openDeleteDialog(page)
    const dialog = page.locator('.dialog')
    await expect(dialog.getByText('미커밋 변경을 확인하는 중입니다…')).toBeVisible()
    await expect(dialog.locator('.btn.danger')).toBeDisabled()
    await expect(dialog.locator('.btn.ghost')).toBeEnabled()

    await app.evaluate(() => {
      const release: unknown = Reflect.get(globalThis, 'releaseWorktreeChanges')
      if (typeof release !== 'function') throw new Error('릴리스 함수가 없습니다')
      release()
    })
    await expect(dialog.getByText('미커밋 변경이 있습니다. 이 상태에서는 삭제가 거부될 수 있으니 먼저 커밋하거나 정리하세요.')).toBeVisible()
    await expect(dialog).not.toContainText('확인하는 중')
    await expect(dialog.locator('.btn.danger')).toBeEnabled()
  } finally {
    await app.close()
    rmSync(seed.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('UX-12: main 이 확인을 거부하면 그 사유와 함께 확인하지 못했다고 알리고 삭제는 막지 않는다', async () => {
  const seed = seedGroup('none')
  const { app, page } = await launch(seed.env)
  try {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('worktree:changes')
      ipcMain.handle('worktree:changes', () => ({ ok: false, error: '이 그룹의 워크트리를 찾을 수 없습니다: wt-1' }))
    })
    await openDeleteDialog(page)
    const dialog = page.locator('.dialog')
    await expect(dialog.getByText('미커밋 변경을 확인하지 못했습니다(이 그룹의 워크트리를 찾을 수 없습니다: wt-1)')).toBeVisible({ timeout: 20_000 })
    await expect(dialog.locator('.btn.danger')).toBeEnabled()
  } finally {
    await app.close()
    rmSync(seed.base, { recursive: true, force: true, maxRetries: 10 })
  }
})
