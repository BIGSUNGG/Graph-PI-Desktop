/**
 * 삭제 확인 대화상자가 워크트리의 미커밋 변경을 묻는 공용 헬퍼(UX-12 워크트리 삭제, UX-10 그룹 삭제).
 * `worktree:changes` 의 답을 `WorktreeChanges` 로 바꾸는 규칙을 한 곳에 둔다: IPC 가 실패하거나 main 이 거부하면
 * "깨끗하다" 로 읽지 않고 `unchecked` 로 남겨 같은 경고 경로를 탄다.
 */
import type { IpcResult, WorktreeChanges } from '../../../shared/contract/index.ts';
import { invokeApi } from './invoke.ts';

/** 변경 확인 상태: 묻는 중이거나 main 이 돌려준 결과. */
export type ChangesState = 'checking' | WorktreeChanges;

/** IPC 가 실패해(null) 답을 받지 못했을 때의 `unchecked` 사유. */
export const CHANGES_REQUEST_FAILED = '요청을 보내지 못했습니다';

export function changesOf(result: IpcResult<'worktree:changes'> | null): WorktreeChanges {
  if (result === null) return { kind: 'unchecked', reason: CHANGES_REQUEST_FAILED };
  if (!result.ok) return { kind: 'unchecked', reason: result.error };
  return result.changes;
}

export async function readWorktreeChanges(groupId: string, worktreeId: string): Promise<WorktreeChanges> {
  return changesOf(await invokeApi('worktree:changes', { groupId, worktreeId }));
}
