import type { GroupSummary } from './contract/app.ts';
import type { WorktreeRow } from './contract/worktrees.ts';

/** 그룹이 소유한 워크트리만 고른다. 그룹을 아직 모를 때(null)는 전체를 본다. */
export function ownedWorktrees(
  worktrees: readonly WorktreeRow[],
  group: Pick<GroupSummary, 'worktreeIds'> | null,
): WorktreeRow[] {
  if (group === null) return [...worktrees];
  const owned = new Set(group.worktreeIds);
  return worktrees.filter((worktree) => owned.has(worktree.id));
}
