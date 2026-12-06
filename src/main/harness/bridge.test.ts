import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import type { AgentCommandRecord } from '../../shared/contract/harness.ts';
import { groupStateFile, projectStateFile } from '../paths.ts';
import { appendAnswer, appendProjectRecord, readProjectSnapshot, readSnapshot } from './bridge.ts';

function withDataDir(run: () => Promise<void>): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gpd-bridge-'));
    const previous = process.env['GRAPH_PI_DATA_DIR'];
    process.env['GRAPH_PI_DATA_DIR'] = dir;
    try {
      await run();
    } finally {
      if (previous === undefined) delete process.env['GRAPH_PI_DATA_DIR'];
      else process.env['GRAPH_PI_DATA_DIR'] = previous;
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

function command(scope: { groupId: string } | { projectId: string }, overrides: Partial<AgentCommandRecord> = {}): AgentCommandRecord {
  return {
    type: 'command',
    id: 'cmd-1',
    ...scope,
    seq: 1,
    at: '2026-12-06T12:00:00.000Z',
    schemaVersion: 1,
    writer: 'bot-1',
    fromSessionId: 'bot-1',
    action: 'create-group',
    target: '',
    value: 'Login',
    status: 'pending',
    result: null,
    createdAt: '2026-12-06T12:00:00.000Z',
    executedAt: null,
    ...overrides,
  } as AgentCommandRecord;
}

test('프로젝트 범위 상태를 읽고 같은 id 의 뒤 레코드가 이긴다', withDataDir(async () => {
  const pending = command({ projectId: 'p1' });
  const file = projectStateFile('p1');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(pending)}\n`, 'utf8');
  const before = await readProjectSnapshot('p1');
  assert.equal(before.availability, 'ok');
  assert.equal(before.projectId, 'p1');
  assert.deepEqual(before.commands.map((record) => record.status), ['pending']);

  const written = await appendProjectRecord('p1', { ...pending, status: 'done', result: 'group=g1', executedAt: '2026-12-06T12:01:00.000Z' });
  assert.deepEqual(written, { ok: true, error: null });
  const after = await readProjectSnapshot('p1');
  assert.deepEqual(after.commands.map((record) => [record.id, record.status, record.result]), [['cmd-1', 'done', 'group=g1']]);
}));

test('프로젝트 상태 파일이 없으면 missing 이고 appendProjectRecord 가 폴더를 만든다', withDataDir(async () => {
  assert.equal((await readProjectSnapshot('none')).availability, 'missing');
  const written = await appendProjectRecord('fresh', command({ projectId: 'fresh' }));
  assert.equal(written.ok, true);
  assert.equal((await readProjectSnapshot('fresh')).commands.length, 1);
}));

test('그룹 범위 읽기는 그대로 동작하고 두 범위가 서로 섞이지 않는다', withDataDir(async () => {
  await appendAnswer('g1', command({ groupId: 'g1' }, { id: 'g-cmd', action: 'remove-worktree', target: 'wt-1', value: null }));
  await appendProjectRecord('p1', command({ projectId: 'p1' }, { id: 'p-cmd' }));
  const group = await readSnapshot('g1');
  const project = await readProjectSnapshot('p1');
  assert.deepEqual(group.commands.map((record) => record.id), ['g-cmd']);
  assert.equal(group.groupId, 'g1');
  assert.deepEqual(project.commands.map((record) => record.id), ['p-cmd']);
}));

test('범위 id 가 둘 다 있거나 둘 다 없는 줄과 깨진 줄은 건너뛰고 경고한다', withDataDir(async () => {
  const file = groupStateFile('g1');
  mkdirSync(dirname(file), { recursive: true });
  const both = { ...command({ groupId: 'g1' }), id: 'both', projectId: 'p1' };
  const { groupId: _omitted, ...neither } = { ...command({ groupId: 'g1' }), id: 'neither' };
  const good = command({ groupId: 'g1' }, { id: 'good', action: 'remove-worktree', target: 'wt-1', value: null });
  writeFileSync(file, [JSON.stringify(both), JSON.stringify(neither), '{broken', JSON.stringify(good)].join('\n'), 'utf8');
  const snapshot = await readSnapshot('g1');
  assert.deepEqual(snapshot.commands.map((record) => record.id), ['good']);
  assert.deepEqual(snapshot.warnings, ['3개 레코드를 읽지 못했습니다']);
}));
