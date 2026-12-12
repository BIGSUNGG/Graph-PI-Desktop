/**
 * 경로·역할·재시도 정책 회귀 테스트(ADR-0017 D1·D3·D5·D7).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  AuditRecord,
  GoalRecord,
  RoutePath,
  RouteRecord,
} from '../../../../src/shared/contract/harness.ts';
import {
  HARNESS_SCHEMA_VERSION,
  ROUTE_PATHS,
  ROUTE_RISKS,
  ROUTE_TRIGGERS,
  FAILURE_CAUSES,
} from '../../../../src/shared/contract/harness.ts';
import type { RouteDraft } from './route-policy.ts';
import {
  auditSlotFor,
  initialRoute,
  latestRouteFor,
  nextRoute,
  riskyPathError,
  rolesForPath,
  routeOfGoal,
} from './route-policy.ts';

const AT = '2026-12-12T00:00:00.000Z';

function routeFixture(id: string, seq: number, overrides: Partial<RouteRecord> = {}): RouteRecord {
  return {
    type: 'route',
    id,
    groupId: 'g1',
    seq,
    at: AT,
    schemaVersion: HARNESS_SCHEMA_VERSION,
    writer: 's1',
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
    seq: 10,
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
    cause: null,
    commitHash: 'abc123',
    worktreeState: 'clean',
    criteriaResults: [],
    evidenceSummary: '검증 실패',
    report: null,
    model: null,
    revision: 1,
    createdAt: AT,
    finishedAt: AT,
    durationMs: 0,
    ...overrides,
  };
}

function draftOrFail(draft: RouteDraft | null): RouteDraft {
  if (draft === null) return assert.fail('다음 경로를 기대했지만 null 입니다');
  return draft;
}

test('경로별 역할: 4번째 구현 시도만 시니어 구현자다', () => {
  assert.deepEqual(rolesForPath('simple', 1), ['implementer']);
  assert.deepEqual(rolesForPath('normal', 3), ['architect', 'implementer', 'reviewer']);
  assert.deepEqual(rolesForPath('normal', 4), ['architect', 'senior', 'reviewer']);
  assert.deepEqual(rolesForPath('complex', 1), ['planner', 'architect', 'implementer', 'reviewer']);
  assert.deepEqual(rolesForPath('complex', 4), ['planner', 'architect', 'senior', 'reviewer']);
});

test('복잡한 경로만 감사자 슬롯을 쓴다', () => {
  assert.equal(auditSlotFor('complex'), 'auditor');
  assert.equal(auditSlotFor('normal'), 'reviewer');
  assert.equal(auditSlotFor('simple'), 'reviewer');
});

test('위험이 있으면 complex 만 허용한다', () => {
  assert.equal(riskyPathError('complex', ['auth']), null);
  assert.equal(riskyPathError('simple', []), null);
  assert.match(riskyPathError('simple', ['payment']) ?? '', /complex/u);
});

test('계약 값 목록은 정책이 쓰는 3경로·6위험·5원인과 같다', () => {
  assert.deepEqual([...ROUTE_PATHS], ['simple', 'normal', 'complex']);
  assert.equal(ROUTE_RISKS.length, 6);
  assert.equal(FAILURE_CAUSES.length, 5);
  assert.equal(ROUTE_TRIGGERS.length, 5);
});

test('승인·불가능·오류·미완료 감사는 다음 경로가 없다', () => {
  assert.equal(nextRoute(null, auditFixture({ verdict: 'approved' })), null);
  assert.equal(nextRoute(null, auditFixture({ verdict: 'impossible' })), null);
  assert.equal(nextRoute(null, auditFixture({ verdict: 'error' })), null);
  assert.equal(nextRoute(null, auditFixture({ state: 'running', verdict: null })), null);
});

test('구현 실패는 같은 경로에서 시도 횟수를 올린다', () => {
  const previous = routeFixture('route-1', 1, { attempt: 1, pathAttempt: 1 });
  const draft = draftOrFail(nextRoute(previous, auditFixture({ cause: 'impl' })));

  assert.equal(draft.trigger, 'retry');
  assert.equal(draft.path, 'simple');
  assert.equal(draft.attempt, 2);
  assert.equal(draft.pathAttempt, 2);
  assert.deepEqual(draft.roles, ['implementer']);
  assert.equal(draft.previousRouteId, 'route-1');
  assert.equal(draft.failedAuditId, 'audit-1');
  assert.equal(draft.cause, 'impl');
});

test('4번째 구현 시도는 시니어 구현자를 넣는다', () => {
  const previous = routeFixture('route-3', 3, { attempt: 3, pathAttempt: 3, path: 'normal' });
  const draft = draftOrFail(nextRoute(previous, auditFixture({ cause: 'impl' })));

  assert.equal(draft.pathAttempt, 4);
  assert.deepEqual(draft.roles, ['architect', 'senior', 'reviewer']);
  assert.match(draft.reason, /시니어/u);
});

test('simple 에서 설계 실패는 normal 로 올리고, normal 에서는 같은 경로를 다시 한다', () => {
  const simple = draftOrFail(
    nextRoute(routeFixture('route-1', 1), auditFixture({ cause: 'design' })),
  );
  assert.equal(simple.trigger, 'promote');
  assert.equal(simple.path, 'normal');
  assert.equal(simple.pathAttempt, 1);
  assert.deepEqual(simple.roles, ['architect', 'implementer', 'reviewer']);

  const normal = draftOrFail(
    nextRoute(routeFixture('route-1', 1, { path: 'normal' }), auditFixture({ cause: 'design' })),
  );
  assert.equal(normal.trigger, 'retry');
  assert.equal(normal.path, 'normal');
});

test('요구사항 실패는 complex 로 올린다', () => {
  const draft = draftOrFail(
    nextRoute(routeFixture('route-1', 1, { path: 'normal' }), auditFixture({ cause: 'requirement' })),
  );
  assert.equal(draft.path, 'complex');
  assert.equal(draft.trigger, 'promote');
  assert.deepEqual(draft.roles, ['planner', 'architect', 'implementer', 'reviewer']);
});

test('위키 실패는 같은 경로에 지식 관리자를 더한다', () => {
  const draft = draftOrFail(nextRoute(routeFixture('route-1', 1), auditFixture({ cause: 'wiki' })));
  assert.equal(draft.path, 'simple');
  assert.equal(draft.pathAttempt, 2);
  assert.deepEqual(draft.roles, ['implementer', 'knowledge']);
  assert.equal(draft.trigger, 'knowledge');
});

test('환경 실패와 상한 초과는 차단이고 역할이 없다', () => {
  const env = draftOrFail(nextRoute(routeFixture('route-1', 1), auditFixture({ cause: 'env' })));
  assert.equal(env.trigger, 'blocked');
  assert.deepEqual(env.roles, []);

  // complex 에서 4번째 시도를 이미 채웠으면 더 올릴 경로가 없다.
  const previous = routeFixture('route-4', 4, { path: 'complex', attempt: 4, pathAttempt: 4 });
  const last = draftOrFail(nextRoute(previous, auditFixture({ cause: 'impl' })));
  assert.equal(last.trigger, 'blocked');
  assert.deepEqual(last.roles, []);

  // normal 4회 실패는 complex 로 승격하고, 전체 8회를 넘으면 차단한다.
  const promote = draftOrFail(
    nextRoute(
      routeFixture('route-4', 4, { path: 'normal', attempt: 4, pathAttempt: 4 }),
      auditFixture({ cause: 'impl' }),
    ),
  );
  assert.equal(promote.trigger, 'promote');
  assert.equal(promote.path, 'complex');

  const capped = draftOrFail(
    nextRoute(
      routeFixture('route-8', 8, { path: 'normal', attempt: 8, pathAttempt: 2 }),
      auditFixture({ cause: 'impl' }),
    ),
  );
  assert.equal(capped.trigger, 'blocked');
});

test('원인이 없는 거부는 구현 실패로 본다', () => {
  const draft = draftOrFail(nextRoute(null, auditFixture({ cause: null })));
  assert.equal(draft.cause, 'impl');
  assert.equal(draft.path, 'simple');
  assert.equal(draft.attempt, 1);
});

test('현재 경로는 항목의 최신 seq 이고, Goal 은 자기 항목의 경로를 찾는다', () => {
  const snapshot = {
    routes: [
      routeFixture('route-1', 1),
      routeFixture('route-2', 5, { path: 'normal', attempt: 2 }),
      routeFixture('route-other', 9, { listItemId: 'item-2' }),
    ],
  };
  assert.equal(latestRouteFor(snapshot, 'item-1')?.id, 'route-2');
  assert.equal(latestRouteFor(snapshot, 'item-2')?.id, 'route-other');
  assert.equal(latestRouteFor(snapshot, 'missing'), null);

  const goal = { parentListItemId: 'item-1' } as GoalRecord;
  assert.equal(routeOfGoal(snapshot, goal)?.id, 'route-2');
  assert.equal(routeOfGoal(snapshot, { parentListItemId: null } as GoalRecord), null);
});

test('초기 판정은 이전 판정 횟수를 잇고 첫 시도 역할을 쓴다', () => {
  const first = initialRoute({ path: 'complex', risks: ['auth'], previous: null, reason: '인증 작업' });
  assert.equal(first.attempt, 1);
  assert.equal(first.pathAttempt, 1);
  assert.equal(first.trigger, 'initial');
  assert.deepEqual(first.roles, rolesForPath('complex', 1));

  const again = initialRoute({
    path: 'simple',
    risks: [],
    previous: routeFixture('route-2', 2, { attempt: 2 }),
    reason: '다시 판정',
  });
  assert.equal(again.attempt, 3);
  assert.equal(again.previousRouteId, 'route-2');
  assert.equal(again.pathAttempt, 1);
});

/** 경로 3종은 모두 표에 있어야 한다 — 계약에 경로가 늘면 여기서 먼저 깨진다. */
test('모든 경로에 역할 표가 있다', () => {
  for (const path of ROUTE_PATHS as RoutePath[]) {
    assert.ok(rolesForPath(path, 1).length > 0, path);
  }
});
