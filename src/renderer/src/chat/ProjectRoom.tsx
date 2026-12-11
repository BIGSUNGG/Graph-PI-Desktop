/**
 * 대화 화면의 `전체` — 프로젝트 하나의 방. 예전 Bots 화면을 여기로 옮겼다(결정 1·2).
 *
 * - 방 내용(참가자·줄·질문)은 main 이 하네스 기록에서 계산해 `bots:room` 으로 준다(`src/main/bots/room.ts`). 여기서는 그리기만 한다.
 * - 입력은 `bots:send` 로 원문을 그대로 보낸다. `@받는이` 해석·`@Bot` 기본값·전달은 main 이 한다(결정 14·15).
 * - `@` 자동완성은 채팅 입력창과 같은 키보드 규칙(`refMenuKeyAction`)을 쓴다. 후보 판정은 `../views/bots-input.ts`.
 * - 프로젝트 선택은 사이드바(프로젝트 머리·그룹·워크트리·세션)가 정한다. 이 화면에는 프로젝트를 고르는 곳이 없다(결정 4).
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { DELIVERY_UNKNOWN_REASON, deliveryFailedMessage } from '../../../shared/bots/delivery.ts';
import { ROOM_USER } from '../../../shared/bots/names.ts';
import type { QuestionItem, RoomEntry } from '../../../shared/contract/index.ts';
import { clockOf } from '../board/layout.ts';
import { AnswerError, QuestionCardBody } from './QuestionCards.tsx';
import { readApi } from './MessageStream.tsx';
import { refMenuKeyAction } from './refMenuKeys.ts';
import { roomSendStatus, useSendStatus } from './send-status.ts';
import { openDialog } from '../dialogs/DialogHost.tsx';
import { useApp } from '../state/hooks.ts';
import { botBanner, botPill, composerPlaceholder, roleSessionCount, selectedProjectId } from '../state/projects.ts';
import { insertMention, keepsDraft, mentionCandidates, mentionToken, participantKindLabel, replaceLeadingMention } from '../views/bots-input.ts';

export function ProjectRoom(): ReactElement {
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
  const [restartError, setRestartError] = useState<string | null>(null);
  const sendStatus = useSendStatus(roomSendStatus, projectId);
  const sending = sendStatus.locked;

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const pendingCaret = useRef<number | null>(null);
  /** 지금 보고 있는 프로젝트. 전송 결과가 도착했을 때 그 방의 입력만 정리한다. */
  const viewingProjectId = useRef(projectId);

  // 프로젝트를 바꾸면 쓰던 입력은 그 방의 것이 아니다. 전송 상태·오류는 보낸 프로젝트에 남는다.
  useEffect(() => {
    setText('');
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
    const sentProjectId = projectId;
    if (sentProjectId === null || readOnly || sending || text.trim() === '') return;
    const client = readApi();
    if (client === null) return;
    // 같은 렌더에서 Enter 가 두 번 처리돼도 저장소의 잠금이 먼저 막는다.
    if (roomSendStatus.get(sentProjectId).locked) return;
    roomSendStatus.set(sentProjectId, { text: '보내는 중…', kind: '', locked: true });
    try {
      const result = await client.invoke('bots:send', { projectId: sentProjectId, text });
      if (result.ok) {
        if (viewingProjectId.current === sentProjectId) setText('');
        roomSendStatus.set(sentProjectId, { text: '', kind: '', locked: false });
        return;
      }
      const message = result.error ?? '전송하지 못했습니다.';
      if (!keepsDraft(message) && viewingProjectId.current === sentProjectId) setText('');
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
  const placeholder = composerPlaceholder({ hasProject: project !== null, deleting, orcaOk });

  return (
    <div className="chat-main">
      <div className="chat-head">
        <span className="who" id="room-who">
          {project === null ? '프로젝트 없음' : project.name}
        </span>
        {pill === null ? null : (
          <span className={`pill ${pill.tone}`} id="room-pill">
            <span className="d" />
            {pill.label}
          </span>
        )}
        <span className="meta" id="room-meta">
          {project === null ? '' : `그룹 ${String(groupCount)} · 세션 ${String(sessionCount)}`}
        </span>
      </div>
      {banner === null ? null : (
        <div className="banner" id="room-banner">
          <span className="dot" />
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
      <div className="chat-log room-log" id="room-log" role="log" aria-label="전체 대화" ref={logRef}>
        {project === null ? (
          <p className="empty">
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
          <p className="empty">아직 대화가 없습니다. 봇에게 무엇을 만들지 알려 주세요.</p>
        ) : (
          room.entries.map((entry) => <RoomLine key={entry.id} entry={entry} onAnswer={(item, labels) => answer(entry, item, labels)} />)
        )}
      </div>
      <div id="room-parts" role="group" aria-label="참가자">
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
      <form
        className="composer"
        id="room-composer"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div id="room-menu" role="listbox" aria-label="참가자 후보" className={menuOpen ? '' : 'hidden'}>
          {candidates.length === 0 ? (
            <div className="ref-item" role="option" aria-disabled="true" aria-selected="false" id="room-opt-empty">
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
          id="room-input"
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
        <div className="composer-foot">
          <span className={sendStatus.kind === '' ? 'status' : `status ${sendStatus.kind}`} id="room-status" role="status">
            {sendStatus.text}
          </span>
          <button className="btn primary" type="submit" id="room-send" disabled={readOnly || sending || text.trim() === ''}>
            전송
          </button>
        </div>
      </form>
    </div>
  );
}

/** 방의 줄 하나. 보낸이 : @받는이 본문 — 모든 층의 대화가 같은 모양이다(결정 14). 말풍선은 세션 대화와 같은 클래스를 쓴다(결정 7). */
function RoomLine(props: { entry: RoomEntry; onAnswer: (item: QuestionItem, labels: string[]) => Promise<string | null> }): ReactElement {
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
  const head = (
    <div className="head">
      <span className="rl-from">{entry.from}</span> : <span className="rl-to">@{entry.to}</span>
      <span className="rl-t">{clockOf(entry.at)}</span>
    </div>
  );
  if (fromUser) {
    return (
      <div className={className} data-via={entry.via}>
        <div className="head">
          <span className="rl-t">{clockOf(entry.at)}</span>
        </div>
        {/* 보낸이는 사용자뿐이라 머리에는 시각만 두고 본문 앞에 받는이를 붙인다(목업과 같은 모양). */}
        <div className="bubble">
          <span className="rl-to">@{entry.to}</span> {entry.body}
        </div>
        {entry.status === 'failed' ? (
          <span className="msg-error rl-err">{deliveryFailedMessage(entry.failureReason ?? DELIVERY_UNKNOWN_REASON)}</span>
        ) : null}
      </div>
    );
  }
  return (
    <div className={className} data-via={entry.via}>
      {head}
      <div className="bubble">{entry.body}</div>
      {entry.status === 'failed' ? (
        <span className="msg-error rl-err">{deliveryFailedMessage(entry.failureReason ?? DELIVERY_UNKNOWN_REASON)}</span>
      ) : null}
    </div>
  );
}

function answerText(answer: Record<string, string[]> | null): string {
  if (answer === null) return '';
  return Object.values(answer)
    .map((labels) => labels.join(', '))
    .join(' / ');
}
