/**
 * 그룹 삭제 확인 대화상자(목업 `groupDeleteDialog`, 기존 그룹 삭제 기획 = SPEC-graph-pi-ade §6 8번, UX-10).
 * `삭제` 를 명시적으로 눌렀을 때만 그룹의 워크트리를 하나씩 `worktree:remove` 로 지우고 `group:delete` 로 그룹을 지운다.
 * 배경 클릭·Esc·취소로 닫히면 아무것도 지우지 않는다. 세션 기록(JSONL)·하네스 상태는 로컬에 남는다.
 * 열릴 때 행 목록을 고정하고(지운 행이 사라지지 않게), 행마다 미커밋 변경(`worktree:changes`)을 확인하고, 그룹의 실행 중 세션 수는 사용자 상태를 바꾸지 않는
 * `group:delete-preview` 로 한 번 묻는다 — `pi:sessions` 는 허브를 되살리고 지운 그룹을 사이드바에 남기므로 부르지 않는다.
 * 확인이 끝나기 전에는 `삭제` 를 막는다(세션 수를 읽지 못하면 확인 못 함으로 보이고 막지 않는다). 첫 실패에서 멈추고 지운 것·남은 것을 알리며, 다시 누르면 남은 것부터 이어서 지운다.
 * 허브가 시킨 삭제는 이 확인을 건너뛴다(결정 23). 규칙은 `group-delete.ts` 에 있다.
 */
import { Button } from '@astryxdesign/core';
import { useEffect, useState, type ReactElement } from 'react';
import { useApp, useSessions } from '../state/hooks.ts';
import {
  deleteRowsOf,
  dirtyWarning,
  mutationOf,
  rowMarks,
  runGroupDelete,
  runningSessionsWarning,
  unreflectedWikiWarning,
  sessionsStateOf,
  summarizeChanges,
  uncheckedWarning,
  type RowMark,
  type RowOutcomes,
  type SessionsState,
} from './group-delete.ts';
import { invokeApi } from './invoke.ts';
import { readWorktreeChanges, type ChangesState } from './worktree-changes.ts';
import { pillClassName, pillDotClassName } from '../styles/pill.stylex.ts';
import { atoms } from '../styles/atoms.stylex.ts';
import { cx } from '../styles/cx.ts';
import { dlg } from '../styles/dialog.stylex.ts';
import * as stylex from '@stylexjs/stylex';

export const GROUP_DELETE_OFFLINE_MESSAGE = 'Orca 연결이 없어 삭제할 수 없습니다';

const MARK_CLASS: Record<Exclude<RowMark['kind'], 'checking'>, string> = {
  missing: 'missing',
  removed: 'done',
  failed: 'failed',
  dirty: 'dirty',
  unchecked: 'dirty',
};

function Mark(props: { mark: RowMark }): ReactElement {
  const { mark } = props;
  if (mark.kind === 'checking') return <span className={cx('muted', atoms.muted)}>{mark.label}</span>;
  return (
    <span className={pillClassName(MARK_CLASS[mark.kind])} title={mark.title}>
      <span className={pillDotClassName()} />
      {mark.label}
    </span>
  );
}

export function GroupDeleteDialog(props: { groupId: string; onClose: () => void }): ReactElement {
  const { status, orca } = useApp();
  // 열릴 때 한 번 정한다. 워크트리를 하나 지우면 main 이 그룹에서 연결을 끊고 Orca 스냅샷을 다시 밀어, 매 렌더 계산하면 지운 행이 사라진다.
  const [snapshot] = useState(() => {
    const group = status?.groups.find((entry) => entry.id === props.groupId) ?? null;
    return group === null ? null : { name: group.name, rows: deleteRowsOf(group, orca.worktrees) };
  });
  const [changes, setChanges] = useState<Readonly<Record<string, ChangesState>>>({});
  const [sessions, setSessions] = useState<SessionsState>('checking');
  const [outcomes, setOutcomes] = useState<RowOutcomes>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 질의자는 워크트리가 없어 행 목록에 없지만, 그룹을 지을 때 터미널도 함께 닫힌다(진행 중 칩으로 알린다). */
  const queriers = useSessions(props.groupId).filter((session) => session.role === 'querier').length;

  // 열릴 때 한 번만 묻는다(다시 삭제할 때는 묻지 않는다). 언마운트 뒤에 온 답은 버린다.
  useEffect(() => {
    if (snapshot === null) return;
    let current = true;
    void invokeApi('group:delete-preview', { groupId: props.groupId }).then((result) => {
      if (current) setSessions(sessionsStateOf(result));
    });
    for (const row of snapshot.rows) {
      if (row.missing) continue;
      void readWorktreeChanges(props.groupId, row.id).then((result) => {
        if (current) setChanges((previous) => ({ ...previous, [row.id]: result }));
      });
    }
    return () => {
      current = false;
    };
  }, [snapshot, props.groupId]);

  if (snapshot === null) {
    return (
      <>
        <div className={cx('dlg-body', dlg.body)}>
          <p className={cx('muted', atoms.muted, dlg.text)}>그룹을 찾을 수 없습니다.</p>
        </div>
        <div className={cx('dlg-actions', dlg.actions)}>
          <Button variant="ghost" size="sm" label="닫기" data-initial-focus="" onClick={props.onClose} />
        </div>
      </>
    );
  }

  const { rows } = snapshot;
  const present = rows.filter((row) => !row.missing);
  const summary = summarizeChanges(rows, changes, outcomes);
  const checking = summary.checking || sessions === 'checking';
  const dirtyText = summary.checking ? null : dirtyWarning(summary.dirty);
  const uncheckedText = summary.checking ? null : uncheckedWarning(summary.unchecked);
  const sessionsText = runningSessionsWarning(sessions);
  const unreflectedText = unreflectedWikiWarning(sessions);

  const confirmDelete = async (): Promise<void> => {
    if (status !== null && status.orca !== 'ok') {
      setError(GROUP_DELETE_OFFLINE_MESSAGE);
      return;
    }
    setBusy(true);
    setError(null);
    // 이전 시도의 실패 표시는 지운다. 이미 지운 행은 건너뛴다.
    const removed = new Set(Object.keys(outcomes).filter((id) => outcomes[id] === 'removed'));
    setOutcomes(Object.fromEntries([...removed].map((id) => [id, 'removed' as const])));
    const result = await runGroupDelete(rows, removed, {
      removeWorktree: async (worktreeId) =>
        mutationOf(await invokeApi('worktree:remove', { groupId: props.groupId, worktreeId, deleteRunningSessions: false }), '워크트리를 지우지 못했습니다.'),
      deleteGroup: async () => mutationOf(await invokeApi('group:delete', { groupId: props.groupId }), '그룹을 삭제하지 못했습니다.'),
      onRemoved: (worktreeId) => setOutcomes((previous) => ({ ...previous, [worktreeId]: 'removed' })),
      onFailed: (worktreeId) => setOutcomes((previous) => ({ ...previous, [worktreeId]: 'failed' })),
    });
    setBusy(false);
    if (result.kind === 'stopped') {
      setError(result.message);
      return;
    }
    props.onClose();
  };

  return (
    <>
      <div className={cx('dlg-body', dlg.body)}>
        <p {...stylex.props(dlg.text)}>
          <b>{snapshot.name}</b> 그룹을 삭제할까요?
        </p>
        <p {...stylex.props(dlg.text)}>이 그룹의 워크트리 {present.length}개가 Orca에서 함께 삭제됩니다. 세션과 질의자 세션 기록은 로컬에 남습니다.</p>
        {queriers === 0 ? null : (
          <p>
            <span className={pillClassName()} data-querier-count="true">
              <span className={pillDotClassName()} />
              질의자 {queriers}개
            </span>
          </p>
        )}
        {rows.length === 0 ? (
          <span className={cx('muted', atoms.muted)}>워크트리 없음</span>
        ) : (
          <div className={cx('del-list', dlg.delList)} id="dlg-gdel-list">
            {rows.map((row) => {
              const marks = rowMarks(row, changes[row.id], outcomes[row.id]);
              const flagged = marks.some((mark) => mark.kind === 'dirty' || mark.kind === 'unchecked');
              return (
                <div className={cx('del-item', dlg.delItem)} key={row.id}>
                  <span className={flagged ? 'd dirty' : 'd'} />
                  <b>{row.name}</b>
                  <span className={cx('mono muted', atoms.mono, atoms.muted)}>{row.branch}</span>
                  {marks.map((mark) => (
                    <Mark key={mark.kind} mark={mark} />
                  ))}
                </div>
              );
            })}
          </div>
        )}
        <div className={cx('stats', dlg.stats)} id="dlg-gdel-stats">
          <span className={pillClassName('running')}>
            <span className={pillDotClassName()} />
            {sessions === 'checking' ? '실행 중 세션 확인 중' : sessions.kind === 'ok' ? `실행 중 세션 ${sessions.running}개` : '실행 중 세션 확인 못 함'}
          </span>
          <span className={pillClassName('dirty')}>
            <span className={pillDotClassName()} />
            {summary.checking ? '미커밋 변경 확인 중' : `미커밋 변경 ${summary.dirty.length}개`}
          </span>
          <span className={pillClassName()}>
            <span className={pillDotClassName()} />
            {sessions === 'checking' ? '세션 확인 중' : sessions.kind === 'ok' ? `세션 ${sessions.total}개` : '세션 확인 못 함'}
          </span>
        </div>
        <div role="status" id="dlg-gdel-status">
          {summary.checking ? <p className={cx('muted', atoms.muted, dlg.text)}>미커밋 변경을 확인하는 중입니다…</p> : null}
          {sessions === 'checking' ? <p className={cx('muted', atoms.muted, dlg.text)}>실행 중 세션을 확인하는 중입니다…</p> : null}
          {dirtyText === null ? null : <div className={cx('warn', dlg.warn)}>{dirtyText}</div>}
          {uncheckedText === null ? null : <div className={cx('warn', dlg.warn)}>{uncheckedText}</div>}
          {sessionsText === null ? null : <div className={cx('warn', dlg.warn)}>{sessionsText}</div>}
          {unreflectedText === null ? null : <div className={cx('warn', dlg.warn)}>{unreflectedText}</div>}
        </div>
        <div id="dlg-gdel-error">
          {error === null ? null : (
            <div className={cx('warn', dlg.warn)} role="alert">
              {error}
            </div>
          )}
        </div>
      </div>

      <div className={cx('dlg-actions', dlg.actions)}>
        <Button variant="ghost" size="sm" label="취소" data-initial-focus="" isDisabled={busy} onClick={props.onClose} />
        <Button
          variant="destructive"
          size="sm"
          id="dlg-ok"
          label={busy ? '삭제 중…' : '삭제'}
          isDisabled={busy || checking}
          onClick={() => {
            void confirmDelete();
          }}
        />
      </div>
    </>
  );
}
