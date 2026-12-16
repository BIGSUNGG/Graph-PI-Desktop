/**
 * 수용기준 2·4: Orca 가 응답하지 않으면 실행이 막히고, 하네스 상태가 없으면 4탭이 안내로 대체된다.
 *
 * 두 경우 모두 픽스처(`GP_ORCA_FIXTURE`)로 만든다 — 실제 CLI 상태에 의존하면 테스트가 환경을 탄다.
 *
 * UX-02: 그룹이 없으면 하네스 배너가 없고, 배너를 닫아도 다른 문제(Orca 끊김)는 보인다. 끊김·재연결은 픽스처 파일을 바꿔 만든다.
 */
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { writeProjectGroups } from './project-fixture.ts'

const SLUG = '-C-Projects-banner-fixture'

function writeSession(dir: string, stamp: string, id: string, cwd: string, title: string): void {
  mkdirSync(join(dir, SLUG), { recursive: true })
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: title } }),
  ]
  writeFileSync(join(dir, SLUG, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

function seedGroup(data: string, sessions: string, cwd: string, hubId: string): void {
  writeProjectGroups(data, [
    {
      id: 'bn',
      name: 'Banner',
      note: '',
      parentRepo: cwd,
      createdAt: new Date().toISOString(),
      worktreeIds: ['wt-1'],
      worktreePaths: { 'wt-1': cwd },
      worktreeTerminals: {},
      worktreeNames: {},
      sessionNames: {},
      hubTerminalId: null,
      hubCwd: cwd,
      hubSessionId: hubId,
    },
  ])
  // 지식 관리자 세션 파일이 있으면 시작 때 ensureBot 이 프로젝트 지식 세션을 다시 띄우지 않는다(모델 안내 배너·방 참가자 변화 방지).
  writeSession(sessions, new Date(Date.now() - 50_000).toISOString(), 'knowledge', join(data, 'projects', 'e2e', 'root'), 'Banner 지식 관리자')
  const projectsFile = join(data, 'projects.json')
  const projects = JSON.parse(readFileSync(projectsFile, 'utf8')) as { projects: Array<Record<string, unknown>> }
  if (projects.projects[0] !== undefined) {
    projects.projects[0].knowledgeSessionId = 'knowledge'
    projects.projects[0].knowledgeTerminalId = null
  }
  writeFileSync(projectsFile, JSON.stringify(projects))
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'bn', view: 'board', listFilter: 'all', inspectorTab: 'goal' }),
  )
}

test('Orca 가 오프라인이면 배너가 뜨고 실행 버튼이 비활성이다', async () => {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-banner-'))
  const sessions = join(base, 'sessions')
  const data = join(base, 'data')
  const repo = join(base, 'repo')
  mkdirSync(repo, { recursive: true })
  mkdirSync(data, { recursive: true })
  writeSession(sessions, new Date(Date.now() - 60_000).toISOString(), 'hub', repo, 'Banner 관리')
  seedGroup(data, sessions, repo, 'hub')
  writeFileSync(
    join(data, 'orca.json'),
    JSON.stringify({ reachable: false, projects: [], worktrees: [] }),
  )

  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: data,
      PI_SESSIONS_DIR: sessions,
      GP_ORCA_FIXTURE: join(data, 'orca.json'),
      NODE_ENV: 'production',
    },
  })
  const window = await app.firstWindow()

  await expect(window.locator('.banner')).toContainText('Orca CLI 응답 없음')
  await expect(window.getByRole('button', { name: '새 세션' })).toBeDisabled()
  await expect(window.getByRole('button', { name: '워크트리' })).toBeDisabled()

  await app.close()
})

test('하네스 상태가 없으면 4탭이 안내 문구로 대체된다', async () => {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-harness-'))
  const sessions = join(base, 'sessions')
  const data = join(base, 'data')
  const repo = join(base, 'repo')
  mkdirSync(repo, { recursive: true })
  mkdirSync(data, { recursive: true })
  writeSession(sessions, new Date(Date.now() - 60_000).toISOString(), 'hub', repo, 'Harness 관리')
  seedGroup(data, sessions, repo, 'hub')
  writeFileSync(
    join(data, 'orca.json'),
    JSON.stringify({
      reachable: true,
      projects: [{ id: 'p-1', displayName: 'Banner', path: repo }],
      worktrees: [
        { id: 'wt-1', displayName: 'bn', branch: 'main', path: repo, repoId: 'p-1', parentWorktreeId: null },
      ],
    }),
  )

  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: data,
      PI_SESSIONS_DIR: sessions,
      GP_ORCA_FIXTURE: join(data, 'orca.json'),
      NODE_ENV: 'production',
    },
  })
  const window = await app.firstWindow()

  await expect(window.locator('.banner')).toContainText('하네스 상태 파일이 없습니다')
  await expect(window.locator('.insp-tabs')).toBeVisible()
  await expect(window.getByText('하네스 상태가 없어 Goal·List·Loop·Audit 을 표시할 수 없습니다.')).toBeVisible()

  await app.close()
})

/** 앱을 띄운다. Orca 는 픽스처 파일이고, 폴링(3초)마다 다시 읽으므로 파일을 바꿔 연결·끊김을 만든다. */
async function launchWithFixture(base: string): Promise<{ app: ElectronApplication; window: Page; fixture: string }> {
  const fixture = join(base, 'data', 'orca.json')
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: join(base, 'data'),
      PI_SESSIONS_DIR: join(base, 'sessions'),
      GP_ORCA_FIXTURE: fixture,
      NODE_ENV: 'production',
    },
  })
  return { app, window: await app.firstWindow(), fixture }
}

/** 임시 파일에 써서 바꿔치기한다 — 반쯤 쓴 파일을 읽으면 서비스가 픽스처를 버리고 실제 Orca CLI 를 부르기 때문이다. */
function setFixture(fixture: string, reachable: boolean, repo: string): void {
  const next = `${fixture}.next`
  writeFileSync(
    next,
    JSON.stringify({
      reachable,
      projects: [{ id: 'p-1', displayName: 'Banner', path: repo }],
      worktrees: [{ id: 'wt-1', displayName: 'bn', branch: 'main', path: repo, repoId: 'p-1', parentWorktreeId: null }],
    }),
  )
  renameSync(next, fixture)
}

test('그룹이 하나도 없으면 하네스 배너가 뜨지 않는다', async () => {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-nogroup-'))
  const repo = join(base, 'repo')
  mkdirSync(join(base, 'sessions'), { recursive: true })
  mkdirSync(join(base, 'data'), { recursive: true })
  mkdirSync(repo, { recursive: true })
  // 같은 구성(Orca 연결됨, 하네스 파일 없음)에 그룹만 넣으면 배너가 뜬다 — 위 `하네스 상태가 없으면 …` 테스트가 그것을 본다.
  setFixture(join(base, 'data', 'orca.json'), true, repo)

  const { app, window } = await launchWithFixture(base)
  try {
    // 상태가 도착했다는 신호: Orca 알약이 연결됨이고 선택된 그룹이 없다.
    await expect(window.locator('.tb-right .pill', { hasText: 'Orca 연결됨' })).toBeVisible()
    await expect(window.locator('.tb-tag')).toHaveText('그룹 없음')
    await expect(window.locator('.banner')).toHaveCount(0)

    // 배너만 사라졌고 하네스 값은 그대로 `missing` 이다.
    const status = await window.evaluate(async () => {
      const api = (globalThis as unknown as { api: { invoke: (channel: string) => Promise<{ harness: string; banner: unknown }> } }).api
      return api.invoke('app:status')
    })
    expect(status).toMatchObject({ harness: 'missing', banner: null })
  } finally {
    await app.close()
  }
})

test('하네스 배너를 닫아도 Orca 가 끊기면 Orca 배너가 뜬다', async () => {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-dismiss-'))
  const repo = join(base, 'repo')
  mkdirSync(join(base, 'data'), { recursive: true })
  mkdirSync(repo, { recursive: true })
  writeSession(join(base, 'sessions'), new Date(Date.now() - 60_000).toISOString(), 'hub', repo, 'Dismiss 관리')
  seedGroup(join(base, 'data'), join(base, 'sessions'), repo, 'hub')
  setFixture(join(base, 'data', 'orca.json'), true, repo)

  const { app, window, fixture } = await launchWithFixture(base)
  try {
    const banner = window.locator('.banner')
    await expect(banner).toHaveCount(1)
    // 역할은 배너가 아니라 늘 있는 래퍼가 갖는다(라이브 영역). 배너는 그 안에 나타난다.
    await expect(window.locator('.banner-live[role="status"] .banner')).toHaveCount(1)
    await expect(banner).toContainText('하네스 상태 파일이 없습니다')

    await window.getByRole('button', { name: '배너 닫기' }).click()
    await expect(banner).toHaveCount(0)

    // 끊김은 폴링(3초)이 알아채고 main 이 상태를 밀어 준다.
    setFixture(fixture, false, repo)
    await expect(banner).toContainText('Orca CLI 응답 없음', { timeout: 15_000 })
    await expect(banner).toHaveCount(1)
    // 알약도 같은 판정(2회 연속 실패)을 따른다 — 끊김 배너가 뜰 때 `연결 없음` 이다.
    await expect(window.locator('.tb-right .pill', { hasText: 'Orca 연결 없음' })).toBeVisible()

    // 다시 연결되면 Orca 배너는 사라지고, 닫았던 하네스 배너는 돌아오지 않는다.
    setFixture(fixture, true, repo)
    await expect(window.locator('.tb-right .pill', { hasText: 'Orca 연결됨' })).toBeVisible({ timeout: 15_000 })
    await expect(banner).toHaveCount(0)
  } finally {
    await app.close()
  }
})

/** 그룹 `bn` 이 있는 임시 데이터 폴더. Orca 는 연결됨이고 하네스 상태 파일은 아직 없다. */
function groupFixture(prefix: string): { base: string; repo: string; stateFile: string } {
  const base = mkdtempSync(join(tmpdir(), prefix))
  const repo = join(base, 'repo')
  mkdirSync(join(base, 'data'), { recursive: true })
  mkdirSync(repo, { recursive: true })
  writeSession(join(base, 'sessions'), new Date(Date.now() - 60_000).toISOString(), 'hub', repo, 'Live 관리')
  seedGroup(join(base, 'data'), join(base, 'sessions'), repo, 'hub')
  setFixture(join(base, 'data', 'orca.json'), true, repo)
  return { base, repo, stateFile: join(base, 'data', 'projects', 'e2e', 'group_bn', '.graph-pi', 'state.jsonl') }
}

test('하네스 상태 파일이 생기고 사라지면 닫았던 배너도 따라 바뀌고, 라이브 영역은 늘 있다', async () => {
  const { base, stateFile } = groupFixture('graph-pi-live-')
  const { app, window } = await launchWithFixture(base)
  try {
    // 라이브 영역은 배너가 없을 때도 DOM 에 있다. 문구는 이 영역 안에서 나타난다.
    const live = window.locator('.banner-live[role="status"]')
    const banner = live.locator('.banner')
    const heightOf = (locator: typeof live): Promise<number> => locator.evaluate((element) => element.getBoundingClientRect().height)
    await expect(live).toHaveCount(1)
    await expect(banner).toContainText('하네스 상태 파일이 없습니다')
    // 배너가 있으면 래퍼는 배너 높이만 차지한다(래퍼가 따로 틈을 만들지 않는다).
    expect(await heightOf(live)).toBe(await heightOf(banner))

    await window.getByRole('button', { name: '배너 닫기' }).click()
    await expect(banner).toHaveCount(0)
    await expect(live).toHaveCount(1)
    // 빈 래퍼는 공간을 차지하지 않는다.
    expect(await heightOf(live)).toBe(0)

    // 상태 파일이 생긴다. 파일이 실제로 읽혔다는 신호(인스펙터 안내가 사라짐)를 먼저 기다린 뒤 배너가 없음을 본다.
    mkdirSync(join(stateFile, '..'), { recursive: true })
    writeFileSync(stateFile, '')
    await expect(window.getByText('하네스 상태가 없어 Goal·List·Loop·Audit 을 표시할 수 없습니다.')).toHaveCount(0, { timeout: 15_000 })
    await expect(banner).toHaveCount(0)

    // 상태 파일이 사라지면 같은 문제가 다시 생긴 것이므로 닫았던 배너가 다시 보인다.
    rmSync(stateFile)
    await expect(banner).toContainText('하네스 상태 파일이 없습니다', { timeout: 15_000 })
    await expect(live).toContainText('하네스 상태 파일이 없습니다')
  } finally {
    await app.close()
  }
})

test('배너 닫기 요청의 kind 가 낯설거나 요청이 비면 아무것도 닫지 않는다', async () => {
  const { base } = groupFixture('graph-pi-kind-')
  const { app, window } = await launchWithFixture(base)
  try {
    const live = window.locator('.banner-live[role="status"]')
    await expect(live).toContainText('하네스 상태 파일이 없습니다')

    // 렌더러가 보낸 값은 믿지 않는다. 낯선 요청도 오류 없이 현재 상태를 돌려주고 닫은 기록은 남기지 않는다.
    const kinds = await window.evaluate(async () => {
      const api = (globalThis as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<{ banner: { kind: string } | null }> } }).api
      const answers = await Promise.all([undefined, {}, { kind: 'error' }, { kind: 'nope' }, { kind: 42 }, { kind: ['harness-missing'] }].map((request) => api.invoke('app:banner:dismiss', request)))
      return answers.map((status) => status.banner?.kind ?? null)
    })
    // `{ kind: ['harness-missing'] }` 는 배열이 문자열 `harness-missing` 이 되어 허용 목록이 없으면 하네스 배너를 숨기는 값이다.
    expect(kinds).toEqual(Array(6).fill('harness-missing'))
    await expect(live).toContainText('하네스 상태 파일이 없습니다')
  } finally {
    await app.close()
  }
})
