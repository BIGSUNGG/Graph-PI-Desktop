/**
 * 해석한 입력을 받는 참가자로 잇는다(결정 4). `@` 없이 보내면 `Bot` 에게 간다.
 * `participants` 는 현재 프로젝트의 참가자(사용자·봇·허브·앱이 기록한 살아 있는 세션)뿐이다.
 * 그래서 삭제된 세션이나 다른 프로젝트 그룹의 이름은 알 수 없는 이름으로 거절된다.
 */
import type { RoomParticipant } from '../contract/bots.ts';
import type { MentionParse } from './mention.ts';

export const UNKNOWN_RECIPIENT_MESSAGE = '받는 이름을 찾을 수 없습니다. @ 뒤에서 참가자를 고르세요.';
export const USER_RECIPIENT_MESSAGE = '사용자에게는 보낼 수 없습니다.';

export type RouteResult = { ok: true; target: RoomParticipant; body: string } | { ok: false; error: string };

export function routeUserInput(parsed: MentionParse, participants: readonly RoomParticipant[]): RouteResult {
  if (parsed.kind === 'unknown') return { ok: false, error: UNKNOWN_RECIPIENT_MESSAGE };
  const target =
    parsed.kind === 'none'
      ? participants.find((p) => p.kind === 'bot')
      : participants.find((p) => p.name === parsed.name);
  if (target === undefined) return { ok: false, error: UNKNOWN_RECIPIENT_MESSAGE };
  if (target.kind === 'user') return { ok: false, error: USER_RECIPIENT_MESSAGE };
  return { ok: true, target, body: parsed.body };
}
