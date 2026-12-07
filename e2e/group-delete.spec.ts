/**
 * 그룹 삭제 확인 대화상자(UX-10, SPEC-graph-pi-ade §6 8번): 행마다 미커밋 변경을 확인하고, 그룹의 실행 중 세션을 알리며,
 * 워크트리를 하나씩 지우다 실패하면 지운 것·남은 것을 알리고 다시 눌러 이어 지운다.
 * 격리 데이터·진짜 git 저장소·가짜 Orca CLI(e2e/fake-orca.cjs)를 쓴다. 삭제 실패는 가짜 Orca 의 `GP_FAKE_ORCA_FAIL_RM(_FILE)` 로 주입한다.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { launchProjectApp, makeProjectFixture, readFakeOrcaCalls, readGroups, withProjectApp, type ProjectFixture, type SeedOptions } from './project-fixture.ts'

const dialog = '#dialog .dialog'
const NAMES: Record<string, string> = { wt1: 'alpha', wt2: 'beta', wt3: 'gamma' }

/** 프로젝트 p1 의 그룹 `정산` 하나와 그 워크트리 셋(alpha·beta·gamma). 폴더는 `<base>/wt/<id>` 이고 Orca 행의 경로도 같다. */
const SEED: SeedOptions = {
  projects: (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }],
  groups: () => [{ id: 'g1', name: '정산', projectId: 'p1', worktreeIds: ['wt1', 'wt2', 'wt3'] }],
  orca: (fx) => ({
    projects: [{ id: 'oA', displayName: 'repo-a', path: fx.repoA, repoIds: ['rA'] }],
    worktrees: Object.entries(NAMES).map(([id, name]) => ({
      id,
      displayName: name,
      branch: `feat/${name}`,
      path: join(fx.base, 'wt', id),
      repoId: 'rA',
      parentWorktreeId: null,
    })),
  }),
  lastProjectId: 'p1',
}

/** 워크트리 폴더를 진짜 git 저장소로 만든다. `dirty` 인 것에는 추적하지 않는 파일을 둔다. */
function makeWorktrees(fx: ProjectFixture, dirty: string[] = []): void {
  for (const id of Object.keys(NAMES)) {
    const folder = join(fx.base, 'wt', id)
    mkdirSync(folder, { recursive: true })
    execFileSync('git', ['init', '-q', folder], { windowsHide: true })
    if (dirty.includes(id)) writeFileSync(join(folder, 'untracked.txt'), 'wip')
  }
}

async function openGroupDelete(page: Page): Promise<void> {
  await page.getByRole('button', { name: '정산 그룹 편집' }).click()
  await page.locator('#dlg-gedit-delete').click()
  await expect(page.locator('#dialog .dialog > h2')).toHaveText('그룹 삭제')
}

function removedIds(fx: ProjectFixture): string[] {
  return readFakeOrcaCalls(fx)
    .filter((call) => call[0] === 'worktree' && call[1] === 'rm')
    .map((call) => call[3] ?? '')
}

test('열리면 행마다 미커밋 변경을 확인하고, 변경이 있는 행만 표시하며, 확인이 끝나면 삭제를 켠다', async () => {
  await withProjectApp(SEED, async (page, fx) => {
    makeWorktrees(fx, ['wt2'])
    await openGroupDelete(page)
    const status = page.locator('#dlg-gdel-status')
    await expect(status).toContainText('미커밋 변경이 있는 워크트리 1개(beta)')
    await expect(status).toContainText('먼저 커밋하거나 정리하세요')
    const rows = page.locator('#dlg-gdel-list .del-item')
    await expect(rows).toHaveCount(3)
    await expect(rows.filter({ hasText: 'beta' })).toContainText('미커밋')
    await expect(rows.filter({ hasText: 'alpha' })).not.toContainText('미커밋')
    await expect(rows.filter({ hasText: 'gamma' })).not.toContainText('미커밋')
    await expect(page.locator('#dlg-gdel-stats')).toContainText('미커밋 변경 1개')
    await expect(page.locator('#dlg-gdel-stats')).toContainText('실행 중 세션 0개')
    await expect(page.locator('#dlg-ok')).toBeEnabled() // 경고는 삭제를 막지 않는다.
    await page.getByRole('button', { name: '취소' }).click()
    await expect(page.locator('#dialog')).toBeHidden()
    expect(removedIds(fx)).toEqual([]) // 닫기만으로는 아무것도 지우지 않는다.
  }, { fakeOrca: true })
})

test('실행 중 세션이 있으면 개수를 알리되 삭제는 막지 않는다(렌더러가 받은 세션 목록에서 센다)', async () => {
  const fx = makeProjectFixture(SEED)
  makeWorktrees(fx)
  // 세션은 앱을 띄우기 전에 둔다: 선택된 그룹의 목록은 시작할 때 읽고, 그 뒤는 3초 동기화가 민다.
  const slug = join(fx.sessions, '-C-Projects-group-delete')
  mkdirSync(slug, { recursive: true })
  const writeSession = (id: string, cwd: string, minutesAgo: number): void => {
    const stamp = new Date(Date.now() - minutesAgo * 60_000).toISOString()
    const file = join(slug, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`)
    const lines = [
      JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp }),
      JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: id } }),
    ]
    writeFileSync(file, `${lines.join('\n')}\n`)
    const at = new Date(stamp) // 마지막 활동은 파일 수정 시각이다(lineage.ts).
    utimesSync(file, at, at)
  }
  writeSession('s-running', join(fx.base, 'wt', 'wt1'), 0) // 최근 120초 안 = 실행 중
  writeSession('s-old', join(fx.base, 'wt', 'wt2'), 30) // 오래돼 실행 중이 아니다
  const { app, page } = await launchProjectApp(fx, { fakeOrca: true })
  try {
    await openGroupDelete(page)
    await expect(page.locator('#dlg-gdel-stats')).toContainText('실행 중 세션 1개')
    await expect(page.locator('#dlg-gdel-stats')).toContainText('세션 2개')
    await expect(page.locator('#dlg-gdel-status')).toContainText('실행 중인 세션이 1개 있습니다')
    await expect(page.locator('#dlg-ok')).toBeEnabled()
    await page.getByRole('button', { name: '취소' }).click()
    // 열기만으로는 Orca 를 건드리지 않는다(허브를 되살리는 pi:sessions 를 부르지 않는다).
    expect(readFakeOrcaCalls(fx).filter((call) => call[0] === 'worktree')).toEqual([])
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true })
  }
})

test('둘째 워크트리 삭제가 거부되면 멈추고 지운 것·남은 것을 알리며, 셋째는 건드리지 않는다', async () => {
  await withProjectApp(SEED, async (page, fx) => {
    makeWorktrees(fx)
    await openGroupDelete(page)
    await expect(page.locator('#dlg-ok')).toBeEnabled()
    await page.locator('#dlg-ok').click()
    const alert = page.locator(dialog).getByRole('alert')
    await expect(alert).toContainText('beta')
    await expect(alert).toContainText('가짜 Orca 가 wt2 삭제를 거부했습니다')
    await expect(alert).toContainText('지운 워크트리: alpha.')
    await expect(alert).toContainText('남은 워크트리: beta, gamma.')
    await expect(alert).toContainText('그룹은 남아 있습니다')
    const rows = page.locator('#dlg-gdel-list .del-item')
    await expect(rows.filter({ hasText: 'alpha' })).toContainText('지움')
    await expect(rows.filter({ hasText: 'beta' })).toContainText('실패')
    await expect(rows.filter({ hasText: 'gamma' })).not.toContainText('지움')
    await expect(page.locator('#dialog')).toBeVisible() // 실패하면 닫지 않는다.
    expect(removedIds(fx)).toEqual(['wt1', 'wt2']) // 셋째는 부르지 않는다.
    const group = readGroups(fx).find((entry) => entry.id === 'g1')
    expect(group?.worktreeIds).toEqual(['wt2', 'wt3']) // 지운 것만 그룹에서 빠진다.
  }, { fakeOrca: true, env: { GP_FAKE_ORCA_FAIL_RM: 'wt2' } })
})

test('다시 삭제를 누르면 남은 워크트리부터 이어서 지우고 그룹을 지운다', async () => {
  const fx = makeProjectFixture(SEED)
  makeWorktrees(fx)
  const failFile = join(fx.base, 'fail-rm.txt')
  writeFileSync(failFile, 'wt2')
  const { app, page } = await launchProjectApp(fx, { fakeOrca: true, env: { GP_FAKE_ORCA_FAIL_RM_FILE: failFile } })
  try {
    await openGroupDelete(page)
    await page.locator('#dlg-ok').click()
    await expect(page.locator(dialog).getByRole('alert')).toContainText('남은 워크트리: beta, gamma.')
    writeFileSync(failFile, '') // 주입을 푼다. 앱은 그대로다.
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(page.locator('.grp[data-group="g1"]')).toHaveCount(0)
    expect(readGroups(fx).map((group) => group.id)).not.toContain('g1')
    expect(removedIds(fx)).toEqual(['wt1', 'wt2', 'wt2', 'wt3']) // 첫째는 다시 지우지 않는다.
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true })
  }
})

test('선택돼 있던 그룹을 지우면 사이드바에서 사라지고 다른 그룹이 남는다(id 이름의 유령 행을 남기지 않는다)', async () => {
  const seed: SeedOptions = {
    ...SEED,
    groups: () => [
      { id: 'g1', name: '정산', projectId: 'p1' },
      { id: 'g2', name: '결제', projectId: 'p1' },
    ],
    lastGroupId: 'g1', // 지울 그룹이 선택돼 있다(`settings.lastGroupId`, 시작할 때 세션 목록도 읽는다).
  }
  await withProjectApp(seed, async (page, fx) => {
    await expect(page.locator('.grp[data-group="g1"] .grp-name')).toHaveText('정산')
    await openGroupDelete(page)
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(page.locator('.grp[data-group="g1"]')).toHaveCount(0)
    await expect(page.locator('.grp[data-group="g2"] .grp-name')).toHaveText('결제')
    expect(readGroups(fx).map((group) => group.id)).toEqual(['g2'])
  }, { fakeOrca: true })
})
