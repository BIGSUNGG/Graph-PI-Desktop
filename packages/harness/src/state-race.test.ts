/**
 * 병렬 하네스 호출의 상태 기록 유실 회귀 테스트. 실행: `node --test packages/harness/src/state-race.test.ts`
 * 허브 세션이 한 턴에 list·route 도구를 동시에 부르면 같은 프로세스 안에서 runCli 가 겹치고,
 * 여러 세션(별도 CLI 프로세스)도 같은 그룹 state.jsonl 에 쓴다.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import type { HarnessRecord } from '../../../src/shared/contract/harness.ts';
import { runCli } from './cli.ts';
import { stateFile } from './paths.ts';
import { createHarnessStore } from './store.ts';

const execFileAsync = promisify(execFile);
const CLI = join(import.meta.dirname, 'cli.ts');

function seedData(): { data: string; hub: string } {
  const data = mkdtempSync(join(tmpdir(), 'harness-race-'));
  const hub = join(data, 'group_g1');
  writeFileSync(
    join(data, 'groups.json'),
    JSON.stringify({ version: 1, groups: [{ id: 'g1', name: 'g1', projectId: 'p1', hubCwd: hub }] }),
  );
  writeFileSync(
    join(data, 'projects.json'),
    JSON.stringify({ version: 1, projects: [{ id: 'p1', name: 'P', slug: 'p', folder: join(data, 'projects', 'p1'), repos: [] }] }),
  );
  return { data, hub };
}

function inProcessEnv(data: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, GRAPH_PI_DATA_DIR: data };
  delete env['PI_SESSION_ID'];
  return env;
}

function childEnv(data: string): Record<string, string | undefined> {
  const env = inProcessEnv(data);
  return env;
}

function rawRecords(hub: string): HarnessRecord[] {
  const file = stateFile(hub);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as HarnessRecord);
}

test('같은 프로세스에서 list·route 도구를 병렬 호출해도 레코드와 seq 가 겹치지 않는다', async () => {
  const { data, hub } = seedData();
  const opts = { dataDir: data, env: inProcessEnv(data) };
  const seed = await runCli(['list', '--group', 'g1', '--writer', 'hub', '--title', 'seed'], opts);
  assert.equal(seed.code, 0, seed.stderr);
  const itemId = /^ok list_item (\S+)/m.exec(seed.stdout)?.[1];
  assert.ok(itemId);

  const results = await Promise.all([
    runCli(['list', '--group', 'g1', '--writer', 'hub', '--title', 'one'], opts),
    runCli(['list', '--group', 'g1', '--writer', 'hub', '--title', 'two'], opts),
    runCli(['route', '--group', 'g1', '--writer', 'hub', '--item', itemId, '--path', 'simple', '--reason', 'r1'], opts),
    runCli(['route', '--group', 'g1', '--writer', 'hub', '--item', itemId, '--path', 'complex', '--risk', 'auth', '--reason', 'r2'], opts),
  ]);
  for (const result of results) assert.equal(result.code, 0, result.stderr);

  const snapshot = await createHarnessStore({ stateFile: stateFile(hub) }).snapshot('g1');
  assert.deepEqual(
    snapshot.listItems.map((item) => item.title).sort(),
    ['one', 'seed', 'two'],
  );
  assert.equal(snapshot.routes.length, 2);
  const records = rawRecords(hub);
  assert.equal(records.length, 5);
  assert.equal(new Set(records.map((record) => record.seq)).size, records.length, `seq 중복: ${records.map((r) => `${r.id}:${r.seq}`).join(', ')}`);
  assert.equal(new Set(records.map((record) => record.id)).size, records.length, `id 중복: ${records.map((r) => r.id).join(', ')}`);
});

test('여러 CLI 프로세스가 같은 그룹 상태에 병렬로 써도 레코드와 seq 가 겹치지 않는다', async () => {
  const { data, hub } = seedData();
  const seed = await execFileAsync(
    process.execPath,
    [CLI, 'list', '--group', 'g1', '--writer', 'hub', '--title', 'seed'],
    { encoding: 'utf8', env: childEnv(data) },
  );
  const itemId = /^ok list_item (\S+)/m.exec(seed.stdout)?.[1];
  assert.ok(itemId);

  const run = (argv: string[]): Promise<{ stdout: string }> =>
    execFileAsync(process.execPath, [CLI, ...argv], { encoding: 'utf8', env: childEnv(data) });
  await Promise.all([
    run(['list', '--group', 'g1', '--writer', 'hub', '--title', 'one']),
    run(['list', '--group', 'g1', '--writer', 'hub', '--title', 'two']),
    run(['route', '--group', 'g1', '--writer', 'hub', '--item', itemId, '--path', 'simple', '--reason', 'r1']),
    run(['route', '--group', 'g1', '--writer', 'hub', '--item', itemId, '--path', 'complex', '--risk', 'auth', '--reason', 'r2']),
  ]);

  const snapshot = await createHarnessStore({ stateFile: stateFile(hub) }).snapshot('g1');
  assert.deepEqual(
    snapshot.listItems.map((item) => item.title).sort(),
    ['one', 'seed', 'two'],
  );
  assert.equal(snapshot.routes.length, 2);
  const records = rawRecords(hub);
  assert.equal(records.length, 5);
  assert.equal(new Set(records.map((record) => record.seq)).size, records.length, `seq 중복: ${records.map((r) => `${r.id}:${r.seq}`).join(', ')}`);
  assert.equal(new Set(records.map((record) => record.id)).size, records.length, `id 중복: ${records.map((r) => r.id).join(', ')}`);
});
