import assert from 'node:assert/strict';
import test from 'node:test';
import { looseGroupIds } from './loose-groups.ts';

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

