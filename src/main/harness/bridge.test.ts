import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import type { AgentCommandRecord } from '../../shared/contract/harness.ts';
import { stateFile } from '../paths.ts';
import { appendGroupRecord, appendProjectRecord, readGroupSnapshot, readProjectSnapshot } from './bridge.ts';

function withDir(run: (dir: string) => Promise<void>): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gpd-bridge-'));
    try {
      await run(dir);
    } finally {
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

test('프로젝트 범위 상태를 읽고 같은 id 의 뒤 레코드가 이긴다', withDir(async (dir) => {
  const folder = join(dir, 'projects', 'p1');
  const pending = command({ projectId: 'p1' });
  const file = stateFile(join(folder, 'root'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(pending)}\n`, 'utf8');
  const before = await readProjectSnapshot(folder, 'p1');
  assert.equal(before.availability, 'ok');
  assert.equal(before.projectId, 'p1');
  assert.deepEqual(before.commands.map((record) => record.status), ['pending']);

  const written = await appendProjectRecord(folder, { ...pending, status: 'done', result: 'group=g1', executedAt: '2026-12-06T12:01:00.000Z' });
  assert.deepEqual(written, { ok: true, error: null });
  const after = await readProjectSnapshot(folder, 'p1');
  assert.deepEqual(after.commands.map((record) => [record.id, record.status, record.result]), [['cmd-1', 'done', 'group=g1']]);
}));

test('프로젝트 상태 파일이 없으면 missing 이고 appendProjectRecord 가 하위 폴더를 만든다', withDir(async (dir) => {
  const folder = join(dir, 'projects', 'fresh');
  assert.equal((await readProjectSnapshot(folder, 'fresh')).availability, 'missing');
  const written = await appendProjectRecord(folder, command({ projectId: 'fresh' }));
  assert.equal(written.ok, true);
  assert.equal((await readProjectSnapshot(folder, 'fresh')).commands.length, 1);
}));

test('그룹 범위 읽기는 그대로 동작하고 두 범위가 서로 섞이지 않는다', withDir(async (dir) => {
  const project = join(dir, 'projects', 'p1');
  const group = join(project, 'group_g1');
  await appendGroupRecord(group, command({ groupId: 'g1' }, { id: 'g-cmd', action: 'remove-worktree', target: 'wt-1', value: null }));
  await appendProjectRecord(project, command({ projectId: 'p1' }, { id: 'p-cmd' }));
  const groupSnap = await readGroupSnapshot(group, 'g1');
  const projectSnap = await readProjectSnapshot(project, 'p1');
  assert.deepEqual(groupSnap.commands.map((record) => record.id), ['g-cmd']);
  assert.equal(groupSnap.groupId, 'g1');
  assert.deepEqual(projectSnap.commands.map((record) => record.id), ['p-cmd']);
}));

test('범위 id 가 둘 다 있거나 둘 다 없는 줄과 깨진 줄은 건너뛰고 경고한다', withDir(async (dir) => {
  const folder = join(dir, 'projects', 'p1', 'group_g1');
  const file = stateFile(folder);
  mkdirSync(dirname(file), { recursive: true });
  const both = { ...command({ groupId: 'g1' }), id: 'both', projectId: 'p1' };
  const { groupId: _omitted, ...neither } = { ...command({ groupId: 'g1' }), id: 'neither' };
  const good = command({ groupId: 'g1' }, { id: 'good', action: 'remove-worktree', target: 'wt-1', value: null });
  writeFileSync(file, [JSON.stringify(both), JSON.stringify(neither), '{broken', JSON.stringify(good)].join('\n'), 'utf8');
  const snapshot = await readGroupSnapshot(folder, 'g1');
  assert.deepEqual(snapshot.commands.map((record) => record.id), ['good']);
  assert.deepEqual(snapshot.warnings, ['3개 레코드를 읽지 못했습니다']);
}));
