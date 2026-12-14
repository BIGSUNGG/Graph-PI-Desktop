/**
 * 승인 정산(§10.1). 승인된 Audit 하나로 Goal complete·List 진행·감사 대기 Loop 를 한 묶음으로 만든다.
 * 전이는 `state/goal.ts`, 목록·Loop 규칙은 `list-run.ts`·`loop-policy.ts` 가 단일 기준이다.
 */
import type {
  GoalRecord,
  HarnessRecord,
  HarnessSnapshot,
} from '../../../../src/shared/contract/harness.ts';
import { completeGoal } from '../state/goal.ts';
import { canCompleteGoal } from './goal-policy.ts';
import { advanceAfterGoal } from './list-run.ts';
import { onAuditApprovedAfterLoop } from './loop-policy.ts';

export type GoalCompletion =
  | {
      ok: true;
      goal: GoalRecord;
      /** 생성 순서: [Goal, ...List 항목, ...Loop]. */
      records: HarnessRecord[];
      /** 다음 항목을 배정할 수 없으면 그 사유. */
      blocked: { itemId: string; reason: string } | null;
    }
  | { ok: false; reason: string };

/** 승인 Audit 이 있으면 Goal complete 와 그에 딸린 레코드를 만든다. 승인 근거가 없으면 레코드 없이 사유만. */
export function completeApprovedGoal(
  snapshot: HarnessSnapshot,
  goal: GoalRecord,
  at: string,
): GoalCompletion {
  const verdict = canCompleteGoal(goal, snapshot.audits);
  if (!verdict.ok) return { ok: false, reason: verdict.reason };

  const completed = completeGoal({ ...goal, latestAuditId: verdict.auditId }, { summary: '' });
  if (!completed.ok) return { ok: false, reason: completed.error };

  const record: GoalRecord = { ...completed.record, archivedAt: at };
  const advance = advanceAfterGoal({
    items: snapshot.listItems,
    goals: snapshot.goals.map((candidate) => (candidate.id === record.id ? record : candidate)),
    goal: record,
    at,
  });
  const loops = snapshot.loops
    .filter((loop) => loop.goalId === record.id && loop.status === 'paused' && loop.pauseKind === 'audit')
    .map((loop) => onAuditApprovedAfterLoop(loop, record, at).loop);

  return { ok: true, goal: record, records: [record, ...advance.records, ...loops], blocked: advance.blocked };
}
