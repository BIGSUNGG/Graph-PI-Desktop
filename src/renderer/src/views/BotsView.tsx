/**
 * Bots 화면. 프로젝트마다 방이 하나다(결정 3). 목업 `#view-bots`(mock/index.html:697-711)·`renderBots`(:2955-3010) 구조를 옮겼다.
 *
 * - 방 내용(참가자·줄·질문)은 main 이 하네스 기록에서 계산해 `bots:room` 으로 준다(`src/main/bots/room.ts`). 여기서는 그리기만 한다.
 * - 입력은 `bots:send` 로 원문을 그대로 보낸다. `@받는이` 해석·`@Bot` 기본값·전달은 main 이 한다(결정 14·15).
 * - `@` 자동완성은 채팅 입력창과 같은 키보드 규칙(`refMenuKeyAction`)을 쓴다. 후보 판정은 `bots-input.ts`.
 * - 프로젝트를 고르는 곳: 사이드바 프로젝트 목록(단위 18)이 생기기 전까지 이 화면의 선택 상자가 맡는다.
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { DELIVERY_UNKNOWN_REASON, deliveryFailedMessage } from '../../../shared/bots/delivery.ts';
import { ROOM_USER } from '../../../shared/bots/names.ts';
import type { QuestionItem, RoomEntry } from '../../../shared/contract/index.ts';
import { clockOf } from '../board/layout.ts';
import { QuestionCardBody } from '../chat/QuestionCards.tsx';
import { readApi } from '../chat/MessageStream.tsx';
import { refMenuKeyAction } from '../chat/refMenuKeys.ts';
import { openDialog } from '../dialogs/DialogHost.tsx';
import { useApp } from '../state/hooks.ts';
import { botBanner, botPill, composerPlaceholder, roleSessionCount, selectedProjectId } from '../state/projects.ts';
import { insertMention, keepsDraft, mentionCandidates, mentionToken, participantKindLabel, replaceLeadingMention } from './bots-input.ts';

export function BotsView(): ReactElement {
  const { status, settings, rooms } = useApp();
  const projects = status?.projects ?? [];
  const projectId = selectedProjectId(projects, settings.lastProjectId);
  const project = projects.find((candidate) => candidate.id === projectId) ?? null;
  const room = projectId === null ? null : (rooms[projectId] ?? null);
  const groupCount = status === null || projectId === null ? 0 : status.groups.filter((group) => group.projectId === projectId).length;
  const orcaOk = status === null || status.orca === 'ok';
  const deleting = project !== null && project.deleting !== null;

  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [restartError, setRestartError] = useState<string | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);
  // 보내는 도중 화면을 옮기면 이 컴포넌트는 사라진다. 늦게 온 결과로 사라진 컴포넌트에 setState 하지 않는다.
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const pendingCaret = useRef<number | null>(null);

  // 프로젝트를 바꾸면 쓰던 입력·오류는 그 방의 것이 아니다.
  useEffect(() => {
    setText('');
    setSendError('');
    setRestartError(null);
    setAnswerError(null);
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
  const optionId = (index: number): string => `bots-opt-${String(index)}`;
  const readOnly = project === null || deleting || !orcaOk;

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
    if (projectId === null || readOnly || sending || text.trim() === '') return;
    const client = readApi();
    if (client === null) return;
    setSending(true);
    try {
      const result = await client.invoke('bots:send', { projectId, text });
      if (result.ok) {
        setText('');
        setSendError('');
        return;
      }
      const message = result.error ?? '전송하지 못했습니다.';
      setSendError(message);
      if (!keepsDraft(message)) setText('');
    } catch {
      setSendError('전송하지 못했습니다.');
    } finally {
      setSending(false);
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

  const answer = async (entry: RoomEntry, item: QuestionItem, labels: string[]): Promise<boolean> => {
    if (projectId === null || entry.kind !== 'question') return false;
    const client = readApi();
    if (client === null) return false;
    try {
      const result = await client.invoke('harness:answer', {
        questionId: entry.question.id,
        answer: { [item.header]: labels },
        // 봇의 질문(프로젝트 범위)만 프로젝트 id 로 찾는다. 그룹 허브의 질문은 그룹 범위 기록에 있다.
        ...(entry.groupId === null ? { projectId } : {}),
      });
      if (!result.ok) {
        if (mounted.current) setAnswerError(result.error ?? '답변을 보내지 못했습니다.');
        return false;
      }
      if (mounted.current) setAnswerError(null);
      return true;
    } catch {
      if (mounted.current) setAnswerError('답변을 보내지 못했습니다.');
      return false;
    }
  };

  const pill = project === null ? null : botPill(project);
  const banner = project === null ? null : botBanner(project, restartError);
  const sessionCount = roleSessionCount(participants);
  const placeholder = composerPlaceholder({ hasProject: project !== null, deleting, orcaOk });

  return (
    <div className="chat">
      <div className="chat-side">
        <div className="side-head">참가자</div>
        <div id="bots-list">
          {participants
            .filter((participant) => participant.kind !== 'user')
            .map((participant) => (
              <button
                type="button"
                className="chat-item"
                key={participant.id}
                data-part={participant.name}
                title={participantKindLabel(participant.kind)}
                onClick={() => {
                  pickParticipant(participant.name);
                }}
              >
                <span className="d" />
                <span className="chat-name">{participant.name}</span>
              </button>
            ))}
        </div>
        <p className="hint">
          방에는 에이전트가 하네스 <code>say</code>로 남긴 말과 질문만 보입니다. 도구 호출·사고 기록은 표시하지 않습니다.
        </p>
      </div>
      <div className="chat-main">
        <div className="chat-head">
          <span className="who" id="bots-who">
            {project === null ? '프로젝트 없음' : project.name}
          </span>
          {pill === null ? null : (
            <span className={`pill ${pill.tone}`} id="bots-pill">
              <span className="d" />
              {pill.label}
            </span>
          )}
          <span className="meta" id="bots-meta">
            {project === null ? '' : `그룹 ${String(groupCount)} · 세션 ${String(sessionCount)}`}
          </span>
        </div>
        {banner === null ? null : (
          <div className="banner" id="bots-banner">
            <span className="dot" />
            <span id="bots-banner-text">{banner}</span>
            {deleting ? null : (
              <button
                className="btn ghost"
                id="bots-restart"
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
        <div className="chat-log room-log" id="bots-log" role="log" aria-label="Bots 방" ref={logRef}>
          {project === null ? (
            <p className="empty">
              프로젝트가 없습니다. 프로젝트를 만들면 봇이 시작됩니다.
              <br />
              <button
                className="btn primary"
                type="button"
                id="bots-project-new"
                onClick={() => {
                  openDialog('project-create');
                }}
              >
                새 프로젝트
              </button>
            </p>
          ) : room === null || room.entries.length === 0 ? (
            <p className="empty">아직 대화가 없습니다. 봇에게 무엇을 만들지 알려 주세요.</p>
          ) : (
            room.entries.map((entry) => <RoomLine key={entry.id} entry={entry} onAnswer={(item, labels) => answer(entry, item, labels)} />)
          )}
        </div>
        {answerError === null ? null : (
          <div className="status err" role="alert">
            {answerError}
          </div>
        )}
        <form
          className="composer"
          id="bots-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div id="bots-menu" role="listbox" aria-label="참가자 후보" className={menuOpen ? '' : 'hidden'}>
            {candidates.length === 0 ? (
              <div className="ref-item" role="option" aria-disabled="true" aria-selected="false" id="bots-opt-empty">
                <span className="ri-t">일치하는 참가자가 없습니다</span>
              </div>
            ) : (
              candidates.map((candidate, index) => (
                <button
                  key={candidate.id}
                  type="button"
                  role="option"
                  className="ref-item"
                  id={optionId(index)}
                  data-name={candidate.name}
                  aria-selected={index === active}
                  tabIndex={-1}
                  // 클릭 전에 입력창이 포커스를 잃으면 메뉴가 먼저 닫힌다.
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={() => {
                    pick(candidate.name);
                  }}
                >
                  <span className="ri-t">@{candidate.name}</span>
                  <span className="ri-d">{participantKindLabel(candidate.kind)}</span>
                </button>
              ))
            )}
          </div>
          <textarea
            ref={inputRef}
            id="bots-input"
            rows={2}
            value={text}
            disabled={readOnly}
            placeholder={placeholder}
            role="combobox"
            aria-autocomplete="list"
            aria-controls="bots-menu"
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
          <div className="composer-foot">
            <span className={sendError === '' ? 'status' : 'status err'} id="bots-status" role="alert">
              {sendError}
            </span>
            <button className="btn primary" type="submit" id="bots-send" disabled={readOnly || sending || text.trim() === ''}>
              전송
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** 방의 줄 하나. 보낸이 : @받는이 본문 — 모든 층의 대화가 같은 모양이다(결정 14). */
function RoomLine(props: { entry: RoomEntry; onAnswer: (item: QuestionItem, labels: string[]) => Promise<boolean> }): ReactElement {
  const { entry } = props;
  if (entry.kind === 'question') {
    const record = entry.question;
    const first = record.questions[0];
    return (
      <div className="room-q" data-question-id={record.id}>
        <div className="room-line to-user">
          <span className="rl-t">{clockOf(entry.at)}</span>
          <span className="rl-body">
            <span className="rl-from">{entry.from}</span> : <span className="rl-to">@사용자</span>
          </span>
        </div>
        {record.status === 'pending' ? (
          <QuestionCardBody record={record} panel={false} onAnswer={props.onAnswer} />
        ) : (
          <div className="chat-question is-answered">
            <div className="cq-h">? 에이전트 질문 · {first === undefined ? '' : first.header} · 답변함</div>
            <div className="cq-q">{first === undefined ? '' : first.question}</div>
            <div className="cq-a">
              답: {answerText(record.answer)}
              {record.answeredAt === null ? '' : ` · ${clockOf(record.answeredAt)}`}
            </div>
          </div>
        )}
      </div>
    );
  }
  const className = ['room-line', entry.from === ROOM_USER ? 'from-user' : '', entry.to === ROOM_USER ? 'to-user' : '', entry.status === 'failed' ? 'failed' : '']
    .filter((name) => name !== '')
    .join(' ');
  return (
    <div className={className} data-via={entry.via}>
      <span className="rl-t">{clockOf(entry.at)}</span>
      <span className="rl-body">
        <span className="rl-from">{entry.from}</span> : <span className="rl-to">@{entry.to}</span> {entry.body}
        {entry.status === 'failed' ? <span className="rl-err">{deliveryFailedMessage(entry.failureReason ?? DELIVERY_UNKNOWN_REASON)}</span> : null}
      </span>
    </div>
  );
}

function answerText(answer: Record<string, string[]> | null): string {
  if (answer === null) return '';
  return Object.values(answer)
    .map((labels) => labels.join(', '))
    .join(' / ');
}
