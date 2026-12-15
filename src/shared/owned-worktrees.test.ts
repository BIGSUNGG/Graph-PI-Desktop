import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorktreeRow } from './contract/worktrees.ts';
import { ownedWorktrees } from './owned-worktrees.ts';

const row = (id: string): WorktreeRow => ({
  id,
  displayName: id,
  branch: 'main',
  path: `/tmp/${id}`,
  repoId: '/tmp/repo',
  parentWorktreeId: null,
  isMainWorktree: false,
});

test('그룹이 소유한 워크트리만 고르고, 그룹이 없으면 전체를 본다', () => {
  const rows = [row('a'), row('b'), row('c')];
  assert.deepEqual(
    ownedWorktrees(rows, { worktreeIds: ['c', 'a'] }).map((item) => item.id),
    ['a', 'c'],
  );
  assert.deepEqual(ownedWorktrees(rows, { worktreeIds: [] }), []);
  assert.deepEqual(ownedWorktrees(rows, null), rows);
  assert.notEqual(ownedWorktrees(rows, null), rows);
});
