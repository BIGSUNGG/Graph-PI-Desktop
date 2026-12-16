/**
 * 그룹의 워크트리 하나를 지운다(force 없음). 사용자 대화상자의 `worktree:remove` 와 시작 시 자동 삭제가 같은 순서를 쓴다:
 * 소속 검사(`worktreeRemoveRefusal`) → git 워크트리 삭제 → 그룹 기록에서 떼기. 삭제가 거부되면 기록을 건드리지 않고 그 사유를 돌려준다.
 */
import type { MutationResult } from '../../shared/contract/index.ts';
import { WORKTREE_UNKNOWN, worktreeRemoveRefusal } from '../harness/commands.ts';
import type { WorktreeService } from '../worktree-service.ts';
import type { GroupStore } from '../state/groups.ts';
import type { WorktreeOutcome } from './loose-cleanup.ts';

export type WorktreeRemoveDeps = {
  groups: Pick<GroupStore, 'list' | 'unlinkWorktree'>;
  worktrees: Pick<WorktreeService, 'get' | 'removeWorktree'>;
};

export async function removeGroupWorktree(deps: WorktreeRemoveDeps, input: { groupId: string; worktreeId: string }): Promise<MutationResult> {
  // 결정 44: 요청한 그룹의 워크트리가 아니거나 본 체크아웃이면 지우기 전에 거부한다.
  const refusal = worktreeRemoveRefusal({
    groupId: input.groupId,
    worktreeId: input.worktreeId,
    groups: deps.groups.list(),
    worktrees: deps.worktrees.get().worktrees,
  });
  if (refusal !== null) return { ok: false, error: refusal };
  const row = deps.worktrees.get().worktrees.find((worktree) => worktree.id === input.worktreeId);
  if (row === undefined) return { ok: true, error: null };
  const removed = await deps.worktrees.removeWorktree(row);
  if (!removed.ok) return { ok: false, error: removed.error };
  await deps.groups.unlinkWorktree(input.worktreeId);
  return { ok: true, error: null };
}

/**
 * 시작 시 자동 삭제용: 같은 삭제를 하되 결과를 `WorktreeOutcome` 으로 돌려준다. 목록에 이미 없는 워크트리(`WORKTREE_UNKNOWN`)는 지울 것이 없는 것이고,
 * 그 밖의 거부(미커밋 변경, 본 체크아웃, 다른 그룹이 소유)는 남긴다.
 */
export async function removeWorktreeForCleanup(deps: WorktreeRemoveDeps, groupId: string, worktreeId: string): Promise<WorktreeOutcome> {
  const result = await removeGroupWorktree(deps, { groupId, worktreeId });
  if (result.ok) return { status: 'removed' };
  if (result.error === WORKTREE_UNKNOWN) return { status: 'gone' };
  return { status: 'kept', reason: result.error ?? '' };
}
