/**
 * 사이드바 프로젝트 트리의 순수 판정(React·DOM 없음, `node --test` 가 직접 읽는다).
 * 프로젝트 ⊃ 그룹 ⊃ 워크트리, 그리고 `프로젝트 없음` 구역(결정 9). 앱이 만든 폴더 저장소는 목록에서 숨긴다.
 */
import type { GroupSummary } from '../../../shared/contract/app.ts';
import type { Project } from '../../../shared/contract/bots.ts';
import type { OrcaProject, OrcaWorktree } from '../../../shared/contract/orca.ts';

export type ProjectTreeNode = { project: Project; groups: GroupSummary[] };
export type ProjectTree = {
  projects: ProjectTreeNode[];
  /** `프로젝트 없음` 구역의 그룹. 비면 구역을 그리지 않는다. */
  loose: GroupSummary[];
};

/** 프로젝트마다 자기 그룹을, 어느 프로젝트에도 속하지 않은 그룹은 `loose` 로 나눈다. 순서는 입력 순서를 지킨다. */
export function buildProjectTree(projects: readonly Project[], groups: readonly GroupSummary[]): ProjectTree {
  const known = new Set(projects.map((project) => project.id));
  return {
    projects: projects.map((project) => ({ project, groups: groups.filter((group) => group.projectId === project.id) })),
    // 지워졌거나 아직 읽지 못한 프로젝트를 가리키는 그룹도 잃지 않게 `프로젝트 없음` 에 둔다.
    loose: groups.filter((group) => group.projectId === null || !known.has(group.projectId)),
  };
}

/** 그룹이 속한 프로젝트 id. 그룹을 모르거나 `프로젝트 없음` 이면 null. */
export function projectIdOfGroup(groups: readonly Pick<GroupSummary, 'id' | 'projectId'>[], groupId: string | null): string | null {
  if (groupId === null) return null;
  return groups.find((group) => group.id === groupId)?.projectId ?? null;
}

/** 앱이 Orca 에 등록한 폴더 저장소 id(프로젝트 폴더·그룹 폴더). 사용자의 저장소가 아니라서 목록에 보이면 안 된다. */
export function appFolderRepoIds(
  projects: readonly Pick<Project, 'folderRepoId'>[],
  groups: readonly Pick<GroupSummary, 'hubRepoId'>[],
): Set<string> {
  const ids = new Set<string>();
  for (const project of projects) if (project.folderRepoId !== null) ids.add(project.folderRepoId);
  for (const group of groups) if (group.hubRepoId !== null) ids.add(group.hubRepoId);
  return ids;
}

/** Orca 프로젝트 하나가 앱이 만든 폴더 저장소인지(`id` 또는 `repoIds` 가 맞는다). */
export function isAppFolderProject(project: Pick<OrcaProject, 'id' | 'repoIds'>, hidden: ReadonlySet<string>): boolean {
  return hidden.has(project.id) || (project.repoIds ?? []).some((id) => hidden.has(id));
}

/** Orca 프로젝트의 저장소가 모두 Orca 에서 숨긴 저장소인지(UX-14). 저장소를 모르거나 하나라도 보이면 숨긴 프로젝트가 아니다. */
export function isHiddenOrcaProject(project: Pick<OrcaProject, 'repoIds' | 'hiddenRepoIds'>): boolean {
  const repoIds = project.repoIds ?? [];
  return repoIds.length > 0 && repoIds.every((id) => project.hiddenRepoIds?.includes(id) === true);
}

/** 저장소 선택 목록에서 앱이 만든 폴더 저장소와 Orca 에서 숨긴 저장소를 뺀다. */
export function visibleOrcaProjects<T extends Pick<OrcaProject, 'id' | 'repoIds' | 'hiddenRepoIds'>>(projects: readonly T[], hidden: ReadonlySet<string>): T[] {
  return projects.filter((project) => !isAppFolderProject(project, hidden) && !isHiddenOrcaProject(project));
}

/**
 * 그룹에 보이는 워크트리. 앱이 만든 폴더 저장소의 워크트리는 항상 뺀다.
 * 프로젝트 그룹은 자기가 쓰는 워크트리(`worktreeIds`)만 보이고, `프로젝트 없음` 그룹은 옛 동작대로 Orca 의 나머지 워크트리를 모두 본다.
 */
export function visibleOrcaWorktrees(
  worktrees: readonly OrcaWorktree[],
  group: Pick<GroupSummary, 'projectId' | 'worktreeIds'> | null,
  hidden: ReadonlySet<string>,
): OrcaWorktree[] {
  const owned = group !== null && group.projectId !== null ? new Set(group.worktreeIds) : null;
  return worktrees.filter((worktree) => !hidden.has(worktree.repoId) && (owned === null || owned.has(worktree.id)));
}

export type ProjectFlag = { title: string };

/** 프로젝트 줄 끝의 `!` 표시. 삭제가 멈췄거나 삭제 중이거나 봇이 떠 있지 않을 때. */
export function projectFlag(project: Pick<Project, 'botTerminalId' | 'deleting'>): ProjectFlag | null {
  if (project.deleting !== null) return { title: project.deleting.lastError === null ? '삭제 중' : '삭제 실패' };
  return project.botTerminalId === null ? { title: '봇 시작 실패' } : null;
}
