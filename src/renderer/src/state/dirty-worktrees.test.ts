import assert from 'node:assert/strict';
import test from 'node:test';
import { dirtyIds, withDirtyMap } from './dirty-worktrees.ts';

test('withDirtyMap: 그룹 맵을 통째로 갈아 끼우고 다른 그룹은 그대로 둔다', () => {
  const maps = { g1: { 'wt-1': 'dirty' as const, 'wt-2': 'dirty' as const }, g2: { 'wt-9': 'clean' as const } };
  const next = withDirtyMap(maps, 'g1', { 'wt-2': 'clean' });
  assert.deepEqual(next, { g1: { 'wt-2': 'clean' }, g2: { 'wt-9': 'clean' } });
  assert.deepEqual(maps.g1, { 'wt-1': 'dirty', 'wt-2': 'dirty' }, '원래 맵은 바꾸지 않는다');
});

test('dirtyIds: dirty 만 표시하고 clean·unchecked·absent 와 모르는 그룹은 비어 있다', () => {
  const maps = {
    g1: { 'wt-1': 'dirty' as const, 'wt-2': 'clean' as const, 'wt-3': 'unchecked' as const, 'wt-4': 'absent' as const },
  };
  assert.deepEqual([...dirtyIds(maps, 'g1')], ['wt-1']);
  assert.deepEqual([...dirtyIds(maps, 'g2')], []);
  assert.deepEqual([...dirtyIds({}, 'g1')], []);
});
