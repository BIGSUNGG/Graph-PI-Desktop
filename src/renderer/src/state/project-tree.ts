/**
 * 사이드바 프로젝트 트리의 순수 판정(React·DOM 없음, `node --test` 가 직접 읽는다).
 * 프로젝트 ⊃ 그룹 ⊃ 워크트리(결정 9). 모든 그룹은 프로젝트에 속한다(ADR-0014).
 */
import type { GroupSummary } from '../../../shared/contract/app.ts';
import type { Project } from '../../../shared/contract/bots.ts';
import type { WorktreeRow } from '../../../shared/contract/worktrees.ts';

export type ProjectTreeNode = { project: Project; groups: GroupSummary[] };
export type ProjectTree = { projects: ProjectTreeNode[] };

/** 프로젝트마다 자기 그룹을 나눈다. 순서는 입력 순서를 지킨다. 어느 프로젝트에도 속하지 않은 그룹은 그리지 않는다(시작 시 자동 삭제가 지운다). */
export function buildProjectTree(projects: readonly Project[], groups: readonly GroupSummary[]): ProjectTree {
  return { projects: projects.map((project) => ({ project, groups: groups.filter((group) => group.projectId === project.id) })) };
}

/** 그룹이 속한 프로젝트 id. 그룹을 모르면 null. */
export function projectIdOfGroup(groups: readonly Pick<GroupSummary, 'id' | 'projectId'>[], groupId: string | null): string | null {
  if (groupId === null) return null;
  return groups.find((group) => group.id === groupId)?.projectId ?? null;
}

/** 그룹이 소유한 워크트리만 고른다. 그룹을 모르면(`null`) 전체를 본다. */
export function visibleWorktrees(
  worktrees: readonly WorktreeRow[],
  group: Pick<GroupSummary, 'worktreeIds'> | null,
): WorktreeRow[] {
  if (group === null) return [...worktrees];
  const owned = new Set(group.worktreeIds);
  return worktrees.filter((worktree) => owned.has(worktree.id));
}

export type ProjectFlag = { title: string };

/** 프로젝트 줄 끝의 `!` 표시. 삭제가 멈췄거나 삭제 중이거나 봇이 떠 있지 않을 때. */
export function projectFlag(project: Pick<Project, 'botTerminalId' | 'deleting'>): ProjectFlag | null {
  if (project.deleting !== null) return { title: project.deleting.lastError === null ? '삭제 중' : '삭제 실패' };
  return project.botTerminalId === null ? { title: '봇 시작 실패' } : null;
}
