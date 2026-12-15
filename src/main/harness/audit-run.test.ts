/**
 * 감사 실행 배선 테스트(수용기준 46-53). 실제 세션은 띄우지 않고 launch·verify 만 바꿔 끼운다.
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createHarnessStore } from '../../../packages/harness/src/store.ts';
import { EMPTY_HARNESS_SNAPSHOT } from '../../shared/contract/index.ts';
import type {
  AuditRecord,
  GoalRecord,
  HarnessRecord,
  HarnessSnapshot,
  RoleModels,
  RouteRecord,
} from '../../shared/contract/index.ts';
import { runPendingAudits, type AuditGroupView, type AuditRunContext, type AuditRunDeps } from './audit-run.ts';

const AT = '2026-11-25T00:00:00.000Z';

function auditingGoal(id = 'goal-1', overrides: Partial<GoalRecord> = {}): GoalRecord {
  return {
    type: 'goal',
    id,
    groupId: 'g',
    seq: 1,
    at: AT,
    schemaVersion: 1,
    writer: 'hub',
    sessionId: 'hub-session',
    parentListItemId: null,
    parentGoalId: null,
    supersededByGoalId: null,
    objective: '감사 대상',
    acceptanceCriteria: [{ id: 'c1', desc: '빌드 통과', passed: true, evidence: 'npm run build' }],
    status: 'auditing',
    pauseReason: null,
    auditAttemptCount: 0,
    revision: 1,
    loopId: null,
    verifyCmd: null,
    latestAuditId: null,
    createdAt: AT,
    updatedAt: AT,
    completedAt: null,
    completedRevision: null,
    archivedAt: null,
    ...overrides,
  };
}

function routeOf(overrides: Partial<RouteRecord>): RouteRecord {
  return {
    type: 'route',
    id: 'route-1',
    groupId: 'g',
    seq: 2,
    at: AT,
    schemaVersion: 1,
    writer: 'hub',
    listItemId: 'item-1',
    path: 'normal',
    risks: [],
    roles: ['architect', 'implementer', 'reviewer'],
    reason: 'CRUD',
    trigger: 'initial',
    attempt: 1,
    pathAttempt: 1,
    previousRouteId: null,
    failedAuditId: null,
    cause: null,
    krId: null,
    ...overrides,
  };
}

function snapshotWith(records: readonly HarnessRecord[]): HarnessSnapshot {
  const goals: GoalRecord[] = [];
  const audits: AuditRecord[] = [];
  const routes: RouteRecord[] = [];
  for (const record of records) {
    if (record.type === 'goal') goals.push(record);
    if (record.type === 'audit') audits.push(record);
    if (record.type === 'route') routes.push(record);
  }
  return { ...EMPTY_HARNESS_SNAPSHOT, availability: 'ok', groupId: 'g', goals, audits, routes };
}

const ROLE_MODELS: RoleModels = {
  bot: { model: null, thinking: null },
  hub: { model: null, thinking: null },
  planner: { model: null, thinking: null },
  architect: { model: null, thinking: null },
  implementer: { model: null, thinking: null },
  senior: { model: null, thinking: null },
  reviewer: { model: 'reviewer-model', thinking: null },
  knowledge: { model: null, thinking: null },
  merger: { model: null, thinking: null },
  querier: { model: null, thinking: null },
  auditor: { model: 'auditor-model', thinking: 'high' },
};

function contextOf(group: Partial<AuditGroupView> = {}): AuditRunContext {
  return {
    group: { hubCwd: 'C:/repo', worktreePaths: {}, sessionWorktrees: {}, hubSessionId: 'hub-session', ...group },
    roleModels: ROLE_MODELS,
    cliPath: 'C:/app/cli.ts',
  };
}

function makeDeps(overrides: Partial<AuditRunDeps> = {}): {
  deps: AuditRunDeps;
  appended: HarnessRecord[];
  launches: () => number;
  launchCalls: () => { cwd: string; slot: string; title: string; firstPrompt: string | undefined }[];
} {
  const appended: HarnessRecord[] = [];
  const calls: { cwd: string; slot: string; title: string; firstPrompt: string | undefined }[] = [];
  let launches = 0;
  const deps: AuditRunDeps = {
    headCommit: async () => 'abc123',
    worktreeState: async () => '',
    verify: async () => ({ exitCode: 0, outputTail: 'ok', timedOut: false }),
    launch: async (req) => {
      launches += 1;
      calls.push({ cwd: req.cwd, slot: req.slot, title: req.title, firstPrompt: req.firstPrompt });
      return { ok: true, sessionId: 'audit-session-1' };
    },
    append: async (_groupId, record) => {
      appended.push(record);
    },
    now: () => '2026-11-25T01:00:00.000Z',
    newId: () => 'audit-session-1',
    ...overrides,
  };
  return { deps, appended, launches: () => launches, launchCalls: () => calls };
}

test('auditing Goal 이면 과업 워크트리에서 감사 세션을 띄우고 running 기록을 남긴다', async () => {
  const harness = makeDeps();
  const started = await runPendingAudits('g', snapshotWith([auditingGoal()]), contextOf(), harness.deps);

  assert.deepEqual(started, ['goal-1']);
  assert.equal(harness.launches(), 1);
  const record = harness.appended[0];
  assert.ok(record !== undefined && record.type === 'audit');
  assert.equal(record.id, 'audit:goal-1:r1:a1');
  assert.equal(record.state, 'running');
  assert.equal(record.commitHash, 'abc123');
  assert.equal(record.auditSessionId, 'audit-session-1');
  assert.equal(record.model, 'reviewer-model');
  assert.equal(record.worktreeState, '');
  assert.equal(record.seq, 2);
  assert.equal(harness.launchCalls()[0]?.slot, 'reviewer');
});

test('감사 세션 시작 요청에 비어 있지 않은 시작 프롬프트가 들어간다', async () => {
  const harness = makeDeps();
  await runPendingAudits('g', snapshotWith([auditingGoal()]), contextOf(), harness.deps);

  // firstPrompt 없이 띄우면 `pi -p` 가 바로 끝난다(R6 결함).
  const firstPrompt = harness.launchCalls()[0]?.firstPrompt ?? '';
  assert.notEqual(firstPrompt.trim(), '');
});

test('세션→워크트리 매핑이 있으면 감사 cwd·변경 검사가 과업 워크트리다', async () => {
  const harness = makeDeps({
    worktreeState: async (cwd) => `status:${cwd}`,
  });
  await runPendingAudits(
    'g',
    snapshotWith([auditingGoal('goal-2')]),
    contextOf({ worktreePaths: { 'wt-1': 'C:/task' }, sessionWorktrees: { 'hub-session': 'wt-1' } }),
    harness.deps,
  );

  assert.equal(harness.launchCalls()[0]?.cwd, 'C:/task');
  const record = harness.appended[0];
  assert.ok(record !== undefined && record.type === 'audit');
  assert.equal(record.worktreeState, 'status:C:/task');
});

test('complex 경로의 Goal 은 auditor 슬롯 모델로 감사한다', async () => {
  const goal = auditingGoal('goal-3', { parentListItemId: 'item-1' });
  const harness = makeDeps();
  await runPendingAudits('g', snapshotWith([goal, routeOf({ path: 'complex' })]), contextOf(), harness.deps);

  assert.equal(harness.launchCalls()[0]?.slot, 'auditor');
  const record = harness.appended[0];
  assert.ok(record !== undefined && record.type === 'audit');
  assert.equal(record.model, 'auditor-model');
});

test('자동 검증이 실패하면 감사 세션 없이 거부·재라우팅·허브 보고를 남긴다', async () => {
  const goal = auditingGoal('goal-4', { verifyCmd: 'npm test', parentListItemId: 'item-1' });
  const harness = makeDeps({ verify: async () => ({ exitCode: 1, outputTail: '2 failing', timedOut: false }) });
  const started = await runPendingAudits('g', snapshotWith([goal]), contextOf(), harness.deps);

  assert.deepEqual(started, []);
  assert.equal(harness.launches(), 0);
  const [audit, updated, route, message] = harness.appended;
  assert.ok(audit !== undefined && audit.type === 'audit');
  assert.equal(audit.id, 'audit:goal-4:r1:a1');
  assert.equal(audit.writer, 'verifier');
  assert.equal(audit.state, 'finished');
  assert.equal(audit.verdict, 'rejected');
  assert.equal(audit.cause, 'impl');
  assert.equal(audit.auditSessionId, null);
  assert.equal(audit.model, null);
  assert.match(audit.report ?? '', /2 failing/);

  assert.ok(updated !== undefined && updated.type === 'goal');
  assert.equal(updated.status, 'active');
  assert.equal(updated.auditAttemptCount, 1);

  assert.ok(route !== undefined && route.type === 'route');
  assert.equal(route.listItemId, 'item-1');
  assert.equal(route.path, 'simple');
  assert.equal(route.trigger, 'retry');
  assert.equal(route.failedAuditId, audit.id);
  assert.deepEqual(route.roles, ['implementer']);

  assert.ok(message !== undefined && message.type === 'message');
  assert.equal(message.toSessionId, 'hub-session');
  assert.match(message.body, /자동 검증 실패: goal-4/);
});

test('자동 검증이 통과하면 감사 세션을 띄운다', async () => {
  const goal = auditingGoal('goal-5', { verifyCmd: 'npm test' });
  const harness = makeDeps({ verify: async () => ({ exitCode: 0, outputTail: 'all pass', timedOut: false }) });
  const started = await runPendingAudits('g', snapshotWith([goal]), contextOf(), harness.deps);

  assert.deepEqual(started, ['goal-5']);
  assert.equal(harness.launches(), 1);
});

test('같은 시도의 감사 기록이 있으면 다시 띄우지 않는다', async () => {
  const first = makeDeps();
  await runPendingAudits('g', snapshotWith([auditingGoal()]), contextOf(), first.deps);
  const second = makeDeps();
  const started = await runPendingAudits('g', snapshotWith([auditingGoal(), ...first.appended]), contextOf(), second.deps);

  assert.deepEqual(started, []);
  assert.equal(second.launches(), 0);
});

test('감사 세션 시작이 실패하면 Goal 을 paused(audit_error) 로 남긴다', async () => {
  const harness = makeDeps({ launch: async () => ({ ok: false, error: 'orca 응답 없음' }) });
  const started = await runPendingAudits('g', snapshotWith([auditingGoal()]), contextOf(), harness.deps);

  assert.deepEqual(started, []);
  const record = harness.appended[0];
  assert.ok(record !== undefined && record.type === 'goal');
  assert.equal(record.status, 'paused');
  assert.equal(record.pauseReason, 'audit_error');
  assert.equal(record.id, 'goal-1');
});

test('실제 JSONL store 로 재생해도 감사 기록이 한 건으로 접힌다', async () => {
  const store = createHarnessStore({ stateFile: join(mkdtempSync(join(tmpdir(), 'graph-pi-audit-')), 'g', '.graph-pi', 'state.jsonl') });
  const harness = makeDeps({
    append: async (groupId, record) => {
      await store.append(groupId, record);
    },
  });

  await runPendingAudits('g', snapshotWith([auditingGoal()]), contextOf(), harness.deps);
  const after = await store.snapshot('g');
  await runPendingAudits('g', after, contextOf(), harness.deps);
  const final = await store.snapshot('g');

  assert.equal(final.audits.length, 1);
  assert.equal(final.audits[0]?.id, 'audit:goal-1:r1:a1');
  assert.equal(harness.launches(), 1);
});
