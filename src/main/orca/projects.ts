/**
 * 프로젝트(저장소) 조회·등록과 워크트리 목록. 명령 문자열은 문서에 실측된 형태만 쓴다.
 * 근거: `docs/90-reference/orca-cli-and-pi-sessions.md` §이 프로젝트가 쓰는 명령.
 */
import type { OrcaProject, OrcaWorktree } from '../../shared/contract/orca.ts'
import { orcaJson, type OrcaRunResult } from './cli.ts'
import { combineProjectsWithHidden, type HiddenRepoMemory, pickRepoId, pickWorktrees } from './types.ts'
import { listWorktreeRows } from './worktree-list.ts'

/** 폴링과 워크트리 생성이 함께 쓰는 직전 성공 숨김 정보. 앱을 켠 뒤 `repo list` 가 한 번도 성공하지 못했으면 비어 있다. */
const hiddenRepoMemory: HiddenRepoMemory = { last: null }

/**
 * `project list` 에 `repo list` 로 알아낸 숨긴 저장소 표시를 더한다(UX-14). `project list` 에는 숨김 정보가 없다(실측).
 * `repo list` 를 못 읽어도 프로젝트 목록은 돌려준다(직전에 읽은 숨김 정보를 쓰고, 없으면 거르지 못할 뿐이다).
 */
export async function listProjectsWithHidden(): Promise<OrcaRunResult<OrcaProject[]>> {
  const [res, repos] = await Promise.all([orcaJson<unknown>(['project', 'list']), orcaJson<unknown>(['repo', 'list'])])
  return combineProjectsWithHidden(res, repos, hiddenRepoMemory)
}

export async function listProjects(): Promise<OrcaRunResult<OrcaProject[]>> {
  const listed = await listProjectsWithHidden()
  if (!listed.ok) return listed
  const projects = listed.result
  // 실측: `project list` 응답에는 filesystem 경로가 없다. 저장소 루트 워크트리에서 채운다.
  if (projects.some((project) => project.path === '')) {
    const worktrees = await listWorktreeRows()
    if (worktrees.ok) {
      const roots = pickWorktrees(worktrees.result).filter((tree) => tree.isMainWorktree === true)
      for (const project of projects) {
        if (project.path !== '') continue
        const root = roots.find((tree) => (tree.projectId ?? tree.repoId) === project.id)
        if (root !== undefined) project.path = root.path
      }
    }
  }
  // 경로를 확정하지 못한 프로젝트는 고아 항목이다(스모크·시나리오 실행 뒤 남은 행).
  // Orca CLI 에 프로젝트 삭제 명령이 없어 목록에서 빼는 것이 유일한 정리 수단이고,
  // 경로가 없으면 그룹 허브 cwd·워크트리 기준으로 쓸 수 없어 어차피 선택 대상이 아니다.
  return { ok: true, result: projects.filter((project) => project.path !== '') }
}

/**
 * 앱이 만든 폴더(프로젝트 폴더·그룹 허브 폴더)를 Orca 작업공간으로 등록한다: `orca repo add --path <p> --kind folder`.
 * 등록하지 않은 폴더는 `terminal create --worktree path:` 가 `selector_not_found` 로 실패한다(실측). 같은 경로를 다시 등록해도
 * 같은 저장소 레코드를 돌려준다(실측, 멱등). 응답은 `result.repo.id`.
 */
export async function registerFolder(path: string): Promise<OrcaRunResult<{ repoId: string }>> {
  const res = await orcaJson<unknown>(['repo', 'add', '--path', path, '--kind', 'folder'])
  if (!res.ok) return res
  const repoId = pickRepoId(res.result)
  if (repoId === null) return { ok: false, error: 'orca: repo add 응답에 저장소 id 가 없습니다' }
  return { ok: true, result: { repoId } }
}

/** `orca repo hide --repo id:<id>` — 사이드바에서만 숨긴다(`repo` 에 삭제 명령은 없다, 실측). */
export async function hideRepo(repoId: string): Promise<OrcaRunResult<void>> {
  const res = await orcaJson<unknown>(['repo', 'hide', '--repo', `id:${repoId}`])
  if (!res.ok) return res
  return { ok: true, result: undefined }
}

/**
 * `orca repo add --path <path> [--kind git|folder]` — 실측된 플래그 형태가 `--path` 다.
 * add 응답 원형이 실측되지 않아 성공 후 project list 를 다시 읽어 결과로 돌려준다.
 */
export async function addProject(path: string): Promise<OrcaRunResult<OrcaProject[]>> {
  const added = await orcaJson<unknown>(['repo', 'add', '--path', path])
  if (!added.ok) return added
  return listProjects()
}

export async function listWorktrees(): Promise<OrcaRunResult<OrcaWorktree[]>> {
  const res = await listWorktreeRows()
  if (!res.ok) return res
  return { ok: true, result: pickWorktrees(res.result) }
}
