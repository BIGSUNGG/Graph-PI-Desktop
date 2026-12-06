/**
 * 메시지 레코드 만들기와 전달 상태 전이(append-only). 그룹 전달(`ipc.ts`)과 프로젝트 방 전달(`bots/service.ts`)이 같은 규칙을 쓴다.
 */
import { HARNESS_SCHEMA_VERSION, type AgentMessageRecord, type HarnessSnapshot } from '../../shared/contract/harness.ts';

/**
 * 다음 append 에 쓸 seq. 같은 id 는 마지막 레코드가 이기므로 전이는 기존 최대값 다음 번호여야
 * 목록 정렬(seq)에서 뒤로 밀리지 않는다.
 */
export function nextSeq(snapshot: HarnessSnapshot): number {
  const recordGroups = [
    snapshot.goals,
    snapshot.listItems,
    snapshot.loops,
    snapshot.audits,
    snapshot.todos,
    snapshot.questions,
    snapshot.messages,
    snapshot.commands,
  ];
  let max = 0;
  for (const records of recordGroups) {
    for (const record of records) if (record.seq > max) max = record.seq;
  }
  return max + 1;
}

/** 전달 결과를 같은 id 의 새 레코드로 만든다(상태 전이 = append). 실패 사유가 있으면 failed 다. */
export function settled(
  message: AgentMessageRecord,
  seq: number,
  failureReason: string | null,
  resumeAttempted: boolean,
  at: string,
): AgentMessageRecord {
  return {
    ...message,
    seq,
    status: failureReason === null ? 'delivered' : 'failed',
    deliveredAt: failureReason === null ? at : null,
    failureReason,
    resumeAttempted,
  };
}

/** 사용자가 방에서 보낸 메시지(프로젝트 범위, `pending`). 보낸 쪽은 `사용자`, 받는 쪽은 세션 id(세션이 아직 없는 자리표시 참가자면 이름, 결정 40)다. */
export function projectMessageRecord(input: {
  projectId: string;
  id: string;
  seq: number;
  at: string;
  from: string;
  to: string;
  /** 받는 쪽을 세션 id 로 저장할 때 그때의 표시 이름(결정 48). */
  toName?: string;
  body: string;
}): AgentMessageRecord {
  return {
    type: 'message',
    id: input.id,
    projectId: input.projectId,
    seq: input.seq,
    at: input.at,
    schemaVersion: HARNESS_SCHEMA_VERSION,
    writer: input.from,
    fromSessionId: input.from,
    toSessionId: input.to,
    ...(input.toName === undefined ? {} : { toName: input.toName }),
    body: input.body,
    status: 'pending',
    createdAt: input.at,
    deliveredAt: null,
    failureReason: null,
    resumeAttempted: false,
  };
}
