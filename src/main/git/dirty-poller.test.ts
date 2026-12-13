import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDirtyPoller,
  DIRTY_POLL_CONCURRENCY,
  DIRTY_POLL_INTERVAL_MS,
  dirtyPollIntervalMs,
  type DirtyTarget,
} from './dirty-poller.ts';
import type { WorktreeChanges } from '../../shared/contract/index.ts';

const CLEAN: WorktreeChanges = { kind: 'clean' };
const DIRTY: WorktreeChanges = { kind: 'dirty' };

function target(groupId: string, worktrees: Record<string, string>): DirtyTarget {
  return { groupId, worktrees: new Map(Object.entries(worktrees)) };
}

test('dirtyPollIntervalMs: 기본 10초, 양의 정수 override, 잘못된 값은 기본값', () => {
  assert.equal(DIRTY_POLL_INTERVAL_MS, 10_000);
  assert.equal(dirtyPollIntervalMs(undefined), 10_000);
  assert.equal(dirtyPollIntervalMs('300'), 300);
  assert.equal(dirtyPollIntervalMs('0'), 10_000);
  assert.equal(dirtyPollIntervalMs('-5'), 10_000);
  assert.equal(dirtyPollIntervalMs('abc'), 10_000);
  assert.equal(dirtyPollIntervalMs('1.5'), 10_000);
});

test('createDirtyPoller: 그룹이 없으면 git 을 읽지도 보내지도 않는다', async () => {
  const reads: string[] = [];
  const pushed: unknown[] = [];
  const poller = createDirtyPoller({
    target: () => null,
    read: async (path) => {
      reads.push(path);
      return CLEAN;
    },
    push: (sent) => pushed.push(sent),
  });
  assert.equal(await poller.tick(), false);
  assert.deepEqual(reads, []);
  assert.deepEqual(pushed, []);
  assert.equal(poller.latest(null), null);
  assert.equal(poller.latest('g1'), null);
});

test('createDirtyPoller: 그룹의 전체 맵을 한 번만 보내고, 값이 바뀔 때만 다시 보낸다', async () => {
  const pushed: Array<{ groupId: string; changes: Record<string, string> }> = [];
  let current: Record<string, WorktreeChanges> = { 'wt-1': DIRTY, 'wt-2': CLEAN };
  const poller = createDirtyPoller({
    target: () => target('g1', { 'wt-1': 'C:/wt1', 'wt-2': 'C:/wt2' }),
    read: async (path) => current[path === 'C:/wt1' ? 'wt-1' : 'wt-2'] ?? CLEAN,
    push: (sent) => pushed.push(sent),
  });
  assert.equal(await poller.tick(), true);
  assert.deepEqual(pushed, [{ groupId: 'g1', changes: { 'wt-1': 'dirty', 'wt-2': 'clean' } }]);
  assert.deepEqual(poller.latest('g1'), { 'wt-1': 'dirty', 'wt-2': 'clean' });

  assert.equal(await poller.tick(), true);
  assert.equal(pushed.length, 1, '같은 값이면 다시 보내지 않는다');

  current = { 'wt-1': CLEAN, 'wt-2': { kind: 'unchecked', reason: 'git: 실패' } };
  assert.equal(await poller.tick(), true);
  assert.equal(pushed.length, 2);
  assert.deepEqual(pushed[1]?.changes, { 'wt-1': 'clean', 'wt-2': 'unchecked' });
});

test('createDirtyPoller: 워크트리가 빠지면 그룹의 전체 맵을 통째로 갈아 끼운다', async () => {
  const pushed: Array<{ groupId: string; changes: Record<string, string> }> = [];
  let worktrees: Record<string, string> = { 'wt-1': 'C:/wt1', 'wt-2': 'C:/wt2' };
  const poller = createDirtyPoller({
    target: () => target('g1', worktrees),
    read: async () => DIRTY,
    push: (sent) => pushed.push(sent),
  });
  await poller.tick();
  worktrees = { 'wt-2': 'C:/wt2' };
  await poller.tick();
  assert.deepEqual(pushed[1]?.changes, { 'wt-2': 'dirty' });
});

test('createDirtyPoller: 같은 순간에 도는 git 호출은 상한(2)을 넘지 않는다', async () => {
  let inFlight = 0;
  let peak = 0;
  const poller = createDirtyPoller({
    target: () => target('g1', { a: 'C:/a', b: 'C:/b', c: 'C:/c', d: 'C:/d', e: 'C:/e' }),
    read: async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      return CLEAN;
    },
    push: () => undefined,
  });
  await poller.tick();
  assert.equal(DIRTY_POLL_CONCURRENCY, 2);
  assert.equal(peak, 2);
  assert.equal(inFlight, 0);
});

test('createDirtyPoller: 앞선 폴링이 끝나기 전의 tick 은 건너뛴다', async () => {
  const pending: Array<() => void> = [];
  const reads: string[] = [];
  const poller = createDirtyPoller({
    target: () => target('g1', { 'wt-1': 'C:/wt1' }),
    read: async (path) => {
      reads.push(path);
      await new Promise<void>((resolve) => pending.push(resolve));
      return CLEAN;
    },
    push: () => undefined,
  });
  const first = poller.tick();
  assert.equal(await poller.tick(), false);
  assert.deepEqual(reads, ['C:/wt1']);
  for (const resolve of pending) resolve();
  assert.equal(await first, true);
});

test('createDirtyPoller: 그룹이 바뀌면 새 그룹의 맵을 따로 보내고 마지막 맵을 그룹별로 들고 있는다', async () => {
  const pushed: Array<{ groupId: string; changes: Record<string, string> }> = [];
  let groupId = 'g1';
  const poller = createDirtyPoller({
    target: () => target(groupId, { 'wt-1': 'C:/wt1' }),
    read: async () => DIRTY,
    push: (sent) => pushed.push(sent),
  });
  await poller.tick();
  groupId = 'g2';
  await poller.tick();
  assert.deepEqual(
    pushed.map((sent) => sent.groupId),
    ['g1', 'g2'],
  );
  assert.deepEqual(poller.latest('g1'), { 'wt-1': 'dirty' });
  assert.deepEqual(poller.latest('g2'), { 'wt-1': 'dirty' });
});

test('createDirtyPoller: 폴링 중에 요청한 즉시 틱은 끝난 직후 새 그룹을 한 번 더 훑는다', async () => {
  const reads: string[] = [];
  const pushed: string[] = [];
  const pending: Array<() => void> = [];
  let current = target('g1', { 'wt-1': 'C:/a' });
  const poller = createDirtyPoller({
    target: () => current,
    read: async (path) => {
      reads.push(path);
      if (path === 'C:/a') await new Promise<void>((resolve) => pending.push(resolve));
      return DIRTY;
    },
    push: (sent) => pushed.push(sent.groupId),
  });
  const first = poller.tick();
  current = target('g2', { 'wt-2': 'C:/b' });
  assert.equal(await poller.tick({ urgent: true }), false, '진행 중인 즉시 틱은 지금 훑지 않는다');
  pending.shift()?.();
  assert.equal(await first, true);
  assert.deepEqual(reads, ['C:/a', 'C:/b'], '끝난 직후 새 그룹을 한 번 더 훑는다');
  assert.deepEqual(pushed, ['g1', 'g2']);
});

test('createDirtyPoller: 주기 틱끼리는 여전히 겹치지 않고, 겹친 주기 틱은 따라 훑지 않는다', async () => {
  const reads: string[] = [];
  const pending: Array<() => void> = [];
  const poller = createDirtyPoller({
    target: () => target('g1', { 'wt-1': 'C:/a' }),
    read: async (path) => {
      reads.push(path);
      await new Promise<void>((resolve) => pending.push(resolve));
      return CLEAN;
    },
    push: () => undefined,
  });
  const first = poller.tick();
  assert.equal(await poller.tick(), false);
  pending.shift()?.();
  assert.equal(await first, true);
  assert.deepEqual(reads, ['C:/a'], '겹친 주기 틱은 한 번 더 훑지 않는다');
});
