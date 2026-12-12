/**
 * 감사 세션 실행 배선(수용기준 46-53, SPEC-hub-orchestration §10.4).
 *
 * 감사는 앱이 띄운다: `auditing` 상태 Goal 을 찾아 그 Goal 을 만든 세션의 워크트리에서 자동 검증을 돌리고,
 * 통과하면 경로가 정한 모델 슬롯(auditor/reviewer)으로 읽기 전용 감사 세션을 시작한다.
 * 검증이 실패하면 감사 세션을 띄우지 않고 verdict `rejected`·cause `impl` 감사 기록을 남겨
 * 하네스가 재시도 경로를 기록하게 한다(`settleAudit`).
 */
import type {
  AgentMessageRecord,
  AuditRecord,
  GoalRecord,
  HarnessRecord,
  HarnessSnapshot,
  RouteRecord,
} from '../../shared/contract/index.ts';
import { HARNESS_SCHEMA_VERSION } from '../../shared/contract/index.ts';
import type { RoleModels } from '../../shared/contract/bots.ts';
import { auditSlotFor, latestRouteFor, routeOfGoal } from '../../../packages/harness/src/policy/route-policy.ts';
import { settleAudit } from '../../../packages/harness/src/policy/settle.ts';
import { auditSystemPrompt, type VerifyEvidence } from './audit-session.ts';

export type AuditGroupView = {
  hubCwd: string;
  /** worktreeId → 경로. */
  worktreePaths: Record<string, string>;
  /** sessionId → worktreeId. */
  sessionWorktrees: Record<string, string>;
  hubSessionId: string | null;
};

export type AuditRunContext = {
  group: AuditGroupView;
  roleModels: RoleModels;
  /** 하네스 CLI 경로(감사 판정을 기록하는 명령). */
  cliPath: string;
};

export type VerifyResult = {
  exitCode: number | null;
  outputTail: string;
  timedOut: boolean;
};

export type AuditRunDeps = {
  headCommit(cwd: string): Promise<string | null>;
  worktreeState(cwd: string): Promise<string | null>;
  verify(cwd: string, cmd: string): Promise<VerifyResult>;
  launch(input: {
    cwd: string;
    slot: 'auditor' | 'reviewer';
    systemPrompt: (sessionId: string) => string;
    /** 첫 사용자 메시지. 없으면 undefined. */
    firstPrompt: string | undefined;
    title: string;
  }): Promise<{ ok: boolean; sessionId?: string | null; error?: string }>;
  append(groupId: string, record: HarnessRecord): Promise<void>;
  now(): string;
  newId(): string;
};

/** 감사 cwd 는 Goal 을 만든 세션의 워크트리다. 매핑이 없으면 허브 폴더로 돌아간다. */
export function auditCwdFor(goal: GoalRecord, group: AuditGroupView): string {
  const worktreeId = group.sessionWorktrees[goal.sessionId];
  const path = worktreeId === undefined ? undefined : group.worktreePaths[worktreeId];
  return path ?? group.hubCwd;
}

/** 같은 시도(auditAttemptCount+1)는 한 번만 띄운다. 재제출은 새 시도 번호라 다시 실행된다. */
function auditIdFor(goal: GoalRecord): string {
  return `audit:${goal.id}:r${String(goal.revision)}:a${String(goal.auditAttemptCount + 1)}`;
}

/** Goal 이 속한 List 항목의 최신 경로. parentListItemId 가 없으면 childGoalIds 로 찾는다. */
function routeForGoal(snapshot: HarnessSnapshot, goal: GoalRecord): RouteRecord | null {
  const direct = routeOfGoal(snapshot, goal);
  if (direct !== null) return direct;
  const owner = snapshot.listItems.find((item) => item.childGoalIds.includes(goal.id));
  return owner === undefined ? null : latestRouteFor(snapshot, owner.id);
}

function maxSeq(snapshot: HarnessSnapshot): number {
  let seq = 0;
  for (const goal of snapshot.goals) seq = Math.max(seq, goal.seq);
  for (const item of snapshot.listItems) seq = Math.max(seq, item.seq);
  for (const route of snapshot.routes) seq = Math.max(seq, route.seq);
  for (const loop of snapshot.loops) seq = Math.max(seq, loop.seq);
  for (const audit of snapshot.audits) seq = Math.max(seq, audit.seq);
  for (const todo of snapshot.todos) seq = Math.max(seq, todo.seq);
  for (const question of snapshot.questions) seq = Math.max(seq, question.seq);
  for (const message of snapshot.messages) seq = Math.max(seq, message.seq);
  for (const command of snapshot.commands) seq = Math.max(seq, command.seq);
  return seq;
}

/** 한 주기에 여러 Goal 을 처리할 때 뒤 레코드의 seq 가 앞 레코드와 겹치지 않게 스냅샷에 반영한다. */
function withRecord(snapshot: HarnessSnapshot, record: HarnessRecord): HarnessSnapshot {
  switch (record.type) {
    case 'goal':
      return { ...snapshot, goals: [...snapshot.goals, record] };
    case 'list_item':
      return { ...snapshot, listItems: [...snapshot.listItems, record] };
    case 'route':
      return { ...snapshot, routes: [...snapshot.routes, record] };
    case 'loop':
      return { ...snapshot, loops: [...snapshot.loops, record] };
    case 'audit':
      return { ...snapshot, audits: [...snapshot.audits, record] };
    case 'todo':
      return { ...snapshot, todos: [...snapshot.todos, record] };
    case 'question':
      return { ...snapshot, questions: [...snapshot.questions, record] };
    case 'message':
      return { ...snapshot, messages: [...snapshot.messages, record] };
    case 'command':
      return { ...snapshot, commands: [...snapshot.commands, record] };
  }
}

function verifierAudit(goal: GoalRecord, groupId: string, id: string, seq: number, at: string, commit: string | null, worktreeState: string | null, verify: VerifyResult): AuditRecord {
  const evidence = verify.outputTail.trim() === '' ? '자동 검증이 실패했습니다.' : verify.outputTail;
  return {
    type: 'audit',
    id,
    groupId,
    seq,
    at,
    schemaVersion: HARNESS_SCHEMA_VERSION,
    writer: 'verifier',
    goalId: goal.id,
    scope: 'session',
    auditSessionId: null,
    state: 'finished',
    skipReason: null,
    skippedBy: null,
    skippedAt: null,
    verdict: 'rejected',
    cause: 'impl',
    commitHash: commit,
    worktreeState,
    criteriaResults: goal.acceptanceCriteria.map((criterion) => ({
      criterion: criterion.id,
      result: 'fail',
      evidence,
    })),
    evidenceSummary: `자동 검증 실패(exit=${verify.exitCode === null ? 'null' : String(verify.exitCode)}${verify.timedOut ? ', 시간 초과' : ''})`,
    report: verify.outputTail,
    model: null,
    revision: goal.revision,
    createdAt: at,
    finishedAt: at,
    durationMs: 0,
  };
}

export async function runPendingAudits(
  groupId: string,
  snapshot: HarnessSnapshot,
  context: AuditRunContext,
  deps: AuditRunDeps,
): Promise<string[]> {
  const started: string[] = [];
  let current = snapshot;

  for (const goal of snapshot.goals) {
    if (goal.status !== 'auditing') continue;
    const auditId = auditIdFor(goal);
    if (current.audits.some((audit) => audit.id === auditId)) continue;

    const cwd = auditCwdFor(goal, context.group);
    const at = deps.now();
    const commit = await deps.headCommit(cwd);
    const route = routeForGoal(current, goal);
    const slot = route === null ? 'reviewer' : auditSlotFor(route.path);
    const verify = goal.verifyCmd === null ? null : await deps.verify(cwd, goal.verifyCmd);
    const worktreeState = await deps.worktreeState(cwd);

    if (verify !== null && (verify.timedOut || verify.exitCode !== 0)) {
      const audit = verifierAudit(goal, groupId, auditId, maxSeq(current) + 1, at, commit, worktreeState, verify);
      await deps.append(groupId, audit);
      current = withRecord(current, audit);

      const settled = settleAudit(current, audit, at, {
        routeId: deps.newId(),
        complementItemId: deps.newId(),
      });
      for (const record of settled.records) {
        await deps.append(groupId, record);
        current = withRecord(current, record);
      }

      if (context.group.hubSessionId !== null) {
        const message: AgentMessageRecord = {
          type: 'message',
          id: deps.newId(),
          groupId,
          seq: maxSeq(current) + 1,
          at,
          schemaVersion: HARNESS_SCHEMA_VERSION,
          writer: 'verifier',
          fromSessionId: 'verifier',
          toSessionId: context.group.hubSessionId,
          body: `자동 검증 실패: ${goal.id} exit=${verify.exitCode === null ? 'null' : String(verify.exitCode)}. show --type route 로 재라우팅을 확인하세요`,
          status: 'pending',
          createdAt: at,
          deliveredAt: null,
          failureReason: null,
          resumeAttempted: false,
        };
        await deps.append(groupId, message);
        current = withRecord(current, message);
      }
      continue;
    }

    const verifyEvidence: VerifyEvidence | null =
      verify === null || goal.verifyCmd === null
        ? null
        : { cmd: goal.verifyCmd, exitCode: verify.exitCode, outputTail: verify.outputTail };
    const launched = await deps.launch({
      cwd,
      slot,
      systemPrompt: (_sessionId) =>
        auditSystemPrompt({
          goal,
          commit,
          repoPath: cwd,
          cwd,
          groupId,
          cliPath: context.cliPath,
          hubSessionId: context.group.hubSessionId,
          verify: verifyEvidence,
        }),
      // pi 는 첫 사용자 메시지가 있어야 작업을 시작한다. 감사 지시는 시스템 프롬프트에 있으므로 시작 신호만 보낸다.
      firstPrompt: '지금부터 감사를 수행하라. 감사 대상·완료 조건·판정 형식은 시스템 프롬프트에 있다.',
      title: `감사 ${goal.id}`,
    });

    if (!launched.ok) {
      const paused: GoalRecord = {
        ...goal,
        seq: maxSeq(current) + 1,
        at,
        status: 'paused',
        pauseReason: 'audit_error',
        updatedAt: at,
      };
      await deps.append(groupId, paused);
      current = withRecord(current, paused);
      continue;
    }

    const record: AuditRecord = {
      type: 'audit',
      id: auditId,
      groupId,
      seq: maxSeq(current) + 1,
      at,
      schemaVersion: HARNESS_SCHEMA_VERSION,
      writer: 'audit-agent',
      goalId: goal.id,
      scope: 'session',
      auditSessionId: launched.sessionId ?? null,
      state: 'running',
      skipReason: null,
      skippedBy: null,
      skippedAt: null,
      verdict: null,
      cause: null,
      commitHash: commit,
      worktreeState,
      criteriaResults: [],
      evidenceSummary: null,
      report: null,
      model: context.roleModels[slot].model,
      revision: goal.revision,
      createdAt: at,
      finishedAt: null,
      durationMs: null,
    };
    await deps.append(groupId, record);
    current = withRecord(current, record);
    started.push(goal.id);
  }

  return started;
}
