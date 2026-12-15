/**
 * 워크트리 생성·삭제·조회. 문서에 실측된 플래그만 쓰고, 근거가 없는 부분은 `shortcut:` 으로 표시한다.
 * 근거: `docs/90-reference/orca-cli-and-pi-sessions.md` §이 프로젝트가 쓰는 명령(worktree create/rm/show).
 */
import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { OrcaWorktree } from '../../shared/contract/orca.ts'
import { orcaJson, type OrcaRunResult } from './cli.ts'
import { listProjectsWithHidden } from './projects.ts'
import { listWorktreeRows } from './worktree-list.ts'
import { firstVisibleRepoId, isRecord, pickWorktree, pickWorktrees } from './types.ts'

const runFile = promisify(execFile)
const GIT_TIMEOUT_MS = 15_000

export type CreateWorktreeInput = {
  /** Orca selector(id 또는 `path:…`)를 그대로 받는다. */
  repo: string
  name: string
  branch: string
  base: string
  parentWorktreeId?: string | null
  /** 있으면 명시 경로(`<groupFolder>/repository/<repoFolderName>`)에 git worktree 를 만든다. */
  groupFolder?: string
  groupRepoId?: string
  repoFolderName?: string
}

/** result 가 목록/단일/`{worktree:{…}}` 중 무엇이어도 첫 워크트리를 꺼낸다. */
function firstWorktree(raw: unknown): OrcaWorktree | null {
  const fromList = pickWorktrees(raw)[0]
  if (fromList !== undefined) return fromList
  if (isRecord(raw)) {
    const nested = raw['worktree']
    if (isRecord(nested)) return pickWorktree(nested)
  }
  return pickWorktree(raw)
}

/**
 * `--repo` 선택자는 repo id 를 받는다. 앱은 project id 를 들고 있으므로 먼저 옮긴다.
 * 순서: project list 의 sourceRepoIds 중 숨기지 않은 첫 저장소 → worktree list 의 repoId → 원본 값.
 */
async function resolveRepoSelector(selector: string): Promise<string> {
  const projects = await listProjectsWithHidden()
  if (projects.ok) {
    const hit = projects.result.find((project) => project.id === selector || project.displayName === selector)
    // 숨긴 저장소를 건너뛴다(UX-14): 숨긴 저장소와 보이는 저장소를 함께 가진 프로젝트도 보이는 쪽에 만든다.
    const repoId = hit === undefined ? undefined : firstVisibleRepoId(hit)
    if (repoId !== undefined && repoId !== '') return repoId
  }
  const trees = await listWorktreeRows()
  if (trees.ok) {
    const rows = pickWorktrees(trees.result)
    const byRepo = rows.find((row) => row.repoId === selector)
    if (byRepo !== undefined) return byRepo.repoId
    const byProject = rows.find(
      (row) => row.projectId === selector || row.projectId === `repo:${selector}`
    )
    if (byProject !== undefined) return byProject.repoId
  }
  return selector
}

async function resolveRepoPath(repoId: string): Promise<string> {
  const trees = await listWorktreeRows()
  if (trees.ok) {
    const rows = pickWorktrees(trees.result)
    const main = rows.find((row) => row.repoId === repoId && row.isMainWorktree === true && row.path !== '')
    if (main !== undefined) return main.path
  }
  const projects = await listProjectsWithHidden()
  if (projects.ok) {
    const hit = projects.result.find((project) => project.path !== '' && (project.id === repoId || project.repoIds?.includes(repoId) === true))
    if (hit !== undefined) return hit.path
  }
  return ''
}

async function git(args: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await runFile('git', args, { timeout: GIT_TIMEOUT_MS, windowsHide: true, encoding: 'utf8' })
    return { ok: true }
  } catch (error) {
    const stderr = isRecord(error) && typeof error['stderr'] === 'string' ? error['stderr'].trim() : ''
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, error: stderr !== '' ? stderr : message }
  }
}

const samePath = (a: string, b: string): boolean =>
  process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b)

async function removeGitWorktree(repoPath: string, worktreePath: string, branch: string): Promise<void> {
  await git(['-C', repoPath, 'worktree', 'remove', '--force', worktreePath])
  await git(['-C', repoPath, 'branch', '-D', branch])
}

/**
 * 그룹 폴더 아래 명시 경로에 워크트리를 만든다(결정: 모든 앱 데이터는 프로젝트 폴더 안).
 * git worktree add → Orca 저장소 외부 워크트리 표시 → worktree list 에서 경로로 찾기 → 부모 워크트리(그룹 폴더) 지정.
 * 중간에 실패하면 만든 git 워크트리와 브랜치를 되돌린다.
 */
async function createWorktreeAtPath(
  req: CreateWorktreeInput & { groupFolder: string; groupRepoId: string; repoFolderName: string }
): Promise<OrcaRunResult<OrcaWorktree | null>> {
  const repoId = await resolveRepoSelector(req.repo)
  const repoPath = await resolveRepoPath(repoId)
  if (repoPath === '') return { ok: false, error: `저장소 경로를 찾을 수 없습니다: ${req.repo}` }
  const repoFolderName = basename(repoPath.replace(/[\\/]+$/, '')) || req.repoFolderName
  const worktreePath = join(req.groupFolder, 'repository', repoFolderName)
  await mkdir(join(req.groupFolder, 'repository'), { recursive: true })
  const added = await git(['-C', repoPath, 'worktree', 'add', '-b', req.branch, worktreePath, req.base])
  if (!added.ok) return { ok: false, error: added.error }
  const cleanup = async (): Promise<void> => {
    await removeGitWorktree(repoPath, worktreePath, req.branch)
  }
  const shown = await orcaJson<unknown>(['repo', 'set', '--repo', `id:${repoId}`, '--external-worktree-visibility', 'show'])
  if (!shown.ok) {
    await cleanup()
    return shown
  }
  const listed = await orcaJson<unknown>(['worktree', 'list', '--repo', `id:${repoId}`])
  if (!listed.ok) {
    await cleanup()
    return listed
  }
  const found = pickWorktrees(listed.result).find((row) => samePath(row.path, worktreePath))
  if (found === undefined) {
    await cleanup()
    return { ok: false, error: `Orca 워크트리 목록에서 새 워크트리를 찾지 못했습니다: ${worktreePath}` }
  }
  if (req.groupRepoId !== '') {
    const parent = await orcaJson<unknown>(['worktree', 'set', '--worktree', found.id, '--parent-worktree', `id:${req.groupRepoId}::${req.groupFolder}`])
    if (!parent.ok) {
      await cleanup()
      return parent
    }
  }
  return { ok: true, result: found }
}

export async function createWorktree(req: CreateWorktreeInput): Promise<OrcaRunResult<OrcaWorktree | null>> {
  const groupFolder = req.groupFolder?.trim() ?? ''
  const repoFolderName = (req.repoFolderName?.trim() || basename(req.repo)).replace(/[\\/]+$/, '')
  if (groupFolder !== '') {
    return createWorktreeAtPath({
      ...req,
      groupFolder,
      groupRepoId: req.groupRepoId ?? '',
      repoFolderName,
    })
  }
  // 실측 스키마: `worktree create --name <name> [--repo <selector>] [--base-branch <ref>] [--branch <name>]`.
  const repo = await resolveRepoSelector(req.repo)
  const args = ['worktree', 'create', '--name', req.name, '--repo', repo, '--base-branch', req.base]
  if (req.branch.trim() !== '' && req.branch !== req.name) args.push('--branch', req.branch)
  if (req.parentWorktreeId !== undefined && req.parentWorktreeId !== null && req.parentWorktreeId !== '') {
    args.push('--parent-worktree', req.parentWorktreeId)
  }
  const res = await orcaJson<unknown>(args)
  if (!res.ok) return res
  return { ok: true, result: firstWorktree(res.result) }
}

export async function removeWorktree(
  id: string,
  opts: { force?: boolean } = {},
): Promise<OrcaRunResult<void>> {
  const args = ['worktree', 'rm', '--worktree', id]
  // 앱은 사용자 확인 뒤에만 지우고, 잠금 때문에 실패하면 그대로 알린다(force 는 호출자가 명시할 때만).
  if (opts.force === true) args.push('--force')
  const res = await orcaJson<unknown>(args)
  if (!res.ok) return res
  return { ok: true, result: undefined }
}

export async function showWorktree(id: string): Promise<OrcaRunResult<OrcaWorktree | null>> {
  // 실측 스키마: `worktree show --worktree <selector>`.
  const res = await orcaJson<unknown>(['worktree', 'show', '--worktree', id])
  if (!res.ok) return res
  return { ok: true, result: firstWorktree(res.result) }
}
