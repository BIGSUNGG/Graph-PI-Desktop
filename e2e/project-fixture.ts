/**
 * 프로젝트·그룹 화면 e2e 공용 시드(단위 18). 스펙이 아니라 도우미 모듈이다.
 *
 * Orca·pi 를 부르지 않는다: 데이터·작업 폴더·세션 폴더·Orca 스냅샷은 격리 폴더와 픽스처
 * (`GRAPH_PI_DATA_DIR`·`GRAPH_PI_WORKSPACES_DIR`·`PI_SESSIONS_DIR`·`GP_ORCA_FIXTURE`)를 쓰고,
 * `GP_ORCA_BIN` 은 없는 파일을 가리켜 Orca 호출이 결정적으로 실패하게 한다(사용자의 Orca 를 건드리지 않는다).
 * 저장소는 임시 폴더의 진짜 git 저장소다(커밋 1개).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'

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
}

export type SeedOptions = {
  projects: (fx: ProjectFixture) => SeedProject[]
  groups: (fx: ProjectFixture) => SeedGroup[]
  /** Orca 픽스처에 더할 프로젝트·워크트리. 기본은 repoA·repoB 와 워크트리 둘이다. */
  orca?: (fx: ProjectFixture) => { projects: unknown[]; worktrees: unknown[] }
  lastProjectId?: string | null
  lastGroupId?: string | null
  view?: 'bots' | 'board'
}

const AT = '2026-12-06T10:00:00.000Z'

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { cwd, stdio: 'ignore' })
}

function makeRepo(path: string): void {
  mkdirSync(path, { recursive: true })
  git(path, 'init', '-q')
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
    workspaces: join(base, 'ws'),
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
  makeRepo(fx.repoA)
  makeRepo(fx.repoB)

  const projects = options.projects(fx).map((seed) => {
    const folder = join(fx.workspaces, seed.slug)
    mkdirSync(folder, { recursive: true })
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
    const hubCwd = join(owner?.folder ?? join(fx.base, 'loose'), seed.name)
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
      sessionNames: {},
      projectId: seed.projectId,
      sessionRoles: {},
      sessionTerminals: {},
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
      view: options.view ?? 'bots',
      listFilter: 'all',
      inspectorTab: 'goal',
      inspectorHeight: 260,
    }),
  )
  const orca = (options.orca ?? defaultOrca)(fx)
  writeFileSync(fx.orcaFixture, JSON.stringify({ reachable: true, projects: orca.projects, worktrees: orca.worktrees, orchestration: null }))
  return fx
}

export async function launchProjectApp(fx: ProjectFixture): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: fx.data,
      GRAPH_PI_WORKSPACES_DIR: fx.workspaces,
      PI_SESSIONS_DIR: fx.sessions,
      GP_ORCA_FIXTURE: fx.orcaFixture,
      GP_ORCA_BIN: fx.missingOrca,
      NODE_ENV: 'production',
    },
  })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1240, height: 860 })
  return { app, page }
}

export async function withProjectApp(options: SeedOptions, run: (page: Page, fx: ProjectFixture) => Promise<void>): Promise<void> {
  const fx = makeProjectFixture(options)
  const { app, page } = await launchProjectApp(fx)
  try {
    await run(page, fx)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true })
  }
}

/** 디스크에 저장된 프로젝트 목록(앱이 쓰는 `projects.json`). */
export function readProjects(fx: ProjectFixture): { id: string; name: string; slug: string; folder: string; repos: { path: string }[] }[] {
  const parsed = JSON.parse(readFileSync(join(fx.data, 'projects.json'), 'utf8')) as { projects: never[] }
  return parsed.projects
}

export function readGroups(fx: ProjectFixture): { id: string; name: string; projectId: string | null; hubCwd: string }[] {
  const parsed = JSON.parse(readFileSync(join(fx.data, 'groups.json'), 'utf8')) as { groups: never[] }
  return parsed.groups
}

export function exists(path: string): boolean {
  return existsSync(path)
}
