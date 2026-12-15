import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ageLock, withLock } from './lock.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('withLock 은 fn 을 실행하고 결과를 돌려주며 잠금 파일을 지운다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-lock-'));
  try {
    const result = await withLock(dir, async () => 42);
    assert.deepEqual(result, { ok: true, value: 42 });
    await assert.rejects(readFile(join(dir, '.wiki', 'lock'), 'utf8'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('withLock 은 fn 이 던져도 잠금을 푼다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-lock-'));
  try {
    await assert.rejects(
      withLock(dir, async () => {
        throw new Error('boom');
      }),
      /boom/,
    );
    const result = await withLock(dir, async () => 'ok');
    assert.deepEqual(result, { ok: true, value: 'ok' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('withLock 은 먼저 잡은 잠금이 풀릴 때까지 기다린다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-lock-'));
  try {
    const order: string[] = [];
    const first = withLock(dir, async () => {
      order.push('first-start');
      await sleep(300);
      order.push('first-end');
      return 1;
    });
    await sleep(50);
    const second = withLock(
      dir,
      async () => {
        order.push('second');
        return 2;
      },
      { waitMs: 3000 },
    );
    const [a, b] = await Promise.all([first, second]);
    assert.deepEqual(a, { ok: true, value: 1 });
    assert.deepEqual(b, { ok: true, value: 2 });
    assert.deepEqual(order, ['first-start', 'first-end', 'second']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('withLock 은 오래된 잠금 파일을 정리하고 얻는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-lock-'));
  try {
    await mkdir(join(dir, '.wiki'), { recursive: true });
    await writeFile(join(dir, '.wiki', 'lock'), 'stale\n', 'utf8');
    await ageLock(dir, 60_000);
    const result = await withLock(dir, async () => 'clean', { staleMs: 1000 });
    assert.deepEqual(result, { ok: true, value: 'clean' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('withLock 은 기다려도 잠금을 얻지 못하면 실패를 돌려준다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-lock-'));
  try {
    const started = Date.now();
    await mkdir(join(dir, '.wiki'), { recursive: true });
    await writeFile(join(dir, '.wiki', 'lock'), `${process.pid}\n`, 'utf8');
    const result = await withLock(dir, async () => 'never', { waitMs: 200, staleMs: 30_000 });
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error, /잠금/);
    assert.ok(Date.now() - started >= 150);
    await unlink(join(dir, '.wiki', 'lock'));

    const writer = withLock(dir, async () => {
      await sleep(500);
      return 'done';
    });
    await sleep(150);
    const blocked = await withLock(dir, async () => 'blocked', { waitMs: 150 });
    assert.equal(blocked.ok, false);
    assert.deepEqual(await writer, { ok: true, value: 'done' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
