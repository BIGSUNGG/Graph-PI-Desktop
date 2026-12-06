import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RoomParticipant } from '../../../shared/contract/bots.ts';
import { insertMention, keepsDraft, mentionCandidates, mentionToken, participantKindLabel, replaceLeadingMention } from './bots-input.ts';

const PARTS: RoomParticipant[] = [
  { id: 'b', name: 'Bot', kind: 'bot', groupId: null },
  { id: 'h', name: '로그인/허브', kind: 'hub', groupId: 'g1' },
  { id: 's', name: '로그인/구현자', kind: 'session', groupId: 'g1' },
  { id: 'user', name: '사용자', kind: 'user', groupId: null },
];

test('mentionToken: 줄 처음·공백 뒤의 @조각만 멘션이다', () => {
  assert.deepEqual(mentionToken('@Bo', 3), { start: 0, end: 3, query: 'Bo' });
  assert.deepEqual(mentionToken('안녕 @로그', 6), { start: 3, end: 6, query: '로그' });
  assert.deepEqual(mentionToken('@', 1), { start: 0, end: 1, query: '' });
  assert.equal(mentionToken('a@b', 3), null);
  assert.equal(mentionToken('@Bot 안녕', 8), null);
  assert.equal(mentionToken('abc', 3), null);
  // 커서 뒤 글자는 보지 않는다.
  assert.deepEqual(mentionToken('@Bot 안녕', 2), { start: 0, end: 2, query: 'B' });
});

test('mentionCandidates: 사용자는 후보가 아니고 검색은 대소문자를 무시한다', () => {
  assert.deepEqual(
    mentionCandidates(PARTS, '').map((p) => p.name),
    ['Bot', '로그인/허브', '로그인/구현자'],
  );
  assert.deepEqual(
    mentionCandidates(PARTS, 'bO').map((p) => p.name),
    ['Bot'],
  );
  assert.deepEqual(
    mentionCandidates(PARTS, '구현').map((p) => p.name),
    ['로그인/구현자'],
  );
  assert.deepEqual(mentionCandidates(PARTS, '없음'), []);
  assert.deepEqual(mentionCandidates(PARTS, '사용'), []);
});

test('insertMention·replaceLeadingMention: 이름 뒤에 공백을 두고 커서를 그 뒤로 옮긴다', () => {
  const token = mentionToken('안녕 @로', 5);
  assert.notEqual(token, null);
  if (token === null) return;
  assert.deepEqual(insertMention('안녕 @로', token, '로그인/허브'), { text: '안녕 @로그인/허브 ', caret: 11 });
  assert.deepEqual(replaceLeadingMention('@Bo 본문', 'Bot'), { text: '@Bot 본문', caret: 5 });
  assert.deepEqual(replaceLeadingMention('본문', 'Bot'), { text: '@Bot 본문', caret: 5 });
});

test('keepsDraft: 입력 검사 오류는 초안을 남기고 전달 실패는 비운다', () => {
  assert.equal(keepsDraft('받는 이름을 찾을 수 없습니다. @ 뒤에서 참가자를 고르세요.'), true);
  assert.equal(keepsDraft('사용자에게는 보낼 수 없습니다.'), true);
  assert.equal(keepsDraft('전달하지 못했습니다: 받는 세션이 없습니다'), false);
});

test('participantKindLabel', () => {
  assert.deepEqual(PARTS.map((p) => participantKindLabel(p.kind)), ['프로젝트 봇', '허브', '세션', '사용자']);
});
