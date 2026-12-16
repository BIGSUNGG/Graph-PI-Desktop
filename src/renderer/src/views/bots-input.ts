/**
 * Bots 방 입력창의 `@` 자동완성 판정(순수). 목업 `botsToken`·`showBotsMenu`·`pickBots`(mock/index.html:3030-3070)와 같은 규칙이다.
 * 키보드(↑↓·Enter·Tab·Esc)와 한글 조합 가드는 채팅 입력창이 쓰는 `refMenuKeyAction` 이 그대로 맡는다.
 */
import { DELIVERY_FAILED_PREFIX } from '../../../shared/bots/delivery.ts';
import type { RoomParticipant } from '../../../shared/contract/bots.ts';

/** 커서 앞 텍스트 끝의 `@조각`. 앞이 줄 처음이거나 공백이어야 한다(본문 중간 `a@b` 는 멘션이 아니다). */
export type MentionToken = { start: number; end: number; query: string };

export function mentionToken(text: string, caret: number): MentionToken | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)@([^\s@]*)$/.exec(before);
  if (match === null) return null;
  const query = match[2] ?? '';
  return { start: before.length - query.length - 1, end: before.length, query };
}

/** 받을 수 있는 참가자(`사용자`는 보낼 수 없어 뺀다) 중 이름에 검색어가 들어 있는 것. 대소문자는 무시한다. */
export function mentionCandidates(participants: readonly RoomParticipant[], query: string): RoomParticipant[] {
  const needle = query.toLowerCase();
  return participants.filter((participant) => participant.kind !== 'user' && participant.name.toLowerCase().includes(needle));
}

/** 후보 한 줄의 종류 표기. */
export function participantKindLabel(kind: RoomParticipant['kind']): string {
  switch (kind) {
    case 'bot':
      return '프로젝트 봇';
    case 'hub':
      return '허브';
    case 'session':
      return '세션';
    case 'querier':
      return '질의자';
    case 'knowledge':
      return '지식 관리자';
    case 'user':
      return '사용자';
  }
}

/** 토큰을 `@이름 ` 으로 바꾸고 커서를 그 뒤에 둔다. */
export function insertMention(text: string, token: MentionToken, name: string): { text: string; caret: number } {
  const inserted = `@${name} `;
  return { text: `${text.slice(0, token.start)}${inserted}${text.slice(token.end)}`, caret: token.start + inserted.length };
}

/** 참가자 목록에서 이름을 눌렀을 때: 맨 앞 `@조각`을 갈아 끼우고, 없으면 맨 앞에 붙인다. */
export function replaceLeadingMention(text: string, name: string): { text: string; caret: number } {
  const inserted = `@${name} `;
  return { text: `${inserted}${text.replace(/^@\S*\s*/, '')}`, caret: inserted.length };
}

/** 전달 실패(`전달하지 못했습니다: …`)는 실패한 줄이 방에 남으므로 입력을 비운다. 입력 검사 오류는 고쳐 보내도록 남긴다. */
export function keepsDraft(error: string): boolean {
  return !error.startsWith(DELIVERY_FAILED_PREFIX);
}
