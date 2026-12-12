/**
 * 대화 로그. 목업 `renderChat` 의 턴 조립과 `turnHTML`/`thinkHTML`/`toolParts`/`toolIcon`
 * (mock/index.html:2030-2083) 을 JSX 로 옮겼다.
 * 메시지는 `pi:messages` 로 읽고, 세션 파일 경고는 로그 위 1줄로 표시한다(acceptance 21행).
 */
import { Text } from '@astryxdesign/core';
import * as stylex from '@stylexjs/stylex';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type {
  AgentMessageRecord,
  GraphPiApi,
  PiMessage,
  PiWarning,
  PiWarningKind,
} from '../../../shared/contract/index.ts';
import { clockOf } from '../board/layout.ts';
import { useApp } from '../state/hooks.ts';
import {
  agentMessageLabel,
  agentMessagesOf,
  consumeScrollPlan,
  findSession,
  harnessRowId,
  isLatestRead,
  isNearBottom,
  isOutgoingAgentMessage,
  nextGrowthSignature,
  piRowId,
  pickAnchor,
  readCommit,
  resolveAnchor,
  scrollPlanAfterRead,
  turnRows,
  turnsOf,
  uniqueRowKeys,
  type PendingScroll,
  type ReadRequest,
  type RowBox,
  type ScrollMetrics,
  type Turn,
  type TurnRowIds,
} from './live.ts';
import { chatStyles } from './chat.stylex.ts';
import { cx } from '../styles/cx.ts';
import { atoms } from '../styles/atoms.stylex.ts';

/** 한 번에 읽는 메시지 수 상한. task 계약(pi:messages 의 limit)을 그대로 쓴다. */
const MESSAGE_LIMIT = 200;

/** 상태 파일 경고 종류의 한국어 표기. 경고가 1줄에 들어가야 해서 짧게 쓴다. */
const WARNING_KIND: Record<PiWarningKind, string> = {
  'unknown-record-type': '알 수 없는 레코드',
  'malformed-line': '깨진 줄',
  'unsupported-format-version': '지원하지 않는 형식',
  'outside-workspace': '워크스페이스 밖 경로',
  'unreadable-file': '읽을 수 없는 파일',
};

/**
 * preload 가 노출한 표면을 읽는다. 단위 환경에는 `window` 자체가 없고, preload 없이 뜬 창에는
 * `window.api` 가 없다 — 호출부는 null 이면 조용히 빈 상태를 유지한다(app-store 와 같은 방어).
 */
export function readApi(): GraphPiApi | null {
  if (typeof window === 'undefined') return null;
  // SAFETY: Window.api 는 preload 없이도 undefined 일 수 있다. 선언이 필수 필드라 부재를 타입으로 표현할 수 없다.
  const candidate: unknown = (window as unknown as { api?: GraphPiApi }).api;
  if (typeof candidate !== 'object' || candidate === null) return null;
  return candidate as GraphPiApi;
}

/** 목업 `toolParts`(mock/index.html:2013-2021): 첫 행이 명령, 이후 `→` 결과. */
function toolParts(text: string): { name: string; out: string } {
  const lines = text.split('\n');
  const name = lines[0] ?? '';
  const out = lines.slice(1).join('\n').replace(/^→\s*/, '').trim();
  return { name, out };
}

/** 목업 `toolIcon`(mock/index.html:2023-2029) 문자표를 그대로 쓴다. */
function toolIcon(name: string): string {
  if (/playwright|test/i.test(name)) return '✓';
  if (/merge|worktree|branch/i.test(name)) return '⎇';
  if (/build|compile/i.test(name)) return '▣';
  if (/read|grep|rg /i.test(name)) return '◉';
  return '▸';
}

/** 사용량은 메시지 우측에 작게 붙인다(목업의 `.answer-at` 자리). 1000 이상은 k 로 줄인다. */
function shortCount(value: number): string {
  if (value < 1000) return String(value);
  return `${(value / 1000).toFixed(1)}k`;
}

function usageText(message: PiMessage): string {
  if (message.usage === null) return clockOf(message.at);
  return `${clockOf(message.at)} · in ${shortCount(message.usage.input)} · out ${shortCount(
    message.usage.output,
  )}`;
}

/** 스크롤 컨테이너의 지금 값. `isNearBottom` 판정에 쓴다. */
function metricsOf(log: HTMLElement): ScrollMetrics {
  return { scrollTop: log.scrollTop, scrollHeight: log.scrollHeight, clientHeight: log.clientHeight };
}

/**
 * 화면에 그려진 메시지 행과 그 오프셋. `data-row-id` 는 다시 그린 뒤 같은 행을 찾는 식별자다 —
 * 목록이 200개 상한으로 잘려도 읽던 행을 붙잡으려면 index 가 아니라 메시지 id 여야 한다.
 * Pi 행과 에이전트 행은 `piRowId`/`harnessRowId` 로 접두를 달리해 id 가 겹쳐도 서로 구분된다.
 */
function rowsOf(log: HTMLElement): RowBox[] {
  const top = log.getBoundingClientRect().top;
  const rows: RowBox[] = [];
  for (const element of log.querySelectorAll<HTMLElement>('[data-row-id]')) {
    const id = element.dataset['rowId'];
    if (id === undefined || id === '') continue;
    const rect = element.getBoundingClientRect();
    rows.push({ id, offset: rect.top - top, height: rect.height });
  }
  return rows;
}

export function MessageStream(props: {
  sessionId: string | null;
  /** 전송 성공 등으로 다시 읽어야 할 때 증가한다. */
  reloadKey: number;
  /** 로그 끝에 붙일 노드(에이전트 질문 카드). */
  footer?: ReactNode;
}): ReactElement {
  const sessionId = props.sessionId;
  const reloadKey = props.reloadKey;
  // 에이전트 메시지(수용기준 24·25): 이 세션이 보내거나 받은 메시지를 Pi 로그 뒤에 이어 붙인다.
  const app = useApp();
  const harness = app.harness;
  // 세션 목록은 3초마다 푸시된다(src/main/ipc.ts:445-458 sync → rememberSessions → push). 그 목록에
  // 실린 기존 필드(수정 시각·usage)가 바뀌면 세션 파일이 자란 것이다 — 별도 폴링 없이 이 값으로
  // 다시 읽는다(AI-01). 판정 근거는 chat/live.ts 주석 참고.
  const session = findSession(app.sessionsByGroup, sessionId, app.settings.lastGroupId);
  // 목록에서 잠시 빠진 푸시(지문 `''`)는 성장이 아니다 — 직전 지문을 유지해 재조회를 걸지 않는다.
  const growthRef = useRef('');
  const growth = nextGrowthSignature(growthRef.current, session);
  growthRef.current = growth;
  const agentMessages = agentMessagesOf(harness?.messages ?? [], sessionId);
  // 상태가 바뀌면(전달→실패) 행 높이가 달라지므로 마지막 상태까지 스크롤 키에 넣는다.
  const agentKey = agentMessages.map((message) => `${message.id}:${message.status}`).join('|');
  const [messages, setMessages] = useState<PiMessage[]>([]);
  const [warnings, setWarnings] = useState<PiWarning[]>([]);
  const [phase, setPhase] = useState<'idle' | 'loading' | 'loaded' | 'failed'>('idle');
  /** 자동 갱신이 실패했는지. 화면은 그대로 두고 한 줄로만 알린다. */
  const [refreshFailed, setRefreshFailed] = useState(false);
  /** 같은 지문 푸시에서 실패한 갱신을 한 번 더 시도하는 트리거. */
  const [retryKey, setRetryKey] = useState(0);
  const logRef = useRef<HTMLDivElement | null>(null);
  /**
   * 이 세션의 '첫 성공 읽기' 요청. 그 전에는 자동 갱신(live)이 아니다 — 개발 모드 StrictMode 의
   * effect 이중 실행이 첫 진입을 자동 갱신으로 오판하지 않도록 성공한 뒤에만 채운다.
   */
  const loadedRef = useRef<ReadRequest | null>(null);
  /** 가장 최근에 요청한 읽기. 늦게 도착한 이전 세션의 응답을 걸러낸다. */
  const requestRef = useRef<ReadRequest | null>(null);
  /**
   * 다시 읽은 결과에 묶인 스크롤 계획. `forMessages` 가 화면에 렌더된 배열과 같은 커밋에서만 소비한다 —
   * 새 읽기가 시작돼도 다른 세대의 계획을 덮어쓰지 않고, 아직 렌더되지 않은 결과의 계획을 다른 커밋이
   * 꺼내 쓰지 않는다(AI-01: 위를 읽는 중 바닥으로 튀는 결함의 원인).
   */
  const planRef = useRef<PendingScroll<PiMessage[]> | null>(null);
  /**
   * 지난 커밋 시점의 스크롤 값. 새 결과 없이 일어난 커밋에서 '바닥을 보고 있었는지' 를 콘텐츠가
   * 자라기 전 높이로 판단한다(맨 아래에 행이 붙었다고 늘 '바닥 아님' 으로 보지 않게).
   */
  const lastMetricsRef = useRef<ScrollMetrics | null>(null);
  /** 지금 화면에 적용된 메시지. 자동 갱신 결과를 적용할지 판단할 때 읽는다. */
  const messagesRef = useRef<PiMessage[]>([]);
  messagesRef.current = messages;
  /** 자동 갱신이 실패한 상태. 다음 푸시에서 한 번 더 시도할지 판단한다. */
  const failedRef = useRef(false);

  // 세션 목록은 3초마다 새 객체로 푸시된다. 실패해 둔 자동 갱신은 다음 푸시에서 한 번 다시 시도한다
  // (지문이 같아 아래 effect 의 의존성이 바뀌지 않는 경우를 메운다).
  const sessionsByGroup = app.sessionsByGroup;
  const pushRef = useRef(sessionsByGroup);
  useEffect(() => {
    if (pushRef.current === sessionsByGroup) return;
    pushRef.current = sessionsByGroup;
    if (failedRef.current) setRetryKey((key) => key + 1);
  }, [sessionsByGroup]);

  useEffect(() => {
    if (sessionId === null) {
      setMessages([]);
      setWarnings([]);
      setPhase('idle');
      setRefreshFailed(false);
      failedRef.current = false;
      loadedRef.current = null;
      requestRef.current = null;
      planRef.current = null;
      return;
    }
    const client = readApi();
    if (client === null) {
      // IPC 표면이 없는 단위 환경: 조용히 빈 상태로 둔다.
      setMessages([]);
      setWarnings([]);
      setPhase('idle');
      loadedRef.current = null;
      requestRef.current = null;
      planRef.current = null;
      return;
    }
    const request: ReadRequest = { sessionId, reloadKey };
    requestRef.current = request;
    // 이 세션의 첫 성공 읽기 뒤에만 '자동 갱신' 이다. 세션을 바꾸거나 전송 직후 다시 읽는 경우는
    // 기존 동작(로딩 표시 + 맨 아래)을 그대로 둔다.
    const previous = loadedRef.current;
    const live = previous !== null && previous.sessionId === sessionId && previous.reloadKey === reloadKey;
    let alive = true;
    if (!live) setPhase('loading');
    void (async () => {
      try {
        const result = await client.invoke('pi:messages', { sessionId, limit: MESSAGE_LIMIT });
        // 조기 반환 경로에서는 계획을 건드리지 않는다: 계획은 아래 성공 경로에서만 결과 배열에 묶여
        // 생기므로 이 읽기가 세운 계획은 아직 없다. 여기서 비우면 더 새 읽기의 계획을 지울 수 있다.
        if (!alive || !isLatestRead(requestRef.current, request)) return;
        // 읽기 자체는 성공했다. 결과를 적용할지(apply)와 무관하게 실패 표시를 해제한다 — 예전에는 버리는
        // 빈 결과의 조기 반환에서 이 부기를 건너뛰어 실패 배너가 남고 3초 푸시마다 재조회를 반복했다.
        const commit = readCommit({
          live,
          previousCount: messagesRef.current.length,
          nextCount: result.messages.length,
        });
        if (commit.clearFailure) {
          failedRef.current = false;
          setRefreshFailed(false);
        }
        // 일시적인 빈 목록 푸시가 이미 그린 로그를 지우지 않게 한다.
        if (!commit.apply) return;
        // 스크롤은 적용 시점에 실제로 보이는 위치로 정한다(읽는 동안 사용자가 움직였으면 그 위치를 존중).
        const log = logRef.current;
        const metrics = log === null ? null : metricsOf(log);
        const stick = metrics === null ? false : isNearBottom(metrics);
        const anchor = live && !stick && log !== null ? pickAnchor(rowsOf(log), log.clientHeight) : null;
        planRef.current = {
          forMessages: result.messages,
          plan: scrollPlanAfterRead({ live, stick, anchor }),
        };
        loadedRef.current = request;
        setMessages(result.messages);
        setWarnings(result.warnings);
        setPhase('loaded');
      } catch {
        if (!alive || !isLatestRead(requestRef.current, request)) return;
        // 자동 갱신 실패는 화면을 비우지 않는다. 계획을 비우고 한 줄로 알린 뒤 다음 푸시에서 다시 시도한다.
        if (live) {
          planRef.current = null;
          failedRef.current = true;
          setRefreshFailed(true);
          return;
        }
        failedRef.current = false;
        setRefreshFailed(false);
        planRef.current = null;
        setMessages([]);
        setWarnings([]);
        setPhase('failed');
      }
    })();
    return () => {
      alive = false;
    };
  }, [sessionId, reloadKey, growth, retryKey]);

  // 목업은 렌더 후 `chat-log.scrollTop = scrollHeight`(mock/index.html:2009). 같은 동작을 effect 로 옮겼다.
  // 자동 갱신으로 다시 읽었고 위를 보고 있으면 읽던 행(앵커)의 오프셋을 그대로 되돌린다(AI-01).
  // pi:messages 는 마지막 200개만 주므로 앞쪽 행이 DOM 에서 빠진다 — raw scrollTop 복원은 자리가 밀린다.
  // 레이아웃 단계에서 처리해 잘못된 위치가 한 프레임이라도 그려지지 않게 한다.
  useLayoutEffect(() => {
    const log = logRef.current;
    if (log === null) return;
    const metrics = metricsOf(log);
    const previous = lastMetricsRef.current;
    lastMetricsRef.current = metrics;
    // 새 결과 없이 일어난 커밋(에이전트 메시지·배너)에서 '바닥을 보고 있었는지' 는 지난 커밋의
    // 높이로 판단한다 — 방금 붙은 행 높이 때문에 늘 '바닥 아님' 이 되지 않게.
    const wasNearBottom = isNearBottom(
      previous === null ? metrics : { ...metrics, scrollHeight: previous.scrollHeight },
    );
    const decision = consumeScrollPlan(planRef.current, messages, wasNearBottom);
    planRef.current = decision.pending;
    // 이번 커밋에는 쓸 계획이 없다(아직 렌더되지 않은 결과의 계획이거나, 위를 읽는 중인 커밋).
    if (decision.plan === null) return;
    if (decision.plan.kind === 'bottom') {
      log.scrollTop = log.scrollHeight;
      return;
    }
    const rows = rowsOf(log);
    const target = resolveAnchor(rows, decision.plan.anchor);
    if (target === null) return;
    const row = rows.find((candidate) => candidate.id === target.id);
    if (row === undefined) return;
    // 새 목록에서 같은 행의 오프셋이 계획한 값과 같아지도록 어긋난 만큼만 움직인다.
    log.scrollTop += row.offset - target.offset;
  }, [messages, agentKey]);

  const warning = warnings.length === 0 ? null : (warnings[0] ?? null);
  const turns = turnRows(turnsOf(messages));
  const agentRowIds = uniqueRowKeys(agentMessages.map((message) => message.id));

  const renderBody = (): ReactElement => {
    if (sessionId === null)
      return (
        <Text as="p" className={cx('empty', atoms.empty)}>
          세션이 없습니다. 새 세션을 시작하세요.
        </Text>
      );
    if (phase === 'loading')
      return (
        <Text as="p" className={cx('empty', atoms.empty)}>
          메시지를 읽는 중입니다…
        </Text>
      );
    if (phase === 'failed')
      return (
        <Text as="p" className={cx('empty', atoms.empty)}>
          메시지를 읽지 못했습니다.
        </Text>
      );
    if (turns.length === 0) {
      // 에이전트 메시지만 있어도 빈 상태 문구를 넣지 않는다(받은·보낸 채팅에 동시에 보여야 한다).
      return agentMessages.length === 0 ? (
        <Text as="p" className={cx('empty', atoms.empty)}>
          저장된 메시지가 없습니다.
        </Text>
      ) : (
        <></>
      );
    }
    return (
      <>
        {turns.map((row, index) => (
          <TurnView key={row.ids.key} turn={row.turn} ids={row.ids} latest={index === turns.length - 1} />
        ))}
      </>
    );
  };

  return (
    <>
      {refreshFailed ? (
        <div className={cx('banner', chatStyles.banner)} role="status">
          <span className={cx('dot', chatStyles.bannerDot)} />
          새 메시지를 읽지 못했습니다 — 다음 갱신 때 다시 시도합니다
        </div>
      ) : null}
      {warning === null ? null : (
        <div className={cx('banner', chatStyles.banner)} title={`${warning.filePath}${warning.detail === '' ? '' : ` · ${warning.detail}`}`}>
          <span className={cx('dot', chatStyles.bannerDot)} />
          세션 파일 경고 {warnings.length}건 · {WARNING_KIND[warning.kind]}
          {warning.line === null ? '' : ` · ${warning.line}행`}
          {warnings.length > 1 ? ` 외 ${warnings.length - 1}건` : ''}
        </div>
      )}
      <div
        className={cx('chat-log', chatStyles.log)}
        ref={logRef}
        // 브라우저의 자동 스크롤 앵커링과 이중으로 보정하지 않는다(복원은 아래 앵커 계획이 맡는다).
        style={{ overflowAnchor: 'none' }}
      >
        {renderBody()}
        {agentMessages.map((message, index) => (
          <AgentMessageRow
            key={`agent:${agentRowIds[index] ?? 'row'}`}
            rowId={agentRowIds[index] ?? 'row'}
            message={message}
            sessionId={sessionId}
          />
        ))}
        {sessionId === null ? null : props.footer}
      </div>
    </>
  );
}

/** 목업 `turnHTML`(mock/index.html:2060-2077). */
function TurnView(props: { turn: Turn; ids: TurnRowIds; latest: boolean }): ReactElement {
  const turn = props.turn;
  if (turn.kind === 'divider') {
    return (
      <div className={cx('divider', chatStyles.divider)} data-row-id={props.ids.divider === null ? undefined : piRowId(props.ids.divider)}>
        {turn.message.text} · {clockOf(turn.message.at)}
      </div>
    );
  }

  const tools = turn.agent.filter((message) => message.role === 'tool');
  const answers = turn.agent.filter((message) => message.role === 'assistant');
  const hasThink = tools.length > 0 || answers.some((answer) => answer.think !== null && answer.think.trim() !== '');
  const stamp = turn.agent[0]?.at ?? '';

  return (
    <>
      {turn.user === null ? null : (
        <div className={cx('msg user', chatStyles.msg, chatStyles.msgUser)} data-row-id={props.ids.user === null ? undefined : piRowId(props.ids.user)}>
          <div className={cx('head', chatStyles.msgUserHead)}>
            <span>{clockOf(turn.user.at)}</span>
          </div>
          <div className={cx('bubble', chatStyles.msgUserBubble)}>{turn.user.text}</div>
        </div>
      )}
      {turn.agent.length === 0 ? null : (
        <div
          className={cx(`msg agent${props.latest ? ' is-new' : ''}`, chatStyles.msg, chatStyles.msgAgent, props.latest && chatStyles.msgNew)}
          data-row-id={props.ids.agent === null ? undefined : piRowId(props.ids.agent)}
        >
          {hasThink ? <ThinkBlock answers={answers} tools={tools} open={props.latest} at={stamp} /> : null}
          {answers.map((answer) => (
            <Fragment key={answer.id}>
              <div className={cx('answer', chatStyles.answer)}>{answer.text}</div>
              <div className={cx('answer-at', chatStyles.answerAt)}>{usageText(answer)}</div>
            </Fragment>
          ))}
        </div>
      )}
    </>
  );
}

/** 목업 `thinkHTML`(mock/index.html:2041-2058). `details` 접기/펼치기를 로컬 상태로 유지한다. */
function ThinkBlock(props: {
  answers: PiMessage[];
  tools: PiMessage[];
  open: boolean;
  at: string;
}): ReactElement {
  const [open, setOpen] = useState(props.open);
  const lines = props.answers
    .map((answer) => answer.think)
    .filter((line): line is string => line !== null && line.trim() !== '');
  // 목업은 think 가 없고 도구만 있으면 안내 문구 한 줄을 넣는다.
  const bodyLines = lines.length > 0
    ? lines
    : props.tools.length > 0
      ? ['요청을 확인하고 필요한 도구를 실행했습니다.']
      : [];
  const label = props.answers.length > 0 ? '사고 과정' : '대기 중';

  return (
    <details
      className={cx('think', chatStyles.think)}
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary {...stylex.props(chatStyles.thinkSummary)}>
        <span className={cx('brain', chatStyles.thinkBrain)}>✳</span>
        <span className="think-label">{label}</span>
        {props.tools.length > 0 ? <span className={cx('think-count', chatStyles.thinkCount)}>도구 {props.tools.length}개</span> : null}
        {props.at === '' ? null : <span className={cx('think-at', chatStyles.thinkAt)}>{clockOf(props.at)}</span>}
        <span className="chev">›</span>
      </summary>
      <div className={cx('think-body', chatStyles.thinkBody)}>
        {bodyLines.map((line, index) => (
          <p className={cx('think-line', chatStyles.thinkLine)} key={`think-${index}`}>
            {line}
          </p>
        ))}
        {props.tools.map((tool) => (
          <ToolRow key={tool.id} message={tool} />
        ))}
      </div>
    </details>
  );
}

function ToolRow(props: { message: PiMessage }): ReactElement {
  const parts = toolParts(props.message.text);
  return (
    <div className={cx('tool-row', chatStyles.toolRow)}>
      <span className={cx('ico', chatStyles.toolIcon)}>{toolIcon(parts.name)}</span>
      <span className={cx('name', chatStyles.toolName)} title={parts.name}>
        {parts.name}
      </span>
      <span className={cx('tool-at', chatStyles.toolAt)}>{clockOf(props.message.at)}</span>
      {parts.out === '' ? null : <span className={cx('out', chatStyles.toolOut)}>{parts.out}</span>}
    </div>
  );
}

/**
 * 에이전트 메시지 한 건. 보낸 세션과 받은 세션 채팅이 같은 레코드를 방향만 바꿔 그린다(수용기준 24).
 * 실패 사유는 보낸 세션에도 남아야 하므로 행 아래 한 줄로 붙인다(수용기준 25).
 */
function AgentMessageRow(props: {
  message: AgentMessageRecord;
  sessionId: string | null;
  /** 다른 행과 겹치지 않는 행 식별자(빈·중복 id 방어는 `turnRows` 와 같은 규칙). */
  rowId: string;
}): ReactElement {
  const out = isOutgoingAgentMessage(props.message, props.sessionId);
  return (
    <div className={cx(`msg agent-msg${out ? ' is-out' : ''}`, chatStyles.msg, chatStyles.msgAgentIn, out && chatStyles.msgAgentOut)} data-row-id={harnessRowId(props.rowId)}>
      <div className={cx('head', chatStyles.msgAgentHead)}>
        <span>{agentMessageLabel(props.message, props.sessionId)}</span>
        <span>{clockOf(props.message.createdAt)}</span>
      </div>
      <div className={cx('bubble', chatStyles.msgAgentBubble)}>{props.message.body}</div>
      {props.message.status === 'failed' ? (
        <div className={cx('msg-error', chatStyles.msgError)}>{props.message.failureReason ?? '전달하지 못했습니다'}</div>
      ) : null}
    </div>
  );
}
