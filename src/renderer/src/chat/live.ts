/**
 * 대화 실시간 갱신(AI-01)의 순수 계산. DOM·store·React 의존이 없어 node 에서 그대로 돈다.
 *
 * 감지는 세션 목록 푸시에 실린 기존 계약 필드로만 한다. 세션 파일이 자라면 mtime 이 바뀌고
 * 그 값이 `PiSession.lastActivityAt` 으로 실린다(`src/main/pi/lineage.ts:88`
 * `new Date(file.mtimeMs).toISOString()`). assistant 응답이 늘면 usage 합계도 함께 바뀐다
 * (`src/main/pi/index.ts:86` `session.usage = stats.usage`). 계약에는 `sizeBytes`·`messageCount`
 * 가 없다(`PiSession`, `src/shared/contract/pi.ts:20-37`) — 그래서 이 두 필드의 조합을 쓴다.
 * `state` 는 활동 창(60초)만 지나도 바뀌어 파일 성장과 무관하므로 넣지 않는다
 * (`src/main/pi/session-file.ts:509-517` `stateOf`).
 */
import type { AgentMessageRecord, PiMessage, PiSession } from '../../../shared/contract/index.ts';

/** 바닥 판정 여유(px). 마지막 말풍선 높이 안쪽이면 '바닥을 보고 있다' 로 본다. */
export const BOTTOM_SLACK_PX = 48;

/**
 * 세션 파일 성장 지문. 값이 바뀌면 파일이 자란 것으로 보고 다시 읽는다.
 * 세션이 목록에 없으면 빈 문자열 — 이때는 다시 읽지 않는다.
 */
export function growthSignature(session: PiSession | null): string {
  if (session === null) return '';
  const { input, output, cacheRead, cacheWrite } = session.usage;
  return `${session.lastActivityAt}|${input}|${output}|${cacheRead}|${cacheWrite}`;
}

/**
 * 푸시마다 지문을 갱신하되, 세션이 목록에서 잠시 사라진 푸시(지문 `''`)는 성장으로 보지 않는다.
 * 그대로 두면 목록이 잠깐 비는 동안 지문이 `''` 로 흔들려 재조회가 걸리고, 빈 결과가 로그를 덮는다.
 */
export function nextGrowthSignature(previous: string, session: PiSession | null): string {
  const next = growthSignature(session);
  return next === '' ? previous : next;
}

/**
 * 세션 목록(그룹별)에서 세션 하나를 찾는다. 선택 세션이 어느 그룹에 있어도 찾아야 한다.
 *
 * 같은 id 사본이 여러 그룹 배열에 실릴 수 있다(그룹 전환 직후의 낡은 사본). 삽입 순서로 첫 사본을
 * 쓰면 낡은 쪽을 잡으므로, ① 지금 보고 있는 그룹의 사본을 먼저 보고 ② 그 안에서 `lastActivityAt`
 * 이 가장 큰(=파일이 가장 최근에 자란) 사본을 고른다. 동률이면 먼저 만난 사본을 쓴다.
 */
export function findSession(
  sessionsByGroup: Record<string, readonly PiSession[]>,
  sessionId: string | null,
  currentGroupId: string | null = null,
): PiSession | null {
  if (sessionId === null) return null;
  const copies: { groupId: string; session: PiSession }[] = [];
  for (const groupId of Object.keys(sessionsByGroup)) {
    const sessions = sessionsByGroup[groupId];
    if (sessions === undefined) continue;
    for (const session of sessions) {
      if (session.id === sessionId) copies.push({ groupId, session });
    }
  }
  if (copies.length === 0) return null;
  const current = currentGroupId === null ? [] : copies.filter((copy) => copy.groupId === currentGroupId);
  const pool = current.length > 0 ? current : copies;
  let best = pool[0]!.session;
  let bestAt = activityTime(best);
  for (const copy of pool) {
    const at = activityTime(copy.session);
    if (at > bestAt) {
      best = copy.session;
      bestAt = at;
    }
  }
  return best;
}

/** `lastActivityAt` 을 비교 가능한 숫자로. 형식이 깨진 값은 가장 오래된 것으로 본다. */
function activityTime(session: PiSession): number {
  const at = Date.parse(session.lastActivityAt);
  return Number.isNaN(at) ? 0 : at;
}

/**
 * 선택 세션이 목록에서 사라진 푸시에서 마지막으로 보던 세션을 유지할지(`ChatView` 의 기억값).
 *
 * - 같은 그룹이 아니면(그룹 전환) 유지하지 않는다 — 다른 그룹 아래에 이전 그룹의 대화가 남지 않게.
 * - 그룹의 세션 목록이 아직 읽히지 않았으면(`sessionsKnown: false`, 목록 키 없음) 일시 공백으로 보고
 *   유지한다 — 로딩 표시·맨 아래로 되돌리지 않는다.
 * - 목록이 읽혔는데 비었으면 세션이 정말 사라진 것이다 — 기억을 버려 헤더(`세션 없음`)와 로그가 서로
 *   다른 상태를 보이지 않게 한다(AI-01 최종 리뷰 MINOR 4).
 *
 * 한계: 스캔이 일시 실패해 빈 목록을 보낸 경우와 파일이 정말 지워진 경우는 렌더러가 구분할 근거가
 * 없다. 빈 목록은 '확정적 없음' 으로 보고 로그를 비운다(목록이 다시 오면 그때 읽는다).
 */
export function keepShownSession(input: {
  /** 기억값이 지금 그룹의 것인지. */
  sameGroup: boolean;
  /** 지금 그룹의 세션 목록을 이미 읽었는지(`sessionsByGroup` 에 키가 있는지). */
  sessionsKnown: boolean;
  /** 읽은 목록의 세션 수. */
  sessionCount: number;
}): boolean {
  if (!input.sameGroup) return false;
  return !(input.sessionsKnown && input.sessionCount === 0);
}

export type ScrollMetrics = {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
};

/** 사용자가 바닥 근처(`BOTTOM_SLACK_PX`)를 보고 있는지. 콘텐츠가 짧으면 항상 바닥으로 본다. */
export function isNearBottom(metrics: ScrollMetrics): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= BOTTOM_SLACK_PX;
}

/**
 * 화면에 그려진 메시지 행 하나. `offset` 은 스크롤 컨테이너의 위쪽 기준(=뷰포트 기준) 오프셋,
 * `height` 는 그 행의 높이다. 둘 다 같은 기준으로 잰 값이라야 서로 비교할 수 있다.
 */
export type RowBox = { id: string; offset: number; height: number };

/** 다시 읽기 직전에 보이던 첫 메시지 행과 그 오프셋. */
export type ScrollAnchor = { id: string; offset: number };

/** 다시 읽은 뒤 적용할 스크롤. 읽던 자리는 raw scrollTop 이 아니라 앵커 행으로 되돌린다. */
export type ScrollPlan = { kind: 'bottom' } | { kind: 'anchor'; anchor: ScrollAnchor };

/**
 * 컨테이너 안에서 처음 보이는 행을 앵커로 고른다. 위로 완전히 지나간 행은 건너뛰고, 아래로
 * 완전히 벗어난 행을 만나면 멈춘다(뷰포트에 걸친 행이 없다는 뜻이므로 null = 바닥으로 간다).
 */
export function pickAnchor(rows: readonly RowBox[], viewportHeight: number): ScrollAnchor | null {
  for (const row of rows) {
    if (row.offset + row.height <= 0) continue;
    if (row.offset >= viewportHeight) return null;
    return { id: row.id, offset: row.offset };
  }
  return null;
}

/**
 * 앵커 행을 새 목록에서 다시 찾아 '그 행이 있어야 할 오프셋' 을 돌려준다.
 * 앵커 행이 잘려서 사라졌으면(`pi:messages` 의 200개 상한) 남은 첫 행을 컨테이너 위쪽에 붙인다.
 */
export function resolveAnchor(
  rows: readonly RowBox[],
  anchor: ScrollAnchor,
): { id: string; offset: number } | null {
  const found = rows.find((row) => row.id === anchor.id);
  if (found !== undefined) return { id: found.id, offset: anchor.offset };
  const first = rows[0];
  if (first === undefined) return null;
  return { id: first.id, offset: 0 };
}

/**
 * 파일이 자라서 다시 읽은 경우(`live`)에만 스크롤을 보존한다. 사용자가 위로 올려 읽는 중이면
 * 앵커 행이 같은 자리에 남도록 되돌리고, 바닥을 보고 있었으면 새 메시지가 보이도록 맨 아래로 간다.
 * 판단은 적용 시점의 실제 값(`stick`·`anchor`)으로 한다 — 읽는 동안 사용자가 움직였으면 그 위치를 존중한다.
 * 처음 선택·전송(`live: false`)은 기존 동작(항상 맨 아래)을 그대로 둔다.
 */
export function scrollPlanAfterRead(input: {
  live: boolean;
  stick: boolean;
  anchor: ScrollAnchor | null;
}): ScrollPlan {
  if (input.live && !input.stick && input.anchor !== null) {
    return { kind: 'anchor', anchor: input.anchor };
  }
  return { kind: 'bottom' };
}

/** 읽기 요청 하나를 식별하는 값. 세션을 바꾸거나 다시 읽기를 걸면 달라진다. */
export type ReadRequest = { sessionId: string | null; reloadKey: number };

/**
 * 늦게 도착한 읽기 결과가 새 세션 화면을 덮지 않도록, 요청이 아직 최신인지 본다.
 * 세션을 바꾼 뒤 도착한 이전 세션의 응답은 여기서 버린다.
 */
export function isLatestRead(latest: ReadRequest | null, requested: ReadRequest): boolean {
  return (
    latest !== null && latest.sessionId === requested.sessionId && latest.reloadKey === requested.reloadKey
  );
}

/**
 * 읽은 결과를 화면에 적용해도 되는지. 자동 갱신 결과가 빈 배열인데 이미 메시지가 있었다면 적용하지
 * 않는다 — 세션이 목록에서 잠깐 빠진 사이의 빈 푸시가 로그를 '저장된 메시지가 없습니다' 로 덮지 않게.
 */
export function shouldApplyMessages(input: {
  live: boolean;
  previousCount: number;
  nextCount: number;
}): boolean {
  if (input.live && input.nextCount === 0 && input.previousCount > 0) return false;
  return true;
}

/**
 * 성공한 읽기 한 건의 커밋 결정. 결과를 적용하지 않고 버리는 경우(`shouldApplyMessages` 가 false)에도
 * 읽기 자체는 성공했으므로 실패 표시를 해제한다 — 예전 구현은 버리는 결과의 조기 반환에서 성공 부기를
 * 건너뛰어 직전 실패 배너가 남고, `failedRef` 때문에 다음 푸시마다 재조회를 반복했다(최종 리뷰 MINOR 2).
 */
export function readCommit(input: {
  live: boolean;
  previousCount: number;
  nextCount: number;
}): { apply: boolean; clearFailure: boolean } {
  return { apply: shouldApplyMessages(input), clearFailure: true };
}

/**
 * 다시 읽은 결과 배열과 그 결과에 묶인 스크롤 계획. 계획은 이 배열이 렌더된 커밋에서만 소비한다 —
 * 새 읽기가 시작됐다는 이유로 다른 세대의 계획을 덮어쓰거나, 아직 렌더되지 않은 결과의 계획을
 * 엉뚱한 커밋이 쓰지 않게 한다(위를 읽던 사용자가 바닥으로 튀는 결함의 원인).
 */
export type PendingScroll<TMessages> = { forMessages: TMessages; plan: ScrollPlan };

/** 커밋 하나에 적용할 계획과, 다음 커밋까지 들고 갈 계획. */
export type ScrollCommit<TMessages> = {
  /** 지금 적용할 계획. null 이면 이번 커밋에서는 스크롤을 건드리지 않는다. */
  plan: ScrollPlan | null;
  pending: PendingScroll<TMessages> | null;
};

/**
 * 커밋 시점에 소비할 스크롤 계획을 고른다.
 *
 * - 계획은 `forMessages` 가 이번에 렌더된 배열과 같은(===) 커밋에서만 꺼낸다. 새 읽기가 시작되거나
 *   다른 세대의 결과가 먼저 커밋돼도, 아직 렌더되지 않은 결과의 계획은 그 커밋에 쓰이지 않는다.
 * - 계획이 없으면 새 결과 없이 일어난 커밋이다(에이전트 메시지 도착·배너 등). 바닥을 보고 있었을
 *   때만 따라가고, 위를 읽는 중이면 손대지 않는다.
 */
export function consumeScrollPlan<TMessages>(
  pending: PendingScroll<TMessages> | null,
  rendered: TMessages,
  wasNearBottom: boolean,
): ScrollCommit<TMessages> {
  if (pending === null) {
    return { plan: wasNearBottom ? { kind: 'bottom' } : null, pending: null };
  }
  if (pending.forMessages !== rendered) return { plan: null, pending };
  return { plan: pending.plan, pending: null };
}

/** 목업 `turnsOf`(mock/index.html:2030-2039): 사용자 메시지마다 턴을 끊고 나머지를 한 턴에 모은다. */
export type Turn =
  | { kind: 'divider'; message: PiMessage }
  | { kind: 'exchange'; user: PiMessage | null; agent: PiMessage[] };

export function turnsOf(messages: readonly PiMessage[]): Turn[] {
  const turns: Turn[] = [];
  let bucket: PiMessage[] | null = null;
  for (const message of messages) {
    if (message.role === 'compaction') {
      turns.push({ kind: 'divider', message });
      bucket = null;
      continue;
    }
    if (message.role === 'user') {
      turns.push({ kind: 'exchange', user: message, agent: [] });
      bucket = null;
      continue;
    }
    if (bucket === null) {
      const agent: PiMessage[] = [];
      turns.push({ kind: 'exchange', user: null, agent });
      bucket = agent;
    }
    bucket.push(message);
  }
  return turns;
}

/** 한 턴이 그리는 화면 행의 식별자. React key 와, `piRowId` 로 접두를 붙인 `data-row-id` 로 함께 쓴다. */
export type TurnRowIds = {
  /** React key. 한 턴이 여러 행을 그리므로 턴 자체에도 다른 턴과 겹치지 않는 값이 필요하다. */
  key: string;
  divider: string | null;
  user: string | null;
  agent: string | null;
};

export type TurnRow = { turn: Turn; ids: TurnRowIds };

/**
 * `data-row-id` 의 이름 공간. Pi 로그 행과 에이전트(하네스) 메시지 행은 같은 스크롤 컨테이너에 그려지므로
 * 접두가 겹치면 `rowsOf` 가 둘을 구분하지 못하고 `pickAnchor`/`resolveAnchor` 가 엉뚱한 행을 잡는다.
 * Pi 레코드 id 가 `harness:` 로 시작해도 에이전트 행과 같아지지 않도록 양쪽에 서로 다른 접두를 붙인다
 * (예전에는 에이전트 행에만 `harness:` 를 붙여 `harness:x` Pi 행과 `x` 에이전트 행이 같았다 — MINOR 3).
 */
export const PI_ROW_PREFIX = 'p:';
export const HARNESS_ROW_PREFIX = 'h:';

/** Pi 로그 행(Pi 레코드 id)의 `data-row-id`. */
export function piRowId(id: string): string {
  return `${PI_ROW_PREFIX}${id}`;
}

/** 에이전트 메시지 행(하네스 레코드 id)의 `data-row-id`. */
export function harnessRowId(id: string): string {
  return `${HARNESS_ROW_PREFIX}${id}`;
}

/**
 * 같은 값이 두 번 나와도 겹치지 않는 key 를 만든다. 빈 id 는 부르는 쪽이 자리 이름을 만들어 넘긴다.
 * `a`, `a`, `a#2` 처럼 이미 만들어진 key 와도 겹치지 않게 빈도가 아니라 실제 사용 여부로 판정한다.
 */
export function uniqueRowKeys(ids: readonly string[]): string[] {
  const used = new Set<string>();
  const keys: string[] = [];
  for (const id of ids) {
    const base = id === '' ? 'row' : id;
    let key = base;
    let n = 2;
    while (used.has(key)) {
      key = `${base}#${n}`;
      n += 1;
    }
    used.add(key);
    keys.push(key);
  }
  return keys;
}

/**
 * 턴 목록의 행 key·`data-row-id` 를 한 번에 만든다. 파서가 빈 id 나 같은 id 를 두 번 내도 서로
 * 겹치지 않아야 한다 — React key 충돌(다른 행에 접기 상태가 붙는 일)과 앵커 오선택(`rowsOf` 의 id
 * 조회가 엉뚱한 행을 잡아 복원이 어긋나는 일)을 막는다. 같은 id 가 다시 나오면 `#2`·`#3` 을 덧붙인다.
 */
export function turnRows(turns: readonly Turn[]): TurnRow[] {
  const used = new Set<string>();
  const claim = (base: string): string => {
    let key = base;
    let n = 2;
    while (used.has(key)) {
      key = `${base}#${n}`;
      n += 1;
    }
    used.add(key);
    return key;
  };
  return turns.map((turn, index) => {
    if (turn.kind === 'divider') {
      const divider = claim(turn.message.id === '' ? `divider@${index}` : turn.message.id);
      return { turn, ids: { key: divider, divider, user: null, agent: null } };
    }
    const user = turn.user === null ? null : claim(turn.user.id === '' ? `user@${index}` : turn.user.id);
    const agent =
      turn.agent.length === 0
        ? null
        : claim(turn.agent[0]?.id === '' || turn.agent[0] === undefined ? `agent@${index}` : turn.agent[0].id);
    // key 는 이미 유일하게 잡아 둔 행 id 를 그대로 쓴다. 행이 하나도 없는 턴은 자리 이름을 잡는다.
    const key = user ?? agent ?? claim(`turn@${index}`);
    return { turn, ids: { key, divider: null, user, agent } };
  });
}

/**
 * 이 세션 채팅에 붙는 에이전트 메시지(수용기준 24): 이 세션이 보냈거나 받은 것. 보낸 세션과 받은 세션의 채팅이 같은 레코드를 쓴다.
 */
export function agentMessagesOf(messages: readonly AgentMessageRecord[], sessionId: string | null): AgentMessageRecord[] {
  return messages.filter((message) => message.fromSessionId === sessionId || message.toSessionId === sessionId);
}

/** 이 세션이 보낸 메시지인가. 아니면 받은 쪽이다. */
export function isOutgoingAgentMessage(message: AgentMessageRecord, sessionId: string | null): boolean {
  return sessionId !== null && message.fromSessionId === sessionId;
}

/** 에이전트 메시지 행의 머리 라벨: 보낸 세션 채팅은 `에이전트 · 보냄`, 받은 세션 채팅은 `에이전트 · 받음`. */
export function agentMessageLabel(message: AgentMessageRecord, sessionId: string | null): string {
  return `에이전트 · ${isOutgoingAgentMessage(message, sessionId) ? '보냄' : '받음'}`;
}
