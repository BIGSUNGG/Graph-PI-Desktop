/**
 * Bots 방의 전송·전달. 판정(`planSend`)은 순수 함수로 두고, 실행은 주입한 의존이 한다 — 프로세스 없이 테스트한다.
 *
 * - `send`: 사용자가 방에서 입력한 글을 해석(`@이름`)해 프로젝트 상태에 `pending` 으로 남기고 전달 결과까지 기다린다(결정 4).
 * - `deliver`: 프로젝트 상태의 대기 메시지를 전부 전달한다. 사용자의 글과 에이전트의 `say`(프로젝트 범위)가 같은 길을 지난다 —
 *   전달자를 하나로 해야 같은 메시지가 두 번 가지 않는다.
 * 설계: `docs/10-architecture/projects-and-bots.md` §메시지 흐름.
 */
import { deliveryFailedMessage } from '../../shared/bots/delivery.ts';
import { ROOM_USER } from '../../shared/bots/names.ts';
import { parseLeadingMention } from '../../shared/bots/mention.ts';
import { routeUserInput } from '../../shared/bots/route.ts';
import type { BotsRoomResult, BotsRoomView, BotsSendRequest, RoomParticipant } from '../../shared/contract/bots.ts';
import type { MutationResult } from '../../shared/contract/index.ts';
import type { AgentMessageRecord, HarnessSnapshot } from '../../shared/contract/harness.ts';
import type { PiSession } from '../../shared/contract/pi.ts';
import { nextSeq, projectMessageRecord, settled } from '../harness/message-records.ts';
import { recordedSessionId } from './room.ts';
import type { OrcaRunResult } from '../orca/cli.ts';
import { oneLine } from '../harness/resume.ts';
import { NO_CWD_MESSAGE, NO_SESSION_MESSAGE, NO_TERMINAL_MESSAGE } from './messages.ts';

export const PROJECT_MISSING_MESSAGE = '프로젝트를 찾을 수 없습니다.';
export const PROJECT_DELETING_MESSAGE = '프로젝트를 삭제하는 중입니다.';
export const ORCA_REQUIRED_SEND_MESSAGE = 'Orca 연결이 없어 프롬프트를 보낼 수 없습니다';
export const EMPTY_BODY_MESSAGE = '보낼 내용이 없습니다.';
export { NO_CWD_MESSAGE, NO_SESSION_MESSAGE, NO_TERMINAL_MESSAGE };
export const unknownNameMessage = (name: string): string => `받는 이름을 찾을 수 없습니다: ${name}`;

/** 받는 참가자의 지금 상태. 의존(`targetState`)이 저장소·세션 목록에서 채운다. */
export type TargetState = {
  /** 그 세션이 붙은 PTY 터미널. 모르면 null. */
  terminalId: string | null;
  /** 지금 세션 파일이 있으면 그 세션. 아직 첫 턴 전이거나 지워졌으면 null. */
  session: Pick<PiSession, 'state'> | null;
  /** 재개할 작업 폴더(봇은 프로젝트 폴더, 허브는 그룹 폴더, 세션은 세션 cwd). 모르면 null. */
  cwd: string | null;
};

export type SendPlan =
  | { action: 'deliver'; terminalId: string }
  | { action: 'resume'; cwd: string }
  | { action: 'fail'; reason: string };

/**
 * 받는 쪽 상태로 전달 방법을 고른다(Q-A6: 꺼져 있으면 자동 재개, 재개에 실패하면 실패 표시).
 * - 실행 중 + 터미널 있음 → 그 터미널로 본문을 보낸다.
 * - 실행 중 + 터미널 모름 → 보낼 곳이 없다.
 * - 꺼져 있음(idle·done·failed) → 같은 세션 id 로 재개한다. 작업 경로를 모르면 실패다.
 * - 세션 파일이 없음 → 터미널만 살아 있으면(첫 턴 전, A2) 그리로 보내고, 아니면 받는 세션이 없다(삭제됨).
 */
export function planSend(state: TargetState): SendPlan {
  if (state.session === null) {
    return state.terminalId !== null ? { action: 'deliver', terminalId: state.terminalId } : { action: 'fail', reason: NO_SESSION_MESSAGE };
  }
  if (state.session.state === 'running') {
    return state.terminalId !== null ? { action: 'deliver', terminalId: state.terminalId } : { action: 'fail', reason: NO_TERMINAL_MESSAGE };
  }
  if (state.cwd === null || state.cwd === '') return { action: 'fail', reason: NO_CWD_MESSAGE };
  return { action: 'resume', cwd: state.cwd };
}

const DELIVERY_HEAD = '[에이전트 메시지] 보낸 이름: ';
const REPLY_PLACEHOLDER = '<답장 내용>';

/**
 * 프로젝트 범위 `say` 를 받는 세션에 보낼 한 줄. 본문만 보내면 누가 보냈는지·어떻게 답하는지 알 수 없다(AX-09).
 * 답장 명령은 받는 세션이 보낸 이름에게 다시 말하는 형태다: `say --project … --session <받는 세션 id> --to "<보낸 이름>"`.
 * 사용자가 방에서 보낸 글에는 이 포장을 쓰지 않는다(결정 4: 본문만).
 */
export function projectDeliveryText(input: { projectId: string; cliPath: string; fromName: string; toSessionId: string; body: string }): string {
  const cliPath = oneLine(input.cliPath);
  const projectId = oneLine(input.projectId);
  const fromName = oneLine(input.fromName);
  const toId = oneLine(input.toSessionId);
  return (
    `${DELIVERY_HEAD}${fromName} — ` +
    `답장: node "${cliPath}" say --project "${projectId}" --session "${toId}" --to "${fromName}" ` +
    `--text "${REPLY_PLACEHOLDER}" — 본문: 「${oneLine(input.body)}」`
  );
}

/**
 * 에이전트가 보낸 프로젝트 메시지가 전달에 실패했을 때 보낸 세션에 돌려주는 한 줄(AX-12).
 * 사유·보낼 수 있는 이름·다시 보내는 명령·보낸 본문을 한 번에 담아 보낸 쪽이 원인을 찾으러 다니지 않게 한다.
 * `names` 는 보낸 세션 자신을 뺀 참가자 이름이다. `<이름>`·`<내용>` 은 보낸 쪽이 채우는 자리표시다.
 */
export function senderNoticeText(input: {
  projectId: string;
  cliPath: string;
  senderId: string;
  toName: string;
  reason: string;
  names: readonly string[];
  body: string;
}): string {
  return (
    `[전달 실패] 받는 이름: ${oneLine(input.toName)} — 사유: ${oneLine(input.reason)} — ` +
    `보낼 수 있는 이름: ${input.names.map(oneLine).join(', ')} — ` +
    `다시 보내기: node "${oneLine(input.cliPath)}" say --project "${oneLine(input.projectId)}" --session "${oneLine(input.senderId)}" ` +
    `--to "<이름>" --text "<내용>" — 보낸 본문: 「${oneLine(input.body)}」`
  );
}

export type BotsServiceDeps = {
  project(projectId: string): { id: string; name: string; deleting: unknown } | null;
  orcaReachable(): boolean;
  /** 방 합성 입력을 모아 `buildRoom` 을 부른 결과. 프로젝트가 없으면 null. */
  loadRoom(projectId: string): Promise<BotsRoomView | null>;
  /** 프로젝트 범위 상태. */
  snapshot(projectId: string): Promise<HarnessSnapshot>;
  append(projectId: string, record: AgentMessageRecord): Promise<void>;
  targetState(projectId: string, participant: RoomParticipant): Promise<TargetState>;
  sendPrompt(terminalId: string, text: string): Promise<OrcaRunResult<void>>;
  /** 같은 `--session-id` 로 다시 띄우고 `prompt` 를 이어 보낸다. 새 터미널은 의존이 저장소에 기록한다. */
  resume(projectId: string, participant: RoomParticipant, cwd: string, prompt: string): Promise<OrcaRunResult<{ terminalId: string }>>;
  cliPath(): string;
  now(): string;
  newId(): string;
};

export type BotsService = {
  room(projectId: string): Promise<BotsRoomResult>;
  send(request: BotsSendRequest): Promise<MutationResult>;
  /** 프로젝트 상태의 대기 메시지를 모두 전달한다. 같은 프로젝트의 호출은 차례로 실행한다. */
  deliver(projectId: string): Promise<void>;
  /**
   * 앱이 기록한 세션(봇·허브·역할 세션) 하나에 본문만 보낸다. 질문에 답한 뒤 질문한 세션을 이어서 움직일 때 쓴다(SPEC-hub §26).
   * 실패하면 사유를, 성공하면 null 을 돌려준다.
   */
  tell(projectId: string, sessionId: string, text: string): Promise<string | null>;
};

const fail = (error: string): MutationResult => ({ ok: false, error });

/** 같은 키의 작업을 앞 작업이 끝난 뒤에 차례로 돌린다. 앞 작업의 실패가 뒤 작업을 막지 않는다. */
function createSerial(): <T>(key: string, task: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<unknown>>();
  return (key, task) => {
    const run = (tails.get(key) ?? Promise.resolve()).then(task, task);
    tails.set(key, run.catch(() => undefined));
    return run;
  };
}

/**
 * 받는 쪽 원문을 참가자로 푼다: 세션 id(결정 40, 앱이 쓰는 기록) → 이름(하네스 CLI 가 쓴 `--to "<이름>"`·옛 기록).
 * 이름의 예약어는 대소문자를 구분하지 않는다(결정 27).
 */
function participantFor(participants: readonly RoomParticipant[], raw: string): RoomParticipant | null {
  const lower = raw.toLowerCase();
  return (
    participants.find((p) => p.kind !== 'user' && p.id === raw) ??
    participants.find((p) => p.name === raw) ??
    participants.find((p) => p.name.toLowerCase() === lower) ??
    null
  );
}

/**
 * 기록에 남길 받는 쪽: 실제 세션 id 가 있으면 그것(그때의 표시 이름 `toName` 도 함께, 결정 48), 없으면(사용자·자리표시·못 찾음) 원문 그대로.
 * 이미 `toName` 이 있으면 바꾸지 않는다(처음 보낼 때의 이름이 기준이다).
 */
function storedRecipient(participants: readonly RoomParticipant[], raw: string, existingName?: string): { toSessionId: string; toName?: string } {
  const target = participantFor(participants, raw);
  const id = target === null ? null : recordedSessionId(target);
  if (target === null || id === null) return { toSessionId: raw, ...(existingName === undefined ? {} : { toName: existingName }) };
  return { toSessionId: id, toName: existingName ?? target.name };
}

/** 보낸 쪽 원문(세션 id 또는 이름)을 보이는 이름으로 바꾼다. */
function senderName(participants: readonly RoomParticipant[], raw: string): string {
  if (raw === ROOM_USER) return ROOM_USER;
  return participants.find((p) => p.id === raw)?.name ?? participantFor(participants, raw)?.name ?? raw;
}

export function createBotsService(deps: BotsServiceDeps): BotsService {
  const serial = createSerial();

  /**
   * 받는 쪽 상태를 읽어 터미널로 보내거나 같은 세션으로 재개해 전달한다.
   * `resumedTerminals`(참가자 id → 재개로 받은 터미널)는 한 배치 안에서 이미 재개한 참가자를 다시 재개하지 않으려는 맵이다 —
   * 같은 배치에서 꺼진 세션이 메시지와 실패 알림을 함께 받아도 Pi 프로세스는 하나다.
   */
  const transmit = async (
    projectId: string,
    target: RoomParticipant,
    text: string,
    resumedTerminals: Map<string, string>,
  ): Promise<{ failure: string | null; resumed: boolean }> => {
    const known = resumedTerminals.get(target.id);
    if (known !== undefined) {
      const sent = await deps.sendPrompt(known, text);
      return { failure: sent.ok ? null : sent.error, resumed: false };
    }
    const plan = planSend(await deps.targetState(projectId, target));
    if (plan.action === 'fail') return { failure: plan.reason, resumed: false };
    if (plan.action === 'deliver') {
      const sent = await deps.sendPrompt(plan.terminalId, text);
      return { failure: sent.ok ? null : sent.error, resumed: false };
    }
    const resumed = await deps.resume(projectId, target, plan.cwd, text);
    if (resumed.ok) resumedTerminals.set(target.id, resumed.result.terminalId);
    return { failure: resumed.ok ? null : resumed.error, resumed: true };
  };

  /** 대기 메시지 하나를 전달하고 실패 사유(없으면 null)와 재개 시도 여부를 돌려준다. */
  const deliverOne = async (
    projectId: string,
    room: BotsRoomView,
    message: AgentMessageRecord,
    resumedTerminals: Map<string, string>,
  ): Promise<{ failure: string | null; resumed: boolean }> => {
    if (typeof message.body !== 'string') return { failure: '메시지 본문(body)이 문자열이 아닙니다', resumed: false };
    const target = participantFor(room.participants, String(message.toSessionId));
    if (target === null) return { failure: unknownNameMessage(message.toName ?? String(message.toSessionId)), resumed: false };
    // 사용자에게 가는 말은 전달할 터미널이 없다: 방에 보이는 것이 곧 전달이다(결정 14).
    if (target.kind === 'user') return { failure: null, resumed: false };

    const fromUser = message.fromSessionId === ROOM_USER;
    const text = fromUser
      ? message.body
      : projectDeliveryText({
          projectId,
          cliPath: deps.cliPath(),
          fromName: senderName(room.participants, message.fromSessionId),
          toSessionId: target.id,
          body: message.body,
        });

    return transmit(projectId, target, text, resumedTerminals);
  };

  /**
   * 에이전트가 보낸 메시지가 실패했을 때 보낸 세션에 알린다(AX-12). 사용자 글(`ROOM_USER`)과 방에서 못 푸는 보낸 쪽은 알리지 않는다.
   * 알림은 메시지 기록으로 남기지 않고 한 번만 시도한다 — 실패·예외는 로그만 남기고 배치를 계속한다.
   */
  const notifySender = async (
    projectId: string,
    room: BotsRoomView,
    message: AgentMessageRecord,
    failure: string,
    resumedTerminals: Map<string, string>,
  ): Promise<void> => {
    if (message.fromSessionId === ROOM_USER) return;
    const from = String(message.fromSessionId);
    const sender = participantFor(room.participants, from);
    if (sender === null || sender.kind === 'user') return;
    try {
      const text = senderNoticeText({
        projectId,
        cliPath: deps.cliPath(),
        senderId: sender.id,
        toName: participantFor(room.participants, String(message.toSessionId))?.name ?? message.toName ?? String(message.toSessionId),
        reason: failure,
        names: room.participants.filter((p) => p.id !== sender.id).map((p) => p.name),
        body: String(message.body),
      });
      const { failure: noticeFailure } = await transmit(projectId, sender, text, resumedTerminals);
      if (noticeFailure !== null) console.error('[bots:deliver] 보낸 세션에 실패를 알리지 못했습니다', noticeFailure);
    } catch (error) {
      console.error('[bots:deliver] 보낸 세션에 실패를 알리지 못했습니다', error);
    }
  };

  const deliverNow = async (projectId: string): Promise<void> => {
    const project = deps.project(projectId);
    if (project === null || project.deleting !== null) return;
    const snapshot = await deps.snapshot(projectId);
    const pending = snapshot.messages.filter((message) => message.status === 'pending');
    if (pending.length === 0) return;
    const room = await deps.loadRoom(projectId);
    if (room === null) return;

    let seq = nextSeq(snapshot);
    const resumedTerminals = new Map<string, string>(); // 이 배치에서 이미 재개한 참가자: 메시지와 알림이 둘 다 가도 한 번만 재개한다
    for (const message of pending) {
      const at = deps.now();
      let outcome: { failure: string | null; resumed: boolean };
      try {
        outcome = await deliverOne(projectId, room, message, resumedTerminals);
      } catch (error) {
        // 한 메시지의 예외가 배치를 멈추지 않게 그 메시지만 실패로 정리하고 다음으로 간다.
        outcome = { failure: error instanceof Error ? error.message : String(error), resumed: false };
      }
      try {
        // 받는 쪽은 처리하는 김에 세션 id 로 바꿔 남긴다(결정 40): 이후 이름이 바뀌어도 줄은 현재 이름으로 읽힌다.
        const record = settled(message, seq++, outcome.failure, outcome.resumed, at);
        await deps.append(projectId, { ...record, ...storedRecipient(room.participants, String(message.toSessionId), message.toName) });
      } catch (error) {
        // 기록 한 건이 실패해도 나머지 메시지는 계속 전달한다. 이 메시지는 pending 으로 남아 다음 주기에 다시 시도된다(검토 L-6).
        // 알림도 하지 않는다: 다음 주기의 처리가 알린다(둘 다 알리면 두 번 간다).
        console.error('[bots:deliver] 전달 결과를 기록하지 못했습니다', error);
        continue;
      }
      if (outcome.failure !== null) await notifySender(projectId, room, message, outcome.failure, resumedTerminals);
    }
  };

  const deliver = (projectId: string): Promise<void> => serial(projectId, () => deliverNow(projectId));

  return {
    async room(projectId) {
      const room = await deps.loadRoom(projectId);
      return room === null ? { ok: false, error: PROJECT_MISSING_MESSAGE } : { ok: true, room };
    },

    async send(request) {
      const project = deps.project(request.projectId);
      if (project === null) return fail(PROJECT_MISSING_MESSAGE);
      if (project.deleting !== null) return fail(PROJECT_DELETING_MESSAGE);
      const room = await deps.loadRoom(request.projectId);
      if (room === null) return fail(PROJECT_MISSING_MESSAGE);

      const routed = routeUserInput(parseLeadingMention(request.text, room.participants), room.participants);
      if (!routed.ok) return fail(routed.error);
      const body = routed.body.trim();
      if (body === '') return fail(EMPTY_BODY_MESSAGE);
      if (!deps.orcaReachable()) return fail(ORCA_REQUIRED_SEND_MESSAGE);

      const id = deps.newId();
      const recipientId = recordedSessionId(routed.target);
      const snapshot = await deps.snapshot(request.projectId);
      await deps.append(
        request.projectId,
        projectMessageRecord({
          projectId: request.projectId,
          id,
          seq: nextSeq(snapshot),
          at: deps.now(),
          from: ROOM_USER,
          to: recipientId ?? routed.target.name,
          ...(recipientId === null ? {} : { toName: routed.target.name }),
          body,
        }),
      );
      await deliver(request.projectId);

      // 전달 결과는 같은 id 의 마지막 레코드다. 실패면 방에도 줄 아래에 사유가 보이고, 입력창에도 같은 문구를 돌려준다.
      const after = (await deps.snapshot(request.projectId)).messages.find((message) => message.id === id);
      if (after !== undefined && after.status === 'failed') return fail(deliveryFailedMessage(after.failureReason ?? '알 수 없는 오류'));
      return { ok: true, error: null };
    },

    deliver,

    async tell(projectId, sessionId, text) {
      const project = deps.project(projectId);
      if (project === null) return PROJECT_MISSING_MESSAGE;
      if (project.deleting !== null) return PROJECT_DELETING_MESSAGE;
      const room = await deps.loadRoom(projectId);
      // 방 참가자는 "지금 세션 파일이 있는" 세션뿐이다. 질문한 세션이 방에 없으면 이어 보낼 곳이 없다.
      const target = room?.participants.find((participant) => participant.id === sessionId && participant.kind !== 'user') ?? null;
      if (target === null) return NO_SESSION_MESSAGE;
      if (!deps.orcaReachable()) return ORCA_REQUIRED_SEND_MESSAGE;
      try {
        return (await transmit(projectId, target, text, new Map())).failure;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    },
  };
}
