/**
 * 대화 화면의 `전체` — 프로젝트 하나의 방. 예전 Bots 화면을 여기로 옮겼다(결정 1·2).
 *
 * - 방 내용(참가자·줄·질문)은 main 이 하네스 기록에서 계산해 `bots:room` 으로 준다(`src/main/bots/room.ts`). 여기서는 그리기만 한다.
 * - 입력은 `bots:send` 로 원문을 그대로 보낸다. `@받는이` 해석·`@Bot` 기본값·전달은 main 이 한다(결정 14·15).
 * - `@` 자동완성은 채팅 입력창과 같은 키보드 규칙(`refMenuKeyAction`)을 쓴다. 후보 판정은 `../views/bots-input.ts`.
 * - 프로젝트 선택은 사이드바(프로젝트 머리·그룹·워크트리·세션)가 정한다. 이 화면에는 프로젝트를 고르는 곳이 없다(결정 4).
 */
import { Button } from '@astryxdesign/core';
import { borderVars, colorVars, radiusVars, spacingVars, textSizeVars } from '@astryxdesign/core/theme/tokens.stylex';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { DELIVERY_UNKNOWN_REASON, deliveryFailedMessage } from '../../../shared/bots/delivery.ts';
import { ROOM_USER } from '../../../shared/bots/names.ts';
import type { QuestionItem, RoomEntry } from '../../../shared/contract/index.ts';
import { clockOf } from '../board/layout.ts';
import { AnswerError, QuestionCardBody } from './QuestionCards.tsx';
import { askerRoleLabel } from './asker-role.ts';
import { readApi } from './MessageStream.tsx';
import { refMenuKeyAction } from './refMenuKeys.ts';
import { roomDrafts, useDraft } from './drafts.ts';
import { roomSendStatus, useSendStatus } from './send-status.ts';
import { openDialog } from '../dialogs/DialogHost.tsx';
import { useApp } from '../state/hooks.ts';
import { botBanner, botPill, composerPlaceholder, roleSessionCount, selectedProjectId } from '../state/projects.ts';
import { cx } from '../styles/cx.ts';
import { chatStyles } from './chat.stylex.ts';
import { insertMention, keepsDraft, mentionCandidates, mentionToken, participantKindLabel, replaceLeadingMention } from '../views/bots-input.ts';
import { pillClassName, pillDotClassName } from '../styles/pill.stylex.ts';
import { atoms } from '../styles/atoms.stylex.ts';

/**
 * 목업 방 규칙(`.room-log`·`.room-line`·`.rl-*`·`.room-q`·`#room-parts`·`#room-menu`·`.chat-question.is-answered`)의 모양.
 * 방 줄은 세션 대화와 같은 말풍선 클래스(`.msg.*`)를 쓰므로 그 규칙은 여기서 옮기지 않는다.
 */
const styles = stylex.create({
  log: { gap: spacingVars['--spacing-1-5'] },
  /** 방 줄 하나의 머리 — `.room-line` 의 flex·크기. */
  line: {
    minWidth: 0,
    paddingBlock: '5px',
    paddingInline: '9px',
    fontSize: textSizeVars['--font-size-sm'],
    lineHeight: 1.65,
  },
  time: {
    flexShrink: 0,
    color: colorVars['--color-text-secondary'],
    fontSize: textSizeVars['--font-size-xs'],
    fontVariantNumeric: 'tabular-nums',
  },
  from: { fontWeight: 600 },
  to: { color: colorVars['--color-text-accent'] },
  lineError: { display: 'block', marginTop: '2px', color: colorVars['--color-text-red'], fontSize: '10.5px' },
  verifyLink: {
    padding: 0,
    border: 'none',
    backgroundColor: 'transparent',
    font: 'inherit',
    color: colorVars['--color-text-accent'],
    textDecoration: 'underline',
    cursor: 'pointer',
  },
  verifyCommand: { fontFamily: 'monospace' },
  /** 머리·본문 글 — 목업 `.rl-body` 의 넘침 방지와 줄바꿈 유지. */
  lineBody: { minWidth: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap', color: colorVars['--color-text-primary'] },
  question: { paddingLeft: '9px' },
  /** 답변함으로 바뀐 질문 카드 — 대기 카드와 달라진 톤(중립)으로 보여 준다. */
  answered: {
    borderColor: colorVars['--color-border'],
    backgroundColor: 'rgb(255 255 255 / .03)',
  },
  answeredHeading: { marginBottom: '3px', fontSize: '9px', color: colorVars['--color-text-warning'] },
  answeredQuestion: { marginBottom: '6px', fontSize: textSizeVars['--font-size-xs'], lineHeight: 1.4 },
  answeredText: { fontSize: '10.5px', color: colorVars['--color-text-secondary'] },
  parts: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
    paddingBlock: spacingVars['--spacing-2'],
    paddingInline: spacingVars['--spacing-3'],
    borderTopWidth: borderVars['--border-width'],
    borderTopStyle: 'solid',
    borderTopColor: colorVars['--color-border'],
    backgroundColor: colorVars['--color-background-card'],
  },
  /** 참가자 칩 — `.chat-item` 기본 모양 위에 얹는 알약 모양. */
  part: {
    display: 'flex',
    alignItems: 'center',
    gap: spacingVars['--spacing-2'],
    flexShrink: 0,
    backgroundColor: 'rgb(255 255 255 / 0.03)',
    color: colorVars['--color-text-secondary'],
    textAlign: 'left',
    cursor: 'pointer',
    lineHeight: 1.4,
    justifyContent: 'flex-start',
    width: 'auto',
    height: 'auto',
    paddingBlock: '3px',
    paddingInline: spacingVars['--spacing-2'],
    borderWidth: borderVars['--border-width'],
    borderStyle: 'solid',
    borderColor: colorVars['--color-border'],
    borderRadius: radiusVars['--radius-full'],
    fontSize: '10px',
    whiteSpace: 'nowrap',
  },
  partDot: {
    flexShrink: 0,
    width: '6px',
    height: '6px',
    marginTop: '4px',
    borderRadius: '50%',
    backgroundColor: colorVars['--color-text-accent'],
  },
  partName: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  menu: {
    position: 'absolute',
    left: spacingVars['--spacing-2'],
    right: spacingVars['--spacing-2'],
    bottom: '100%',
    marginBottom: spacingVars['--spacing-1-5'],
    maxHeight: '220px',
    overflow: 'auto',
    padding: spacingVars['--spacing-1'],
    borderWidth: borderVars['--border-width'],
    borderStyle: 'solid',
    borderColor: colorVars['--color-border-control'],
    borderRadius: radiusVars['--radius-element'],
    backgroundColor: colorVars['--color-background-popover'],
    zIndex: 20,
  },
  menuClosed: { display: 'none' },
  menuItem: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: '1px',
    width: '100%',
    height: 'auto',
    paddingBlock: '5px',
    paddingInline: '7px',
    borderRadius: radiusVars['--radius-inner'],
    fontSize: textSizeVars['--font-size-sm'],
    whiteSpace: 'nowrap',
  },
  menuItemActive: { backgroundColor: colorVars['--color-overlay-pressed'] },
  menuItemOff: { cursor: 'default', opacity: 0.65 },
  menuItemTitle: { fontSize: '10.5px' },
  menuItemDetail: { fontSize: '9px', color: colorVars['--color-text-secondary'] },
});

export function ProjectRoom(): ReactElement {
  const { status, settings, rooms, sessionsByGroup, projectSessions } = useApp();
  const projects = status?.projects ?? [];
  const projectId = selectedProjectId(projects, settings.lastProjectId);
  const project = projects.find((candidate) => candidate.id === projectId) ?? null;
  const room = projectId === null ? null : (rooms[projectId] ?? null);
  const groupCount = status === null || projectId === null ? 0 : status.groups.filter((group) => group.projectId === projectId).length;
  const deleting = project !== null && project.deleting !== null;
  const roleOf = (sessionId: string): string | null =>
    askerRoleLabel(sessionId, { projects: status?.projects ?? [], sessionsByGroup, projectSessions });

  const [text, setText] = useDraft(roomDrafts, projectId);
  /** 초안을 다시 여는 자리(화면 전환·프로젝트 전환)는 끝이다 — 커서가 없으면 @ 메뉴가 저절로 열린다(결정 D5). */
  const [caret, setCaret] = useState(() => text.length);
  const [focused, setFocused] = useState(false);
  /** 처음 여는 초안이 `@이름` 으로 끝나도 메뉴가 저절로 열리지 않게 그때는 닫힌 채로 시작한다(결정 D5). */
  const [dismissed, setDismissed] = useState(() => mentionToken(text, text.length) !== null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [restartError, setRestartError] = useState<string | null>(null);
  const sendStatus = useSendStatus(roomSendStatus, projectId);
  const sending = sendStatus.locked;

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const pendingCaret = useRef<number | null>(null);
  /** 지금 보고 있는 프로젝트. 전송 결과가 도착했을 때 그 방의 입력만 정리한다. */
  const viewingProjectId = useRef(projectId);

  // 프로젝트를 바꾸면 그 방의 초안이 보인다. 커서는 끝, @ 메뉴는 닫힌 채로 — 전송 상태·오류는 보낸 프로젝트에 남는다(결정 D3·D5).
  useEffect(() => {
    const draft = projectId === null ? '' : roomDrafts.get(projectId);
    setCaret(draft.length);
    setDismissed(mentionToken(draft, draft.length) !== null);
    setRestartError(null);
  }, [projectId]);

  useEffect(() => {
    viewingProjectId.current = projectId;
  }, [projectId]);

  // 새 줄이 오면 맨 아래로 — 방은 채팅처럼 최신이 아래다.
  const entryCount = room === null ? 0 : room.entries.length;
  useEffect(() => {
    const log = logRef.current;
    if (log !== null) log.scrollTop = log.scrollHeight;
  }, [entryCount, projectId]);

  // 후보를 고른 뒤 커서를 삽입 위치 뒤로 돌린다.
  useEffect(() => {
    const target = pendingCaret.current;
    const input = inputRef.current;
    if (target === null || input === null) return;
    pendingCaret.current = null;
    input.focus();
    input.setSelectionRange(target, target);
    setCaret(target);
  }, [text]);

  const participants = room === null ? [] : room.participants;
  const token = mentionToken(text, caret);
  const menuOpen = focused && token !== null && !dismissed;
  const candidates = menuOpen && token !== null ? mentionCandidates(participants, token.query) : [];
  const active = candidates.length === 0 ? -1 : Math.min(activeIndex, candidates.length - 1);
  const optionId = (index: number): string => `room-opt-${String(index)}`;
  const readOnly = project === null || deleting;

  const pick = (name: string): void => {
    if (token === null) return;
    const next = insertMention(text, token, name);
    setText(next.text);
    pendingCaret.current = next.caret;
    setDismissed(false);
  };

  const pickParticipant = (name: string): void => {
    const next = replaceLeadingMention(text, name);
    setText(next.text);
    pendingCaret.current = next.caret;
    setDismissed(true);
  };

  const submit = async (): Promise<void> => {
    const sentProjectId = projectId;
    if (sentProjectId === null || readOnly || sending || text.trim() === '') return;
    // 보내는 동안 더 쓴 글이 있으면 지우지 않는다 — 성공했을 때 이 원문과 비교한다(결정 D4).
    const sentDraft = text;
    const client = readApi();
    if (client === null) return;
    // 같은 렌더에서 Enter 가 두 번 처리돼도 저장소의 잠금이 먼저 막는다.
    if (roomSendStatus.get(sentProjectId).locked) return;
    roomSendStatus.set(sentProjectId, { text: '보내는 중…', kind: '', locked: true });
    try {
      const result = await client.invoke('bots:send', { projectId: sentProjectId, text });
      if (result.ok) {
        // 보낸 방의 초안은 보는 중이 아니어도 지운다(결정 D4).
        roomDrafts.clearIf(sentProjectId, sentDraft);
        roomSendStatus.set(sentProjectId, { text: '', kind: '', locked: false });
        return;
      }
      const message = result.error ?? '전송하지 못했습니다.';
      if (!keepsDraft(message) && viewingProjectId.current === sentProjectId) roomDrafts.set(sentProjectId, '');
      roomSendStatus.set(sentProjectId, { text: message, kind: 'err', locked: false });
    } catch {
      roomSendStatus.set(sentProjectId, { text: '전송하지 못했습니다.', kind: 'err', locked: false });
    } finally {
      const current = roomSendStatus.get(sentProjectId);
      if (current.locked) roomSendStatus.set(sentProjectId, { ...current, locked: false });
    }
  };

  const restart = async (): Promise<void> => {
    if (projectId === null) return;
    const client = readApi();
    if (client === null) return;
    try {
      const result = await client.invoke('project:restart-bot', { projectId });
      setRestartError(result.ok ? null : (result.error ?? '알 수 없는 오류'));
    } catch {
      setRestartError('알 수 없는 오류');
    }
  };

  const answer = async (entry: RoomEntry, item: QuestionItem, labels: string[]): Promise<string | null> => {
    if (projectId === null || entry.kind !== 'question') return '답변을 보내지 못했습니다.';
    const client = readApi();
    if (client === null) return '답변을 보내지 못했습니다.';
    try {
      const result = await client.invoke('harness:answer', {
        questionId: entry.question.id,
        answer: { [item.header]: labels },
        // 봇의 질문(프로젝트 범위)만 프로젝트 id 로 찾는다. 그룹 허브의 질문은 그룹 범위 기록에 있다.
        ...(entry.groupId === null ? { projectId } : {}),
      });
      return result.ok ? null : (result.error ?? '답변을 보내지 못했습니다.');
    } catch {
      return '답변을 보내지 못했습니다.';
    }
  };

  const pill = project === null ? null : botPill(project);
  const banner = project === null ? null : botBanner(project, restartError);
  const sessionCount = roleSessionCount(participants);
  const placeholder = composerPlaceholder({ hasProject: project !== null, deleting });

  return (
    <div className={cx('chat-main', chatStyles.main)}>
      <div className={cx('chat-head', chatStyles.head)}>
        <span className={cx('who', chatStyles.who)} id="room-who">
          {project === null ? '프로젝트 없음' : project.name}
        </span>
        {pill === null ? null : (
          <span className={pillClassName(pill.tone)} id="room-pill">
            <span className={pillDotClassName()} />
            {pill.label}
          </span>
        )}
        <span className={cx('meta', chatStyles.meta)} id="room-meta">
          {project === null ? '' : `그룹 ${String(groupCount)} · 세션 ${String(sessionCount)}`}
        </span>
      </div>
      {banner === null ? null : (
        <div className={cx('banner', chatStyles.banner)} id="room-banner">
          <span className={cx('dot', chatStyles.bannerDot)} />
          <span id="room-banner-text">{banner}</span>
          {deleting ? null : (
            <button
              className="btn ghost"
              id="room-restart"
              type="button"
              onClick={() => {
                void restart();
              }}
            >
              봇 다시 시작
            </button>
          )}
        </div>
      )}
      <div className={cx('chat-log room-log', chatStyles.log, styles.log)} id="room-log" role="log" aria-label="전체 대화" ref={logRef}>
        {project === null ? (
          <p className={cx('empty', atoms.empty)}>
            프로젝트가 없습니다. 프로젝트를 만들면 봇이 시작됩니다.
            <br />
            <button
              className="btn primary"
              type="button"
              id="room-project-new"
              onClick={() => {
                openDialog('project-create');
              }}
            >
              새 프로젝트
            </button>
          </p>
        ) : room === null || room.entries.length === 0 ? (
          <p className={cx('empty', atoms.empty)}>아직 대화가 없습니다. 봇에게 무엇을 만들지 알려 주세요.</p>
        ) : (
          room.entries.map((entry) => <RoomLine key={entry.id} entry={entry} roleOf={roleOf} onAnswer={(item, labels) => answer(entry, item, labels)} />)
        )}
      </div>
      <div id="room-parts" role="group" aria-label="참가자" {...stylex.props(styles.parts)}>
        {participants
          .filter((participant) => participant.kind !== 'user')
          .map((participant) => (
            <Button
              key={participant.id}
              type="button"
              variant="ghost"
              size="sm"
              className="chat-item"
              xstyle={styles.part}
              data-part={participant.name}
              label={`${participant.name} · ${participantKindLabel(participant.kind)}`}
              onClick={() => {
                pickParticipant(participant.name);
              }}
            >
              <span className={cx('d', styles.partDot)} />
              <span className={cx('chat-name', styles.partName)}>
                {participant.name}
              </span>
            </Button>
          ))}
      </div>
      <form
        className={cx('composer', chatStyles.composer)}
        id="room-composer"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div
          id="room-menu"
          role="listbox"
          aria-label="참가자 후보"
          {...stylex.props(styles.menu, !menuOpen && styles.menuClosed)}
        >
          {candidates.length === 0 ? (
            <div
              className="ref-item"
              role="option"
              aria-disabled="true"
              aria-selected="false"
              id="room-opt-empty"
              {...stylex.props(styles.menuItem, styles.menuItemOff)}
            >
              <span {...stylex.props(styles.menuItemTitle)}>일치하는 참가자가 없습니다</span>
            </div>
          ) : (
            candidates.map((candidate, index) => (
              <Button
                key={candidate.id}
                type="button"
                variant="ghost"
                size="sm"
                role="option"
                id={optionId(index)}
                data-name={candidate.name}
                aria-selected={index === active}
                tabIndex={-1}
                xstyle={index === active ? [styles.menuItem, styles.menuItemActive] : styles.menuItem}
                label={`@${candidate.name} · ${participantKindLabel(candidate.kind)}`}
                // 클릭 전에 입력창이 포커스를 잃으면 메뉴가 먼저 닫힌다.
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  pick(candidate.name);
                }}
              >
                <span {...stylex.props(styles.menuItemTitle)}>@{candidate.name}</span>
                <span {...stylex.props(styles.menuItemDetail)}>{participantKindLabel(candidate.kind)}</span>
              </Button>
            ))
          )}
        </div>
        <textarea
          ref={inputRef}
          id="room-input"
          {...stylex.props(chatStyles.roomTextarea)}
          rows={2}
          value={text}
          disabled={readOnly}
          placeholder={placeholder}
          role="combobox"
          aria-autocomplete="list"
          aria-controls="room-menu"
          aria-expanded={menuOpen ? 'true' : 'false'}
          aria-activedescendant={menuOpen && active >= 0 ? optionId(active) : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setCaret(event.target.selectionStart);
            setDismissed(false);
            setActiveIndex(0);
          }}
          onSelect={(event) => {
            setCaret(event.currentTarget.selectionStart);
          }}
          onFocus={() => {
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
          }}
          onKeyDown={(event) => {
            // 한글 조합 중 판정은 `refMenuKeyAction` 이 한다(채팅 입력창과 같은 규칙).
            const composing = event.nativeEvent.isComposing || event.keyCode === 229;
            const action = refMenuKeyAction({
              key: event.key,
              shiftKey: event.shiftKey,
              composing,
              open: menuOpen,
              activeIndex: active,
              count: candidates.length,
            });
            if (action.type === 'move') {
              event.preventDefault();
              setActiveIndex(action.index);
              return;
            }
            if (action.type === 'select') {
              const chosen = candidates[action.index];
              event.preventDefault();
              if (chosen !== undefined) pick(chosen.name);
              return;
            }
            if (action.type === 'close') {
              event.preventDefault();
              setDismissed(true);
              return;
            }
            if (composing) return;
            if (event.key !== 'Enter' || event.shiftKey) return;
            event.preventDefault();
            void submit();
          }}
        />
        <div className={cx('composer-foot', chatStyles.composerFoot)}>
          <span className={sendStatus.kind === '' ? 'status' : `status ${sendStatus.kind}`} style={{ marginLeft: 'auto' }} id="room-status" role="status">
            {sendStatus.text}
          </span>
          <Button className="btn primary" type="submit" id="room-send" variant="primary" label="전송" isDisabled={readOnly || sending || text.trim() === ''} />
        </div>
      </form>
    </div>
  );
}

/** 방의 줄 하나. 보낸이 : @받는이 본문 — 모든 층의 대화가 같은 모양이다(결정 14). 말풍선은 세션 대화와 같은 클래스를 쓴다(결정 7). */
function RoomLine(props: {
  entry: RoomEntry;
  roleOf: (sessionId: string) => string | null;
  onAnswer: (item: QuestionItem, labels: string[]) => Promise<string | null>;
}): ReactElement {
  const { entry } = props;
  if (entry.kind === 'question') {
    const record = entry.question;
    const first = record.questions[0];
    return (
      <div className={cx('room-q', styles.question)}>
        <div className={cx('room-line to-user', styles.line)}>
          <span {...stylex.props(styles.time)}>{clockOf(entry.at)}</span>
          <span {...stylex.props(styles.lineBody)}>
            <span {...stylex.props(styles.from)}>{entry.from}</span> : <span {...stylex.props(styles.to)}>@사용자</span>
          </span>
        </div>
        {record.status === 'pending' ? (
          <QuestionCardBody record={record} panel={false} askerRole={props.roleOf(record.sessionId)} onAnswer={props.onAnswer} />
        ) : (
          <div className={cx('chat-question is-answered', styles.answered)}>
            <div {...stylex.props(styles.answeredHeading)}>? {props.roleOf(record.sessionId) ?? '에이전트'} 질문 · {first === undefined ? '' : first.header} · 답변함</div>
            <div {...stylex.props(styles.answeredQuestion)}>{first === undefined ? '' : first.question}</div>
            <div {...stylex.props(styles.answeredText)}>
              답: {answerText(record.answer)}
              {record.answeredAt === null ? '' : ` · ${clockOf(record.answeredAt)}`}
            </div>
            {/* 답은 기록됐지만 세션 재개가 실패한 경우 — 카드가 답변함으로 바뀌어도 오류를 보여 준다. */}
            <AnswerError recordId={record.id} />
          </div>
        )}
      </div>
    );
  }
  const fromUser = entry.from === ROOM_USER;
  const className = ['msg', fromUser ? 'user' : 'agent-msg', 'room-line', !fromUser && entry.to === ROOM_USER ? 'to-user' : '', fromUser ? 'from-user' : '', entry.status === 'failed' ? 'failed' : '']
    .filter((name) => name !== '')
    .join(' ');
  const answerError = entry.status === 'failed' ? deliveryFailedMessage(entry.failureReason ?? DELIVERY_UNKNOWN_REASON) : null;
  const verifyNotice = fromUser ? null : /^검증 명령 `([^`]+)`를 등록했습니다\. \[설정에서 보기\]$/.exec(entry.body);
  const verifyCommand = verifyNotice?.[1] ?? null;
  const head = (
    <div className={cx('head', chatStyles.msgAgentHead)}>
      <span {...stylex.props(styles.from)}>{entry.from}</span> : <span {...stylex.props(styles.to)}>@{entry.to}</span>
      <span {...stylex.props(styles.time)}>{clockOf(entry.at)}</span>
    </div>
  );
  if (fromUser) {
    return (
      <div className={cx(className, chatStyles.msg, chatStyles.msgUser, styles.line)} data-via={entry.via}>
        <div className={cx('head', chatStyles.msgUserHead)}>
          <span {...stylex.props(styles.time)}>{clockOf(entry.at)}</span>
        </div>
        {/* 보낸이는 사용자뿐이라 머리에는 시각만 두고 본문 앞에 받는이를 붙인다(목업과 같은 모양). */}
        <div className={cx('bubble', chatStyles.msgUserBubble)}>
          <span {...stylex.props(styles.to)}>@{entry.to}</span> {entry.body}
        </div>
        {answerError === null ? null : <span className={cx('msg-error rl-err', chatStyles.msgError, styles.lineError)}>{answerError}</span>}
      </div>
    );
  }
  return (
    <div className={cx(className, styles.line)} data-via={entry.via}>
      {head}
      <div className="bubble">
        {verifyCommand === null ? (
          entry.body
        ) : (
          <>
            {'검증 명령 '}
            <code {...stylex.props(styles.verifyCommand)}>{`\`${verifyCommand}\``}</code>
            {'를 등록했습니다. '}
            <button
              type="button"
              aria-label="설정에서 보기"
              {...stylex.props(styles.verifyLink)}
              onClick={() => openDialog('settings', { tab: 'verify' })}
            >
              [설정에서 보기]
            </button>
          </>
        )}
      </div>
      {answerError === null ? null : <span className={cx('msg-error rl-err', chatStyles.msgError, styles.lineError)}>{answerError}</span>}
    </div>
  );
}

function answerText(answer: Record<string, string[]> | null): string {
  if (answer === null) return '';
  return Object.values(answer)
    .map((labels) => labels.join(', '))
    .join(' / ');
}
