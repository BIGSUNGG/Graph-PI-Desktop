import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { brokenCopyPath, brokenWriteMessage, createCommitter, createSerialWriter, loadJsonFile } from './json-file.ts';

function tempDir(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'gpd-json-'));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('loadJsonFile: 없는 파일은 missing, 정상 JSON 은 ok', () => {
  const { dir, cleanup } = tempDir();
  try {
    const file = join(dir, 'a.json');
    assert.deepEqual(loadJsonFile(file), { kind: 'missing' });
    writeFileSync(file, '{"a":1}', 'utf8');
    assert.deepEqual(loadJsonFile(file), { kind: 'ok', value: { a: 1 } });
  } finally {
    cleanup();
  }
});

test('loadJsonFile: 깨진 JSON 은 broken 이고 원본은 두고 옆에 복사본을 남긴다', () => {
  const { dir, cleanup } = tempDir();
  try {
    const file = join(dir, 'a.json');
    writeFileSync(file, '{ not json', 'utf8');
    const loaded = loadJsonFile(file, () => 123);
    assert.equal(loaded.kind, 'broken');
    if (loaded.kind !== 'broken') return;
    assert.equal(loaded.backup, brokenCopyPath(file, 123));
    assert.equal(readFileSync(file, 'utf8'), '{ not json');
    assert.equal(readFileSync(loaded.backup ?? '', 'utf8'), '{ not json');
    assert.match(brokenWriteMessage('a.json', loaded), /^a\.json 을 읽을 수 없어 저장하지 않습니다\(.+\)\. .*복사본: /);
  } finally {
    cleanup();
  }
});

test('loadJsonFile: 같은 손상 파일을 다시 읽어도 복사본이 늘지 않고, 내용이 바뀌면 새 복사본을 만든다(검토 04c R-16)', () => {
  const { dir, cleanup } = tempDir();
  try {
    const file = join(dir, 'a.json');
    writeFileSync(file, '{ not json', 'utf8');
    const first = loadJsonFile(file, () => 1);
    const second = loadJsonFile(file, () => 2);
    const copies = (): string[] => readdirSync(dir).filter((name) => name.includes('.broken-'));
    assert.equal(copies().length, 1);
    assert.equal(first.kind === 'broken' ? first.backup : null, second.kind === 'broken' ? second.backup : 'x');
    writeFileSync(file, '{ other broken', 'utf8');
    loadJsonFile(file, () => 3);
    assert.equal(copies().length, 2);
  } finally {
    cleanup();
  }
});

test('loadJsonFile: 읽을 수 없는 경로(파일 자리가 폴더)도 missing 이 아니라 broken 이다', () => {
  const { dir, cleanup } = tempDir();
  try {
    const file = join(dir, 'a.json');
    mkdirSync(file);
    assert.equal(loadJsonFile(file).kind, 'broken');
    assert.deepEqual(readdirSync(dir).filter((name) => name.includes('.broken-')), []);
  } finally {
    cleanup();
  }
});

test('createSerialWriter: 쓰기가 한 번 실패해도 큐가 막히지 않고 다음 쓰기가 성공한다', async () => {
  const { dir, cleanup } = tempDir();
  try {
    const file = join(dir, 'a.json');
    const write = createSerialWriter(file);
    mkdirSync(`${file}.tmp`);
    await assert.rejects(write({ n: 1 }));
    rmSync(`${file}.tmp`, { recursive: true });
    await write({ n: 2 });
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { n: 2 });
  } finally {
    cleanup();
  }
});

test('createSerialWriter: 동시에 호출해도 호출 순서대로 쓰고 마지막 값이 남는다', async () => {
  const { dir, cleanup } = tempDir();
  try {
    const file = join(dir, 'a.json');
    const write = createSerialWriter(file);
    await Promise.all([write({ n: 1 }), write({ n: 2 }), write({ n: 3 })]);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { n: 3 });
  } finally {
    cleanup();
  }
});

test('createCommitter: 성공한 변경은 메모리에 남고, 실패한 변경은 마지막 성공 상태로 되돌린다', async () => {
  let fail = false;
  const committer = createCommitter<number>(0, async () => {
    if (fail) throw new Error('disk full');
  });
  await committer.commit(1);
  assert.equal(committer.get(), 1);
  fail = true;
  await assert.rejects(committer.commit(2), /disk full/);
  assert.equal(committer.get(), 1);
});

test('createCommitter: 실패 사이에 다른 변경이 이어졌으면 그 변경을 되돌리지 않는다', async () => {
  const writes: number[] = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const committer = createCommitter<number>(0, async (value) => {
    writes.push(value);
    if (value === 1) {
      await gate;
      throw new Error('boom');
    }
  });
  const first = committer.commit(1);
  const second = committer.commit(2);
  release();
  await assert.rejects(first, /boom/);
  await second;
  assert.equal(committer.get(), 2);
  assert.deepEqual(writes, [1, 2]);
});

test('createCommitter: guard 가 던지면 메모리도 디스크도 바꾸지 않는다', async () => {
  const writes: number[] = [];
  const committer = createCommitter<number>(
    7,
    async (value) => {
      writes.push(value);
    },
    () => {
      throw new Error('blocked');
    },
  );
  await assert.rejects(committer.commit(8), /blocked/);
  assert.equal(committer.get(), 7);
  assert.deepEqual(writes, []);
});
