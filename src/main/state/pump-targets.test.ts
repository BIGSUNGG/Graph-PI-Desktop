import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createChangeGate,
  createExclusiveRunner,
  excludedSessionIds,
  isGroupPaused,
  pumpGroupIds,
  shouldEnsureHub,
  type PumpProject,
} from './pump-targets.ts';

const PROJECTS: PumpProject[] = [
  { id: 'p1', botSessionId: 'bot-1', deleting: null },
  { id: 'p2', botSessionId: null, deleting: { startedAt: '2026-12-06T00:00:00.000Z', lastError: null } },
];

const GROUPS = [
  { id: 'g-legacy', projectId: null },
  { id: 'g-a', projectId: 'p1' },
  { id: 'g-b', projectId: 'p1' },
  { id: 'g-deleting', projectId: 'p2' },
  { id: 'g-orphan', projectId: 'p9' },
];

test('펌프는 선택과 무관하게 모든 그룹을 돌보고 삭제 중인 프로젝트의 그룹만 건너뛴다', () => {
  assert.deepEqual(pumpGroupIds(GROUPS, PROJECTS), ['g-legacy', 'g-a', 'g-b', 'g-orphan']);
});

test('삭제 중 판정: 프로젝트 없음·기록 없는 프로젝트 참조는 멈추지 않는다', () => {
  assert.equal(isGroupPaused({ id: 'g', projectId: 'p2' }, PROJECTS), true);
  assert.equal(isGroupPaused({ id: 'g', projectId: 'p1' }, PROJECTS), false);
  assert.equal(isGroupPaused({ id: 'g', projectId: null }, PROJECTS), false);
  assert.equal(isGroupPaused({ id: 'g', projectId: 'p9' }, PROJECTS), false);
});

test('봇 세션 id 만 계보에서 뺀다(그룹 A·B 모두 같은 봇 세션을 허브로 잡지 않는다)', () => {
  assert.deepEqual(excludedSessionIds({ id: 'g-a', projectId: 'p1' }, PROJECTS), ['bot-1']);
  assert.deepEqual(excludedSessionIds({ id: 'g-b', projectId: 'p1' }, PROJECTS), ['bot-1']);
  assert.deepEqual(excludedSessionIds({ id: 'g-legacy', projectId: null }, PROJECTS), []);
  assert.deepEqual(excludedSessionIds({ id: 'g-deleting', projectId: 'p2' }, PROJECTS), []);
});

test('허브 재생성: 프로젝트 그룹은 선택과 무관하게, 프로젝트 없음 그룹은 선택됐을 때만, 삭제 중이면 안 한다', () => {
  assert.equal(shouldEnsureHub({ id: 'g-a', projectId: 'p1' }, null, PROJECTS), true);
  assert.equal(shouldEnsureHub({ id: 'g-legacy', projectId: null }, null, PROJECTS), false);
  assert.equal(shouldEnsureHub({ id: 'g-legacy', projectId: null }, 'g-other', PROJECTS), false);
  assert.equal(shouldEnsureHub({ id: 'g-legacy', projectId: null }, 'g-legacy', PROJECTS), true);
  assert.equal(shouldEnsureHub({ id: 'g-deleting', projectId: 'p2' }, 'g-deleting', PROJECTS), false);
});

test('createExclusiveRunner: 같은 키가 실행 중이면 다시 시작하지 않고, 끝나면 다시 실행할 수 있다(검토 04b M2)', async () => {
  const run = createExclusiveRunner();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = 0;
  const slow = run('g1', async () => {
    started += 1;
    await gate;
  });
  // 앞 실행이 끝나기 전의 두 번째 호출(다음 주기)은 실행하지 않는다. 다른 그룹은 독립이다.
  assert.equal(await run('g1', async () => { started += 1; }), false);
  assert.equal(await run('g2', async () => { started += 1; }), true);
  assert.equal(started, 2);
  release();
  assert.equal(await slow, true);
  assert.equal(await run('g1', async () => { started += 1; }), true);
  assert.equal(started, 3);
});

test('createExclusiveRunner: 실행이 던져도 잠금이 풀린다', async () => {
  const run = createExclusiveRunner();
  await assert.rejects(run('g1', async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await run('g1', async () => undefined), true);
});

test('createChangeGate: 같은 값은 한 번만 통과시키고 값이 바뀌면 다시 통과시킨다(검토 04b M1)', () => {
  const changed = createChangeGate();
  assert.equal(changed('g1', { sessions: [1], warnings: [] }), true);
  assert.equal(changed('g1', { sessions: [1], warnings: [] }), false);
  assert.equal(changed('g2', { sessions: [1], warnings: [] }), true, '키마다 따로 본다');
  assert.equal(changed('g1', { sessions: [1, 2], warnings: [] }), true);
});
