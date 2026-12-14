import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QuestionRecord } from '../../shared/contract/harness.ts';
import { answeredQuestion, pendingSiblings } from './question-records.ts';

const question = (id: string, seq: number): QuestionRecord => ({
  type: 'question',
  id,
  groupId: 'g',
  seq,
  at: '2026-12-08T00:00:00.000Z',
  schemaVersion: 1,
  writer: 'hub',
  sessionId: 'hub',
  sequence: 1,
  questions: [{ header: '범위', question: '어디까지?', options: [], multiSelect: false }],
  status: 'pending',
  answer: null,
  createdAt: '2026-12-08T00:00:00.000Z',
  deliveredAt: null,
  answeredAt: null,
  answerAppliedAt: null,
});

test('답한 레코드는 질문을 그대로 두고 seq 를 다음 번호로, status·answer·answeredAt 만 바꾼다', () => {
  const first = question('q1', 3);
  const answered = answeredQuestion(first, [first, question('q2', 7)], { 범위: ['기본안'] }, '2026-12-08T01:00:00.000Z');
  assert.deepEqual(answered, { ...first, seq: 8, status: 'answered', answer: { 범위: ['기본안'] }, answeredAt: '2026-12-08T01:00:00.000Z' });
  assert.equal(first.status, 'pending', '원본 레코드는 바꾸지 않는다');
});

test('같은 범위에 질문이 없으면 seq 는 1 이다', () => {
  assert.equal(answeredQuestion(question('q1', 0), [], {}, '2026-12-08T01:00:00.000Z').seq, 1);
});

test('같은 세션에서 이번 질문을 뺀 대기 질문만 센다(AX-11)', () => {
  const target = question('q1', 1)
  const answered = { ...question('q2', 2), status: 'answered' as const }
  const otherSession = { ...question('q3', 3), sessionId: 'impl' }
  const canceled = { ...question('q4', 4), status: 'canceled' as const }
  const pending = question('q5', 5)
  assert.equal(pendingSiblings([target, answered, otherSession, canceled, pending], target), 1)
  assert.equal(pendingSiblings([target], target), 0, '자기 자신은 세지 않는다')
  assert.equal(pendingSiblings([pending], target), 1, '다른 질문은 센다')
  assert.equal(pendingSiblings([], target), 0)
})
