import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { DockLayout } from '../../shared/contract/terminal-layout.ts';
import { EMPTY_DOCK_LAYOUT } from '../../shared/contract/terminal-layout.ts';
import { createTerminalLayoutStore } from './terminal-layout.ts';

const layout: DockLayout = {
  version: 1,
  dockSize: 0.4,
  focusedLeaf: 'leaf-b',
  root: {
    kind: 'split',
    id: 'split-1',
    dir: 'row',
    ratio: 0.6,
    a: { kind: 'leaf', id: 'leaf-a', tabs: [{ sessionId: 's-a' }], active: 's-a' },
    b: {
      kind: 'leaf',
      id: 'leaf-b',
      tabs: [{ sessionId: 's-b' }, { sessionId: 's-c' }],
      active: 's-c',
    },
  },
};

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'gpd-terminal-layout-'));
}

test('배치 저장소: 파일이 없으면 빈 배치, 저장하면 다시 읽는다', async () => {
  const dir = tempDir();
  try {
    const file = join(dir, 'nested', 'terminal-layout.json');
    const store = createTerminalLayoutStore(file);
    assert.deepEqual(store.get(), EMPTY_DOCK_LAYOUT);
    assert.equal(store.loadError(), null);

    await store.set(layout);
    const next = createTerminalLayoutStore(file);
    assert.deepEqual(next.get(), layout);
    assert.equal(next.loadError(), null);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), layout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('배치 저장소: 깨진 JSON·잘못된 모양은 복사본을 남기고 빈 배치로 시작하며 쓰기를 허용한다', async () => {
  const dir = tempDir();
  try {
    const brokenFile = join(dir, 'broken.json');
    writeFileSync(brokenFile, '{not-json', 'utf8');
    const broken = createTerminalLayoutStore(brokenFile);
    assert.deepEqual(broken.get(), EMPTY_DOCK_LAYOUT);
    assert.notEqual(broken.loadError(), null);
    const brokenBackups = (await import('node:fs')).readdirSync(dir).filter((name) => name.startsWith('broken.json.broken-'));
    assert.equal(brokenBackups.length, 1);

    await broken.set(layout);
    assert.deepEqual(createTerminalLayoutStore(brokenFile).get(), layout);

    const badShapeFile = join(dir, 'bad-shape.json');
    writeFileSync(badShapeFile, JSON.stringify({ version: 2, root: null }), 'utf8');
    const badShape = createTerminalLayoutStore(badShapeFile);
    assert.deepEqual(badShape.get(), EMPTY_DOCK_LAYOUT);
    assert.notEqual(badShape.loadError(), null);
    assert.ok(existsSync(badShapeFile));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('배치 저장소: 순차 쓰기는 마지막 값을 남긴다', async () => {
  const dir = tempDir();
  try {
    const file = join(dir, 'layout.json');
    const store = createTerminalLayoutStore(file);
    const empty: DockLayout = { ...EMPTY_DOCK_LAYOUT, root: null };
    await Promise.all([store.set(layout), store.set(empty)]);
    assert.deepEqual(createTerminalLayoutStore(file).get(), empty);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('배치 저장소: 기본 경로는 dataDir 아래 terminal-layout.json 이다', async () => {
  const dir = tempDir();
  const previous = process.env['GRAPH_PI_DATA_DIR'];
  try {
    process.env['GRAPH_PI_DATA_DIR'] = dir;
    const store = createTerminalLayoutStore();
    await store.set(layout);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'terminal-layout.json'), 'utf8')), layout);
  } finally {
    if (previous === undefined) delete process.env['GRAPH_PI_DATA_DIR'];
    else process.env['GRAPH_PI_DATA_DIR'] = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
