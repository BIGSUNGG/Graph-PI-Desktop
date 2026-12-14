/**
 * 감사 정산 회귀 테스트(ADR-0017 D7). 레코드 순서·seq 증가·차단 마무리를 고정한다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  AuditRecord,
  GoalRecord,
  HarnessSnapshot,
  ListItemRecord,
  LoopRecord,
  RouteRecord,
} from '../../../../src/shared/contract/harness.ts';
import { HARNESS_SCHEMA_VERSION } from '../../../../src/shared/contract/harness.ts';
import { settleAudit } from './settle.ts';

const AT = '2026-12-12T00:00:00.000Z';

function goalFixture(overrides: Partial<GoalRecord> = {}): GoalRecord {
  return {
    type: 'goal',
    id: 'goal-1',
    groupId: 'g1',
    seq: 1,
    at: AT,
    schemaVersion: HARNESS_SCHEMA_VERSION,
    writer: 'hub',
    sessionId: 's1',
    parentListItemId: 'item-1',
    parentGoalId: null,
    supersededByGoalId: null,
    objective: '로그인 거부 메시지',
    acceptanceCriteria: [{ id: 'a1', desc: '거부 시 안내', passed: false, evidence: null }],
    status: 'auditing',
    pauseReason: null,
    auditAttemptCount: 0,
    revision: 1,
    loopId: null,
    latestAuditId: 'audit-1',
    verifyCmd: null,
    createdAt: AT,
    updatedAt: AT,
    completedAt: null,
    completedRevision: null,
    archivedAt: null,
    ...overrides,
  };
}

function itemFixture(overrides: Partial<ListItemRecord> = {}): ListItemRecord {
  return {
    type: 'list_item',
    id: 'item-1',
    groupId: 'g1',
    seq: 2,
    at: AT,
    schemaVersion: HARNESS_SCHEMA_VERSION,
    writer: 'hub',
    sessionId: 'hub',
    goalId: 'goal-1',
    parentGoalId: null,
    title: '로그인 거부 메시지',
    state: 'active',
    queueOrder: 1,
    childGoalIds: [],
    supersededGoalIds: [],
    childGoalsFrozen: false,
    childGoalsFrozenAt: null,
    integrationNote: null,
    createdAt: AT,
    activatedAt: AT,
    completedAt: null,
    completedRevision: null,
    ...overrides,
  };
}

function routeFixture(overrides: Partial<RouteRecord> = {}): RouteRecord {
  return {
    type: 'route',
    id: 'route-1',
    groupId: 'g1',
    seq: 3,
    at: AT,
    schemaVersion: HARNESS_SCHEMA_VERSION,
    writer: 'hub',
    listItemId: 'item-1',
    path: 'simple',
    risks: [],
    roles: ['implementer'],
    attempt: 1,
    pathAttempt: 1,
    trigger: 'initial',
    cause: null,
    previousRouteId: null,
    failedAuditId: null,
    krId: null,
    reason: '처음 판정',
    ...overrides,
  };
}

function auditFixture(overrides: Partial<AuditRecord> = {}): AuditRecord {
  return {
    type: 'audit',
    id: 'audit-1',
    groupId: 'g1',
    seq: 4,
    at: AT,
    schemaVersion: HARNESS_SCHEMA_VERSION,
    writer: 'audit-agent',
    goalId: 'goal-1',
    scope: 'session',
    auditSessionId: null,
    state: 'finished',
    skipReason: null,
    skippedBy: null,
    skippedAt: null,
    verdict: 'rejected',
    cause: 'impl',
    commitHash: 'abc123',
    worktreeState: 'clean',
    criteriaResults: [{ criterion: '복귀 시 안내', result: 'fail', evidence: '안내 없음' }],
    evidenceSummary: '복귀 경로에서 안내가 보이지 않습니다',
    report: null,
    model: null,
    revision: 1,
    createdAt: AT,
    finishedAt: AT,
    durationMs: 0,
    ...overrides,
  };
}

function loopFixture(overrides: Partial<LoopRecord> = {}): LoopRecord {
  return {
    type: 'loop',
    id: 'loop-1',
    groupId: 'g1',
    seq: 5,
    at: AT,
    schemaVersion: HARNESS_SCHEMA_VERSION,
    writer: 's1',
    goalId: 'goal-1',
    sessionId: 's1',
    target: '테스트 시간',
    measureCmd: 'npm test',
    direction: 'min',
    currentValue: 120,
    bestValue: 120,
    iteration: 3,
    maxIterations: 20,
    timeLimitSeconds: null,
    tokenLimit: null,
    tokensUsed: 0,
    status: 'paused',
    pauseKind: 'audit',
    stopReason: 'metric_target',
    measureExitCode: 0,
    measureStderr: null,
    measuredAt: AT,
    history: [],
    startedAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

function snapshotOf(parts: Partial<HarnessSnapshot>): HarnessSnapshot {
  return {
    availability: 'ok',
    groupId: 'g1',
    schemaVersion: HARNESS_SCHEMA_VERSION,
    goals: [],
    listItems: [],
    routes: [],
    loops: [],
    audits: [],
    todos: [],
    questions: [],
    messages: [],
    commands: [],
    warnings: [],
    ...parts,
  };
}

test('거부(구현) 정산은 Goal 전이 → 보완 항목 → 경로 순서로 만든다', () => {
  const snapshot = snapshotOf({ goals: [goalFixture()], listItems: [itemFixture()], routes: [routeFixture()], audits: [auditFixture()] });
  const { records, needsKr } = settleAudit(snapshot, auditFixture(), AT, {
    routeId: 'route-2',
    complementItemId: 'item-2',
  });

  assert.equal(needsKr, false);
  assert.deepEqual(
    records.map((record) => record.type),
    ['goal', 'list_item', 'route'],
  );

  const goal = records[0] as GoalRecord;
  assert.equal(goal.status, 'active');
  assert.equal(goal.pauseReason, null);
  assert.equal(goal.auditAttemptCount, 1);
  assert.equal(goal.revision, 1);

  const complement = records[1] as ListItemRecord;
  assert.equal(complement.id, 'item-2');
  assert.equal(complement.title, '보완: 로그인 거부 메시지');
  assert.equal(complement.state, 'queued');
  assert.equal(complement.goalId, null);
  assert.equal(complement.createdAt, AT);

  const route = records[2] as RouteRecord;
  assert.equal(route.id, 'route-2');
  assert.equal(route.listItemId, 'item-1');
  assert.equal(route.path, 'simple');
  assert.equal(route.trigger, 'retry');
  assert.equal(route.attempt, 2);
  assert.equal(route.failedAuditId, 'audit-1');
  assert.equal(route.cause, 'impl');

  // seq 는 입력 최대값(4)보다 크고 단조 증가한다.
  const seqs = records.map((record) => record.seq);
  assert.ok(seqs.every((seq, index) => seq > 4 && (index === 0 || seq > (seqs[index - 1] ?? 0))));
});

test('위키 실패 정산은 지식 관리자 경로이고 KR 생성이 필요하다', () => {
  const snapshot = snapshotOf({ goals: [goalFixture()], listItems: [itemFixture()] });
  const { records, needsKr } = settleAudit(
    snapshot,
    auditFixture({ cause: 'wiki', evidenceSummary: '위키 페이지가 없습니다' }),
    AT,
    { routeId: 'route-2', complementItemId: 'item-2' },
  );

  assert.equal(needsKr, true);
  const route = records.find((record) => record.type === 'route') as RouteRecord;
  assert.deepEqual(route.roles, ['implementer', 'knowledge']);
  assert.equal(route.trigger, 'knowledge');
});

test('차단 정산은 마지막에 Goal 을 paused(blocked) 로 둔다', () => {
  const snapshot = snapshotOf({ goals: [goalFixture()], listItems: [itemFixture()] });
  const { records, needsKr } = settleAudit(
    snapshot,
    auditFixture({ cause: 'env', evidenceSummary: '의존성 설치 실패' }),
    AT,
    { routeId: 'route-2', complementItemId: 'item-2' },
  );

  assert.equal(needsKr, false);
  const last = records.at(-1);
  assert.equal(last?.type, 'goal');
  assert.equal((last as GoalRecord).status, 'paused');
  assert.equal((last as GoalRecord).pauseReason, 'blocked');
  const route = records.find((record) => record.type === 'route') as RouteRecord;
  assert.equal(route.trigger, 'blocked');
  assert.deepEqual(route.roles, []);
});

test('승인 정산은 Goal complete·다음 List 항목·감사 대기 Loop 를 함께 만든다', () => {
  // 이 정산 audit 은 snapshot 에 running 으로만 있다 — 정산이 스스로 finished 승인으로 반영한다.
  const snapshot = snapshotOf({
    goals: [goalFixture()],
    listItems: [itemFixture(), itemFixture({ id: 'item-2', goalId: null, queueOrder: 2, state: 'queued', activatedAt: null })],
    audits: [auditFixture({ state: 'running', verdict: null, cause: null })],
    loops: [loopFixture()],
  });
  const audit = auditFixture({
    verdict: 'approved',
    cause: null,
    criteriaResults: [{ criterion: '복귀 시 안내', result: 'pass', evidence: '안내 확인' }],
  });

  const { records, needsKr, completion } = settleAudit(snapshot, audit, AT, {
    routeId: 'route-2',
    complementItemId: 'item-3',
  });

  assert.equal(needsKr, false);
  assert.deepEqual(
    records.map((record) => record.type),
    ['goal', 'list_item', 'list_item', 'loop'],
  );

  const goal = records[0] as GoalRecord;
  assert.equal(goal.status, 'complete');
  assert.equal(goal.completedRevision, 1);
  assert.equal(goal.latestAuditId, 'audit-1');
  assert.equal(goal.archivedAt, AT);

  const closed = records[1] as ListItemRecord;
  assert.equal(closed.id, 'item-1');
  assert.equal(closed.completedAt, AT);

  const activated = records[2] as ListItemRecord;
  assert.equal(activated.id, 'item-2');
  assert.equal(activated.state, 'active');
  assert.equal(activated.activatedAt, AT);

  const loop = records[3] as LoopRecord;
  assert.equal(loop.status, 'done');
  assert.equal(loop.pauseKind, null);
  assert.equal(loop.stopReason, 'audit_approved');

  assert.deepEqual(completion, { reason: null, blocked: null });
  const seqs = records.map((record) => record.seq);
  assert.ok(seqs.every((seq, index) => seq > 5 && (index === 0 || seq > (seqs[index - 1] ?? 0))));
});

test('승인 정산은 snapshot 에 없는 audit 이어도 Goal 을 완료한다', () => {
  const snapshot = snapshotOf({ goals: [goalFixture()], listItems: [itemFixture()] });
  const { records } = settleAudit(
    snapshot,
    auditFixture({
      verdict: 'approved',
      cause: null,
      criteriaResults: [{ criterion: '복귀 시 안내', result: 'pass', evidence: '안내 확인' }],
    }),
    AT,
    { routeId: 'route-2', complementItemId: 'item-2' },
  );

  assert.equal((records[0] as GoalRecord).status, 'complete');
  assert.equal(records[0]?.type, 'goal');
});

test('이미 완료된 Goal 의 늦은 승인은 레코드를 만들지 않는다', () => {
  const snapshot = snapshotOf({
    goals: [goalFixture({ status: 'complete', completedAt: AT, completedRevision: 1 })],
    listItems: [itemFixture({ completedAt: AT, completedRevision: 1 })],
  });
  const settled = settleAudit(
    snapshot,
    auditFixture({ verdict: 'approved', cause: null }),
    AT,
    { routeId: 'route-2', complementItemId: 'item-2' },
  );

  assert.deepEqual(settled.records, []);
  assert.deepEqual(settled.completion, { reason: null, blocked: null });
});

test('개정이 어긋난 승인은 Goal 을 active 로 두고 사유를 남긴다', () => {
  const snapshot = snapshotOf({ goals: [goalFixture({ revision: 2 })], listItems: [itemFixture()] });
  const { records, completion } = settleAudit(
    snapshot,
    auditFixture({ verdict: 'approved', cause: null, revision: 1 }),
    AT,
    { routeId: 'route-2', complementItemId: 'item-2' },
  );

  assert.deepEqual(
    records.map((record) => record.type),
    ['goal'],
  );
  assert.equal((records[0] as GoalRecord).status, 'active');
  assert.notEqual(completion.reason, null);
});

test('완료 조건이 없는 Goal 은 승인돼도 완료하지 않는다', () => {
  const snapshot = snapshotOf({
    goals: [goalFixture({ acceptanceCriteria: [] })],
    listItems: [itemFixture()],
  });
  const { records, completion } = settleAudit(
    snapshot,
    auditFixture({ verdict: 'approved', cause: null }),
    AT,
    { routeId: 'route-2', complementItemId: 'item-2' },
  );

  assert.deepEqual(
    records.map((record) => record.type),
    ['goal'],
  );
  assert.equal((records[0] as GoalRecord).status, 'active');
  assert.match(String(completion.reason), /조건/);
});

test('다음 항목을 배정할 수 없으면 Goal 은 완료하고 차단 사유를 남긴다', () => {
  const snapshot = snapshotOf({
    goals: [goalFixture(), goalFixture({ id: 'goal-9', status: 'aborted', completedAt: null })],
    listItems: [itemFixture(), itemFixture({ id: 'item-2', goalId: null, queueOrder: 2, state: 'queued', activatedAt: null })],
  });
  const { records, completion } = settleAudit(
    snapshot,
    auditFixture({ verdict: 'approved', cause: null }),
    AT,
    { routeId: 'route-2', complementItemId: 'item-3' },
  );

  assert.deepEqual(
    records.map((record) => record.type),
    ['goal', 'list_item'],
  );
  assert.equal((records[0] as GoalRecord).status, 'complete');
  assert.equal((records[1] as ListItemRecord).completedAt, AT);
  assert.equal(completion.reason, null);
  assert.equal(completion.blocked?.itemId, 'item-2');
  assert.match(String(completion.blocked?.reason), /중단/);
});

test('끝나지 않은 감사나 없는 Goal 은 아무 레코드도 만들지 않는다', () => {
  const snapshot = snapshotOf({ goals: [goalFixture()], listItems: [itemFixture()] });
  assert.deepEqual(settleAudit(snapshot, auditFixture({ state: 'running' }), AT, { routeId: 'r', complementItemId: 'c' }).records, []);
  assert.deepEqual(settleAudit(snapshot, auditFixture({ goalId: 'missing' }), AT, { routeId: 'r', complementItemId: 'c' }).records, []);
});
