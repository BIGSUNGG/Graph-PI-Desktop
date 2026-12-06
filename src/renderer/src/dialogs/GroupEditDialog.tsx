/**
 * 그룹 편집 대화상자(목업 `groupEditDialog`, 결정 17·24).
 * 이름·프로젝트(그룹을 옮기는 유일한 화면)·메모를 고치고, `그룹 삭제` 로 삭제 확인 대화상자를 연다.
 * `부모 저장소` 입력은 `프로젝트 없음` 그룹에만 있다. 이름을 바꾸거나 옮겨도 그룹 폴더와 허브 세션은 그대로다.
 * 오류는 고르는 즉시 role=alert 로 보이고 저장을 막는다: 이름은 같은 프로젝트 안에서 겹치지 않아야 하고(`validateGroupName`),
 * 옮기기는 main 의 검사(`group:move` 의 `dryRun`: 워크트리가 쓰는 저장소가 대상 프로젝트에 있어야 한다)를 그대로 쓴다.
 */
import { useEffect, useState, type ReactElement } from 'react';
import { validateGroupName } from '../../../shared/bots/names.ts';
import { useApp, useSessions } from '../state/hooks.ts';
import { openGroupDialog } from './DialogHost.tsx';
import { REQUEST_FAILED_MESSAGE, invokeApi } from './invoke.ts';

export function GroupEditDialog(props: { groupId: string; onClose: () => void }): ReactElement {
  const { status } = useApp();
  const group = status?.groups.find((entry) => entry.id === props.groupId) ?? null;
  const projects = status?.projects ?? [];
  const sessions = useSessions(props.groupId);

  const [name, setName] = useState(group?.name ?? '');
  const [projectId, setProjectId] = useState(group?.projectId ?? '');
  const [parentRepo, setParentRepo] = useState(group?.parentRepo ?? '');
  const [note, setNote] = useState(group?.note ?? '');
  const [moveError, setMoveError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const target = projectId === '' ? null : projectId;
  const moving = group !== null && target !== group.projectId;

  // 고른 프로젝트로 옮길 수 있는지 main 에 묻는다(저장하지 않는다). 같은 프로젝트면 검사할 것이 없다.
  useEffect(() => {
    if (group === null || !moving) {
      setMoveError(null);
      return;
    }
    let alive = true;
    void invokeApi('group:move', { groupId: group.id, projectId: target, dryRun: true }).then((result) => {
      if (!alive) return;
      if (result === null) setMoveError(REQUEST_FAILED_MESSAGE);
      else setMoveError(result.ok ? null : (result.error ?? '옮길 수 없습니다.'));
    });
    return () => {
      alive = false;
    };
  }, [group, moving, target]);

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

  // 이름 규칙은 옮겨 갈 프로젝트의 그룹들과 비교한다. 이름을 그대로 두면(옛 이름) 규칙을 다시 적용하지 않는다(메모만 고칠 수 있어야 한다).
  const others = (status?.groups ?? []).filter((entry) => entry.id !== group.id && entry.projectId === target).map((entry) => entry.name);
  const nameError = name.trim() === group.name ? null : validateGroupName(name.trim(), others);
  const hub = sessions.find((session) => session.isHub);

  const save = async (): Promise<void> => {
    setBusy(true);
    setSaveError(null);
    if (moving) {
      const moved = await invokeApi('group:move', { groupId: group.id, projectId: target });
      if (moved === null || !moved.ok) {
        setBusy(false);
        setSaveError(moved === null ? REQUEST_FAILED_MESSAGE : (moved.error ?? '옮길 수 없습니다.'));
        return;
      }
    }
    const updated = await invokeApi('group:update', {
      groupId: group.id,
      name: name.trim(),
      note,
      ...(target === null ? { parentRepo } : {}),
    });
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
          <span className="lbl">프로젝트</span>
          <select
            id="dlg-gproject"
            value={projectId}
            aria-describedby="dlg-gproject-err"
            onChange={(event) => {
              setProjectId(event.target.value);
            }}
          >
            <option value="">프로젝트 없음</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </label>
        <p className="move-err" id="dlg-gproject-err" role="alert">
          {moveError ?? ''}
        </p>
        {target === null ? (
          <label className="field" id="dlg-grepo-wrap">
            <span className="lbl">부모 저장소</span>
            <input
              id="dlg-grepo"
              value={parentRepo}
              autoComplete="off"
              onChange={(event) => {
                setParentRepo(event.target.value);
              }}
            />
          </label>
        ) : (
          <p className="muted" id="dlg-gfolder">
            그룹 폴더: {group.hubCwd === '' ? '없음' : group.hubCwd} (이름을 바꾸거나 옮겨도 폴더는 그대로입니다)
          </p>
        )}
        {moving ? (
          <p className="muted" id="dlg-gmove-note">
            그룹 폴더 위치는 바뀌지 않습니다
          </p>
        ) : null}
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
          disabled={busy || nameError !== null || moveError !== null || name.trim() === ''}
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
