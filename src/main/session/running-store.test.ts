import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRunningStore, type RunningSessionRecord } from './running-store.ts';

const record: RunningSessionRecord = {
  sessionId: 's-1',
  role: 'implementer',
  modelSlot: 'implementer',
  title: '구현 세션',
  cwd: '/project',
  scope: { projectDir: '/project', groupDir: null, stateDir: '/project/root/.graph-pi' },
  startedAt: '2026-12-18T00:00:00.000Z',
};

test('실행 세션 기록은 추가·삭제되고 다시 열어도 남는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gp-running-'));
  try {
    const file = join(dir, 'running-sessions.json');
    const store = createRunningStore(file);
    assert.deepEqual(store.list(), []);
    store.add(record);
    assert.deepEqual(store.list(), [record]);
    // 같은 파일을 새로 읽어도 남아 있다.
    assert.deepEqual(createRunningStore(file).list(), [record]);
    store.remove('s-1');
    assert.deepEqual(createRunningStore(file).list(), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('깨진 기록 파일은 빈 목록으로 읽는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gp-running-'));
  try {
    const file = join(dir, 'running-sessions.json');
    writeFileSync(file, '{not json', 'utf8');
    assert.deepEqual(createRunningStore(file).list(), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
