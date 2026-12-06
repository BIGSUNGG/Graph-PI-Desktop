/**
 * 그룹 삭제 확인 대화상자(목업 `groupDeleteDialog`, 기존 그룹 삭제 기획 = SPEC-graph-pi-ade §6 8번).
 * `삭제` 를 명시적으로 눌렀을 때만 그룹의 워크트리를 하나씩 `worktree:remove` 로 지우고 `group:delete` 로 그룹을 지운다.
 * 배경 클릭·Esc·취소로 닫히면 아무것도 지우지 않는다. 세션 기록(JSONL)·하네스 상태는 히스토리에 남는다.
 * 실패하면 거기서 멈추고 오류를 보인다(이미 지운 워크트리는 그대로 지워진 상태다). 허브가 시킨 삭제는 이 확인을 건너뛴다(결정 23).
 */
import { useState, type ReactElement } from 'react';
import { useApp } from '../state/hooks.ts';
import { REQUEST_FAILED_MESSAGE, invokeApi } from './invoke.ts';

export const GROUP_DELETE_OFFLINE_MESSAGE = 'Orca 연결이 없어 삭제할 수 없습니다';

export function GroupDeleteDialog(props: { groupId: string; onClose: () => void }): ReactElement {
  const { status, orca } = useApp();
  const group = status?.groups.find((entry) => entry.id === props.groupId) ?? null;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (group === null) {
    return (
      <>
        <div className="dlg-body">
          <p className="muted">그룹을 찾을 수 없습니다.</p>
        </div>
        <div className="dlg-actions">
          <button className="btn ghost" type="button" data-initial-focus="" onClick={props.onClose}>
            닫기
          </button>
        </div>
      </>
    );
  }

  // 선택된 그룹이 아니어도 지울 수 있어야 하므로 보이는 목록이 아니라 그룹이 기록한 워크트리 id 로 찾는다.
  const rows = group.worktreeIds.map((id) => {
    const found = orca.worktrees.find((worktree) => worktree.id === id);
    return { id, name: group.worktreeNames[id] ?? found?.displayName ?? id, branch: found?.branch ?? '', missing: found === undefined };
  });
  const present = rows.filter((row) => !row.missing);

  const confirmDelete = async (): Promise<void> => {
    if (status !== null && status.orca !== 'ok') {
      setError(GROUP_DELETE_OFFLINE_MESSAGE);
      return;
    }
    setBusy(true);
    setError(null);
    for (const row of present) {
      const removed = await invokeApi('worktree:remove', { groupId: group.id, worktreeId: row.id, deleteRunningSessions: false });
      if (removed === null || !removed.ok) {
        setBusy(false);
        setError(removed === null ? REQUEST_FAILED_MESSAGE : (removed.error ?? `워크트리 ${row.name} 을 지우지 못했습니다.`));
        return;
      }
    }
    const result = await invokeApi('group:delete', { groupId: group.id });
    setBusy(false);
    if (result === null || !result.ok) {
      setError(result === null ? REQUEST_FAILED_MESSAGE : (result.error ?? '그룹을 삭제하지 못했습니다.'));
      return;
    }
    props.onClose();
  };

  return (
    <>
      <div className="dlg-body">
        <p>
          <b>{group.name}</b> 그룹을 삭제할까요?
        </p>
        <p>이 그룹의 워크트리 {present.length}개가 Orca에서 함께 삭제됩니다. 세션 기록은 히스토리에 남습니다.</p>
        {rows.length === 0 ? (
          <span className="muted">워크트리 없음</span>
        ) : (
          <div className="del-list">
            {rows.map((row) => (
              <div className="del-item" key={row.id}>
                <span className="d" />
                <b>{row.name}</b>
                <span className="mono muted">{row.branch}</span>
                {row.missing ? (
                  <span className="pill missing">
                    <span className="d" />없음
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        )}
        {error === null ? null : (
          <div className="warn" role="alert">
            {error}
          </div>
        )}
      </div>

      <div className="dlg-actions">
        <button className="btn ghost" type="button" data-initial-focus="" disabled={busy} onClick={props.onClose}>
          취소
        </button>
        <button
          className="btn danger"
          type="button"
          id="dlg-ok"
          disabled={busy}
          onClick={() => {
            void confirmDelete();
          }}
        >
          {busy ? '삭제 중…' : '삭제'}
        </button>
      </div>
    </>
  );
}
