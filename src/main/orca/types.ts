/**
 * Orca CLI 응답 원형과 정규화. 외부 JSON 은 `unknown` 으로 받고, 모르는 값은 빈 배열·기본값으로 접으며 throw 하지 않는다.
 * 근거: `docs/90-reference/orca-cli-and-pi-sessions.md` §이 프로젝트가 쓰는 명령(실측 필드).
 */
import type { OrcaProject, OrcaTerminalState, OrcaWorktree } from '../../shared/contract/orca.ts'
import type { OrcaRunResult } from './cli.ts'

/** `orca project list` result 원형. 실측 필드(2026-12-07, Orca 1.4.291)는 `id`, `displayName`, `kind`, `sourceRepoIds`, `createdAt`, `updatedAt`, `badgeColor`(80개 모두). 일부 항목(11개)에만 `repoIcon`, `providerIdentity`, `gitRemoteIdentity`. */
export type OrcaProjectListRaw = { projects?: unknown }

/** `orca worktree list` result 원형. 실측 필드는 `id`, `branch`, `baseRef`, `repoId`, `path`. */
export type OrcaWorktreeListRaw = { worktrees?: unknown }

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 후보 키를 순서대로 보고 처음 나온 비어 있지 않은 문자열(또는 유한 숫자)을 쓴다. */
export function pickString(rec: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = rec[key]
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed !== '') return trimmed
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value)
    }
  }
  return null
}

/** result 가 배열 자체이거나 `{ <key>: [...] }` 인 두 봉투를 모두 받는다. */
export function pickArray(raw: unknown, key: string): unknown[] {
  if (Array.isArray(raw)) return raw
  if (isRecord(raw)) {
    const value = raw[key]
    if (Array.isArray(value)) return value
  }
  return []
}

/** `orca terminal create` result 의 터미널 핸들. 실측 모양은 `{ terminal: { handle, … } }`. */
export function pickTerminalHandle(raw: unknown): string | null {
  const rec: Record<string, unknown> = isRecord(raw) ? raw : {}
  const nested: Record<string, unknown> = isRecord(rec['terminal']) ? rec['terminal'] : {}
  // 실측 키(`terminal.handle`) 하나만 읽는다. 응답 모양이 바뀌면 조용히 통과하지 않고 실패로 드러나야 한다(검토 04a L3).
  return pickString(nested, ['handle'])
}

/** `orca repo add` result 의 저장소 id. 실측 모양은 `{ repo: { id, path, kind, … } }`. */
export function pickRepoId(raw: unknown): string | null {
  const rec: Record<string, unknown> = isRecord(raw) ? raw : {}
  const repo: Record<string, unknown> = isRecord(rec['repo']) ? rec['repo'] : {}
  return pickString(repo, ['id'])
}

/** `branch` 는 `refs/heads/` 접두를 뗀 짧은 이름으로 맞춘다(계약 주석). */
export function shortBranch(raw: string | null): string {
  if (raw === null) return ''
  const prefix = 'refs/heads/'
  return raw.startsWith(prefix) ? raw.slice(prefix.length) : raw
}

function nameFromPath(path: string): string {
  const parts = path.split(/[\\/]/).filter((part) => part !== '')
  return parts[parts.length - 1] ?? ''
}

function pickProject(raw: unknown): OrcaProject | null {
  if (!isRecord(raw)) return null
  const id = pickString(raw, ['id', 'projectId', 'repoId'])
  if (id === null) return null
  const path = pickString(raw, ['path', 'repoPath', 'root']) ?? ''
  // CLI 는 `displayName` 을 준다(2026-12-07 실측). 없을 때를 대비해 표시명은 displayName → name → 경로 마지막 조각 순으로 접는다.
  const displayName = pickString(raw, ['displayName', 'name', 'title']) ?? nameFromPath(path)
  // 워크트리 생성의 `--repo` 는 project.id 가 아니라 sourceRepoIds 의 repo id 를 받는다(실측).
  const repoIds = Array.isArray(raw['sourceRepoIds'])
    ? raw['sourceRepoIds'].filter((value): value is string => typeof value === 'string')
    : undefined
  return { id, displayName, path, repoIds }
}

/** `repo list` 에서 Orca 가 숨긴 저장소 id 를 모은다. `hiddenAt` 이 없거나 null·0 이면 보이는 저장소다. 모르는 모양은 빈 집합이다. */
export function pickHiddenRepoIds(raw: unknown): Set<string> {
  const hidden = new Set<string>()
  for (const item of pickArray(raw, 'repos')) {
    if (!isRecord(item)) continue
    const id = pickString(item, ['id'])
    const hiddenAt = item['hiddenAt']
    if (id !== null && hiddenAt !== undefined && hiddenAt !== null && hiddenAt !== 0) hidden.add(id)
  }
  return hidden
}

/** 프로젝트마다 `repoIds` 중 숨긴 저장소를 `hiddenRepoIds` 로 붙인다. 숨긴 것이 없으면 필드를 붙이지 않는다. */
export function withHiddenRepoIds(projects: readonly OrcaProject[], hidden: ReadonlySet<string>): OrcaProject[] {
  return projects.map((project) => {
    const hiddenRepoIds = (project.repoIds ?? []).filter((id) => hidden.has(id))
    return hiddenRepoIds.length === 0 ? project : { ...project, hiddenRepoIds }
  })
}

/** 마지막으로 `repo list` 를 읽는 데 성공했을 때의 숨긴 저장소 집합. 한 번도 읽지 못했으면 null. */
export type HiddenRepoMemory = { last: ReadonlySet<string> | null }

/**
 * `project list` 결과와 `repo list` 결과를 합쳐 숨긴 저장소 표시가 붙은 프로젝트 목록을 만든다(UX-14).
 * `repo list` 가 `repos` 배열이 있는 성공 응답이면 `project list` 결과와 상관없이 `memory` 를 갱신한다.
 * 실패했거나 `repos` 배열이 없는 응답이면 `memory` 의 직전 집합을 쓰고, 한 번도 성공하지 못했으면 숨김 표시 없이 돌려준다.
 * `project list` 가 실패하면 그 실패를 돌려준다.
 */
export function combineProjectsWithHidden(
  projectsRes: OrcaRunResult<unknown>,
  reposRes: OrcaRunResult<unknown>,
  memory: HiddenRepoMemory
): OrcaRunResult<OrcaProject[]> {
  // 모양이 다른 성공 응답은 빈 집합으로 읽히므로 기억을 지우지 않게 `repos` 배열이 있을 때만 갱신한다(`pickArray` 와 같은 모양 규칙).
  if (reposRes.ok && (Array.isArray(reposRes.result) || (isRecord(reposRes.result) && Array.isArray(reposRes.result['repos'])))) {
    memory.last = pickHiddenRepoIds(reposRes.result)
  }
  if (!projectsRes.ok) return projectsRes
  const projects = pickProjects(projectsRes.result)
  return { ok: true, result: memory.last === null ? projects : withHiddenRepoIds(projects, memory.last) }
}

/** 워크트리 생성의 `--repo` 로 쓸 저장소 id: 숨기지 않은 첫 저장소. 모두 숨겼거나 모르면 첫 저장소다(이전 동작). */
export function firstVisibleRepoId(project: Pick<OrcaProject, 'repoIds' | 'hiddenRepoIds'>): string | undefined {
  const ids = project.repoIds ?? []
  return ids.find((id) => project.hiddenRepoIds?.includes(id) !== true) ?? ids[0]
}

export function pickProjects(raw: unknown): OrcaProject[] {
  const out: OrcaProject[] = []
  for (const item of pickArray(raw, 'projects')) {
    const project = pickProject(item)
    if (project !== null) out.push(project)
  }
  return out
}

export function pickWorktree(raw: unknown): OrcaWorktree | null {
  if (!isRecord(raw)) return null
  const id = pickString(raw, ['id', 'worktreeId'])
  if (id === null) return null
  const path = pickString(raw, ['path', 'worktreePath', 'root']) ?? ''
  const branch = shortBranch(pickString(raw, ['branch', 'branchName', 'ref']))
  const displayName = pickString(raw, ['displayName', 'name', 'title']) ?? nameFromPath(path)
  const repoId = pickString(raw, ['repoId', 'projectId', 'repo']) ?? ''
  // 부모 관계 필드는 실측되지 않아 있으면 쓰고 없으면 null 로 둔다.
  const parentWorktreeId = pickString(raw, ['parentWorktreeId', 'parentId', 'parent'])
  const projectId = pickString(raw, ['projectId', 'project'])
  const isMainWorktree = raw['isMainWorktree'] === true
  return { id, displayName, branch, path, repoId, parentWorktreeId, projectId: projectId ?? undefined, isMainWorktree }
}

export function pickWorktrees(raw: unknown): OrcaWorktree[] {
  const out: OrcaWorktree[] = []
  for (const item of pickArray(raw, 'worktrees')) {
    const worktree = pickWorktree(item)
    if (worktree !== null) out.push(worktree)
  }
  return out
}

export function pickTerminalState(raw: string | null): OrcaTerminalState {
  switch (raw) {
    case 'running':
    case 'busy':
    case 'working':
      return 'running'
    case 'tui-idle':
    case 'idle':
    case 'waiting':
      return 'tui-idle'
    case 'exited':
    case 'done':
    case 'closed':
    case 'dead':
      return 'exited'
    default:
      // 상태 문자열이 바뀌어도 화면이 죽지 않도록 살아 있는 쪽으로 접는다.
      return 'running'
  }
}
