import assert from 'node:assert/strict';
import test from 'node:test';
import { WORKTREE_NOT_OWNED, WORKTREE_UNKNOWN } from '../harness/commands.ts';
import { removeGroupWorktree, removeWorktreeForCleanup } from './worktree-remove.ts';

const ROWS = [
  { id: 'wt1', displayName: 'wt1', path: 'C:/wt/wt1', repoId: 'C:/repo' },
  { id: 'main', displayName: 'main', path: 'C:/repo', repoId: 'C:/repo', isMainWorktree: true },
];

function setup(removeResult: { ok: boolean; error?: string } = { ok: true }) {
  const calls: string[] = [];
  const deps = {
    groups: {
      list: () => [{ id: 'g1', projectId: 'p1', worktreeIds: ['wt1', 'main', 'gone'] }] as never,
      unlinkWorktree: async (id: string) => {
        calls.push(`unlink:${id}`);
      },
    },
    worktrees: {
      get: () => ({ worktrees: ROWS }) as never,
      removeWorktree: async (row: { path: string }) => {
        calls.push(`rm:${row.path.endsWith('/wt1') ? 'wt1' : row.path}`);
        return removeResult.ok ? { ok: true as const, result: undefined } : { ok: false as const, error: removeResult.error ?? '' };
      },
    },
  };
  return { deps, calls };
}

test('소속 검사를 통과하면 git 에서 지우고 그룹 기록에서 뗀다', async () => {
  const { deps, calls } = setup();
  assert.deepEqual(await removeGroupWorktree(deps, { groupId: 'g1', worktreeId: 'wt1' }), { ok: true, error: null });
  assert.deepEqual(calls, ['rm:wt1', 'unlink:wt1']);
});

test('삭제가 거부되면 그 사유를 돌려주고 그룹 기록을 건드리지 않는다', async () => {
  const { deps, calls } = setup({ ok: false, error: '미커밋 변경' });
  assert.deepEqual(await removeGroupWorktree(deps, { groupId: 'g1', worktreeId: 'wt1' }), { ok: false, error: '미커밋 변경' });
  assert.deepEqual(calls, ['rm:wt1']);
});

test('본 체크아웃·없는 그룹은 삭제를 부르기 전에 거부한다', async () => {
  const { deps, calls } = setup();
  assert.equal((await removeGroupWorktree(deps, { groupId: 'g1', worktreeId: 'main' })).error, `${WORKTREE_NOT_OWNED}: main`);
  assert.equal((await removeGroupWorktree(deps, { groupId: 'nope', worktreeId: 'wt1' })).error, `${WORKTREE_NOT_OWNED}: wt1`);
  assert.deepEqual(calls, []);
});

test('removeWorktreeForCleanup: 지움 / 이미 없음 / 거부는 남김으로 나눈다', async () => {
  assert.deepEqual(await removeWorktreeForCleanup(setup().deps, 'g1', 'wt1'), { status: 'removed' });
  assert.deepEqual(await removeWorktreeForCleanup(setup().deps, 'g1', 'gone'), { status: 'gone' });
  assert.equal((await removeGroupWorktree(setup().deps, { groupId: 'g1', worktreeId: 'gone' })).error, WORKTREE_UNKNOWN);
  assert.deepEqual(await removeWorktreeForCleanup(setup({ ok: false, error: '미커밋 변경' }).deps, 'g1', 'wt1'), { status: 'kept', reason: '미커밋 변경' });
  assert.equal((await removeWorktreeForCleanup(setup().deps, 'g1', 'main')).status, 'kept');
});
