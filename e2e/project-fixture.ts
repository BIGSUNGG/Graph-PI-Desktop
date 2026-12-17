/**
 * 프로젝트·그룹 화면 e2e 공용 시드(단위 18). 스펙이 아니라 도우미 모듈이다.
 *
 * pi 를 부르지 않는다: 데이터·작업 폴더·세션 폴더는 격리 폴더(`GRAPH_PI_DATA_DIR`·`PI_SESSIONS_DIR`)를 쓰고,
 * 앱이 시작할 때 모델 목록을 미리 읽는다(UX-15). `GP_PI_BIN` 은 playwright 전역 준비(`e2e/global-setup.ts`)가 가짜 `cli.js`(`writeFakePiCli`)로 두고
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
  /** 작업 트리 alias → 표시 이름. 앱은 허브가 정한 이름을 이 맵에서 읽는다. */
  worktreeNames?: Record<string, string>
  /** 허브 세션. 생략하면 기존처럼 null 이다. */
  hubSessionId?: string | null
  hubTerminalId?: string | null
}

export type SeedOptions = {
  projects: (fx: ProjectFixture) => SeedProject[]
  groups: (fx: ProjectFixture) => SeedGroup[]
  lastProjectId?: string | null
  lastGroupId?: string | null
  view?: 'chat' | 'board'
}

const AT = '2026-12-06T10:00:00.000Z'

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { cwd, stdio: 'ignore' })
}

/** 앱의 `worktreeIdOf` 와 같은 규칙(슬래시 경로, 드라이브 소문자). */
export function worktreeIdOfPath(path: string): string {
  return path.split(String.fromCharCode(92)).join('/').replace(/^[A-Z]:/, (letter) => letter.toLowerCase())
}

/** `makeProjectFixture` 가 만든 워크트리의 실제 행 id. */
export function fixtureWorktreeId(fx: ProjectFixture, alias: string): string {
  return worktreeIdOfPath(join(fx.base, 'wt', alias))
}

function makeRepo(path: string): void {
  mkdirSync(path, { recursive: true })
  git(path, 'init', '-q', '-b', 'main')
  git(path, 'commit', '-q', '--allow-empty', '-m', 'init')
}

/** 임시 워크트리 밖 픽스처용 실제 git 저장소(커밋 1개). */
export function initGitRepo(path: string): void {
  makeRepo(path)
}

/** 실제 연결 워크트리를 저장소에 더한다. */
export function linkWorktree(repo: string, path: string, branch: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  git(repo, 'worktree', 'add', '-q', '-b', branch, path)
}

/** `writeProjectGroups` 가 만든 프로젝트의 저장소 목록을 채운다(워크트리 조회의 출처). */
export function setProjectRepos(data: string, paths: readonly string[]): void {
  const file = join(data, 'projects.json')
  const store = JSON.parse(readFileSync(file, 'utf8')) as { projects: { id: string; repos: { path: string }[] }[] }
  for (const project of store.projects) if (project.id === E2E_PROJECT_ID) project.repos = paths.map((path) => ({ path }))
  writeFileSync(file, JSON.stringify(store))
}

export function makeProjectFixture(options: SeedOptions): ProjectFixture {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-project-'))
  const fx: ProjectFixture = {
    base,
    data: join(base, 'data'),
    sessions: join(base, 'sessions'),
    workspaces: join(base, 'data', 'projects'),
    repoA: join(base, 'repos', 'repo-a'),
    repoB: join(base, 'repos', 'repo-b'),
    plain: join(base, 'repos', 'plain'),
  }
  mkdirSync(fx.data, { recursive: true })
  // 로그인된 provider 가 있어야 no-login 배너가 뜨지 않는다.
  mkdirSync(join(fx.data, 'pi'), { recursive: true })
  writeFileSync(join(fx.data, 'pi', 'auth.json'), JSON.stringify({ anthropic: { type: 'api_key', key: 'test-key' } }))
  mkdirSync(fx.sessions, { recursive: true })
  mkdirSync(fx.workspaces, { recursive: true })
  mkdirSync(fx.plain, { recursive: true })
  // e2e 씨앗은 이미 새 레이아웃이므로 앱 시작 정리(layout-v3)가 지우지 않게 마커를 둔다.
  writeFileSync(join(fx.data, 'layout-v3'), 'e2e\n')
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
      repos: seed.repos.map((path) => ({ path })),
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
    const worktreeAliases = seed.worktreeIds ?? []
    const paths = worktreeAliases.map((alias) => join(fx.base, 'wt', alias))
    const gitPaths = paths.map((path) => path.replaceAll('\\', '/'))
    for (const [index, path] of paths.entries()) {
      const alias = worktreeAliases[index]
      mkdirSync(join(fx.base, 'wt'), { recursive: true })
      git(fx.repoA, 'worktree', 'add', '-q', '-b', `wt-${seed.id}-${alias}`, path)
    }
    const worktreeIds = paths.map(worktreeIdOfPath)
    const worktreeNames = Object.fromEntries(
      worktreeAliases.flatMap((alias, index) => {
        const name = seed.worktreeNames?.[alias]
        return name === undefined ? [] : [[worktreeIds[index], name]]
      }),
    )
    return {
      id: seed.id,
      name: seed.name,
      note: seed.note ?? '',
      hubSessionId: seed.hubSessionId ?? null,
      parentRepo: seed.projectId === null ? fx.repoA : '',
      createdAt: AT,
      worktreeIds,
      worktreePaths: Object.fromEntries(worktreeIds.map((id, index) => [id, gitPaths[index]])),
      worktreeTerminals: {},
      hubTerminalId: seed.hubTerminalId ?? null,
      hubCwd,
      preset: 'manual',
      firstPrompt: '',
      worktreeNames,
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
  return fx
}

/** `writeProjectGroups` 가 만드는 프로젝트의 id. */
export const E2E_PROJECT_ID = 'p_e2e'

/**
 * 프로젝트 하나(`projects.json`)와 그 프로젝트에 속한 그룹들(`groups.json`)을 `data` 에 쓴다.
 * 앱은 시작할 때 `projectId` 가 없는 그룹을 지운다(SPEC-bots `시작 시 자동 삭제`). 그래서 그룹 레코드를 직접 쓰는 스펙은
 * 이 도우미로 시드한다. `groups` 는 스펙이 쓰던 레코드 그대로 두고, `projectId` 가 없는 것에만 이 프로젝트의 id 를 더한다.
 * 프로젝트 폴더(`data` 옆 `project-ws/e2e`)는 만든다.
 */
export function writeProjectGroups(data: string, groups: readonly object[]): void {
  const folder = join(data, 'projects', 'e2e')
  mkdirSync(join(folder, 'root'), { recursive: true })
  mkdirSync(data, { recursive: true })
  writeFileSync(join(data, 'layout-v3'), 'e2e\n')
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
  /** 앱 프로세스에 더할 환경 변수. */
  env?: Record<string, string>
  /** 기본은 보드 화면까지 이동한다. 시작 화면 자체를 보는 스펙은 'chat' 을 준다. */
  startView?: 'chat' | 'board'
}

export async function launchProjectApp(fx: ProjectFixture, options: LaunchOptions = {}): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: fx.data,
      PI_SESSIONS_DIR: fx.sessions,
      GP_FAKE_PI_LOG: join(fx.base, 'fake-pi.log'),
      NODE_ENV: 'production',
      ...options.env,
    },
  })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1240, height: 860 })
  if (options.startView !== 'chat') {
    // 앱은 대화로 시작한다. 기능별 스펙은 보드에서 출발하므로 여기서 탭을 한 번 누른다.
    await expect(page.locator('#view-chat')).toBeVisible({ timeout: 15_000 })
    if ((await page.locator('#view-board').count()) === 0) {
      await page.getByRole('tab', { name: '보드' }).click()
    }
    await expect(page.locator('#view-board')).toBeVisible({ timeout: 15_000 })
  }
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
 * 앱이 첫 화면(기본 대화)을 그릴 때까지 기다린다.
 */
export async function waitForFirstRunStart(page: Page): Promise<void> {
  await expect(page.locator('#view-chat')).toBeVisible()
}

/** 첫 화면(대화)을 기다린 뒤 `보드` 탭을 누른다. */
export async function openBoardAfterFirstRun(page: Page): Promise<void> {
  await waitForFirstRunStart(page)
  const board = page.getByRole('tab', { name: '보드' })
  await board.click()
  await expect(board).toHaveAttribute('aria-selected', 'true')
}

/** 대화 화면을 연다. 보드에 있으면 `보드` 탭을 눌러 전환한다. */
export async function showChat(page: Page): Promise<void> {
  if ((await page.locator('#view-chat').count()) === 0) {
    await page.locator('#view-tab-board').click()
  }
  await expect(page.locator('#view-chat')).toBeVisible()
}

/** 보드 화면을 연다. 대화에 있으면 `보드` 탭을 눌러 전환한다. */
export async function showBoard(page: Page): Promise<void> {
  if ((await page.locator('#view-board').count()) === 0) {
    await page.locator('#view-tab-board').click()
  }
  await expect(page.locator('#view-board')).toBeVisible()
}

/** 디스크에 저장된 프로젝트 목록(앱이 쓰는 `projects.json`). */
export type StoredProject = {
  id: string
  name: string
  slug: string
  folder: string
  folderRepoId: string | null
  repos: { path: string }[]
  botSessionId: string | null
  botTerminalId: string | null
}

export function readProjects(fx: ProjectFixture): StoredProject[] {
  const parsed = JSON.parse(readFileSync(join(fx.data, 'projects.json'), 'utf8')) as { projects: never[] }
  return parsed.projects
}

export function readGroups(fx: ProjectFixture): { id: string; name: string; note: string; projectId: string | null; hubCwd: string; hubSessionId: string | null; worktreeIds: string[] }[] {
  const parsed = JSON.parse(readFileSync(join(fx.data, 'groups.json'), 'utf8')) as { groups: never[] }
  return parsed.groups
}

export type FakePiCall = { argv: string[]; cwd: string }

/** 가짜 터미널 pi 가 기록한 실행 인자들. */
export function readFakePiCalls(fx: ProjectFixture): FakePiCall[] {
  const log = join(fx.base, 'fake-pi.log')
  if (!existsSync(log)) return []
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as FakePiCall)
}

export function exists(path: string): boolean {
  return existsSync(path)
}
