import assert from 'node:assert/strict';
import test from 'node:test';
import type { RoomParticipant } from '../contract/bots.ts';
import { parseLeadingMention } from './mention.ts';
import { UNKNOWN_RECIPIENT_MESSAGE, USER_RECIPIENT_MESSAGE, routeUserInput } from './route.ts';

const USER: RoomParticipant = { id: 'user', name: '사용자', kind: 'user', groupId: null };
const BOT: RoomParticipant = { id: 'bot-1', name: 'Bot', kind: 'bot', groupId: null };
const HUB: RoomParticipant = { id: 'hub-1', name: '고객-온보딩/허브', kind: 'hub', groupId: 'g1' };
const IMPL: RoomParticipant = { id: 's-impl', name: '고객-온보딩/구현자', kind: 'session', groupId: 'g1' };
// 프로젝트 A 의 방 참가자. 다른 프로젝트 그룹(g2)과 삭제된 세션은 목록에 없다.
const PARTICIPANTS: readonly RoomParticipant[] = [USER, BOT, HUB, IMPL];

function route(text: string) {
  return routeUserInput(
    parseLeadingMention(text, PARTICIPANTS.map((p) => p.name)),
    PARTICIPANTS,
  );
}

test('@ 없이 보내면 Bot 에게 간다', () => {
  assert.deepEqual(route('새 기능 만들어줘'), { ok: true, target: BOT, body: '새 기능 만들어줘' });
});

test('@Bot·@허브·@세션은 그 참가자에게 간다', () => {
  assert.deepEqual(route('@Bot 상태'), { ok: true, target: BOT, body: '상태' });
  assert.deepEqual(route('@고객-온보딩/허브 상태'), { ok: true, target: HUB, body: '상태' });
  assert.deepEqual(route('@고객-온보딩/구현자 상태'), { ok: true, target: IMPL, body: '상태' });
});

test('@사용자로는 보낼 수 없다', () => {
  assert.deepEqual(route('@사용자 안녕'), { ok: false, error: USER_RECIPIENT_MESSAGE });
});

test('알 수 없는 이름은 보내지 않는다', () => {
  assert.deepEqual(route('@없는이름 안녕'), { ok: false, error: UNKNOWN_RECIPIENT_MESSAGE });
});

test('삭제된 세션과 다른 프로젝트 그룹의 이름은 후보가 아니라 거절된다', () => {
  assert.deepEqual(route('@고객-온보딩/기획자 안녕'), { ok: false, error: UNKNOWN_RECIPIENT_MESSAGE });
  assert.deepEqual(route('@다른-프로젝트-그룹/허브 안녕'), { ok: false, error: UNKNOWN_RECIPIENT_MESSAGE });
});

test('Bot 이 참가자에 없으면 @ 없는 입력도 보내지 않는다', () => {
  const result = routeUserInput(parseLeadingMention('안녕', ['사용자']), [USER]);
  assert.deepEqual(result, { ok: false, error: UNKNOWN_RECIPIENT_MESSAGE });
});
