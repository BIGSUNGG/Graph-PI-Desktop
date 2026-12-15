/**
 * 세션 ID 기본값 테스트(AX-03): Pi 는 bash 도구 실행 환경에 PI_SESSION_ID 를 넣는다.
 * CLI 는 `--writer` 명시값 → PI_SESSION_ID(앞뒤 공백 제거, 빈 값은 없음) → `cli` 순으로 기록자를 정하고,
 * `--session` 은 생략 시 기록자를 따르고, `--from`·`--to` 는 생략 시 `--session` 값(`--session` 도 생략이면
 * 기록자)을 따른다. 명시값은 항상 변수보다 우선한다.
 *
 * 테스트 셸 자체가 Pi 안에서 돌면 PI_SESSION_ID 가 설정돼 있으므로 자식 env 를 매번 새로 만든다 —
 * "변수 없음"을 검사하려면 물려받은 값을 지워야 한다.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { HarnessSnapshot } from '../../../src/shared/contract/index.ts';
import { stateFile } from './paths.ts';
import { createHarnessStore } from './store.ts';

const CLI = join(import.meta.dirname, 'cli.ts');

/** 자식 env — 물려받은 PI_SESSION_ID 를 항상 지우고, 검사에 필요한 값만 다시 넣는다. */
function childEnv(data: string, sessionId: string | undefined): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, GRAPH_PI_DATA_DIR: data };
  delete env['PI_SESSION_ID'];
  if (sessionId !== undefined) env['PI_SESSION_ID'] = sessionId;
  return env;
}

function ensureGroup(data: string): void {
  writeFileSync(join(data, 'groups.json'), JSON.stringify({ version: 1, groups: [{ id: 'g1', name: 'g1', hubCwd: join(data, 'group_g1') }] }));
}

function run(data: string, argv: string[], sessionId?: string): string {
  ensureGroup(data);
  return execFileSync(process.execPath, [CLI, ...argv], {
    encoding: 'utf8',
    env: childEnv(data, sessionId),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function data(): string {
  return mkdtempSync(join(tmpdir(), 'harness-session-'));
}

/** 성공 출력(`ok <type> <id> seq=<n>`)에서 id 를 꺼낸다 — 시드 id 는 CLI 가 만든다. */
function idOf(out: string, kind: string): string {
  const match = new RegExp(`^ok ${kind} (\\S+)`, 'm').exec(out);
  if (match === null) assert.fail(`명령 출력에서 ${kind} id 를 찾지 못했습니다: ${out}`);
  return match[1] as string;
}

async function snapshot(dir: string): Promise<HarnessSnapshot> {
  return await createHarnessStore({ stateFile: stateFile(join(dir, 'group_g1')) }).snapshot('g1');
}

const GOAL = ['goal', '--group', 'g1', '--objective', '세션 기본값', '--check', '테스트'];

test('PI_SESSION_ID 가 있으면 --writer·--session 없이 그 값으로 기록한다', async () => {
  const dir = data();
  run(dir, GOAL, 'sess-abc');

  const snap = await snapshot(dir);
  assert.equal(snap.goals.length, 1);
  assert.equal(snap.goals[0]?.writer, 'sess-abc');
  assert.equal(snap.goals[0]?.sessionId, 'sess-abc');
});

test('PI_SESSION_ID 의 앞뒤 공백은 잘라 쓴다', async () => {
  const dir = data();
  run(dir, GOAL, '  sess-abc  ');

  const snap = await snapshot(dir);
  assert.equal(snap.goals[0]?.writer, 'sess-abc');
  assert.equal(snap.goals[0]?.sessionId, 'sess-abc');
});

test('PI_SESSION_ID 가 없으면 지금처럼 cli 로 기록한다', async () => {
  const dir = data();
  run(dir, GOAL, undefined);

  const snap = await snapshot(dir);
  assert.equal(snap.goals[0]?.writer, 'cli');
  assert.equal(snap.goals[0]?.sessionId, 'cli');
});

test('빈 값·공백뿐인 PI_SESSION_ID 는 없는 것으로 보고 cli 로 기록한다', async () => {
  // 구현은 (process.env['PI_SESSION_ID'] ?? '').trim() 이라 빈 문자열('')과 변수 없음을 구분하지 못한다 —
  // '' 만으로는 폴백이 변수 부재 때문인지 빈 값 때문인지 가릴 수 없고, 공백류 값('   ', '\t')이
  // trim() 이 실제로 도는지 검증한다. 세 값을 함께 두어 어느 플랫폼에서든 단언이 성립하게 한다.
  for (const value of ['', '   ', '\t']) {
    const dir = data();
    run(dir, GOAL, value);

    const snap = await snapshot(dir);
    assert.equal(snap.goals[0]?.writer, 'cli', `PI_SESSION_ID=[${value}]`);
    assert.equal(snap.goals[0]?.sessionId, 'cli', `PI_SESSION_ID=[${value}]`);
  }
});

test('--writer 명시값이 PI_SESSION_ID 보다 우선하고 --session 도 그 값을 따른다', async () => {
  const dir = data();
  run(dir, [...GOAL, '--writer', 'hub'], 'sess-abc');

  const snap = await snapshot(dir);
  assert.equal(snap.goals[0]?.writer, 'hub');
  assert.equal(snap.goals[0]?.sessionId, 'hub');
});

test('--session 명시값은 PI_SESSION_ID 보다 우선하되 기록자는 변수값이다', async () => {
  const dir = data();
  run(dir, [...GOAL, '--session', 'child-1'], 'sess-abc');

  const snap = await snapshot(dir);
  assert.equal(snap.goals[0]?.writer, 'sess-abc');
  assert.equal(snap.goals[0]?.sessionId, 'child-1');
});

test('say 의 --from·--to 기본값은 PI_SESSION_ID 이고 명시한 쪽이 우선한다', async () => {
  const dir = data();
  run(dir, ['say', '--group', 'g1', '--text', '기본값'], 'sess-abc');
  run(dir, ['say', '--group', 'g1', '--text', '명시', '--from', 's1'], 'sess-abc');

  const snap = await snapshot(dir);
  assert.equal(snap.messages.length, 2);
  assert.equal(snap.messages[0]?.fromSessionId, 'sess-abc');
  assert.equal(snap.messages[0]?.toSessionId, 'sess-abc');
  assert.equal(snap.messages[1]?.fromSessionId, 's1');
  assert.equal(snap.messages[1]?.toSessionId, 'sess-abc');
});

test('say --session s1 은 생략한 --from·--to 를 s1 로 정하고 기록자는 변수값이다', async () => {
  // README 의 예시와 같은 경로 — 답장 명령이 `--session` 만 주고 `--from`·`--to` 를 생략한다.
  const dir = data();
  run(dir, ['say', '--group', 'g1', '--session', 's1', '--text', '답장'], 'sess-abc');

  const snap = await snapshot(dir);
  assert.equal(snap.messages.length, 1);
  assert.equal(snap.messages[0]?.writer, 'sess-abc');
  assert.equal(snap.messages[0]?.fromSessionId, 's1');
  assert.equal(snap.messages[0]?.toSessionId, 's1');
});

test('audit skip 의 --by 기본값은 기록자(PI_SESSION_ID)이고 명시값이 우선한다', async () => {
  const dir = data();
  // 시드 Goal 의 id 는 CLI 가 만든다(`goal-<base36>`) — 존재하지 않는 id 로 통과하면
  // skip 의 존재 검사 부재에 기대는 테스트가 되므로 생성 출력에서 실제 id 를 받아 쓴다.
  const goalId = idOf(run(dir, GOAL, 'sess-abc'), 'goal');
  run(
    dir,
    ['audit', 'skip', '--group', 'g1', '--id', 'audit-1', '--goal', goalId, '--reason', '하위 Goal 없음'],
    'sess-abc',
  );
  run(
    dir,
    ['audit', 'skip', '--group', 'g1', '--id', 'audit-2', '--goal', goalId, '--reason', '대상 없음', '--by', 'hub'],
    'sess-abc',
  );

  const snap = await snapshot(dir);
  assert.equal(snap.audits.length, 2);
  assert.equal(snap.audits[0]?.writer, 'sess-abc');
  assert.equal(snap.audits[0]?.goalId, goalId);
  assert.equal(snap.audits[0]?.state, 'skipped');
  assert.equal(snap.audits[0]?.skippedBy, 'sess-abc');
  assert.equal(snap.audits[1]?.writer, 'sess-abc');
  assert.equal(snap.audits[1]?.skippedBy, 'hub');
});
