import assert from 'node:assert/strict';
import test from 'node:test';
import { countPending, createQuestionCounts, visibleQuestions } from './question-counts.ts';

const q = (status: 'pending' | 'answered' | 'canceled') => ({ status });

const PROJECTS = [{ id: 'p1', deleting: null }, { id: 'p2', deleting: null }];
const GROUPS = [
  { id: 'g-a', projectId: 'p1' },
  { id: 'g-b', projectId: 'p1' },
  { id: 'g-c', projectId: 'p2' },
  { id: 'g-loose', projectId: null },
];

test('pending 만 센다: 답한 질문·취소한 질문은 세지 않는다', () => {
  assert.equal(countPending([q('pending'), q('answered'), q('canceled'), q('pending')]), 2);
  assert.equal(countPending([]), 0);
});

test('버전이 맞지 않는 그룹 스냅샷의 질문은 세지 않고 프로젝트 합에도 더하지 않는다(AI-04 후속)', () => {
  const counts = createQuestionCounts();
  const questions = [q('pending'), q('pending')];
  // 렌더러 `pendingQuestionsOf` 와 같은 문턱: 'ok' 가 아니면 그릴 카드가 없다.
  assert.deepEqual(visibleQuestions({ availability: 'version-mismatch', questions }), []);
  assert.deepEqual(visibleQuestions({ availability: 'missing', questions }), []);
  assert.equal(visibleQuestions({ availability: 'ok', questions }).length, 2);

  counts.setGroup('g-a', visibleQuestions({ availability: 'version-mismatch', questions }));
  assert.equal(counts.setGroup('g-b', visibleQuestions({ availability: 'ok', questions: [q('pending')] })), true);
  counts.setProject('p2', [q('pending')]);
  assert.deepEqual(counts.snapshot(GROUPS, PROJECTS), {
    byGroup: { 'g-b': 1 },
    byProject: { p1: 1, p2: 1 },
  });
});

test('삭제 중·삭제 실패(deleting !== null) 프로젝트의 질문은 그룹·프로젝트 어느 쪽에도 싣지 않고, 삭제가 취소되면 다시 싣는다', () => {
  const counts = createQuestionCounts();
  counts.setGroup('g-a', [q('pending')]);
  counts.setGroup('g-c', [q('pending')]);
  counts.setProject('p1', [q('pending')]);
  counts.setProject('p2', [q('pending')]);
  // p1 은 삭제 실패로 멈춘 상태다. 저장한 수는 그대로 두고 내보낼 때만 뺀다.
  const deleting = [{ id: 'p1', deleting: { startedAt: '2026-12-06T10:00:00.000Z', lastError: '삭제하지 못했습니다' } }, { id: 'p2', deleting: null }];
  assert.deepEqual(counts.snapshot(GROUPS, deleting), { byGroup: { 'g-c': 1 }, byProject: { p2: 2 } });
  // 삭제를 취소해 deleting 이 null 이 되면 저장해 둔 수가 다시 보인다.
  const canceled = [{ id: 'p1', deleting: null }, { id: 'p2', deleting: null }];
  assert.deepEqual(counts.snapshot(GROUPS, canceled), {
    byGroup: { 'g-a': 1, 'g-c': 1 },
    byProject: { p1: 2, p2: 2 },
  });
});

test('그룹 수는 그 그룹의 pending 이고, 프로젝트 수는 프로젝트 범위 질문과 소속 그룹 수의 합이다', () => {
  const counts = createQuestionCounts();
  counts.setGroup('g-a', [q('pending'), q('answered')]);
  counts.setGroup('g-b', [q('pending'), q('pending')]);
  counts.setGroup('g-c', [q('answered')]);
  counts.setGroup('g-loose', [q('pending')]);
  counts.setProject('p1', [q('pending')]);
  assert.deepEqual(counts.snapshot(GROUPS, PROJECTS), {
    byGroup: { 'g-a': 1, 'g-b': 2, 'g-loose': 1 },
    byProject: { p1: 4 },
  });
});

test('값이 바뀐 때만 true 를 돌려준다(없던 그룹이 0 이면 변화 없음)', () => {
  const counts = createQuestionCounts();
  assert.equal(counts.setGroup('g-a', []), false);
  assert.equal(counts.setGroup('g-a', [q('pending')]), true);
  assert.equal(counts.setGroup('g-a', [q('pending'), q('answered')]), false);
  assert.equal(counts.setGroup('g-a', [q('answered')]), true);
  assert.equal(counts.setProject('p1', [q('pending')]), true);
  assert.equal(counts.setProject('p1', [q('pending')]), false);
  assert.equal(counts.setProject('p1', []), true);
});

test('질문이 없으면 항목을 싣지 않는다', () => {
  const counts = createQuestionCounts();
  counts.setGroup('g-a', [q('answered')]);
  counts.setProject('p1', []);
  assert.deepEqual(counts.snapshot(GROUPS, PROJECTS), { byGroup: {}, byProject: {} });
});

test('그룹의 projectId 를 따라 합이 따라가고, 프로젝트가 없는 기록(자동 삭제 전)은 어느 프로젝트 합에도 들지 않는다', () => {
  const counts = createQuestionCounts();
  counts.setGroup('g-a', [q('pending')]);
  counts.setProject('p2', [q('pending')]);
  assert.deepEqual(counts.snapshot(GROUPS, PROJECTS).byProject, { p1: 1, p2: 1 });

  const moved = GROUPS.map((group) => (group.id === 'g-a' ? { ...group, projectId: 'p2' } : group));
  assert.deepEqual(counts.snapshot(moved, PROJECTS).byProject, { p2: 2 });

  const loose = GROUPS.map((group) => (group.id === 'g-a' ? { ...group, projectId: null } : group));
  const looseCounts = counts.snapshot(loose, PROJECTS);
  assert.deepEqual(looseCounts.byProject, { p2: 1 });
  assert.deepEqual(looseCounts.byGroup, { 'g-a': 1 });
});

test('지운 그룹·프로젝트는 빠지고, 없는 프로젝트를 가리키는 그룹은 그룹 수만 남는다', () => {
  const counts = createQuestionCounts();
  counts.setGroup('g-a', [q('pending')]);
  counts.setGroup('g-c', [q('pending')]);
  counts.setProject('p2', [q('pending')]);
  assert.deepEqual(counts.snapshot(GROUPS.filter((group) => group.id !== 'g-a'), PROJECTS), {
    byGroup: { 'g-c': 1 },
    byProject: { p2: 2 },
  });
  assert.deepEqual(counts.snapshot(GROUPS, PROJECTS.filter((project) => project.id !== 'p2')), {
    byGroup: { 'g-a': 1, 'g-c': 1 },
    byProject: { p1: 1 },
  });
});

test('읽기가 뒤바뀌어 끝나면 늦게 시작한 읽기의 값이 남는다(그룹)', () => {
  const counts = createQuestionCounts();
  const early = counts.beginGroup('g-a');
  const late = counts.beginGroup('g-a');
  // 늦게 시작한 읽기가 먼저 끝난다. 옛 읽기의 결과(질문 2건)는 버린다.
  assert.equal(counts.setGroup('g-a', [q('pending')], late), true);
  assert.equal(counts.setGroup('g-a', [q('pending'), q('pending')], early), false);
  assert.deepEqual(counts.snapshot(GROUPS, PROJECTS).byGroup, { 'g-a': 1 });
  // 순서대로 끝나면 둘 다 반영한다.
  const next = counts.beginGroup('g-a');
  assert.equal(counts.setGroup('g-a', [], next), true);
  assert.deepEqual(counts.snapshot(GROUPS, PROJECTS).byGroup, {});
});

test('읽기가 뒤바뀌어 끝나면 늦게 시작한 읽기의 값이 남는다(프로젝트)·키마다 따로 센다', () => {
  const counts = createQuestionCounts();
  const early = counts.beginProject('p1');
  const late = counts.beginProject('p1');
  assert.equal(counts.setProject('p1', [], late), false);
  assert.equal(counts.setProject('p1', [q('pending')], early), false); // 이미 늦은 읽기가 반영됨
  assert.deepEqual(counts.snapshot(GROUPS, PROJECTS).byProject, {});
  // 같은 id 의 그룹은 프로젝트 순번에 막히지 않는다.
  assert.equal(counts.setGroup('p1', [q('pending')], counts.beginGroup('p1')), true);
});

test('순번을 주지 않은 호출은 항상 지금 시작한 읽기로 본다', () => {
  const counts = createQuestionCounts();
  const slow = counts.beginGroup('g-a');
  assert.equal(counts.setGroup('g-a', [q('pending')]), true); // 순번 없음 → 새 순번
  assert.equal(counts.setGroup('g-a', [], slow), false); // 먼저 시작한 읽기는 이미 늦다
  assert.deepEqual(counts.snapshot(GROUPS, PROJECTS).byGroup, { 'g-a': 1 });
});

test('그룹을 다시 읽으면 새 값으로 바뀐다(답을 기록하면 줄어든다)', () => {
  const counts = createQuestionCounts();
  counts.setGroup('g-a', [q('pending'), q('pending')]);
  counts.setGroup('g-a', [q('pending'), q('answered')]);
  assert.deepEqual(counts.snapshot(GROUPS, PROJECTS).byGroup, { 'g-a': 1 });
});
