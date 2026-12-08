/**
 * 대기 중인 에이전트 메시지를 받는 세션에 전달하는 순서(수용기준 24·25).
 *
 * 앱(`ipc.ts` `deliverMessages`)과 시나리오(`scripts/scenario-roles.mjs`)가 같은 순서를 쓰도록 모은 실행부다.
 * 판정(`planDelivery`)·문장(`deliveryText`)·상태 전이(`settled`)는 각자의 모듈에 있고, 여기서는 그것을 한 배치에 이어 붙이기만 한다.
 * 터미널·재개·기록은 호출부가 넘긴 함수로 한다 — Electron·Orca 없이 테스트할 수 있다.
 */
import { ROOM_USER } from '../../shared/bots/names.ts';
import type { AgentMessageRecord, HarnessSnapshot } from '../../shared/contract/harness.ts';
import type { PiSession } from '../../shared/contract/pi.ts';
import { nextSeq, settled } from '../harness/message-records.ts';
import type { OrcaRunResult } from '../orca/cli.ts';
import { deliveryInputFor, deliveryText, planDelivery } from './messages.ts';

export type DeliverBatchInput = {
  groupId: string;
  /** 전달문의 허브 판정에 쓴다. */
  hubSessionId: string | null;
  /** 전달문의 답장 명령에 쓰는 CLI 경로. */
  cliPath: string;
  /** seq 를 이어 붙일 기준 스냅샷. */
  snapshot: HarnessSnapshot;
  /** 이번에 처리할 대기(pending) 메시지. */
  pending: readonly AgentMessageRecord[];
  /** 이 그룹에서 방금 읽은 세션 목록. */
  sessions: readonly PiSession[];
  /** 세션에 붙은 터미널. 모르면 null. */
  terminalIdFor(session: PiSession): string | null;
  sendPrompt(terminalId: string, text: string): Promise<OrcaRunResult<void>>;
  /** 비활성 세션을 같은 cwd 로 다시 띄우고 `prompt` 를 첫 프롬프트로 준다. */
  resume(input: { sessionId: string; cwd: string | null; prompt: string }): Promise<OrcaRunResult<unknown>>;
  /** 상태 전이 레코드를 하나 기록한다. */
  append(record: AgentMessageRecord): Promise<void>;
};

/** 메시지를 한 건씩 처리한다. 한 건의 실패(전송·재개)는 그 메시지의 `failed` 로 남기고 다음 건을 계속한다. */
export async function deliverBatch(input: DeliverBatchInput): Promise<void> {
  // 같은 배치에서 같은 세션을 두 번 재개하면 Pi 프로세스가 중복된다 — 재개한 세션은 실행 중으로 본다.
  let known: readonly PiSession[] = input.sessions;
  let seq = nextSeq(input.snapshot);

  for (const message of input.pending) {
    const at = new Date().toISOString();
    // 손상·수기 편집 레코드 하나가 배치를 멈추지 않게 한다: 스토어는 body 타입을 검사하지 않으므로
    // body 가 문자열이 아니면 그 메시지만 실패로 정리하고 다음 메시지를 계속 처리한다.
    if (typeof message.body !== 'string') {
      await input.append(settled(message, seq++, '메시지 본문(body)이 문자열이 아닙니다', false, at));
      continue;
    }

    // 사용자에게 가는 말은 방에 보이는 것이 곧 전달이다(결정 14). 보낼 터미널이 없다.
    if (message.toSessionId === ROOM_USER) {
      await input.append(settled(message, seq++, null, false, at));
      continue;
    }

    const recipient = known.find((session) => session.id === message.toSessionId) ?? null;
    const plan = planDelivery({
      message,
      sessions: known,
      terminalId: recipient === null ? null : input.terminalIdFor(recipient),
      now: Date.now(),
    });

    // 재개도 전달도 불가능하면 메시지는 그대로 두고 실패 사유만 덧붙인다(수용기준 25).
    if (plan.action === 'fail') {
      await input.append(settled(message, seq++, plan.reason, false, at));
      continue;
    }

    // 받는 세션은 본문만으로는 보낸 세션·답장 방법을 모른다 — 실시간 전달·자동 재개가 같은 문장을 쓴다.
    const text = deliveryText(
      deliveryInputFor({ message, groupId: input.groupId, cliPath: input.cliPath, sessions: known, hubSessionId: input.hubSessionId }),
    );

    if (plan.action === 'deliver') {
      const sent = await input.sendPrompt(plan.terminalId, text);
      await input.append(settled(message, seq++, sent.ok ? null : sent.error, false, at));
      continue;
    }

    // 세션은 앱이 기록한 id 로만 재개한다(결정 35). 기록에 없으면 `받는 세션이 없습니다` 로 실패한다.
    const resumed = await input.resume({ sessionId: message.toSessionId, cwd: plan.cwd, prompt: text });
    if (resumed.ok) known = known.map((entry) => (entry.id === message.toSessionId ? { ...entry, state: 'running' } : entry));
    await input.append(settled(message, seq++, resumed.ok ? null : resumed.error, true, at));
  }
}
