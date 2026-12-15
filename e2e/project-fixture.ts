/**
 * 프로젝트·그룹 화면 e2e 공용 시드(단위 18). 스펙이 아니라 도우미 모듈이다.
 *
 * Orca·pi 를 부르지 않는다: 데이터·작업 폴더·세션 폴더·Orca 스냅샷은 격리 폴더와 픽스처
 * (`GRAPH_PI_DATA_DIR`·`PI_SESSIONS_DIR`·`GP_ORCA_FIXTURE`)를 쓰고,
 * `GP_ORCA_BIN` 은 없는 파일을 가리켜 Orca 호출이 결정적으로 실패하게 한다(사용자의 Orca 를 건드리지 않는다).
 * pi 도 부르지 않는다: 앱이 시작할 때 모델 목록을 미리 읽는다(UX-15). `GP_PI_BIN` 은 playwright 전역 준비(`e2e/global-setup.ts`)가 가짜 `cli.js`(`writeFakePiCli`)로 두고
 * 모든 spec 이 `...process.env` 로 물려받는다. 다른 표·지연이 필요한 spec 은 `env.GP_PI_BIN` 으로 덮어쓴다.
 * 저장소는 임시 폴더의 진짜 git 저장소다(커밋 1개).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test'

export type ProjectFixture = {
  base: string
  data: string
  sessions: string
  workspaces: string
  orcaFixture: string
  missingOrca: string
  /** 진짜 git 저장소(이름이 곧 목록에 보이는 저장소 이름이다). */
  repoA: string
  repoB: string
  /** git 저장소가 아닌 폴더. */
  plain: string
}

export type SeedProject = {
  id: string
  name: string
  slug: string
  repos: string[]
  folderRepoId?: string | null
  deleting?: { startedAt: string; lastError: string | null } | null
  /** 작업 폴더 안에 둘 파일(앱이 만들지 않은 항목). */
  foreign?: string[]
}

export type SeedGroup = {
  id: string
  name: string
  projectId: string | null
  worktreeIds?: string[]
  note?: string
  /** 역할 세션 기록(질의자 등)을 그대로 심는다. 없으면 빈 객체다. */
  sessionRoles?: Record<string, 'planner' | 'architect' | 'implementer' | 'senior' | 'reviewer' | 'knowledge' | 'querier'>
  sessionNames?: Record<string, string>
  sessionTerminals?: Record<string, string>
}

export type SeedOptions = {
  projects: (fx: ProjectFixture) => SeedProject[]
  groups: (fx: ProjectFixture) => SeedGroup[]
  /** Orca 픽스처에 더할 프로젝트·워크트리. 기본은 repoA·repoB 와 워크트리 둘이다. */
  orca?: (fx: ProjectFixture) => { projects: unknown[]; worktrees: unknown[] }
  lastProjectId?: string | null
  lastGroupId?: string | null
  view?: 'chat' | 'board'
}

const AT = '2026-12-06T10:00:00.000Z'

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { cwd, stdio: 'ignore' })
}

function makeRepo(path: string): void {
  mkdirSync(path, { recursive: true })
  git(path, 'init', '-q', '-b', 'main')
  git(path, 'commit', '-q', '--allow-empty', '-m', 'init')
}

export function defaultOrca(fx: ProjectFixture): { projects: unknown[]; worktrees: unknown[] } {
  return {
    projects: [
      { id: 'oA', displayName: 'repo-a', path: fx.repoA, repoIds: ['rA'] },
      { id: 'oB', displayName: 'repo-b', path: fx.repoB, repoIds: ['rB'] },
    ],
    worktrees: [
      { id: 'wtA1', displayName: 'login', branch: 'feat/login', path: join(fx.base, 'wt', 'login'), repoId: 'rA', parentWorktreeId: null },
      { id: 'wtB1', displayName: 'pay', branch: 'feat/pay', path: join(fx.base, 'wt', 'pay'), repoId: 'rB', parentWorktreeId: null },
    ],
  }
}

export function makeProjectFixture(options: SeedOptions): ProjectFixture {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-project-'))
  const fx: ProjectFixture = {
    base,
    data: join(base, 'data'),
    sessions: join(base, 'sessions'),
    workspaces: join(base, 'data', 'projects'),
    orcaFixture: join(base, 'data', 'orca.json'),
    missingOrca: join(base, 'no-such-orca.exe'),
    repoA: join(base, 'repos', 'repo-a'),
    repoB: join(base, 'repos', 'repo-b'),
    plain: join(base, 'repos', 'plain'),
  }
  mkdirSync(fx.data, { recursive: true })
  mkdirSync(fx.sessions, { recursive: true })
  mkdirSync(fx.workspaces, { recursive: true })
  mkdirSync(fx.plain, { recursive: true })
  // e2e 씨앗은 이미 새 레이아웃이므로 앱 시작 정리(layout-v2)가 지우지 않게 마커를 둔다.
  writeFileSync(join(fx.data, 'layout-v2'), 'e2e\n')
  makeRepo(fx.repoA)
  makeRepo(fx.repoB)

  const projects = options.projects(fx).map((seed) => {
    const folder = join(fx.workspaces, seed.slug)
    mkdirSync(join(folder, 'root'), { recursive: true })
    for (const name of seed.foreign ?? []) writeFileSync(join(folder, name), 'user file')
    return {
      id: seed.id,
      name: seed.name,
      slug: seed.slug,
      folder,
      folderRepoId: seed.folderRepoId ?? null,
      repos: seed.repos.map((path) => ({ path, orcaRepoId: null })),
      botSessionId: null,
      botTerminalId: null,
      deleting: seed.deleting ?? null,
      createdAt: AT,
    }
  })
  const groups = options.groups(fx).map((seed) => {
    const owner = projects.find((project) => project.id === seed.projectId)
    const hubCwd = join(owner?.folder ?? join(fx.base, 'loose'), `group_${seed.id}`)
    mkdirSync(hubCwd, { recursive: true })
    const worktreeIds = seed.worktreeIds ?? []
    return {
      id: seed.id,
      name: seed.name,
      note: seed.note ?? '',
      hubSessionId: null,
      parentRepo: seed.projectId === null ? fx.repoA : '',
      createdAt: AT,
      worktreeIds,
      worktreePaths: Object.fromEntries(worktreeIds.map((id) => [id, join(fx.base, 'wt', id)])),
      worktreeTerminals: {},
      hubTerminalId: null,
      hubCwd,
      preset: 'manual',
      firstPrompt: '',
      worktreeNames: {},
      sessionNames: seed.sessionNames ?? {},
      projectId: seed.projectId,
      sessionRoles: seed.sessionRoles ?? {},
      sessionTerminals: seed.sessionTerminals ?? {},
      hubRepoId: null,
    }
  })
  writeFileSync(join(fx.data, 'projects.json'), JSON.stringify({ version: 1, projects }))
  writeFileSync(join(fx.data, 'groups.json'), JSON.stringify({ version: 1, groups }))
  writeFileSync(
    join(fx.data, 'app-settings.json'),
    JSON.stringify({
      lastGroupId: options.lastGroupId ?? null,
      lastProjectId: options.lastProjectId ?? null,
      view: options.view ?? 'chat',
      listFilter: 'all',
      inspectorTab: 'goal',
      inspectorHeight: 260,
    }),
  )
  const orca = (options.orca ?? defaultOrca)(fx)
  writeFileSync(fx.orcaFixture, JSON.stringify({ reachable: true, projects: orca.projects, worktrees: orca.worktrees }))
  return fx
}

/** `writeProjectGroups` 가 만드는 프로젝트의 id. */
export const E2E_PROJECT_ID = 'p_e2e'

/**
 * 프로젝트 하나(`projects.json`)와 그 프로젝트에 속한 그룹들(`groups.json`)을 `data` 에 쓴다.
 * 앱은 시작할 때 `projectId` 가 없는 그룹을 지운다(SPEC-bots `시작 시 자동 삭제`). 그래서 그룹 레코드를 직접 쓰는 스펙은
 * 이 도우미로 시드한다. `groups` 는 스펙이 쓰던 레코드 그대로 두고, `projectId` 가 없는 것에만 이 프로젝트의 id 를 더한다.
 * 프로젝트 폴더(`data` 옆 `project-ws/e2e`)는 만든다. 프로젝트 봇 시작이 사용자의 Orca 에 닿지 않게
 * playwright 전역 준비(`e2e/global-setup.ts`)가 `GP_ORCA_BIN` 을 없는 파일로 둔다.
 */
export function writeProjectGroups(data: string, groups: readonly object[]): void {
  const folder = join(data, 'projects', 'e2e')
  mkdirSync(join(folder, 'root'), { recursive: true })
  mkdirSync(data, { recursive: true })
  writeFileSync(join(data, 'layout-v2'), 'e2e\n')
  const project = {
    id: E2E_PROJECT_ID,
    name: 'E2E',
    slug: 'e2e',
    folder,
    folderRepoId: null,
    repos: [],
    botSessionId: null,
    botTerminalId: null,
    deleting: null,
    createdAt: AT,
  }
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ version: 1, projects: [project] }))
  const owned = groups.map((group) => {
    const id = typeof (group as { id?: unknown }).id === 'string' ? (group as { id: string }).id : 'g'
    const hubCwd = join(folder, `group_${id}`)
    mkdirSync(hubCwd, { recursive: true })
    return { projectId: E2E_PROJECT_ID, ...group, hubCwd }
  })
  writeFileSync(join(data, 'groups.json'), JSON.stringify({ version: 1, groups: owned }))
}

/** 가짜 pi 가 내는 `pi --list-models` 표(머리글 + 모델 1줄). */
export const FAKE_PI_TABLE = [
  'provider      model                          context  max-out  thinking  images',
  'anthropic     claude-haiku-5-5               1M       128K     yes       yes',
].join('\n')

/**
 * `pi --list-models` 를 흉내 내는 가짜 `cli.js` 를 `file` 에 쓴다(앱이 `GP_PI_BIN` 으로 가리킨다).
 * `signalFile` 을 주면 그 파일이 생길 때까지(50ms 주기, 상한 30초) 기다렸다가 표를 낸다 — 테스트가 읽는 중 상태를 본 뒤 신호 파일을 만든다.
 * 상한이 지나면 실패로 끝나(종료 코드 3) 대화상자가 실패를 보이므로 테스트가 멈춰 있지 않는다.
 * `logFile` 을 주면 `--list-models` 로 불릴 때마다 한 줄을 덧붙인다(앱이 몇 번 읽었는지 세는 테스트용).
 */
export function writeFakePiCli(file: string, options: { table?: string; signalFile?: string; logFile?: string } = {}): string {
  const body = [
    `const fs = require('node:fs')`,
    `if (process.argv[2] !== '--list-models') process.exit(2)`,
    `const log = ${JSON.stringify(options.logFile ?? null)}`,
    `if (log !== null) fs.appendFileSync(log, 'list-models\\n')`,
    `const out = ${JSON.stringify(`${options.table ?? FAKE_PI_TABLE}\n`)}`,
    `const signal = ${JSON.stringify(options.signalFile ?? null)}`,
    `const started = Date.now()`,
    `;(function wait() {`,
    `  if (signal === null || fs.existsSync(signal)) return void process.stdout.write(out)`,
    `  if (Date.now() - started > 30000) { process.stderr.write('fake pi: signal file did not appear\\n'); process.exit(3) }`,
    `  setTimeout(wait, 50)`,
    `})()`,
    '',
  ].join('\n')
  writeFileSync(file, body)
  return file
}

export type LaunchOptions = {
  /** 없는 Orca CLI 대신 가짜 Orca CLI(e2e/fake-orca.cjs)를 쓴다. 호출 기록은 `readFakeOrcaCalls`. */
  fakeOrca?: boolean
  /** 앱 프로세스에 더할 환경 변수(가짜 Orca 의 삭제 실패 주입 같은 것). */
  env?: Record<string, string>
}

export async function launchProjectApp(fx: ProjectFixture, options: LaunchOptions = {}): Promise<{ app: ElectronApplication; page: Page }> {
  const fakeCwd = options.fakeOrca === true ? installFakeOrca(fx) : undefined
  const app = await electron.launch({
    // 가짜 Orca 는 앱의 cwd 에 스텁을 둔다. 앱 경로는 cwd 와 상관없이 절대 경로로 준다(`app.getAppPath()`).
    args: [fakeCwd === undefined ? '.' : process.cwd()],
    ...(fakeCwd === undefined ? {} : { cwd: fakeCwd }),
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: fx.data,
      PI_SESSIONS_DIR: fx.sessions,
      GP_ORCA_FIXTURE: fx.orcaFixture,
      GP_ORCA_BIN: fakeCwd === undefined ? fx.missingOrca : process.execPath,
      GP_FAKE_ORCA_LOG: fakeOrcaLog(fx),
      NODE_ENV: 'production',
      ...options.env,
    },
  })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1240, height: 860 })
  return { app, page }
}

export async function withProjectApp(
  options: SeedOptions,
  run: (page: Page, fx: ProjectFixture) => Promise<void>,
  launch: LaunchOptions = {},
): Promise<void> {
  const fx = makeProjectFixture(options)
  const { app, page } = await launchProjectApp(fx, launch)
  try {
    await run(page, fx)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
}

/**
 * 프로젝트도 그룹도 없는 빈 데이터로 띄운 앱(UX-13)이 첫 화면(대화 화면의 `전체`)을 정할 때까지 기다린다.
 * 처음 그려질 때는 저장된 화면(기본 보드)이고, 상태가 도착한 뒤에야 시작 규칙이 대화로 옮긴다.
 * 그 전에 탭을 누르면 규칙이 나중에 화면을 대화로 되돌려 버리므로 먼저 이 신호를 기다린다.
 */
export async function waitForFirstRunStart(page: Page): Promise<void> {
  await expect(page.getByRole('tab', { name: '대화' })).toHaveAttribute('aria-selected', 'true')
}

/** 빈 데이터로 띄운 앱에서 보드 화면을 연다: 첫 화면(대화 화면의 `전체`)을 기다린 뒤 `보드` 탭을 누른다. */
export async function openBoardAfterFirstRun(page: Page): Promise<void> {
  await waitForFirstRunStart(page)
  const board = page.getByRole('tab', { name: '보드' })
  await board.click()
  await expect(board).toHaveAttribute('aria-selected', 'true')
}

/** 디스크에 저장된 프로젝트 목록(앱이 쓰는 `projects.json`). */
export type StoredProject = {
  id: string
  name: string
  slug: string
  folder: string
  folderRepoId: string | null
  repos: { path: string; orcaRepoId: string | null }[]
  botSessionId: string | null
  botTerminalId: string | null
}

export function readProjects(fx: ProjectFixture): StoredProject[] {
  const parsed = JSON.parse(readFileSync(join(fx.data, 'projects.json'), 'utf8')) as { projects: never[] }
  return parsed.projects
}

export function readGroups(fx: ProjectFixture): { id: string; name: string; note: string; projectId: string | null; hubCwd: string; worktreeIds: string[] }[] {
  const parsed = JSON.parse(readFileSync(join(fx.data, 'groups.json'), 'utf8')) as { groups: never[] }
  return parsed.groups
}

/** 가짜 Orca 가 흉내 내는 `orca <그룹> …` 의 그룹 이름. 그룹마다 `<그룹>.js` 스텁이 cwd 에 생긴다. */
const FAKE_ORCA_GROUPS = ['repo', 'terminal', 'worktree', 'project', 'orchestration', 'agent']

/**
 * 가짜 Orca CLI 를 깐다: `GP_ORCA_BIN`(node 실행 파일)이 `node repo add --path … --json` 으로 불리면 node 는 cwd 의
 * `repo.js` 를 실행한다. 스텁 폴더를 만들어 돌려주고(앱의 cwd 가 된다), 스텁은 e2e/fake-orca.cjs 를 읽는다.
 * (`NODE_OPTIONS` 로 끼워 넣는 길은 Electron 이 환경 변수를 지워서 막혀 있다. 실측.)
 * 호출 기록은 `<base>/fake-orca.log`(한 줄에 인자 배열 하나)다.
 */
export function installFakeOrca(fx: { base: string }): string {
  const dir = join(fx.base, 'fake-orca-cwd')
  mkdirSync(dir, { recursive: true })
  const script = join(process.cwd(), 'e2e', 'fake-orca.cjs').replaceAll('\\', '/')
  for (const group of FAKE_ORCA_GROUPS) writeFileSync(join(dir, `${group}.js`), `require(${JSON.stringify(script)})\n`)
  return dir
}

export function fakeOrcaLog(fx: { base: string }): string {
  return join(fx.base, 'fake-orca.log')
}

/** 가짜 Orca 가 받은 호출들(인자 배열). */
export function readFakeOrcaCalls(fx: { base: string }): string[][] {
  const log = fakeOrcaLog(fx)
  if (!existsSync(log)) return []
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as string[])
}

export function exists(path: string): boolean {
  return existsSync(path)
}
