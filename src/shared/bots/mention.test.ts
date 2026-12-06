import assert from 'node:assert/strict';
import test from 'node:test';
import type { RoomParticipant } from '../contract/bots.ts';
import { parseLeadingMention } from './mention.ts';

// 해석은 participants 하나만 받고 이름은 거기서 뽑는다(결정 30).
const NAMES: readonly RoomParticipant[] = [
  { id: 'bot-1', name: 'Bot', kind: 'bot', groupId: null },
  { id: 'hub-1', name: '고객-온보딩/허브', kind: 'hub', groupId: 'g1' },
  { id: 's-impl', name: '고객-온보딩/구현자', kind: 'session', groupId: 'g1' },
  { id: 'user', name: '사용자', kind: 'user', groupId: null },
];

test('@ 없이 시작하면 none 이다', () => {
  assert.deepEqual(parseLeadingMention('로그인 화면 만들어줘', NAMES), { kind: 'none', body: '로그인 화면 만들어줘' });
});

test('앞의 @이름은 mention 이고 본문은 이름 뒤 공백을 뺀 나머지다', () => {
  assert.deepEqual(parseLeadingMention('@고객-온보딩/허브 진행 상황 알려줘', NAMES), {
    kind: 'mention',
    name: '고객-온보딩/허브',
    body: '진행 상황 알려줘',
  });
});

test('참가자와 정확히 같지 않은 이름은 unknown 이다', () => {
  assert.deepEqual(parseLeadingMention('@고객-온보딩 안녕', NAMES), { kind: 'unknown', typed: '고객-온보딩' });
  assert.deepEqual(parseLeadingMention('@bot 안녕', NAMES), { kind: 'unknown', typed: 'bot' });
  assert.deepEqual(parseLeadingMention('@ 안녕', NAMES), { kind: 'unknown', typed: '' });
});

test('본문 중간의 @는 그대로 둔다', () => {
  assert.deepEqual(parseLeadingMention('이거 @Bot 에게 물어봐', NAMES), { kind: 'none', body: '이거 @Bot 에게 물어봐' });
});

test('본문이 비어 있어도 이름은 해석한다', () => {
  assert.deepEqual(parseLeadingMention('@Bot', NAMES), { kind: 'mention', name: 'Bot', body: '' });
  assert.deepEqual(parseLeadingMention('@Bot   ', NAMES), { kind: 'mention', name: 'Bot', body: '' });
});

test('앞 공백은 첫 글자로 세지 않는다(입력창이 trim 해 보낸다)', () => {
  assert.deepEqual(parseLeadingMention('   @Bot 안녕', NAMES), { kind: 'mention', name: 'Bot', body: '안녕' });
  assert.deepEqual(parseLeadingMention('  안녕', NAMES), { kind: 'none', body: '안녕' });
});

test('본문의 줄바꿈은 보존한다', () => {
  assert.deepEqual(parseLeadingMention('@Bot 첫 줄\n둘째 줄', NAMES), { kind: 'mention', name: 'Bot', body: '첫 줄\n둘째 줄' });
});
