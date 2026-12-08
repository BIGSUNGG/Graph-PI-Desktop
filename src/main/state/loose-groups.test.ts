import assert from 'node:assert/strict';
import test from 'node:test';
import { looseGroupIds, needsOrca } from './loose-groups.ts';

const NONE = { worktreeIds: [], hubTerminalId: null, worktreeTerminals: {}, sessionTerminals: {}, hubRepoId: null };

test('looseGroupIds: projectId 가 null 이거나 없는 프로젝트를 가리키는 그룹만 고르고 입력 순서를 지킨다', () => {
  const groups = [
    { id: 'g-null', projectId: null },
    { id: 'g-a', projectId: 'p1' },
    { id: 'g-orphan', projectId: 'p9' },
    { id: 'g-b', projectId: 'p2' },
  ];
  assert.deepEqual(looseGroupIds(groups, ['p1', 'p2']), ['g-null', 'g-orphan']);
});

test('looseGroupIds: 프로젝트가 하나도 없으면 모든 그룹이 대상이고, 그룹이 없으면 대상도 없다(파생 그룹은 기록이 없어 목록에 오르지 않는다)', () => {
  assert.deepEqual(looseGroupIds([{ id: 'g1', projectId: 'p1' }], []), ['g1']);
  assert.deepEqual(looseGroupIds([], ['p1']), []);
});

test('needsOrca: 워크트리·허브 터미널·세션 터미널·워크트리 터미널·폴더 저장소 등록 중 하나라도 있으면 true, 모두 비면 false', () => {
  assert.equal(needsOrca(NONE), false);
  assert.equal(needsOrca({ ...NONE, worktreeIds: ['wt1'] }), true);
  assert.equal(needsOrca({ ...NONE, hubTerminalId: 't1' }), true);
  assert.equal(needsOrca({ ...NONE, worktreeTerminals: { wt1: 't2' } }), true);
  assert.equal(needsOrca({ ...NONE, sessionTerminals: { s1: 't3' } }), true);
  assert.equal(needsOrca({ ...NONE, hubRepoId: 'repo-1' }), true);
});
