/**
 * 앱이 Orca 에 등록한 폴더 저장소 판정(메인·렌더러 공용, React·DOM 없음).
 * 메인은 미커밋 폴링 대상에서, 렌더러는 프로젝트 목록에서 같은 폴더 저장소를 숨긴다.
 */
import type { GroupSummary } from './contract/app.ts';
import type { Project } from './contract/bots.ts';
import type { OrcaWorktree } from './contract/orca.ts';

/** 앱이 Orca 에 등록한 폴더 저장소 id(프로젝트 폴더·그룹 폴더). 사용자의 저장소가 아니라서 미커밋 표시 대상이 아니다. */
export function appFolderRepoIds(
  projects: readonly Pick<Project, 'folderRepoId'>[],
  groups: readonly Pick<GroupSummary, 'hubRepoId'>[],
): Set<string> {
  const ids = new Set<string>();
  for (const project of projects) if (project.folderRepoId !== null) ids.add(project.folderRepoId);
  for (const group of groups) if (group.hubRepoId !== null) ids.add(group.hubRepoId);
  return ids;
}

/**
 * 그룹에 보이는 워크트리. 앱이 만든 폴더 저장소의 워크트리는 항상 뺀다.
 * 그룹은 자기가 쓰는 워크트리(`worktreeIds`)만 보인다. 그룹을 아직 모를 때(null)만 Orca 의 나머지 워크트리를 모두 본다.
 * 렌더러 트리와 메인의 미커밋 폴링이 같은 규칙을 쓰도록 shared 에 둔다.
 */
export function visibleOrcaWorktrees(
  worktrees: readonly OrcaWorktree[],
  group: Pick<GroupSummary, 'worktreeIds'> | null,
  hidden: ReadonlySet<string>,
): OrcaWorktree[] {
  const owned = group === null ? null : new Set(group.worktreeIds);
  return worktrees.filter((worktree) => !hidden.has(worktree.repoId) && (owned === null || owned.has(worktree.id)));
}
