import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  VerifyAllowlistError,
  addEntry,
  allowlistFile,
  hasShellMeta,
  isAllowed,
  listEntries,
  loadAllowlist,
  removeEntry,
} from './allowlist.ts';

async function withDataDir(fn: (dataDir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'verify-allow-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('메타 문자가 있는 명령은 거부한다', () => {
  for (const bad of ['a && b', 'a; b', 'a | b', 'a > out', 'a `x`', 'a $(x)', 'a\nb']) {
    assert.equal(hasShellMeta(bad), true, bad);
  }
  assert.equal(hasShellMeta('npm test -- --runInBand'), false);
});

test('exact·prefix 매칭과 추가·중복·삭제', async () => {
  await withDataDir(async (dataDir) => {
    assert.equal(await isAllowed(dataDir, 'p1', 'npm test'), false);
    await addEntry(dataDir, 'p1', { command: 'npm test', kind: 'exact', addedBy: 'bot', reason: '테스트' });
    await addEntry(dataDir, 'p1', { command: 'node --test', kind: 'prefix', addedBy: 'user', reason: 'node' });
    assert.equal(await isAllowed(dataDir, 'p1', 'npm test'), true);
    assert.equal(await isAllowed(dataDir, 'p1', 'npm test -- --watch'), false);
    assert.equal(await isAllowed(dataDir, 'p1', 'node --test foo.test.ts'), true);
    assert.equal(await isAllowed(dataDir, 'p1', 'node -e x'), false);
    assert.equal(await isAllowed(dataDir, 'p1', 'npm test && rm -rf /'), false);
    assert.equal((await listEntries(dataDir, 'p1')).length, 2);

    await assert.rejects(
      addEntry(dataDir, 'p1', { command: 'npm test', kind: 'exact', addedBy: 'bot', reason: 'again' }),
      (error: unknown) => error instanceof VerifyAllowlistError && error.code === 'verify_dup',
    );
    await assert.rejects(
      addEntry(dataDir, 'p1', { command: 'a && b', kind: 'exact', addedBy: 'bot', reason: 'bad' }),
      (error: unknown) => error instanceof VerifyAllowlistError && error.code === 'verify_meta',
    );

    assert.equal(await removeEntry(dataDir, 'p1', 'npm test'), true);
    assert.equal(await removeEntry(dataDir, 'p1', 'npm test'), false);
    assert.equal(await isAllowed(dataDir, 'p1', 'npm test'), false);
  });
});

test('파일이 없거나 깨졌으면 모두 거부한다', async () => {
  await withDataDir(async (dataDir) => {
    assert.deepEqual(await loadAllowlist(dataDir, 'p1'), { version: 1, entries: [] });
    const file = allowlistFile(dataDir, 'p1');
    await mkdir(join(dataDir, 'projects', 'p1'), { recursive: true });
    await writeFile(file, '{not json', 'utf8');
    assert.equal(await isAllowed(dataDir, 'p1', 'npm test'), false);
    assert.deepEqual(await loadAllowlist(dataDir, 'p1'), { version: 1, entries: [] });
    assert.throws(() => allowlistFile(dataDir, '../x'), (error: unknown) => error instanceof VerifyAllowlistError);
  });
});
