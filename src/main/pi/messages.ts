/**
 * 에이전트 메시지 전달 판정(수용기준 24·25).
 *
 * 보낸 세션이 하네스 `say` 로 남긴 메시지는 앱이 받는 세션에 전달한다. 판정만 순수 함수로 두고
 * 실행(프롬프트 주입·세션 재개·상태 기록)은 IPC 핸들러가 맡는다 — hub.ts 와 같은 이유다.
 * 프로세스 없이 규칙을 테스트할 수 있어야 한다.
 */
import type { AgentMessageRecord } from '../../shared/contract/harness.ts';
import type { PiSession } from '../../shared/contract/pi.ts';
// 줄바꿈·제어 문자를 접는 단일 관문은 재개 프롬프트(AX-08)와 같다 — 규칙을 두 벌 두지 않는다.
import { oneLine } from '../harness/resume.ts';

/** 전달 계획. 실행은 호출부(IPC)가 한다. */
export type DeliveryPlan =
  /** 받는 세션이 살아 있다 — 이미 붙은 PTY 터미널로 본문을 보낸다. */
  | { action: 'deliver'; terminalId: string }
  /** 받는 세션이 비활성이다 — 같은 cwd 에서 Pi 를 다시 띄우고 본문을 첫 프롬프트로 준다. */
  | { action: 'resume'; cwd: string; model: string | null }
  /** 지금은 보낼 수 없다 — 사유를 남기고 메시지는 보관한다. */
  | { action: 'fail'; reason: string };

export type DeliveryInput = {
  /** 대기(pending) 상태의 메시지. */
  message: AgentMessageRecord;
  /** 이 그룹에서 방금 읽은 세션 목록. */
  sessions: readonly PiSession[];
  /** 받는 세션 cwd 에 묶인 PTY 터미널. 모르면 null. */
  terminalId: string | null;
  /** 판정 시각. 재시도·만료 같은 시간 규칙이 붙을 자리다(현재 분기는 시각에 의존하지 않는다). */
  now: number;
};

/**
 * 받는 세션의 상태로 전달 방법을 고른다.
 *
 * - 실행 중 + 터미널 있음 → 그 터미널로 전달한다(재개 불필요).
 * - 실행 중 + 터미널 모름 → 보낼 곳이 없으므로 실패로 남긴다.
 * - idle·done·failed → 같은 cwd 에서 세션을 다시 띄우고 본문을 첫 프롬프트로 준다(자동 재개).
 *   cwd 를 모르면 재개할 수 없으므로 실패로 남긴다.
 * - 세션이 목록에 없음 → PTY 만 살아 있으면 그 터미널로 보내고, 아니면 찾을 수 없다고 실패한다.
 *   세션 파일은 첫 턴 뒤에 생기므로(A2) 실행 직후에는 PTY 만 있고 세션이 목록에 없을 수 있다.
 *   그때 실패로 남기면 전달 기회를 잃는다.
 */
export function planDelivery(input: DeliveryInput): DeliveryPlan {
  const recipient = input.sessions.find((session) => session.id === input.message.toSessionId) ?? null;

  if (recipient === null) {
    if (input.terminalId !== null) return { action: 'deliver', terminalId: input.terminalId };
    return { action: 'fail', reason: '수신 세션을 찾을 수 없습니다' };
  }

  if (recipient.state === 'running') {
    if (input.terminalId !== null) return { action: 'deliver', terminalId: input.terminalId };
    return { action: 'fail', reason: '실행 중인 수신 세션의 터미널을 찾을 수 없습니다' };
  }

  // idle·done·failed 는 모두 "지금 입력을 받을 수 없는" 상태다 — 같은 cwd 로 재개한다.
  const cwd = recipient.worktreeId ?? '';
  if (cwd === '') return { action: 'fail', reason: '수신 세션의 작업 경로를 알 수 없습니다' };
  return { action: 'resume', cwd, model: recipient.model };
}

/** 전달문에 쓰는 고정 문구. 결과가 PTY 입력이 되므로 동적 값은 모두 `oneLine` 을 거친다. */
const DELIVERY_HEAD = '[에이전트 메시지] 보낸 세션: ';
const HUB_LABEL = '허브';
/** 답장 명령 끝의 자리 표시자 — 받는 세션이 괄호 안 자리에 답을 넣어 부른다. */
const REPLY_PLACEHOLDER = '<답장 내용>';

/**
 * 문자열이 아니면 '' 로 다룬다. 하네스 스토어는 id·type·groupId·seq·schemaVersion 만 검사하고
 * (`packages/harness/src/store.ts` isRecord) body·title 의 타입은 보지 않으므로, 손상·수기 편집
 * 레코드에서 throw 하면 전달 배치 전체가 멈춘다(`resume.ts` asText 와 같은 이유).
 */
function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** 전달문 입력을 만드는 배치 단위 값. 발신 세션 레코드와 허브 여부는 여기서 찾는다. */
export type DeliveryContext = {
  /** 전달할 대기(pending) 메시지. */
  message: AgentMessageRecord;
  /** 메시지가 속한 그룹 id. 답장 명령의 `--group` 값이다. */
  groupId: string;
  /** 하네스 CLI 경로(앱 체크아웃 기준). 답장 명령에 그대로 들어간다. */
  cliPath: string;
  /** 이 그룹에서 방금 읽은 세션 목록. 발신 세션 레코드를 여기서 찾는다. */
  sessions: readonly PiSession[];
  /** 이 그룹의 허브 세션 id. 허브가 없으면 null. */
  hubSessionId: string | null;
};

export type DeliveryTextInput = {
  /** 전달할 대기(pending) 메시지. */
  message: AgentMessageRecord;
  /** 메시지가 속한 그룹 id. 답장 명령의 `--group` 값이다. */
  groupId: string;
  /** 하네스 CLI 경로(앱 체크아웃 기준). 답장 명령에 그대로 들어간다. */
  cliPath: string;
  /** 보낸 세션의 레코드(표시 이름용). 목록에 없으면 null. */
  fromSession: PiSession | null;
  /** 보낸 세션이 이 그룹의 허브인지 — 허브는 세션 title 대신 `허브` 로 부른다. */
  fromIsHub: boolean;
};

/**
 * 발신 세션 레코드와 허브 여부를 찾는다(AX-09). ipc.ts 의 실시간 전달·자동 재개 두 경로가 이 결과
 * 하나로 같은 문장을 만들도록, 판정을 여기 순수 함수로 모은다.
 *
 * - 발신 세션이 이번에 읽은 목록에 없으면 null — 세션 파일은 첫 턴 뒤에 생기므로(A2) 정상 상황이다.
 * - 허브 판정은 `hubSessionId !== null && hubSessionId === fromSessionId` 하나뿐이다.
 */
export function deliveryInputFor(input: DeliveryContext): DeliveryTextInput {
  const fromSessionId = input.message.fromSessionId;
  return {
    message: input.message,
    groupId: input.groupId,
    cliPath: input.cliPath,
    fromSession: input.sessions.find((session) => session.id === fromSessionId) ?? null,
    fromIsHub: input.hubSessionId !== null && input.hubSessionId === fromSessionId,
  };
}

/**
 * 받는 세션에 보낼 한 줄(AX-09). 본문만 보내면 누가 보냈는지·어떻게 답하는지 알 수 없으므로
 * 발신 세션(표시 이름 + id)과 그 세션이 그대로 실행할 수 있는 답장 명령을 한 문장에 붙이고,
 * 본문은 앱이 붙인 문장과 섞이지 않도록 맨 끝에 「」로 감싼다.
 *
 * 형식: `[에이전트 메시지] 보낸 세션: <표시 이름> (<fromSessionId>) — 답장: node "<cliPath>" say
 * --group "<groupId>" --session "<toSessionId>" --to "<fromSessionId>" --text "<답장 내용>" —
 * 본문: 「<body>」`. 답장 명령은 받는 세션(= `--session`)이 보낸 세션(= `--to`)에게 다시 말하는
 * 형태다. 세션 title 이 없으면 `보낸 세션: <id>` 만 쓰고, 허브는 `허브 (<id>)` 로 부른다. 답장
 * 명령의 id·경로는 공백이 섞여도 CLI 인자 하나로 남도록 큰따옴표로 감싼다.
 *
 * 제어 문자 불변식: 이 문장은 `orca terminal send --text … --enter` 로 PTY 에 그대로 들어가므로
 * 줄바꿈·제어 문자가 남으면 중간에 제출된다. 동적 값(body·title·id·경로·그룹)은 전부 `oneLine` 을
 * 거친다(재개 프롬프트 AX-08 과 같은 규칙).
 *
 * 길이 상한은 두지 않는다(설계): 아주 긴 본문은 OS 명령줄 한도로 전송이 실패할 수 있고, 그때는
 * 실패 사유가 기록된다. 본문을 자르는 내용 손실이 더 큰 비용이다.
 */
export function deliveryText(input: DeliveryTextInput): string {
  const fromId = oneLine(asText(input.message.fromSessionId));
  const title = input.fromSession === null ? '' : oneLine(asText(input.fromSession.title));
  const fromLabel =
    input.fromIsHub ? `${HUB_LABEL} (${fromId})` : title === '' ? fromId : `${title} (${fromId})`;
  const toId = oneLine(asText(input.message.toSessionId));
  const body = oneLine(asText(input.message.body));
  const cliPath = oneLine(asText(input.cliPath));
  const groupId = oneLine(asText(input.groupId));
  return (
    `${DELIVERY_HEAD}${fromLabel} — ` +
    `답장: node "${cliPath}" say --group "${groupId}" --session "${toId}" --to "${fromId}" ` +
    `--text "${REPLY_PLACEHOLDER}" — 본문: 「${body}」`
  );
}
