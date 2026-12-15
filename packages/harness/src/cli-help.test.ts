/**
 * CLI 도움말 테스트(AX-01): `help`·`--help`·`<명령> --help` 는 기록을 남기지 않고 사용법을 보여주며,
 * 모르는 명령은 가까운 명령 이름을 제안한다.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMMAND_HELP, COMMANDS, invocationFor, suggest } from './cli-help.ts';

const CLI = join(import.meta.dirname, 'cli.ts');

function run(data: string, argv: string[]): string {
  return execFileSync(process.execPath, [CLI, ...argv], {
    encoding: 'utf8',
    env: childEnv(data),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** 자식 env — 테스트가 Pi 셸 안에서 돌아도 PI_SESSION_ID 가 새지 않게 지운다. */
function childEnv(data: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, GRAPH_PI_DATA_DIR: data };
  delete env['PI_SESSION_ID'];
  return env;
}

/** 실패 종료(exit 2)는 execFileSync 가 던지므로 상태·stderr 를 꺼내 검사한다. */
function runFail(data: string, argv: string[]): { status: number | undefined; stderr: string } {
  try {
    run(data, argv);
  } catch (error) {
    const failure = error as { status?: number; stderr?: string };
    return { status: failure.status, stderr: failure.stderr ?? '' };
  }
  assert.fail(`명령이 실패하지 않았습니다: ${argv.join(' ')}`);
}

test('help 와 --help 는 모든 명령 이름을 보여주고 exit 0 으로 끝난다', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-help-'));
  for (const argv of [['help'], ['--help'], ['-h']]) {
    const out = run(data, argv);
    for (const command of COMMANDS) {
      assert.ok(
        out.split('\n').some((line) => line.trimStart().startsWith(`${command} `)),
        `${command} 설명이 없습니다: ${out}`,
      );
    }
    assert.match(out, /--group/);
    assert.match(out, /GRAPH_PI_DATA_DIR/);
  }
  // 도움말은 상태 파일을 만들지 않는다.
  assert.deepEqual(readdirSync(data), []);
});

test('goal --help 는 사용법과 플래그를 보여주고 아무것도 쓰지 않는다', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-help-goal-'));
  // --group 없이도, 하위 명령 뒤에서도 도움말이 먼저다.
  for (const argv of [['goal', '--help'], ['help', 'goal'], ['goal', 'complete', '-h']]) {
    const out = run(data, argv);
    assert.match(out, /--objective/);
    assert.match(out, /--check/);
  }
  assert.deepEqual(readdirSync(data), []);
});

test('모르는 명령은 가까운 명령을 제안하고 exit 2 로 끝난다', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-help-typo-'));
  const failed = runFail(data, ['gaol', '--group', 'g1']);
  assert.equal(failed.status, 2);
  assert.match(failed.stderr, /알 수 없는 명령: gaol/);
  assert.match(failed.stderr, /혹시 'goal' 인가요\?/);
  assert.match(failed.stderr, /도움말: node ".*cli\.ts" help/);
  assert.deepEqual(readdirSync(data), []);
});

test('help 뒤의 모르는 명령도 제안하고 exit 2 로 끝난다', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-help-typo-target-'));
  // `help gaol` 이 개요를 출력하고 exit 0 으로 끝나면 세션이 오타를 모른 채 진행한다.
  const failed = runFail(data, ['help', 'gaol']);
  assert.equal(failed.status, 2);
  assert.match(failed.stderr, /알 수 없는 명령: gaol/);
  assert.match(failed.stderr, /혹시 'goal' 인가요\?/);
  assert.deepEqual(readdirSync(data), []);
});

/** 도움말 예시 한 줄을 argv 로 나눈다. 큰따옴표로 묶인 값만 지원한다(예시가 그 형식만 쓴다). */
function splitExample(example: string): string[] {
  const tokens: string[] = [];
  for (const match of example.matchAll(/"([^"]*)"|(\S+)/gu)) tokens.push(match[1] ?? match[2] ?? '');
  return tokens;
}

test('command 도움말이 프로젝트 범위·create-group·create-session 을 설명한다', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-help-project-'));
  const out = run(data, ['command', '--help']);
  for (const word of ['--project', 'create-group', 'create-session', '--preset', '--prompt', '--role', '--repo']) {
    assert.ok(out.includes(word), `${word} 설명이 없습니다: ${out}`);
  }
  assert.match(run(data, ['help']), /--project/);
  assert.match(run(data, ['show', '--help']), /show --project <id>/);
  assert.deepEqual(readdirSync(data), []);
});

test('command·say·ask 도움말 예시는 그대로 실행하면 성공한다(검증을 통과하고 기록된다)', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-help-examples-'));
  writeFileSync(join(data, 'groups.json'), JSON.stringify({ version: 1, groups: [{ id: 'g1', name: 'g1', hubCwd: join(data, 'group_g1') }] }));
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ version: 1, projects: [{ id: 'p1', name: 'p1', slug: 'p1', folder: join(data, 'projects', 'p1'), repos: [], botSessionId: 'bot1' }] }));
  for (const name of ['command', 'say', 'ask'] as const) {
    for (const example of COMMAND_HELP[name].examples) {
      const out = run(data, splitExample(example));
      assert.match(out, /^ok /u, `${example} → ${out}`);
    }
  }
});

test('suggest 는 편집거리 2 이내의 가장 가까운 후보만 돌려준다', () => {
  assert.equal(suggest('gaol', COMMANDS), 'goal');
  assert.equal(suggest('xyzxyz', COMMANDS), null);
});

test('invocationFor 는 역슬래시를 / 로 바꾸고 경로를 따옴표로 감싼다', () => {
  assert.equal(invocationFor('C:\\a b\\cli.ts'), 'node "C:/a b/cli.ts"');
});

test('명령 도움말의 usage·예시는 실제 호출 경로로 시작한다', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-help-invocation-'));
  const out = run(data, ['goal', '--help']);
  // 테스트를 실행한 그 경로 — 상대 경로가 아니라 절대 경로여야 다른 워크트리에서 복사해도 된다.
  const invocation = invocationFor(CLI);
  assert.ok(invocation.startsWith('node "'), invocation);

  const lines = out.split('\n');
  const usageIndex = lines.indexOf('사용법:');
  const exampleIndex = lines.indexOf('예시:');
  assert.ok(usageIndex >= 0, out);
  assert.ok(exampleIndex > usageIndex, out);

  // 사용법·예시 구역의 "  node ..." 줄은 모두 이 테스트가 실행한 경로로 시작한다.
  const usageCalls = lines.slice(usageIndex + 1, exampleIndex);
  const exampleCalls = lines.slice(exampleIndex + 1);
  for (const line of [...usageCalls, ...exampleCalls]) {
    if (!line.startsWith('  node ')) continue;
    assert.ok(line.startsWith(`  ${invocation} goal`), `호출 경로가 다릅니다: ${line}`);
  }
  assert.ok(
    usageCalls.some((line) => line.startsWith(`  ${invocation} goal`)),
    `사용법 줄이 없습니다: ${out}`,
  );
  assert.ok(
    exampleCalls.some((line) => line.startsWith(`  ${invocation} goal`)),
    `예시 줄이 없습니다: ${out}`,
  );

  // 고정 상대 경로가 남아 있으면 다른 워크트리에서 그대로 복사한 예시가 실패한다.
  assert.ok(!out.includes('node packages/harness/src/cli.ts'), out);
  assert.deepEqual(readdirSync(data), []);
});
