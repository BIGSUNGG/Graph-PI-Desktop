/** git worktree 목록의 한 행. id·repoId 는 경로 정규화값이다. */
export type WorktreeRow = {
  id: string;
  displayName: string;
  branch: string;
  path: string;
  repoId: string;
  parentWorktreeId: null;
  isMainWorktree: boolean;
};

export type WorktreeSnapshot = {
  fetchedAt: string;
  worktrees: WorktreeRow[];
};

export const EMPTY_WORKTREE_SNAPSHOT: WorktreeSnapshot = { fetchedAt: '', worktrees: [] };
