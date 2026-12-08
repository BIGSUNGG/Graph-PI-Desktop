/**
 * 그룹 편집 대화상자(목업 `groupEditDialog`, 결정 24).
 * 이름과 메모만 고치고, `그룹 삭제` 로 삭제 확인 대화상자를 연다. 그룹은 프로젝트를 옮기지 않는다(ADR-0014).
 * 이름 오류는 고르는 즉시 role=alert 로 보이고 저장을 막는다: 이름은 같은 프로젝트 안에서 겹치지 않아야 한다(`validateGroupName`).
 */
import { useState, type ReactElement } from 'react';
import { validateGroupName } from '../../../shared/bots/names.ts';
import { useApp, useSessions } from '../state/hooks.ts';
import { openGroupDialog } from './DialogHost.tsx';
import { REQUEST_FAILED_MESSAGE, invokeApi } from './invoke.ts';

export function GroupEditDialog(props: { groupId: string; onClose: () => void }): ReactElement {
  const { status } = useApp();
  const group = status?.groups.find((entry) => entry.id === props.groupId) ?? null;
  const sessions = useSessions(props.groupId);

  const [name, setName] = useState(group?.name ?? '');
  const [note, setNote] = useState(group?.note ?? '');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (group === null) {
    return (
      <>
        <div className="dlg-body">
          <p className="muted">그룹을 찾을 수 없습니다.</p>
        </div>
        <div className="dlg-actions">
          <button className="btn ghost" type="button" onClick={props.onClose}>
            닫기
          </button>
        </div>
      </>
    );
  }

  // 이름 규칙은 같은 프로젝트의 다른 그룹들과 비교한다. 이름을 그대로 두면(옛 이름) 규칙을 다시 적용하지 않는다(메모만 고칠 수 있어야 한다).
  const others = (status?.groups ?? []).filter((entry) => entry.id !== group.id && entry.projectId === group.projectId).map((entry) => entry.name);
  const nameError = name.trim() === group.name ? null : validateGroupName(name.trim(), others);
  const hub = sessions.find((session) => session.isHub);

  const save = async (): Promise<void> => {
    setBusy(true);
    setSaveError(null);
    const updated = await invokeApi('group:update', { groupId: group.id, name: name.trim(), note });
    setBusy(false);
    if (updated === null || !updated.ok) {
      setSaveError(updated === null ? REQUEST_FAILED_MESSAGE : (updated.error ?? '그룹을 저장하지 못했습니다.'));
      return;
    }
    props.onClose();
  };

  return (
    <>
      <div className="dlg-body">
        <label className="field">
          <span className="lbl">그룹 이름</span>
          <input
            id="dlg-gedit"
            value={name}
            autoComplete="off"
            aria-invalid={nameError === null ? undefined : true}
            aria-describedby="dlg-gname-err"
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </label>
        <p className="move-err" id="dlg-gname-err" role="alert">
          {nameError ?? ''}
        </p>
        <label className="field">
          <span className="lbl">메모</span>
          <input
            id="dlg-gnote"
            value={note}
            autoComplete="off"
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
        </label>
        <p className="muted">{hub === undefined ? '허브 세션이 없습니다.' : `허브 세션: ${hub.title}`}</p>
        {saveError === null ? null : (
          <div className="warn" role="alert">
            {saveError}
          </div>
        )}
      </div>

      <div className="dlg-actions">
        <button
          className="btn danger"
          type="button"
          id="dlg-gedit-delete"
          disabled={busy}
          onClick={() => {
            openGroupDialog('group-delete', group.id);
          }}
        >
          그룹 삭제
        </button>
        <button className="btn ghost" type="button" disabled={busy} onClick={props.onClose}>
          취소
        </button>
        <button
          className="btn primary"
          type="button"
          id="dlg-ok"
          disabled={busy || nameError !== null || name.trim() === ''}
          onClick={() => {
            void save();
          }}
        >
          {busy ? '저장 중…' : '저장'}
        </button>
      </div>
    </>
  );
}
