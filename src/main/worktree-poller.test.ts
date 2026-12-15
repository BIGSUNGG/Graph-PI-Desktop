import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorktreeSnapshot } from '../shared/contract/worktrees.ts';
import { createWorktreePoller } from './worktree-poller.ts';

const snapshot = (name: string): WorktreeSnapshot => ({
  fetchedAt: '2026-12-16T00:00:00.000Z',
  worktrees: [
    {
      id: name,
      displayName: name,
      branch: 'main',
      path: `/tmp/${name}`,
      repoId: '/tmp/repo',
      parentWorktreeId: null,
      isMainWorktree: true,
    },
  ],
});

test('워크트리 폴러: 진행 중 새로고침을 합치고 결과를 구독자에게 알린다', async () => {
  let calls = 0;
  let resolveFetch!: (value: WorktreeSnapshot) => void;
  const poller = createWorktreePoller({
    intervalMs: 10_000,
    fetch: () => {
      calls += 1;
      return new Promise<WorktreeSnapshot>((resolve) => {
        resolveFetch = resolve;
      });
    },
  });
  const events: WorktreeSnapshot[] = [];
  poller.onChange((value) => events.push(value));

  const first = poller.refreshNow();
  const second = poller.refreshNow();
  assert.equal(first, second);
  assert.equal(calls, 1);
  const value = snapshot('first');
  resolveFetch(value);
  const resolved = await first;
  assert.deepEqual(resolved, value);
  assert.deepEqual(poller.get(), value);
  assert.deepEqual(events, [value]);
});

test('워크트리 폴러: 실패하면 직전 값을 유지하고, 구독자 예외가 폴러를 멈추지 않는다', async () => {
  let mode: 'ok' | 'throw' = 'ok';
  const poller = createWorktreePoller({
    intervalMs: 10_000,
    fetch: async () => {
      if (mode === 'throw') throw new Error('git 실패');
      return snapshot('one');
    },
  });
  const events: WorktreeSnapshot[] = [];
  poller.onChange(() => {
    throw new Error('구독자 실패');
  });
  poller.onChange((value) => events.push(value));

  const first = await poller.refreshNow();
  assert.deepEqual(poller.get(), first);
  mode = 'throw';
  const afterFailure = await poller.refreshNow();
  assert.deepEqual(afterFailure, first);
  assert.deepEqual(poller.get(), first);
  assert.equal(events.length, 1);
});

test('워크트리 폴러: start 는 즉시 갱신하고 stop 후 타이머를 멈춘다', async () => {
  let calls = 0;
  const poller = createWorktreePoller({
    intervalMs: 250,
    fetch: async () => {
      calls += 1;
      return snapshot(`call-${calls}`);
    },
  });
  poller.start();
  assert.equal(calls, 1);
  await new Promise((resolve) => setTimeout(resolve, 320));
  assert.ok(calls >= 2);
  poller.stop();
  const countAfterStop = calls;
  await new Promise((resolve) => setTimeout(resolve, 320));
  assert.equal(calls, countAfterStop);
});
