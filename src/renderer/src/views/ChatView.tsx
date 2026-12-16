/**
 * 대화 화면. 좌측 목록(전체 + 세션) + 우측 메시지/컴포저. 목업 `renderChat`(mock/index.html:1936-2040) 구조.
 * 메시지·전송·질문 응답은 chat/* 컴포넌트가 맡고, 여기서는 선택과 재조회 트리거만 관리한다.
 * `전체` 는 예전 Bots 화면이다(결정 1·5). 세션을 고르면 세션 대화, `전체` 를 고르면 프로젝트 방을 보여 준다.
 */
import { Badge, Button, Text } from '@astryxdesign/core';
import { useEffect, useState, type ReactElement } from 'react';
import { clockOf, shortModel } from '../board/layout.ts';
import { Composer } from '../chat/Composer.tsx';
import { MessageStream } from '../chat/MessageStream.tsx';
import { ProjectRoom } from '../chat/ProjectRoom.tsx';
import { QuestionCards } from '../chat/QuestionCards.tsx';
import { RoomListItem, SessionList } from '../chat/SessionList.tsx';
import { keepShownSession } from '../chat/live.ts';
import { useApp, useDispatch, useSelectedGroup, useSessions, useVisibleWorktrees } from '../state/hooks.ts';
import { isExternalSession } from '../state/selectors.ts';
import { selectedProjectId } from '../state/projects.ts';
import { SESSION_STATE_LABEL } from '../state/session-labels.ts';
import { chatStyles } from '../chat/chat.stylex.ts';
import { TerminalDock } from '../terminal/TerminalDock.tsx';
import { terminalStyles } from '../terminal/terminal.stylex.ts';
import { cx } from '../styles/cx.ts';
import { atoms } from '../styles/atoms.stylex.ts';

export function ChatView(): ReactElement {
  const { selection, sessionsByGroup, settings, status, chatRoom, projectSessions } = useApp();
  const actions = useDispatch();
  const group = useSelectedGroup();
  const worktrees = useVisibleWorktrees();
  const sessions = useSessions(group?.id ?? null);
  const [reloadKey, setReloadKey] = useState(0);

  const groupId = group?.id ?? null;
  useEffect(() => {
    if (groupId !== null) actions.loadSessions(groupId);
  }, [groupId, actions]);
  /** 이 그룹의 세션 목록이 이미 읽혔는지. 읽힌 뒤에야 '확정적으로 없음' 을 판단할 수 있다. */
  const sessionsKnown = groupId !== null && sessionsByGroup[groupId] !== undefined;

  const selectedId =
    selection.kind === 'session'
      ? selection.sessionId
      : (sessions.find((session) => !session.isAudit)?.id ?? sessions[0]?.id ?? null);
  // 사이드바·인스펙터와 같은 스코프를 쓴다(수용기준 22 의 "그 세션 채팅 인라인").
  // 그룹 스코프에서는 허브 세션의 질문을 보여준다.
  const resolvedId = selectedId ?? sessions.find((session) => session.isHub)?.id ?? null;
  // 세션 목록 푸시가 잠깐 비면(스캔 지연·일시 실패) 선택이 null 이 된다. 그때 마지막으로 보던 세션을
  // 유지해 대화 상태를 초기화하지 않는다 — AI-01: 공백 푸시가 로그를 비우고 로딩 표시·맨 아래로
  // 되돌려놓지 않게. 다만 그룹의 세션 목록이 읽혔는데 비었으면 세션이 정말 사라진 것이므로 기억을
  // 버린다 — 헤더(`세션 없음`)와 로그가 서로 다른 상태를 보이지 않게(최종 리뷰 MINOR 4).
  // 렌더 중에는 state 를 쓰지 않는다(폐기된 concurrent 렌더의 쓰기가 남는 결함). 기억값 갱신은 아래
  // effect 로만 하고, 렌더는 같은 규칙(`keepShownSession`)으로 지금 유효한지 다시 판정한다.
  const [lastShown, setLastShown] = useState<{ groupId: string | null; sessionId: string | null }>({
    groupId,
    sessionId: null,
  });
  useEffect(() => {
    setLastShown((previous) => {
      const nextShown = (): { groupId: string | null; sessionId: string | null } => {
        if (resolvedId !== null) return { groupId, sessionId: resolvedId };
        if (
          keepShownSession({
            sameGroup: previous.groupId === groupId,
            sessionsKnown,
            sessionCount: sessions.length,
          })
        ) {
          return previous;
        }
        return { groupId, sessionId: null };
      };
      const next = nextShown();
      // 값이 같으면 같은 객체를 돌려줘 다시 그리지 않는다.
      if (previous.groupId === next.groupId && previous.sessionId === next.sessionId) return previous;
      return next;
    });
  }, [groupId, resolvedId, sessionsKnown, sessions.length]);
  const keepLastShown = keepShownSession({
    sameGroup: lastShown.groupId === groupId,
    sessionsKnown,
    sessionCount: sessions.length,
  });
  const inlineSessionId = resolvedId ?? (keepLastShown ? lastShown.sessionId : null);
  // 목업 `.chat-head`(mock/index.html:647) — 선택한 세션의 제목·상태·모델/시각/토큰.
  // 프로젝트 봇 질의자는 그룹에 없어 `sessions` 에 없다. 선택된 세션이 질의자면 프로젝트 목록에서 찾는다(질의자세션 2단계).
  const projectSessionsFlat = Object.values(projectSessions).flat();
  const current =
    sessions.find((session) => session.id === selectedId) ??
    projectSessionsFlat.find((session) => session.id === selectedId) ??
    null;
  // 세션을 고른 적이 없으면 방을 본다. 세션을 고르면 그 세션 대화로 바뀌고 `전체` 를 누르면 돌아온다(결정 5).
  const showRoom = chatRoom || selectedId === null;
  const projects = status?.projects ?? [];
  const projectId = selectedProjectId(projects, settings.lastProjectId);
  const projectName = projects.find((project) => project.id === projectId)?.name ?? null;
  const pending = projectId === null ? 0 : (status?.pendingQuestions.byProject[projectId] ?? 0);
  const external = current !== null && isExternalSession(current, worktrees);

  return (
    <div className={cx('chat-ws', terminalStyles.chatWs)}>
      <div className={cx('chat', chatStyles.chat, terminalStyles.chatInWs)}>
        {/* 목업 구조: .chat-side(목록 패널) + .chat-main(mock/index.html:643-656). */}
        <div className={cx('chat-side', chatStyles.side)}>
          <div className={cx('side-head', chatStyles.sideHead)}>
            <Text type="label" color="secondary">
              세션
            </Text>
          </div>
          <div className="chat-list" role="group" aria-label="세션 목록">
            <RoomListItem active={showRoom} projectName={projectName} pending={pending} onSelect={actions.openRoom} />
            {sessions.length === 0 ? (
              <div className={cx('hint', atoms.hint)}>세션이 없습니다. 사이드바에서 새 세션을 시작하세요.</div>
            ) : (
              <SessionList sessions={sessions} selectedId={selectedId} />
            )}
          </div>
        </div>
        {showRoom ? (
          <ProjectRoom />
        ) : (
          <div className={cx('chat-main', chatStyles.main)}>
            <div className={cx('chat-head', chatStyles.head)}>
              <span className={cx('who', chatStyles.who)}>
                <Text type="body" weight="semibold">
                  {current === null ? '세션 없음' : current.title}
                </Text>
              </span>
              {current === null ? null : (
                <Badge
                  className={`pill ${current.state}`}
                  variant={stateVariant(current.state)}
                  label={SESSION_STATE_LABEL[current.state]}
                  icon={<span className="d" />}
                />
              )}
              <span className={cx('meta', chatStyles.meta)}>
                <Text type="supporting">
                  {current === null
                    ? ''
                    : `${shortModel(current.model)} · ${clockOf(current.startedAt)}–${clockOf(current.lastActivityAt)} · ${String(current.usage.input + current.usage.output)} tok`}
                </Text>
              </span>
              {current === null ? null : (
                <span data-act="open-terminal">
                  <Button
                    label="터미널로 보기"
                    size="sm"
                    isDisabled={external}
                    onClick={() => {
                      actions.viewTerminal(current.id);
                    }}
                  />
                </span>
              )}
            </div>
            <MessageStream
              sessionId={inlineSessionId}
              reloadKey={reloadKey}
              footer={<QuestionCards sessionId={inlineSessionId} />}
            />
            <Composer
              sessionId={selectedId}
              groupId={current?.projectId != null ? null : groupId}
              onSent={() => {
                setReloadKey((key) => key + 1);
              }}
            />
          </div>
        )}
      </div>
      <TerminalDock />
    </div>
  );
}

function stateVariant(state: keyof typeof SESSION_STATE_LABEL): 'warning' | 'success' | 'neutral' | 'error' {
  if (state === 'running') return 'warning';
  if (state === 'done') return 'success';
  if (state === 'failed') return 'error';
  return 'neutral';
}
