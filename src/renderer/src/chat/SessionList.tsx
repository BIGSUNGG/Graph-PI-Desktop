/**
 * 대화 화면 좌측 세션 목록. 목업 `renderChat` 의 `#chat-list`(mock/index.html:1936-1960) 를 옮겼다.
 * 좌측 칸이 212px 라서(mock/index.html:342) 제목 줄 아래에 모델·마지막 활동·토큰 합계를 한 줄 더 둔다.
 * 목록 맨 위 `전체` 는 예전 Bots 화면 — 프로젝트 방을 본다(결정 2·3).
 */
import * as stylex from '@stylexjs/stylex';
import type { StyleXStyles } from '@stylexjs/stylex';
import type { ReactElement } from 'react';
import type { PiSession } from '../../../shared/contract/index.ts';
import { clockOf, shortModel, tokenK } from '../board/layout.ts';
import { useDispatch, useVisibleWorktrees } from '../state/hooks.ts';
import { isExternalSession, lineageDepth } from '../state/selectors.ts';
import { QuestionBadge } from '../shell/Sidebar.tsx';
import { chatStyles } from './chat.stylex.ts';
import { cx } from '../styles/cx.ts';
import { atoms } from '../styles/atoms.stylex.ts';

/** 계보 깊이만큼 왼쪽을 들여쓴다(수용기준 7). 기존 10px + 12px/단계 값. */
function indentStyle(depth: number): { paddingLeft: number } {
  return { paddingLeft: 10 + 12 * depth };
}

function dotStyle(state: PiSession['state']): StyleXStyles[] {
  if (state === 'running') return [chatStyles.itemDot, chatStyles.itemDotRunning];
  if (state === 'done') return [chatStyles.itemDot, chatStyles.itemDotDone];
  if (state === 'failed') return [chatStyles.itemDot, chatStyles.itemDotFailed];
  return [chatStyles.itemDot];
}

/**
 * `전체` 한 줄. 방을 보고 있으면 이 항목이 선택된 것이다(`is-active` + `aria-current`).
 * 세션 목록의 행이 아니므로 `data-depth`·`title` 을 달지 않는다(계보·세션 선택자가 이 항목을 집지 않게).
 */
export function RoomListItem(props: {
  active: boolean;
  projectName: string | null;
  pending: number;
  onSelect: () => void;
}): ReactElement {
  return (
    <div>
      <button
        type="button"
        id="chat-all"
        className={cx(`chat-item chat-all${props.active ? ' is-active' : ''}`, chatStyles.item, props.active && chatStyles.itemActive)}
        aria-current={props.active ? 'true' : undefined}
        onClick={props.onSelect}
      >
        <span className={cx('d', chatStyles.itemDot)} />
        <span className={cx('chat-name', chatStyles.itemName)}>전체</span>
        <QuestionBadge count={props.pending} />
      </button>
      <div className={cx('hint', atoms.hint)}>{props.projectName ?? '프로젝트 없음'}</div>
    </div>
  );
}

export function SessionList(props: { sessions: PiSession[]; selectedId: string | null }): ReactElement {
  const actions = useDispatch();
  // 계보를 평면 목록에 깊이로 드러낸다(수용기준 7).
  const depth = lineageDepth(props.sessions);
  const worktrees = useVisibleWorktrees();
  /** 수용기준 11: Orca 가 관리하지 않는 경로의 세션은 목록에서도 `외부` 라벨을 단다. */
  return (
    <>
      {props.sessions.map((session) => {
        const active = props.selectedId !== null && props.selectedId === session.id;
        const indent = indentStyle(depth.get(session.id) ?? 0);
        return (
          <div key={session.id}>
            <button
              type="button"
              style={indent}
              className={cx(`chat-item ${session.state}${active ? ' is-active' : ''}`, chatStyles.item, active && chatStyles.itemActive)}
              title={session.title}
              data-depth={String(depth.get(session.id) ?? 0)}
              onClick={() => {
                actions.select({ kind: 'session', sessionId: session.id });
              }}
            >
              <span {...stylex.props(dotStyle(session.state))} />
              <span className={cx('chat-name', chatStyles.itemName)}>{session.title}</span>
              {isExternalSession(session, worktrees) ? (
                <span className="badge external muted">외부</span>
              ) : null}
              {session.isAudit ? <span className={cx('audit-badge', chatStyles.auditBadge)}>AUDIT</span> : null}
            </button>
            <div className={cx('hint', atoms.hint)}>
              {shortModel(session.model)} ·{' '}
              {session.pendingLaunch ? '시작 중' : clockOf(session.lastActivityAt)} · {tokenK(session.usage)} tok
            </div>
          </div>
        );
      })}
    </>
  );
}
