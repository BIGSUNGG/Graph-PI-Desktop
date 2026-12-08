import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentMessageRecord, PiMessage, PiMessageRole, PiSession, TokenUsage } from '../../../shared/contract/index.ts'
import {
  BOTTOM_SLACK_PX,
  agentMessageLabel,
  agentMessagesOf,
  consumeScrollPlan,
  findSession,
  growthSignature,
  harnessRowId,
  isLatestRead,
  isNearBottom,
  keepShownSession,
  nextGrowthSignature,
  piRowId,
  pickAnchor,
  readCommit,
  resolveAnchor,
  scrollPlanAfterRead,
  shouldApplyMessages,
  turnRows,
  turnsOf,
  uniqueRowKeys,
  type PendingScroll,
  type RowBox,
  type ScrollPlan,
} from './live.ts'

/**
 * 대화 실시간 갱신(AI-01)의 감지·스크롤 계산 회귀 테스트.
 * `live.ts` 는 DOM·store 의존이 없어 node 에서 그대로 돈다.
 */

function usage(input: number, output: number, cacheRead = 0, cacheWrite = 0): TokenUsage {
  return { input, output, cacheRead, cacheWrite };
}

function session(id: string, overrides: Partial<PiSession> = {}): PiSession {
  return {
    id,
    groupId: 'g1',
    title: id,
    worktreeId: null,
    model: null,
    state: 'done',
    startedAt: '2026-11-24T10:00:00.000Z',
    lastActivityAt: '2026-11-24T10:00:00.000Z',
    usage: usage(0, 0),
    parentSessionId: null,
    isAudit: false,
    isHub: false,
    filePath: `/sessions/${id}.jsonl`,
    pendingLaunch: false,
    ...overrides,
  };
}

/** 화면 좌표를 흉내 낸 행. offset 은 컨테이너 위쪽 기준, 600px 뷰포트를 가정한다. */
function row(id: string, offset: number, height = 100): RowBox {
  return { id, offset, height };
}

/** 메시지 한 건. 빈·중복 id 같은 파서 출력도 그대로 흉내 낼 수 있게 한다. */
function message(id: string, role: PiMessageRole = 'user', text = id): PiMessage {
  return { id, sessionId: 's1', role, at: '2026-11-24T10:00:00.000Z', text, think: null, usage: null };
}

test('growthSignature: 세션이 없으면 빈 문자열이다', () => {
  assert.equal(growthSignature(null), '')
})

test('growthSignature: 수정 시각이 바뀌면 지문이 바뀐다(파일 mtime 성장)', () => {
  const before = session('s1', { lastActivityAt: '2026-11-24T10:00:00.000Z' })
  const after = session('s1', { lastActivityAt: '2026-11-24T10:00:03.000Z' })
  assert.notEqual(growthSignature(before), growthSignature(after))
})

test('growthSignature: usage 합계가 바뀌면 지문이 바뀐다(응답·도구 출력 추가)', () => {
  const before = session('s1', { usage: usage(100, 20) })
  const after = session('s1', { usage: usage(100, 55) })
  assert.notEqual(growthSignature(before), growthSignature(after))
})

test('growthSignature: 같은 값이면 지문이 같다(불필요한 재조회 없음)', () => {
  const left = session('s1', { usage: usage(100, 20, 5, 7) })
  const right = session('s1', { usage: usage(100, 20, 5, 7) })
  assert.equal(growthSignature(left), growthSignature(right))
})

test('growthSignature: state 만 바뀐 푸시는 재조회를 일으키지 않는다', () => {
  const running = session('s1', { state: 'running' })
  const done = session('s1', { state: 'done' })
  assert.equal(growthSignature(running), growthSignature(done))
})

test('nextGrowthSignature: 세션이 목록에서 잠시 사라진 푸시는 직전 지문을 유지한다', () => {
  const before = growthSignature(session('s1', { usage: usage(100, 20) }))
  // 목록에서 빠지면 지문이 '' 가 되지만, 재조회 근거로 쓰지 않는다.
  assert.equal(nextGrowthSignature(before, null), before)
  // 다시 나타나면 새 지문을 쓴다.
  const after = growthSignature(session('s1', { usage: usage(100, 40) }))
  assert.equal(nextGrowthSignature(before, session('s1', { usage: usage(100, 40) })), after)
})

test('findSession: 그룹과 무관하게 id 로 찾는다', () => {
  const map: Record<string, readonly PiSession[]> = {
    g1: [session('a')],
    g2: [session('b'), session('c')],
  }
  assert.equal(findSession(map, 'c')?.id, 'c')
  assert.equal(findSession(map, 'nope'), null)
  assert.equal(findSession(map, null), null)
})

test('findSession: 같은 id 사본이 여러 그룹에 있으면 지금 그룹의 사본을 쓴다', () => {
  const stale = session('s1', { groupId: 'old', lastActivityAt: '2026-11-24T12:00:00.000Z' })
  const current = session('s1', { groupId: 'now', lastActivityAt: '2026-11-24T10:00:00.000Z' })
  const map: Record<string, readonly PiSession[]> = { old: [stale], now: [current] }
  // 삽입 순서상 첫 사본(old)이 더 최근이어도, 보고 있는 그룹의 사본이 우선한다.
  assert.equal(findSession(map, 's1', 'now'), current)
  // 지금 그룹에 사본이 없으면 전체에서 고른다.
  assert.equal(findSession(map, 's1', 'other'), stale)
})

test('findSession: 같은 그룹 안에 사본이 여럿이면 lastActivityAt 이 가장 큰 것을 쓴다', () => {
  const older = session('s1', { lastActivityAt: '2026-11-24T10:00:00.000Z' })
  const newer = session('s1', { lastActivityAt: '2026-11-24T10:00:09.000Z', usage: usage(9, 9) })
  const map: Record<string, readonly PiSession[]> = { g1: [older, newer] }
  assert.equal(findSession(map, 's1', 'g1'), newer)
  // 그룹을 지정하지 않아도 최신 사본을 쓴다(그룹 전환 직후의 낡은 사본 방지).
  assert.equal(findSession(map, 's1'), newer)
})

test('findSession: 수정 시각이 깨진 사본은 가장 오래된 것으로 본다', () => {
  const broken = session('s1', { lastActivityAt: 'not-a-date' })
  const valid = session('s1', { lastActivityAt: '2026-11-24T09:00:00.000Z' })
  const map: Record<string, readonly PiSession[]> = { g1: [broken, valid] }
  assert.equal(findSession(map, 's1', 'g1'), valid)
})

test('isNearBottom: 바닥에서 여유 안쪽이면 true, 넘게 올렸으면 false', () => {
  const base = { scrollHeight: 2000, clientHeight: 600 }
  // 완전히 바닥.
  assert.equal(isNearBottom({ ...base, scrollTop: 1400 }), true)
  // 정확히 여유 경계.
  assert.equal(isNearBottom({ ...base, scrollTop: 1400 - BOTTOM_SLACK_PX }), true)
  // 1px 더 올라가면 읽는 중으로 본다.
  assert.equal(isNearBottom({ ...base, scrollTop: 1400 - BOTTOM_SLACK_PX - 1 }), false)
  // 콘텐츠가 짧아 스크롤 여지가 없으면 항상 바닥이다.
  assert.equal(isNearBottom({ scrollHeight: 300, clientHeight: 600, scrollTop: 0 }), true)
})

test('pickAnchor: 뷰포트에 걸친 첫 행을 고르고, 위로 지나간 행은 건너뛴다', () => {
  const rows = [row('m1', -300), row('m2', -60), row('m3', 40), row('m4', 240)]
  assert.deepEqual(pickAnchor(rows, 600), { id: 'm2', offset: -60 })
  // 정확히 위쪽 경계에 걸친 행도 보이는 것으로 본다(offset + height > 0).
  assert.deepEqual(pickAnchor([row('m1', -100, 100), row('m2', 0)], 600), { id: 'm2', offset: 0 })
})

test('pickAnchor: 뷰포트에 걸친 행이 없으면 null(바닥/빈 목록으로 처리)', () => {
  assert.equal(pickAnchor([], 600), null)
  assert.equal(pickAnchor([row('m1', -400), row('m2', -200)], 600), null)
  // 첫 행이 뷰포트 아래로 완전히 벗어난 경우도 앵커로 삼지 않는다.
  assert.equal(pickAnchor([row('m1', 600)], 600), null)
})

test('resolveAnchor: 같은 행이 남아 있으면 읽기 전 오프셋을 그대로 쓴다', () => {
  const rows = [row('m9', -100), row('m3', 40), row('m4', 240)]
  assert.deepEqual(resolveAnchor(rows, { id: 'm3', offset: 40 }), { id: 'm3', offset: 40 })
})

test('resolveAnchor: 앵커 행이 200개 상한에서 잘려 사라졌으면 남은 첫 행을 기준으로 삼는다', () => {
  // 다시 읽기 전에는 m3 가 보였지만, 새 목록은 m20 부터 시작한다(앞쪽이 잘림).
  const rows = [row('m20', -120), row('m21', 40)]
  assert.deepEqual(resolveAnchor(rows, { id: 'm3', offset: 40 }), { id: 'm20', offset: 0 })
})

test('resolveAnchor: 남은 행이 없으면 null(스크롤을 건드리지 않는다)', () => {
  assert.equal(resolveAnchor([], { id: 'm3', offset: 40 }), null)
})

test('scrollPlanAfterRead: 위를 읽는 중인 자동 갱신은 앵커 행으로 되돌린다', () => {
  assert.deepEqual(scrollPlanAfterRead({ live: true, stick: false, anchor: { id: 'm3', offset: 40 } }), {
    kind: 'anchor',
    anchor: { id: 'm3', offset: 40 },
  })
})

test('scrollPlanAfterRead: 바닥을 보고 있던 자동 갱신은 맨 아래로 간다', () => {
  assert.deepEqual(scrollPlanAfterRead({ live: true, stick: true, anchor: { id: 'm3', offset: 40 } }), {
    kind: 'bottom',
  })
})

test('scrollPlanAfterRead: 앵커를 잴 행이 없으면 맨 아래로 간다', () => {
  assert.deepEqual(scrollPlanAfterRead({ live: true, stick: false, anchor: null }), { kind: 'bottom' })
})

test('scrollPlanAfterRead: 처음 선택·전송은 기존처럼 항상 맨 아래로 간다', () => {
  assert.deepEqual(scrollPlanAfterRead({ live: false, stick: false, anchor: { id: 'm3', offset: 40 } }), {
    kind: 'bottom',
  })
  assert.deepEqual(scrollPlanAfterRead({ live: false, stick: true, anchor: null }), { kind: 'bottom' })
})

test('isLatestRead: 세션을 바꾼 뒤 늦게 도착한 응답은 최신 요청이 아니다', () => {
  const requested = { sessionId: 'a', reloadKey: 0 }
  assert.equal(isLatestRead({ sessionId: 'a', reloadKey: 0 }, requested), true)
  // 세션이 바뀐 뒤 도착: 새 세션 화면을 덮지 않는다.
  assert.equal(isLatestRead({ sessionId: 'b', reloadKey: 0 }, requested), false)
  // 전송 직후 다시 읽기가 걸린 뒤 도착.
  assert.equal(isLatestRead({ sessionId: 'a', reloadKey: 1 }, requested), false)
  assert.equal(isLatestRead(null, requested), false)
})

test('shouldApplyMessages: 자동 갱신이 빈 배열이면 이미 그린 로그를 지우지 않는다', () => {
  assert.equal(shouldApplyMessages({ live: true, previousCount: 240, nextCount: 0 }), false)
  // 처음 읽는 세션이 비어 있는 것은 정상이다.
  assert.equal(shouldApplyMessages({ live: true, previousCount: 0, nextCount: 0 }), true)
  // 세션을 바꿔 읽은 결과가 비면 그 세션의 빈 상태를 보여야 한다.
  assert.equal(shouldApplyMessages({ live: false, previousCount: 240, nextCount: 0 }), true)
  assert.equal(shouldApplyMessages({ live: true, previousCount: 240, nextCount: 240 }), true)
})

test('turnsOf: 사용자 메시지마다 턴을 끊고 compaction 은 구분선이 된다', () => {
  const turns = turnsOf([
    message('c1', 'compaction', '압축'),
    message('u1', 'user', '질문 1'),
    message('a1', 'assistant'),
    message('t1', 'tool'),
    message('u2', 'user', '질문 2'),
    message('a2', 'assistant'),
  ])
  assert.equal(turns.length, 5)
  assert.deepEqual(turns[0], { kind: 'divider', message: message('c1', 'compaction', '압축') })
  assert.equal(turns[1]?.kind, 'exchange')
  // 첫 턴: 사용자 1 + 에이전트(응답·도구) 2.
  assert.equal(turns[1]?.kind === 'exchange' ? turns[1].user?.id : null, 'u1')
  // 그 뒤 응답·도구는 사용자 없는 턴 하나로 묶인다.
  assert.equal(turns[1]?.kind === 'exchange' ? turns[1].agent.length : -1, 0)
  assert.deepEqual(turns[2]?.kind === 'exchange' ? turns[2].agent.map((m) => m.id) : [], ['a1', 't1'])
  // 사용자 뒤 응답은 새 턴(사용자 없음)으로 묶인다.
  assert.equal(turns[4]?.kind === 'exchange' ? turns[4].user : 'x', null)
  // 사용자 없이 시작하는 턴도 하나로 묶인다.
  assert.equal(turnsOf([message('a9', 'assistant')])[0]?.kind, 'exchange')
})

test('uniqueRowKeys: 빈 id·중복 id·이미 쓰인 대체키와도 겹치지 않는다', () => {
  const keys = uniqueRowKeys(['a', '', 'a', 'a#2', ''])
  assert.equal(new Set(keys).size, keys.length)
  assert.deepEqual(keys, ['a', 'row', 'a#2', 'a#2#2', 'row#2'])
  // 빈 목록은 빈 목록.
  assert.deepEqual(uniqueRowKeys([]), [])
})

test('turnRows: 빈 id·중복 id·턴 종류가 섞여도 행 key 와 data-row-id 가 겹치지 않는다', () => {
  const turns = turnsOf([
    message('x', 'user'),
    message('y', 'assistant'),
    // id 가 통째로 빈 레코드: key 를 만들 수 없어도 충돌하지 않아야 한다.
    message('', 'user'),
    message('', 'assistant'),
    // 앞 턴과 같은 id 를 다시 내는 파서 출력.
    message('x', 'user'),
    message('y', 'assistant'),
  ])
  const rows = turnRows(turns)
  // React key 는 턴끼리, data-row-id 는 그려지는 행끼리 겹치지 않아야 한다(둘은 같은 이름 공간을 쓴다).
  const keys = rows.map((row) => row.ids.key)
  const rowIds = rows.flatMap((row) => [row.ids.divider, row.ids.user, row.ids.agent]).filter((id): id is string => id !== null)
  assert.equal(new Set(keys).size, keys.length)
  assert.equal(new Set(rowIds).size, rowIds.length)
  assert.equal(rowIds.length, 6)
  // key 는 그 턴의 첫 행 id 와 같다(그래서 다시 그려도 같은 행에 붙는다).
  assert.deepEqual(rows[0]?.ids, { key: 'x', divider: null, user: 'x', agent: null })
  // 바로 뒤 응답은 사용자 없는 턴으로 묶이므로 자기 행 id 를 갖는다.
  assert.deepEqual(rows[1]?.ids, { key: 'y', divider: null, user: null, agent: 'y' })
  // 두 번째 x 턴은 x#2 — 첫 턴 행과 key 가 겹치지 않는다.
  assert.equal(rows[4]?.ids.key, 'x#2')
  assert.equal(rows[5]?.ids.agent, 'y#2')
})

test('turnRows: 구분선은 divider 행 id 를 key 로 쓴다', () => {
  const rows = turnRows(turnsOf([message('c1', 'compaction'), message('u1', 'user')]))
  assert.deepEqual(rows[0]?.ids, { key: 'c1', divider: 'c1', user: null, agent: null })
  assert.deepEqual(rows[1]?.ids, { key: 'u1', divider: null, user: 'u1', agent: null })
})

test('consumeScrollPlan: 계획은 묶인 결과 배열이 렌더된 커밋에서만 소비된다', () => {
  const first = [message('a1')]
  const second = [message('a1'), message('a2')]
  const anchor: ScrollPlan = { kind: 'anchor', anchor: { id: 'a1', offset: 40 } }
  const pending: PendingScroll<PiMessage[]> = { forMessages: first, plan: anchor }
  // 다른 배열(내용이 같아도 다른 값)이 렌더된 커밋은 앵커 계획을 꺼내 쓰지 않고, 계획은 남긴다.
  const other = [message('a1')]
  assert.deepEqual(consumeScrollPlan(pending, other, false), { plan: null, pending })
  // 묶인 배열이 렌더되면 그때 소비하고 비운다(한 번만).
  assert.deepEqual(consumeScrollPlan(pending, first, false), { plan: anchor, pending: null })
  // 소비한 뒤의 커밋은 스크롤을 건드리지 않는다(바닥을 보고 있지 않았다면).
  assert.deepEqual(consumeScrollPlan(null, first, false), { plan: null, pending: null })
  void second
})

test('consumeScrollPlan: 읽기가 겹쳐도 앞 결과의 앵커 계획이 바닥으로 덮이지 않는다', () => {
  // ── 회귀(2차 리뷰 MAJOR): 읽기 A 가 앵커 계획을 묶은 뒤, A 의 커밋 전에 읽기 B 가 시작·성공해
  // 자기 계획을 묶는다. 예전 구현은 읽기 시작 때 무조건 'bottom' 을 걸어 A 의 커밋이 바닥(1800px)으로 튀었다.
  const messagesA = [message('a1'), message('a2')]
  const messagesB = [...messagesA, message('a3')]
  const anchor: ScrollPlan = { kind: 'anchor', anchor: { id: 'a2', offset: 120 } }
  // 읽기 A 성공: 앵커 계획은 A 에 묶인다(읽기 B 의 시작은 이 값을 건드리지 않는다 — 계획은 결과에만 묶인다).
  let pending: PendingScroll<PiMessage[]> | null = { forMessages: messagesA, plan: anchor }
  // A 의 커밋: 위를 읽는 중이었으므로 앵커로 복원한다.
  const commitA = consumeScrollPlan(pending, messagesA, false)
  assert.deepEqual(commitA.plan, anchor)
  pending = commitA.pending
  assert.equal(pending, null)
  // 이어서 읽기 B 가 성공해 자기 계획을 묶고, B 의 커밋에서만 소비된다.
  pending = { forMessages: messagesB, plan: { kind: 'bottom' } }
  assert.deepEqual(consumeScrollPlan(pending, messagesA, false), { plan: null, pending })
  assert.deepEqual(consumeScrollPlan(pending, messagesB, true), { plan: { kind: 'bottom' }, pending: null })
})

test('consumeScrollPlan: 새 결과 없는 커밋은 바닥 근처일 때만 따라간다', () => {
  const messages = [message('a1')]
  // 위를 읽는 중(바닥 아님): 에이전트 메시지가 도착해도 위치를 뺏지 않는다.
  assert.deepEqual(consumeScrollPlan(null, messages, false), { plan: null, pending: null })
  // 바닥을 보고 있었다: 새 행이 보이도록 맨 아래로 따라간다.
  assert.deepEqual(consumeScrollPlan(null, messages, true), { plan: { kind: 'bottom' }, pending: null })
})

test('keepShownSession: 목록이 읽혔는데 비면 기억을 버리고, 일시 공백에서만 유지한다', () => {
  // 목록을 아직 읽지 않았으면(그룹 키 없음) 일시 공백 — 마지막 대화를 유지한다.
  assert.equal(keepShownSession({ sameGroup: true, sessionsKnown: false, sessionCount: 0 }), true)
  // 읽혔는데 세션이 하나도 없으면 확정적 없음 — 버린다(헤더와 로그가 함께 빈 상태).
  assert.equal(keepShownSession({ sameGroup: true, sessionsKnown: true, sessionCount: 0 }), false)
  // 목록에 다른 세션만 있으면(선택 세션만 사라진 경우) 기억은 유지한다.
  assert.equal(keepShownSession({ sameGroup: true, sessionsKnown: true, sessionCount: 3 }), true)
  // 그룹이 바뀌면 항상 버린다 — 다른 그룹 아래에 이전 그룹 대화가 남지 않게.
  assert.equal(keepShownSession({ sameGroup: false, sessionsKnown: false, sessionCount: 0 }), false)
  assert.equal(keepShownSession({ sameGroup: false, sessionsKnown: true, sessionCount: 3 }), false)
})

test('readCommit: 적용하지 않고 버리는 빈 결과도 실패 표시는 해제한다', () => {
  // 회귀(최종 리뷰 MINOR 2): 버리는 결과의 조기 반환에서 성공 부기를 건너뛰면 실패 배너가 남고,
  // failedRef 때문에 다음 3초 푸시마다 재조회를 반복했다.
  assert.deepEqual(readCommit({ live: true, previousCount: 240, nextCount: 0 }), {
    apply: false,
    clearFailure: true,
  })
  // 적용하는 자동 갱신도 해제한다.
  assert.deepEqual(readCommit({ live: true, previousCount: 240, nextCount: 240 }), {
    apply: true,
    clearFailure: true,
  })
  // 처음 선택(비-live) 경로도 성공한 읽기면 같다.
  assert.deepEqual(readCommit({ live: false, previousCount: 0, nextCount: 3 }), {
    apply: true,
    clearFailure: true,
  })
})

test('piRowId·harnessRowId: Pi id 가 harness/h 접두로 시작해도 에이전트 행 id 와 겹치지 않는다', () => {
  // 회귀(최종 리뷰 MINOR 3): 예전에는 에이전트 행에만 `harness:` 를 붙여 Pi 레코드 id `harness:cf` 와
  // 에이전트 id `cf` 가 같은 data-row-id 가 됐고, rowsOf/pickAnchor 가 엉뚱한 행을 잡았다.
  const piRows = turnRows(
    turnsOf([message('harness:cf', 'user'), message('h:cf', 'user'), message('p:cf', 'user')]),
  )
  const piIds = piRows
    .flatMap((row) => [row.ids.divider, row.ids.user, row.ids.agent])
    .filter((id): id is string => id !== null)
    .map(piRowId)
  const agentIds = uniqueRowKeys(['cf', 'harness:cf', 'h:cf']).map(harnessRowId)
  // 같은 스크롤 컨테이너에 두 종류를 함께 그려도 data-row-id 가 겹치지 않는다.
  const all = [...piIds, ...agentIds]
  assert.equal(new Set(all).size, all.length)
  // 구 접두(`harness:`)나 새 접두로 시작하는 Pi id 도 에이전트 행 id 와 다르다.
  assert.notEqual(piRowId('harness:cf'), harnessRowId('cf'))
  assert.notEqual(piRowId('h:cf'), harnessRowId('cf'))
})

function agentMessage(id: string, from: string, to: string): AgentMessageRecord {
  return {
    type: 'message',
    id,
    groupId: 'g1',
    seq: 1,
    at: '2026-12-08T10:00:00.000Z',
    schemaVersion: 1,
    writer: from,
    fromSessionId: from,
    toSessionId: to,
    body: 'API 알려줘',
    status: 'delivered',
    createdAt: '2026-12-08T10:00:00.000Z',
    deliveredAt: '2026-12-08T10:00:01.000Z',
    failureReason: null,
    resumeAttempted: false,
  }
}

test('에이전트 메시지는 보낸 세션과 받은 세션 두 채팅 모두에 `에이전트` 라벨로 붙는다(수용기준 60)', () => {
  const messages = [agentMessage('m1', 'fe', 'be'), agentMessage('m2', 'x', 'y')]
  // 프론트(보낸 쪽) 채팅
  const fe = agentMessagesOf(messages, 'fe')
  assert.deepEqual(fe.map((message) => message.id), ['m1'])
  assert.equal(agentMessageLabel(fe[0]!, 'fe'), '에이전트 · 보냄')
  // 백엔드(받은 쪽) 채팅은 같은 레코드를 방향만 바꿔 그린다.
  const be = agentMessagesOf(messages, 'be')
  assert.deepEqual(be.map((message) => message.id), ['m1'])
  assert.equal(agentMessageLabel(be[0]!, 'be'), '에이전트 · 받음')
  // 관계없는 세션과 세션 없음에는 붙지 않는다.
  assert.deepEqual(agentMessagesOf(messages, 'other'), [])
  assert.deepEqual(agentMessagesOf(messages, null), [])
})
