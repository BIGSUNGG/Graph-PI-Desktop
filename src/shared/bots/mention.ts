/**
 * 방 입력의 앞 `@이름` 해석. 이름에 공백이 없으므로(결정 15) 첫 공백까지가 토큰이고 가장 긴 이름 매칭은 필요 없다.
 * 규칙: `docs/30-specs/SPEC-bots.md` §이름과 @ — 첫 글자가 `@`이면 공백 전까지가 받는 이름이고, 본문 중간의 `@`는 그대로 둔다.
 * 채팅 입력창이 본문을 `trim()` 해 보내므로(Composer) 앞 공백은 첫 글자로 세지 않는다.
 */

import type { RoomParticipant } from '../contract/bots.ts';

export type MentionParse =
  | { kind: 'none'; body: string }
  | { kind: 'mention'; name: string; body: string }
  | { kind: 'unknown'; typed: string };

/** 이름은 `participants` 에서 뽑는다 — 해석과 라우팅이 같은 목록 하나만 보게 한다(결정 30). */
export function parseLeadingMention(text: string, participants: readonly RoomParticipant[]): MentionParse {
  const trimmed = text.trim();
  if (!trimmed.startsWith('@')) return { kind: 'none', body: trimmed };
  const match = /^@(\S*)\s*([\s\S]*)$/.exec(trimmed);
  const typed = match?.[1] ?? '';
  const body = match?.[2] ?? '';
  return participants.some((participant) => participant.name === typed) ? { kind: 'mention', name: typed, body } : { kind: 'unknown', typed };
}
