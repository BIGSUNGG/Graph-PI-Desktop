/**
 * 감사 정산(ADR-0017 D7). 레코드 생성 순서는 [Goal 전이, 보완 항목, 경로, 차단이면 마지막에 Goal paused].
 * 승인은 `completeApprovedGoal` 로 완료·List 진행·Loop 종료까지 한 번에 만든다(§10.1).
 * 저장은 호출부가 한다. `needsKr` 면 CLI 가 KR 을 만든 뒤 route 의 `krId` 를 채운다.
 */
import type {
  AuditRecord,
  GoalRecord,
  HarnessRecord,
  HarnessSnapshot,
  ListItemRecord,
  RouteRecord,
} from '../../../../src/shared/contract/harness.ts';
import { makeEnvelope } from '../envelope.ts';
import { applyAuditVerdict, complementItemFor, needsComplement } from './audit-policy.ts';
import { completeApprovedGoal } from './complete.ts';
import { latestRouteFor, nextRoute } from './route-policy.ts';

export type SettleIds = {
  /** 새 route 레코드 id. */
  routeId: string;
  /** 차단이 아니고 보완 항목이 필요할 때 쓸 새 List 항목 id. */
  complementItemId: string;
};

export type SettleResult = {
  records: HarnessRecord[];
  /** `true` 면 호출부가 KR 을 만들고 그 id 를 route 에 남겨야 한다. */
  needsKr: boolean;
  /** 승인 정산의 완료 결과. `reason` 이 있으면 Goal 은 active 로 남는다. */
  completion: { reason: string | null; blocked: { itemId: string; reason: string } | null };
};

/** 정산 중인 Audit 을 snapshot 에 반영한다 — 호출부 snapshot 에는 아직 finished·approved 로 없을 수 있다. */
function withSettlingAudit(snapshot: HarnessSnapshot, audit: AuditRecord): HarnessSnapshot {
  if (!snapshot.audits.some((candidate) => candidate.id === audit.id)) {
    return { ...snapshot, audits: [...snapshot.audits, audit] };
  }
  return {
    ...snapshot,
    audits: snapshot.audits.map((candidate) => (candidate.id === audit.id ? audit : candidate)),
  };
}

function maxSeq(snapshot: HarnessSnapshot): number {
  let seq = 0;
  const groups = [
    snapshot.goals,
    snapshot.listItems,
    snapshot.routes,
    snapshot.loops,
    snapshot.audits,
    snapshot.todos,
    snapshot.questions,
    snapshot.messages,
    snapshot.commands,
  ];
  for (const records of groups) {
    for (const record of records) seq = Math.max(seq, record.seq);
  }
  return seq;
}

function ownerItem(snapshot: HarnessSnapshot, goal: GoalRecord): ListItemRecord | null {
  return (
    snapshot.listItems.find((item) => item.id === goal.parentListItemId) ??
    snapshot.listItems.find((item) => item.childGoalIds.includes(goal.id)) ??
    null
  );
}

/**
 * 끝난 감사 하나를 정산한다. 승인·불가능·오류는 Goal 전이만 만들고 경로는 만들지 않는다.
 * 경로 판정의 현재값은 같은 항목의 최신 route 이고, 없으면(옛 흐름) `simple`·첫 시도로 본다.
 */
export function settleAudit(
  snapshot: HarnessSnapshot,
  audit: HarnessSnapshot['audits'][number],
  at: string,
  ids: SettleIds,
): SettleResult {
  const goal = snapshot.goals.find((candidate) => candidate.id === audit.goalId);
  if (goal === undefined || audit.state !== 'finished' || audit.verdict === null) {
    return { records: [], needsKr: false, completion: { reason: null, blocked: null } };
  }

  const failedCriteria = audit.criteriaResults
    .filter((result) => result.result === 'fail')
    .map((result) => result.criterion);
  const next = applyAuditVerdict(goal, audit.verdict, at, {
    auditId: audit.id,
    failedCriteria,
  });
  // 완료·중단된 Goal 은 늦은 판정으로 되돌리지 않는다(applyAuditVerdict 와 같은 규칙).
  if (next === goal) return { records: [], needsKr: false, completion: { reason: null, blocked: null } };

  let seq = maxSeq(snapshot);
  const records: HarnessRecord[] = [{ ...next, seq: ++seq }];

  if (audit.verdict === 'approved') {
    const completed = completeApprovedGoal(withSettlingAudit(snapshot, audit), next, at);
    if (!completed.ok) {
      return { records, needsKr: false, completion: { reason: completed.reason, blocked: null } };
    }
    let completionSeq = maxSeq(snapshot);
    return {
      records: completed.records.map((record) => ({ ...record, seq: ++completionSeq })),
      needsKr: false,
      completion: { reason: null, blocked: completed.blocked },
    };
  }

  const previous = latestRouteFor(snapshot, goal.parentListItemId ?? '');
  const route = nextRoute(previous, audit);

  if (needsComplement(audit)) {
    const owner = ownerItem(snapshot, goal);
    if (owner !== null) {
      const complement = complementItemFor(owner, audit.evidenceSummary ?? audit.report ?? '', at, {
        id: ids.complementItemId,
      });
      records.push({ ...complement, seq: ++seq });
    }
  }

  if (route !== null) {
    const record: RouteRecord = {
      ...makeEnvelope({
        groupId: audit.groupId,
        type: 'route',
        seq: ++seq,
        writer: audit.writer,
        id: ids.routeId,
        at,
      }),
      listItemId: goal.parentListItemId ?? '',
      ...route,
      krId: null,
    };
    records.push(record);

    if (route.trigger === 'blocked') {
      const paused: GoalRecord = {
        ...next,
        seq: ++seq,
        status: 'paused',
        pauseReason: 'blocked',
        updatedAt: at,
      };
      records.push(paused);
    }
  }

  return { records, needsKr: route?.trigger === 'knowledge', completion: { reason: null, blocked: null } };
}
