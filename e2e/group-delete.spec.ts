/**
 * 그룹 삭제 확인 대화상자(UX-10, SPEC-graph-pi-ade §6 8번): 행마다 미커밋 변경을 확인하고, 그룹의 실행 중 세션을 알리며,
 * 워크트리를 하나씩 지우다 실패하면 지운 것·남은 것을 알리고 다시 눌러 이어 지운다. 지운 그룹이 선택돼 있었다면 남은 그룹으로 선택을 옮긴다.
 * 격리 데이터·진짜 git 저장소·가짜 Orca CLI(e2e/fake-orca.cjs)를 쓴다. 삭제 실패는 가짜 Orca 의 `GP_FAKE_ORCA_FAIL_RM(_FILE)` 로 주입한다.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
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

async function openGroupDelete(page: Page, name = '정산'): Promise<void> {
  await page.getByRole('button', { name: `${name} 그룹 편집` }).click()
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

test('실행 중 세션이 있으면 개수를 알리되 삭제는 막지 않는다(group:delete-preview 가 센다)', async () => {
  const fx = makeProjectFixture(SEED)
  makeWorktrees(fx)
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
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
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
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

/** 질의자 하나(터미널 term-q)를 기록한 그룹. 그룹 삭제는 `sessionTerminals` 의 세션 터미널을 모두 닫는다. */
const WITH_QUERIER: SeedOptions = {
  ...SEED,
  groups: () => [
    {
      id: 'g1',
      name: '정산',
      projectId: 'p1',
      sessionRoles: { 'q-login': 'querier' },
      sessionNames: { 'q-login': '로그인 조사' },
      sessionTerminals: { 'q-login': 'term-q' },
    },
  ],
}

test('그룹을 지우면 질의자 터미널도 닫는다', async () => {
  await withProjectApp(
    WITH_QUERIER,
    async (page, fx) => {
      await openGroupDelete(page)
      await page.locator('#dlg-ok').click()
      await expect(page.locator('#dialog')).toBeHidden()
      expect(
        readFakeOrcaCalls(fx).some((call) => call[0] === 'terminal' && call[1] === 'close' && call.includes('term-q')),
      ).toBe(true)
    },
    { fakeOrca: true },
  )
})

/** 두 그룹: 정산(g1, 선택됨) · 결제(g2). 워크트리는 없다. */
const TWO_GROUPS: SeedOptions = {
  ...SEED,
  groups: () => [
    { id: 'g1', name: '정산', projectId: 'p1' },
    { id: 'g2', name: '결제', projectId: 'p1' },
  ],
  lastGroupId: 'g1',
  view: 'board',
}

const HARNESS_CLI = join(process.cwd(), 'packages', 'harness', 'src', 'cli.ts')

function readLastGroupId(fx: ProjectFixture): string | null {
  return (JSON.parse(readFileSync(join(fx.data, 'app-settings.json'), 'utf8')) as { lastGroupId: string | null }).lastGroupId
}

test('선택돼 있던 그룹을 지우면 남은 그룹이 선택되고 저장되며 인스펙터·보드가 그 그룹을 따른다', async () => {
  await withProjectApp(TWO_GROUPS, async (page, fx) => {
    // 남은 그룹(g2)의 하네스 상태: 선택이 g2 로 옮겨져야 이 목표가 인스펙터에 뜬다(선택되지 않은 그룹의 푸시는 화면이 버린다).
    execFileSync(
      process.execPath,
      [HARNESS_CLI, 'goal', '--id', 'goal-g2', '--objective', '결제 목표를 정리한다', '--check', '확인', '--session', 's-g2', '--group', 'g2', '--writer', 'hub'],
      { env: { ...process.env, GRAPH_PI_DATA_DIR: fx.data }, windowsHide: true },
    )
    await expect(page.locator('.grp[data-group="g1"] .grp-name')).toHaveText('정산')
    await expect(page.locator('.tb-tag')).toHaveText('g1') // 허브 세션이 없으면 보드·인스펙터는 그룹 id 를 이름으로 쓴다(기존 동작).
    await openGroupDelete(page)
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(page.locator('.grp[data-group="g1"]')).toHaveCount(0) // id 이름의 유령 행도 남기지 않는다.
    await expect(page.locator('.grp[data-group="g2"] .grp-name')).toHaveText('결제')
    expect(readGroups(fx).map((group) => group.id)).toEqual(['g2'])
    // 선택: 사이드바·보드 제목·저장된 설정이 모두 g2 다(저장은 지운 id 로 남지 않는다).
    await expect(page.locator('.grp[data-group="g2"]')).toHaveClass(/is-active/)
    await expect(page.locator('.tb-tag')).toHaveText('g2')
    await expect.poll(() => readLastGroupId(fx)).toBe('g2')
    // 인스펙터: 제목과 g2 의 하네스(목표)를 받는다 — 선택이 지운 id 에 머물면 g2 의 푸시를 버려 목표가 뜨지 않는다.
    await expect(page.locator('.insp-head h2')).toHaveText('g2')
    await expect(page.locator('.g-obj')).toHaveText('결제 목표를 정리한다')
  }, { fakeOrca: true })
})

test('마지막 그룹을 지우면 선택이 비워지고 저장된다', async () => {
  const seed: SeedOptions = { ...TWO_GROUPS, groups: () => [{ id: 'g1', name: '정산', projectId: 'p1' }] }
  await withProjectApp(seed, async (page, fx) => {
    await expect(page.locator('.tb-tag')).toHaveText('g1')
    await openGroupDelete(page)
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(page.locator('.grp[data-group="g1"]')).toHaveCount(0)
    await expect(page.locator('.tb-tag')).toHaveText('그룹 없음')
    await expect.poll(() => readLastGroupId(fx)).toBeNull()
  }, { fakeOrca: true })
})

test('마지막 그룹을 지운 뒤 다른 프로젝트의 봇이 새 그룹을 만들면 그 그룹이 선택·저장되고 인스펙터가 그 그룹의 하네스를 따르며, 보던 프로젝트는 그대로다', async () => {
  const seed: SeedOptions = {
    ...TWO_GROUPS,
    projects: (fx) => [
      { id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] },
      { id: 'p2', name: 'Orbit', slug: 'orbit', repos: [fx.repoB] },
    ],
    groups: () => [{ id: 'g1', name: '정산', projectId: 'p1' }],
  }
  await withProjectApp(seed, async (page, fx) => {
    const env = { ...process.env, GRAPH_PI_DATA_DIR: fx.data }
    execFileSync(
      process.execPath,
      [HARNESS_CLI, 'goal', '--id', 'goal-g1', '--objective', '정산 목표를 정리한다', '--check', '확인', '--session', 's-g1', '--group', 'g1', '--writer', 'hub'],
      { env, windowsHide: true },
    )
    await expect(page.locator('.g-obj')).toHaveText('정산 목표를 정리한다')
    await openGroupDelete(page)
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(page.locator('.tb-tag')).toHaveText('그룹 없음')
    await expect.poll(() => readLastGroupId(fx)).toBeNull()
    await expect(page.locator('.g-obj')).toHaveCount(0) // 지운 그룹의 목표가 화면에 남지 않는다.
    // 프로젝트의 봇이 `create-group` 명령을 쓰면 앱(3초 동기화)이 그룹을 만든다. UI 에는 그룹을 만드는 곳이 없다. 사용자가 보던 프로젝트(p1)가 아니라 p2 의 봇이다.
    execFileSync(
      process.execPath,
      [HARNESS_CLI, 'command', '--project', 'p2', '--action', 'create-group', '--value', '신규', '--preset', 'manual', '--prompt', '새 그룹의 첫 프롬프트', '--folder', 'new-group', '--session', 's-bot', '--writer', 's-bot'],
      { env, windowsHide: true },
    )
    await expect(page.locator('.grp .grp-name', { hasText: '신규' })).toBeVisible({ timeout: 20_000 })
    const created = readGroups(fx).find((group) => group.name === '신규')
    expect(created).toBeDefined()
    const id = created?.id ?? ''
    await expect(page.locator(`.grp[data-group="${id}"]`)).toHaveClass(/is-active/)
    await expect.poll(() => readLastGroupId(fx)).toBe(id)
    // 자동 선택은 사용자가 고른 것이 아니므로 보던 프로젝트를 옮기지 않는다. 설정 읽기는 앞선 저장 요청 뒤에 처리되어 고정 대기 없이 순서가 보장된다.
    const saved = await page.evaluate(() => (window as unknown as { api: { invoke(channel: string, request?: unknown): Promise<{ lastProjectId: string | null }> } }).api.invoke('app:settings:get'))
    expect(saved.lastProjectId).toBe('p1')
    // 선택이 null 에 머물면 하네스 푸시를 모두 버려 이 목표가 인스펙터에 뜨지 않는다.
    execFileSync(
      process.execPath,
      [HARNESS_CLI, 'goal', '--id', 'goal-new', '--objective', '신규 목표를 정리한다', '--check', '확인', '--session', 's-new', '--group', id, '--writer', 'hub'],
      { env, windowsHide: true },
    )
    await expect(page.locator('.g-obj')).toHaveText('신규 목표를 정리한다', { timeout: 20_000 })
  }, { fakeOrca: true })
})

test('낡은 그룹 id 가 저장된 채 그룹 0개로 시작해도 나중에 봇이 만든 그룹이 선택·저장된다', async () => {
  const seed: SeedOptions = { ...TWO_GROUPS, groups: () => [], lastGroupId: 'gone' }
  await withProjectApp(seed, async (page, fx) => {
    await expect(page.locator('.tb-tag')).toHaveText('그룹 없음')
    await expect.poll(() => readLastGroupId(fx)).toBeNull() // 시작할 때 낡은 id 를 비운다.
    const env = { ...process.env, GRAPH_PI_DATA_DIR: fx.data }
    execFileSync(
      process.execPath,
      [HARNESS_CLI, 'command', '--project', 'p1', '--action', 'create-group', '--value', '신규', '--preset', 'manual', '--prompt', '새 그룹의 첫 프롬프트', '--folder', 'new-group', '--session', 's-bot', '--writer', 's-bot'],
      { env, windowsHide: true },
    )
    await expect(page.locator('.grp .grp-name', { hasText: '신규' })).toBeVisible({ timeout: 20_000 })
    const id = readGroups(fx).find((group) => group.name === '신규')?.id ?? ''
    expect(id).not.toBe('')
    await expect(page.locator(`.grp[data-group="${id}"]`)).toHaveClass(/is-active/)
    await expect.poll(() => readLastGroupId(fx)).toBe(id)
  }, { fakeOrca: true })
})

test('삭제 중이라 정지된 프로젝트의 그룹은 삭제 확인을 열어도 그 그룹의 허브를 띄우지 않는다(사용자 상태를 바꾸지 않는 조회)', async () => {
  // 프로젝트 그룹의 허브는 정지(삭제 중인 프로젝트)가 아니면 펌프가 선택과 무관하게 띄운다(결정 43). 그래서 정지된 프로젝트의 그룹으로 확인한다:
  // 이 그룹은 펌프도 띄우지 않으므로, 삭제 확인(`pi:sessions` → `rememberSessions`)이 허브를 띄우면 그 호출만 남는다.
  const seed: SeedOptions = {
    ...TWO_GROUPS,
    projects: (fx) => [
      { id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] },
      { id: 'p2', name: 'Gone', slug: 'gone', repos: [fx.repoB], deleting: { startedAt: '2026-12-06T10:00:00.000Z', lastError: '삭제하지 못했습니다' } },
    ],
    groups: () => [
      { id: 'g1', name: '정산', projectId: 'p1' },
      { id: 'g2', name: '결제', projectId: 'p2' },
    ],
  }
  await withProjectApp(seed, async (page, fx) => {
    await page.getByRole('button', { name: '결제 그룹 편집' }).click()
    await page.locator('#dlg-gedit-delete').click()
    await expect(page.locator('#dlg-gdel-stats')).toContainText('실행 중 세션 0개')
    await expect(page.locator('#dlg-ok')).toBeEnabled()
    // 가짜 Orca 는 실행 즉시 로그를 남기므로, 위 문구가 보인 시점의 로그는 확인이 낳은 호출을 이미 담는다. 정산(선택된 그룹)의 허브는 앱이 따로 띄우므로 결제 것만 본다.
    // 한계: 이 읽기는 답 직후 한 번뿐이라, 답을 보낸 뒤 비동기로 띄운 허브 기동은 잡지 못한다.
    expect(readFakeOrcaCalls(fx).filter((call) => call.some((arg) => arg.includes('결제')))).toEqual([])
    await page.getByRole('button', { name: '취소' }).click()
  }, { fakeOrca: true })
})

test('3초 동기화가 세션 목록을 밀어 준 비선택 그룹도 지우면 사이드바에서 사라지고, 선택은 그대로다', async () => {
  await withProjectApp(TWO_GROUPS, async (page, fx) => {
    await expect(page.locator('.grp[data-group="g2"] .grp-name')).toHaveText('결제')
    // 결정적 신호: 렌더러가 받은 `sessions` 푸시를 모으고, g2 의 세션 목록이 바뀌게 한 뒤 그 푸시가 올 때까지 기다린다(고정 대기 없음).
    await page.evaluate(() => {
      const w = window as unknown as { api: { subscribe(listener: (event: { type: string; groupId?: string; sessions?: unknown[] }) => void): () => void }; __pushes?: string[] }
      w.__pushes = []
      w.api.subscribe((event) => {
        if (event.type === 'sessions' && event.groupId !== undefined) w.__pushes?.push(`${event.groupId}:${event.sessions?.length ?? 0}`)
      })
    })
    const g2 = readGroups(fx).find((group) => group.id === 'g2')
    expect(g2).toBeDefined()
    const slug = join(fx.sessions, '-C-Projects-group-delete-sync')
    mkdirSync(slug, { recursive: true })
    const stamp = new Date().toISOString()
    writeFileSync(
      join(slug, `${stamp.replace(/[:.]/g, '-')}_s-g2.jsonl`),
      [
        JSON.stringify({ type: 'session', version: 3, id: 's-g2', cwd: g2?.hubCwd, timestamp: stamp }),
        JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: '결제 정리' } }),
      ].join('\n') + '\n',
    )
    await expect
      .poll(() => page.evaluate(() => ((window as unknown as { __pushes?: string[] }).__pushes ?? []).some((push) => /^g2:[1-9]/.test(push))), { timeout: 20_000 })
      .toBe(true)
    await page.getByRole('button', { name: '결제 그룹 편집' }).click()
    await page.locator('#dlg-gedit-delete').click()
    await expect(page.locator('#dlg-gdel-stats')).toContainText('세션 1개') // 열 때 사용자 상태를 바꾸지 않고 센다.
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(page.locator('.grp[data-group="g2"]')).toHaveCount(0) // 푸시가 만든 키가 id 이름의 행으로 남지 않는다.
    await expect(page.locator('.grp[data-group="g1"] .grp-name')).toHaveText('정산')
    await expect(page.locator('.tb-tag')).toHaveText('g1')
    expect(readLastGroupId(fx)).toBe('g1') // 선택하지 않은 그룹을 지웠으므로 선택은 옮기지 않는다.
  }, { fakeOrca: true })
})
