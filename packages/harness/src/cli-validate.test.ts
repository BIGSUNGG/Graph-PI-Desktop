/**
 * CLI 입력 검증 테스트(AX-02). 규칙 1~12 와 AI-02(옵션 없는 ask 거부)를 실제 CLI 로 확인한다 — 임시 데이터 폴더만 쓰고,
 * 거부된 호출이 상태 파일을 한 줄도 늘리지 않는지 함께 센다.
 * 종료 코드 규칙: 입력·사용법 오류(필수 인자·숫자 형식·--check 누락 포함) = 2,
 * 상태 오류(대상 없음·허용되지 않는 전이) = 1. 입력 오류는 저장소를 열기 전에 끝나므로 데이터 폴더도 만들지 않는다.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { HarnessSnapshot } from '../../../src/shared/contract/index.ts';
import { stateFile } from './paths.ts';
import { createHarnessStore } from './store.ts';

const CLI = join(import.meta.dirname, 'cli.ts');

function data(): string {
  const dir = mkdtempSync(join(tmpdir(), 'harness-validate-'));
  writeFileSync(join(dir, 'groups.json'), JSON.stringify({ version: 1, groups: [{ id: 'g1', name: 'g1', hubCwd: join(dir, 'group_g1') }] }));
  return dir;
}

function run(dataDir: string, argv: readonly string[]): string {
  return execFileSync(process.execPath, [CLI, ...argv], {
    encoding: 'utf8',
    env: childEnv(dataDir),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** 자식 env — 테스트가 Pi 셸 안에서 돌아도 PI_SESSION_ID 가 새지 않게 지운다(기본 기록자는 cli). */
function childEnv(dataDir: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, GRAPH_PI_DATA_DIR: dataDir };
  delete env['PI_SESSION_ID'];
  return env;
}

/** 실패 종료는 execFileSync 가 던지므로 상태·stderr 를 꺼내 검사한다. */
function runFail(dataDir: string, argv: readonly string[]): { status: number | undefined; stderr: string } {
  try {
    run(dataDir, argv);
  } catch (error) {
    const failure = error as { status?: number; stderr?: string };
    return { status: failure.status, stderr: failure.stderr ?? '' };
  }
  assert.fail(`명령이 실패하지 않았습니다: ${argv.join(' ')}`);
}

/** 그룹 상태 파일의 줄 수 — 거부된 호출이 아무것도 쓰지 않았는지 센다. */
function stateLines(dataDir: string, groupId = 'g1'): number {
  const file = stateFile(join(dataDir, 'group_' + groupId));
  if (!existsSync(file)) return 0;
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '').length;
}

async function snapshot(dataDir: string, groupId = 'g1'): Promise<HarnessSnapshot> {
  return await createHarnessStore({ stateFile: stateFile(join(dataDir, 'group_' + groupId)) }).snapshot(groupId);
}

/** 이후 검증에 필요한 Goal 하나를 만든다(검증 대상이 아닌 준비 단계). */
function seedGoal(dataDir: string, id = 'goal_1'): void {
  run(dataDir, ['goal', '--group', 'g1', '--writer', 'hub', '--id', id, '--objective', '검증 대상', '--check', '테스트']);
}

test('규칙 1: 계약에 없는 값은 허용 값과 함께 exit 2 로 거부하고 상태를 쓰지 않는다', () => {
  const dir = data();

  // 값 유니언을 받는 플래그 11개를 모두 검사한다 — VALUE_RULES 와 계약이 어긋나면 여기서 드러난다.
  const cases: readonly (readonly [string, readonly [string, string], string])[] = [
    ['goal', ['--status', 'bogus'], 'active|auditing|complete|paused|aborted'],
    ['goal', ['--pause-reason', 'sleep'], 'user|agent|audit_error|question|loop_bounds|dependency|standby|blocked'],
    ['list', ['--state', 'in-progress'], 'queued|active'],
    ['loop', ['--status', 'bogus'], 'idle|running|waiting|paused|done|stopped'],
    ['loop', ['--direction', 'up'], 'min|max'],
    ['todo', ['--status', 'bogus'], 'todo|doing|done'],
    ['todo', ['--scope', 'bogus'], 'session|group'],
    ['audit', ['--verdict', 'bogus'], 'approved|rejected|impossible|error'],
    ['audit', ['--scope', 'goal'], 'session|parent|group'],
    ['audit', ['--gate', 'bogus'], 'passed|pending|none'],
    ['command', ['--action', 'delete-worktree'], 'remove-worktree|rename-worktree|remove-session|rename-session'],
  ];

  for (const [command, [flag, value], allowed] of cases) {
    const result = runFail(dir, [command, '--group', 'g1', flag, value]);
    assert.equal(result.status, 2, `${command} ${flag} ${value}`);
    assert.match(
      result.stderr,
      new RegExp(`${flag} 값 '${value}' 는 쓸 수 없습니다\\. 허용 값: ${allowed.replaceAll('|', '\\|')}`),
      `${command} ${flag} ${value}: ${result.stderr}`,
    );
    assert.match(result.stderr, new RegExp(`도움말: node ".*cli\\.ts" ${command} --help`));
  }

  assert.equal(stateLines(dir), 0);
});

test('규칙 2: audit·audit finish 는 --verdict/--gate 중 하나가 필요하고 함께 쓸 수 없다', async () => {
  const dir = data();
  seedGoal(dir);
  seedGoal(dir, 'goal_2');
  const before = stateLines(dir);

  const direct = runFail(dir, ['audit', '--group', 'g1', '--goal', 'goal_1', '--summary', '근거']);
  assert.equal(direct.status, 2);
  assert.match(direct.stderr, /audit 은 --verdict 또는 --gate 가 필요합니다/);
  assert.match(direct.stderr, /도움말: node ".*cli\.ts" audit --help/);
  assert.equal(stateLines(dir), before);

  const finish = runFail(dir, ['audit', 'finish', '--group', 'g1', '--goal', 'goal_1', '--summary', '근거']);
  assert.equal(finish.status, 2);
  assert.match(finish.stderr, /audit finish 는 --verdict 또는 --gate 가 필요합니다/);
  assert.equal(stateLines(dir), before);

  // 근거 없는 기본값을 막는 것이지 판정 자체를 막는 것이 아니다 — --gate 만으로도 기록된다.
  run(dir, ['audit', '--group', 'g1', '--writer', 'audit-agent', '--goal', 'goal_1', '--gate', 'passed', '--summary', '테스트 통과']);
  assert.equal((await snapshot(dir)).audits.length, 1);

  // 게이트로 표현할 수 없는 판정(impossible·error)은 --verdict 로 진행 중 감사를 끝낼 수 있다.
  // --cwd 는 git 저장소가 아닌 임시 폴더로 고정한다 — 저장소 트리가 바뀌면 drift 로 verdict 가 error 가 된다.
  run(dir, ['audit', 'start', '--group', 'g1', '--writer', 'audit-agent', '--goal', 'goal_2', '--cwd', dir]);
  const finished = run(dir, [
    'audit', 'finish', '--group', 'g1', '--writer', 'audit-agent', '--goal', 'goal_2',
    '--verdict', 'impossible', '--summary', '환경 문제로 검증 불가', '--cwd', dir,
  ]);
  assert.match(finished, /verdict=impossible/);
  const latest = (await snapshot(dir)).audits.at(-1);
  assert.equal(latest?.verdict, 'impossible');
  assert.equal(latest?.state, 'finished');

  // 어느 쪽이 판정인지 모호한 동시 지정은 거부한다(직접 기록·finish 모두, 무기록).
  const lines = stateLines(dir);
  const bothDirect = runFail(dir, ['audit', '--group', 'g1', '--goal', 'goal_1', '--verdict', 'approved', '--gate', 'passed', '--summary', '근거']);
  assert.equal(bothDirect.status, 2);
  assert.match(bothDirect.stderr, /--verdict 와 --gate 는 함께 쓸 수 없습니다/);
  assert.equal(stateLines(dir), lines);

  const bothFinish = runFail(dir, [
    'audit', 'finish', '--group', 'g1', '--goal', 'goal_2',
    '--verdict', 'approved', '--gate', 'passed', '--summary', '근거',
  ]);
  assert.equal(bothFinish.status, 2);
  assert.match(bothFinish.stderr, /--verdict 와 --gate 는 함께 쓸 수 없습니다/);
  assert.equal(stateLines(dir), lines);
});

test('규칙 3: 도움말 표에 없는 플래그는 오타 제안과 함께 거부한다', () => {
  const dir = data();

  const typo = runFail(dir, ['goal', '--group', 'g1', '--objective', 'o', '--check', 'c', '--objectve', 'o2']);
  assert.equal(typo.status, 2);
  assert.match(typo.stderr, /알 수 없는 플래그: --objectve/);
  assert.match(typo.stderr, /혹시 '--objective' 인가요\?/);
  assert.match(typo.stderr, /도움말: node ".*cli\.ts" goal --help/);
  assert.equal(stateLines(dir), 0);

  // 다른 명령에서만 쓰는 플래그도 그 명령에서는 모르는 플래그다(--state 는 list 전용).
  const wrongCommand = runFail(dir, ['todo', '--group', 'g1', '--text', 't', '--state', 'todo']);
  assert.equal(wrongCommand.status, 2);
  assert.match(wrongCommand.stderr, /알 수 없는 플래그: --state/);
  assert.equal(stateLines(dir), 0);
});

test('규칙 4: 따옴표 없이 넘긴 여러 단어는 앞 플래그를 알려 주며 거부한다', () => {
  const dir = data();

  const words = runFail(dir, ['goal', '--group', 'g1', '--objective', 'fix', 'the', 'bug', '--check', 'npm test']);
  assert.equal(words.status, 2);
  assert.match(
    words.stderr,
    /따옴표 없이 여러 단어를 넘긴 것 같습니다: --objective 값은 "fix the bug" 처럼 따옴표로 감싸세요/,
  );
  assert.match(words.stderr, /도움말: node ".*cli\.ts" goal --help/);
  assert.equal(stateLines(dir), 0);

  // 위치 인자도 명령·하위 명령 밖이면 조용히 무시하지 않는다.
  seedGoal(dir);
  const before = stateLines(dir);
  const stray = runFail(dir, ['goal', 'complete', '--group', 'g1', '--id', 'goal_1', 'extra']);
  assert.equal(stray.status, 2);
  assert.match(stray.stderr, /따옴표 없이 여러 단어를 넘긴 것 같습니다/);
  assert.equal(stateLines(dir), before);

  // 하위 명령 오타는 이름을 제안한다.
  const subTypo = runFail(dir, ['goal', 'complte', '--group', 'g1']);
  assert.equal(subTypo.status, 2);
  assert.match(subTypo.stderr, /알 수 없는 하위 명령: complte/);
  assert.match(subTypo.stderr, /혹시 'complete' 인가요\?/);
  assert.equal(stateLines(dir), before);
});

test('규칙 5: 플래그 값으로 쓰인 -h 는 도움말이 아니고, help -h 는 개요를 보여준다', () => {
  const dir = data();

  // `say --text -h` 는 본문이 -h 인 메시지다 — 도움말을 출력하지 않고 정상 기록한다.
  const said = run(dir, ['say', '--group', 'g1', '--writer', 's1', '--text', '-h']);
  assert.match(said, /^ok message /);
  assert.ok(!said.includes('사용법:'), said);

  for (const argv of [['help', '-h'], ['help', '--help'], ['-h'], ['--help']]) {
    const out = run(dir, argv);
    assert.match(out, /사용법:/, `${argv.join(' ')}: ${out}`);
    assert.match(out, /goal/, out);
  }
  // 도움말 경로는 상태를 쓰지 않는다 — say 가 남긴 한 줄뿐이다.
  assert.equal(stateLines(dir), 1);
});

test('규칙 6: goal --revision-bump 은 --check 없이 동작하고, 생성은 여전히 --check 를 요구한다', () => {
  const dir = data();
  seedGoal(dir);

  const bumped = run(dir, ['goal', '--group', 'g1', '--writer', 'hub', '--id', 'goal_1', '--revision-bump', '완료 조건 변경']);
  assert.match(bumped, /revision=2/);
  const before = stateLines(dir);

  // --check 요구는 argv 만으로 정해진다(같은 명령의 --revision-bump 는 요구하지 않는다) — 사용법 오류(2)다.
  const created = runFail(dir, ['goal', '--group', 'g1', '--objective', '조건 없음']);
  assert.equal(created.status, 2);
  assert.match(created.stderr, /완료 조건이 하나 이상 필요합니다/);
  assert.match(created.stderr, /도움말: node ".*cli\.ts" goal --help/);
  assert.equal(stateLines(dir), before);
});

test('규칙 7: audit skip 은 --by 가 없으면 작성자를 생략 주체로 남긴다', async () => {
  const dir = data();
  seedGoal(dir);

  run(dir, ['audit', 'skip', '--group', 'g1', '--writer', 'hub', '--goal', 'goal_1', '--reason', '하위 Goal 없음']);

  const audits = (await snapshot(dir)).audits;
  assert.equal(audits.length, 1);
  assert.equal(audits[0]?.skippedBy, 'hub');
  assert.notEqual(audits[0]?.skippedBy, 'skip');
});

test('규칙 8: 완료·중단된 Goal 은 중단으로 덮어쓰지 않는다(exit 1)', async () => {
  const dir = data();
  seedGoal(dir);
  // 승인 정산이 곧 완료다 — 예전처럼 `goal complete` 를 따로 부르지 않는다(§10.1).
  const finished = run(dir, ['audit', '--group', 'g1', '--writer', 'audit-agent', '--goal', 'goal_1', '--gate', 'passed', '--summary', '통과']);
  assert.match(finished, /status=complete/);
  const completeLines = stateLines(dir);

  const onComplete = runFail(dir, ['goal', 'abort', '--group', 'g1', '--writer', 'hub', '--id', 'goal_1', '--reason', '중단']);
  assert.equal(onComplete.status, 1);
  assert.match(onComplete.stderr, /완료된 Goal 은 중단할 수 없습니다/);
  assert.equal(stateLines(dir), completeLines);
  assert.equal((await snapshot(dir)).goals.find((goal) => goal.id === 'goal_1')?.status, 'complete');

  // 이미 중단된 Goal 도 같은 레코드를 다시 쓰지 않는다.
  seedGoal(dir, 'goal_2');
  run(dir, ['goal', 'abort', '--group', 'g1', '--writer', 'hub', '--id', 'goal_2', '--reason', '범위 변경']);
  const abortedLines = stateLines(dir);
  const twice = runFail(dir, ['goal', 'abort', '--group', 'g1', '--writer', 'hub', '--id', 'goal_2']);
  assert.equal(twice.status, 1);
  assert.match(twice.stderr, /이미 중단된 Goal 입니다/);
  assert.equal(stateLines(dir), abortedLines);
});

test('규칙 9: 진행 중 Audit 과 다른 --revision 은 무시하지 않고 exit 2 로 알린다', async () => {
  const dir = data();
  seedGoal(dir);
  // --cwd 는 git 저장소가 아닌 임시 폴더로 고정한다 — worktreeSnapshot 이 null 이라 drift 로 verdict 가 바뀌지 않는다.
  run(dir, ['audit', 'start', '--group', 'g1', '--writer', 'audit-agent', '--goal', 'goal_1', '--cwd', dir]);
  const before = stateLines(dir);

  const mismatch = runFail(dir, [
    'audit', 'finish', '--group', 'g1', '--writer', 'audit-agent', '--goal', 'goal_1',
    '--gate', 'passed', '--revision', '2', '--summary', '통과', '--cwd', dir,
  ]);
  assert.equal(mismatch.status, 2);
  assert.match(mismatch.stderr, /진행 중인 Audit 의 revision 은 1 입니다\. --revision 2 대신/);
  assert.match(mismatch.stderr, /도움말: node ".*cli\.ts" audit --help/);
  assert.equal(stateLines(dir), before);

  // 같은 revision 이면 정상 종료하고, 게이트가 모두 passed 이므로 verdict 는 approved 다.
  const finished = run(dir, [
    'audit', 'finish', '--group', 'g1', '--writer', 'audit-agent', '--goal', 'goal_1',
    '--gate', 'passed', '--revision', '1', '--summary', '통과', '--cwd', dir,
  ]);
  assert.match(finished, /state=finished/);
  assert.match(finished, /verdict=approved/);
  assert.equal((await snapshot(dir)).audits.at(-1)?.verdict, 'approved');
});

test('규칙 10: 필수 인자·숫자 형식 오류는 저장소를 열기 전에 exit 2 로 끝난다', () => {
  const dir = data();

  const cases: readonly (readonly [string, readonly string[]])[] = [
    ['--group 누락', ['show']],
    ['goal --objective 누락', ['goal', '--group', 'g1', '--check', 'c']],
    ['goal complete --id 누락', ['goal', 'complete', '--group', 'g1']],
    ['goal --revision-bump --id 누락', ['goal', '--group', 'g1', '--revision-bump', '사유']],
    ['list --title 누락', ['list', '--group', 'g1']],
    ['loop --measure 누락', ['loop', '--group', 'g1', '--goal', 'g1', '--target', 't']],
    ['loop measure --value 누락', ['loop', 'measure', '--group', 'g1', '--goal', 'g1']],
    ['todo --text 누락', ['todo', '--group', 'g1']],
    ['audit --goal 누락', ['audit', '--group', 'g1', '--verdict', 'approved']],
    ['audit skip --reason 누락', ['audit', 'skip', '--group', 'g1', '--goal', 'g1']],
    ['ask --question 누락', ['ask', '--group', 'g1']],
    ['say --text 누락', ['say', '--group', 'g1']],
    ['command --target 누락', ['command', '--group', 'g1', '--action', 'rename-session']],
    ['--order 숫자 아님', ['list', '--group', 'g1', '--title', 't', '--order', 'abc']],
    ['--revision 숫자 아님', ['audit', '--group', 'g1', '--goal', 'g1', '--verdict', 'approved', '--revision', 'abc']],
    ['--value 숫자 아님', ['loop', 'measure', '--group', 'g1', '--goal', 'g1', '--value', 'abc']],
    ['--sequence 숫자 아님', ['ask', '--group', 'g1', '--question', 'q', '--option', 'a', '--sequence', 'abc']],
  ];

  for (const [label, argv] of cases) {
    const result = runFail(dir, argv);
    assert.equal(result.status, 2, `${label}: ${result.stderr}`);
    assert.match(result.stderr, /도움말: node ".*cli\.ts" \S+ --help/, `${label}: ${result.stderr}`);
  }

  // 숫자 오류 문구는 build() 안의 num() 과 같다 — 어디서 걸러지든 세션이 보는 문장은 하나다.
  const notNumber = runFail(dir, ['audit', '--group', 'g1', '--goal', 'g1', '--verdict', 'approved', '--revision', 'abc']);
  assert.match(notNumber.stderr, /--revision 는 숫자여야 합니다/);

  // 검증이 저장소 생성보다 먼저다 — 데이터 폴더조차 만들어지지 않는다.
  assert.ok(!existsSync(join(dir, 'group_g1', '.graph-pi')), '입력 오류는 상태 파일을 만들지 않아야 합니다');
});

test('규칙 11: audit start·skip 은 --verdict/--gate 를 조용히 버리지 않고 exit 2 로 거부한다', () => {
  const dir = data();
  seedGoal(dir);
  const before = stateLines(dir);

  const cases: readonly (readonly [string, string, string])[] = [
    ['start', 'verdict', 'approved'],
    ['start', 'gate', 'passed'],
    ['skip', 'verdict', 'approved'],
    ['skip', 'gate', 'none'],
  ];

  for (const [sub, name, value] of cases) {
    const argv = ['audit', sub, '--group', 'g1', '--goal', 'goal_1', `--${name}`, value, '--reason', '사유'];
    const result = runFail(dir, argv);
    assert.equal(result.status, 2, `${sub} --${name}: ${result.stderr}`);
    assert.match(result.stderr, new RegExp(`audit ${sub} 에서는 --${name} 를 받지 않습니다`), result.stderr);
    assert.match(result.stderr, /도움말: node ".*cli\.ts" audit --help/);
  }

  assert.equal(stateLines(dir), before);
});

test('규칙 12: audit finish 의 --verdict rejected·error 는 그대로 기록된다(호출자가 쓰는 값)', async () => {
  const dir = data();

  for (const verdict of ['rejected', 'error'] as const) {
    const id = `goal_${verdict}`;
    seedGoal(dir, id);
    // --cwd 를 git 이 아닌 임시 폴더로 고정한다 — drift 로 verdict 가 error 로 덮이지 않게.
    run(dir, ['audit', 'start', '--group', 'g1', '--writer', 'audit-agent', '--goal', id, '--cwd', dir]);
    const out = run(dir, [
      'audit', 'finish', '--group', 'g1', '--writer', 'audit-agent', '--goal', id,
      '--verdict', verdict, '--summary', '근거', '--cwd', dir,
    ]);
    assert.match(out, new RegExp(`verdict=${verdict}`), out);
  }

  const verdicts = (await snapshot(dir)).audits.map((audit) => audit.verdict);
  assert.deepEqual(verdicts, ['rejected', 'error']);
});

test('규칙 13: 공백만 있는 필수 값은 누락(2)이고, 빈 숫자 값은 형식 오류(2)다', async () => {
  const dir = data();
  seedGoal(dir);
  // --cwd 는 git 이 아닌 임시 폴더로 고정한다 — drift 로 verdict 가 error 로 덮이지 않게.
  run(dir, ['audit', 'start', '--group', 'g1', '--writer', 'audit-agent', '--goal', 'goal_1', '--cwd', dir]);
  const running = stateLines(dir);

  // 진행 중 Audit 의 finish 는 증거 요약이 필요하다 — 공백만 준 호출도 누락과 같이 사용법 오류(2)다.
  // (state/audit.ts 까지 내려가면 저장된 상태가 바뀌어야 풀리는 오류(1)로 오분류된다.)
  const noSummary: readonly string[] = [
    'audit', 'finish', '--group', 'g1', '--writer', 'audit-agent', '--goal', 'goal_1',
    '--verdict', 'approved', '--cwd', dir,
  ];
  const blankSummary: readonly string[] = [
    'audit', 'finish', '--group', 'g1', '--writer', 'audit-agent', '--goal', 'goal_1',
    '--verdict', 'approved', '--summary', '   ', '--cwd', dir,
  ];
  for (const argv of [noSummary, blankSummary]) {
    const result = runFail(dir, argv);
    assert.equal(result.status, 2, `${argv.join(' ')}: ${result.stderr}`);
    assert.match(result.stderr, /--summary 값이 필요합니다/, result.stderr);
    assert.match(result.stderr, /도움말: node ".*cli\.ts" audit --help/, result.stderr);
  }
  assert.equal(stateLines(dir), running);
  assert.equal((await snapshot(dir)).audits.at(-1)?.state, 'running');

  // 필수 플래그 검사도 공백만 있는 값을 누락으로 본다(저장소를 열기 전이므로 데이터 폴더도 만들지 않는다).
  const blankGoalDir = data();
  const blankGoal = runFail(blankGoalDir, ['goal', '--group', 'g1', '--objective', '   ', '--check', 'c']);
  assert.equal(blankGoal.status, 2, blankGoal.stderr);
  assert.match(blankGoal.stderr, /--objective 값이 필요합니다/, blankGoal.stderr);
  assert.match(blankGoal.stderr, /도움말: node ".*cli\.ts" goal --help/, blankGoal.stderr);
  assert.ok(!existsSync(join(blankGoalDir, 'group_g1', '.graph-pi')), '공백 값 거부도 상태 파일을 만들지 않아야 합니다');

  // 진행 중 Audit 이 없으면 --summary 없이 판정만 기록하는 기존 경로(exit 0)다 — 근거는 null 로 남는다.
  const directDir = data();
  seedGoal(directDir, 'goal_direct');
  const direct = run(directDir, [
    'audit', 'finish', '--group', 'g1', '--writer', 'audit-agent', '--goal', 'goal_direct',
    '--verdict', 'approved', '--cwd', directDir,
  ]);
  assert.match(direct, /^ok audit \S+/m, direct);
  const recorded = (await snapshot(directDir)).audits.at(-1);
  assert.equal(recorded?.verdict, 'approved');
  assert.equal(recorded?.state, 'finished');
  assert.equal(recorded?.evidenceSummary, null);

  // 빈 값은 `Number('') === 0` 으로 0 이 되지 않는다 — 숫자 플래그의 형식 오류(2)다.
  const numberDir = data();
  const numbers: readonly (readonly [string, readonly string[]])[] = [
    ['--order ""', ['list', '--group', 'g1', '--title', 't', '--order', '']],
    ['--sequence "  "', ['ask', '--group', 'g1', '--question', 'q', '--option', 'a', '--sequence', '  ']],
    ['--revision ""', ['audit', '--group', 'g1', '--goal', 'g1', '--verdict', 'approved', '--revision', '']],
  ];
  for (const [label, argv] of numbers) {
    const result = runFail(numberDir, argv);
    assert.equal(result.status, 2, `${label}: ${result.stderr}`);
    assert.match(result.stderr, /는 숫자여야 합니다/, `${label}: ${result.stderr}`);
    assert.match(result.stderr, /도움말: node ".*cli\.ts" \S+ --help/, `${label}: ${result.stderr}`);
  }
  assert.ok(!existsSync(join(numberDir, 'group_g1', '.graph-pi')), '빈 숫자 거부도 상태 파일을 만들지 않아야 합니다');
});

test('AI-02: ask 는 선택지(--option)가 하나도 없으면 exit 2 로 거부하고 아무것도 기록하지 않는다', async () => {
  const dir = data();

  // 그룹·프로젝트 범위가 같은 길(buildShared)이다 — 둘 다 막힌다. 공백만 있는 값은 없는 것으로 본다.
  const scopes: readonly (readonly [string, readonly string[]])[] = [
    ['--group', ['--group', 'g1']],
    ['--project', ['--project', 'p1']],
  ];
  const optionless: readonly (readonly [string, readonly string[]])[] = [
    ['--option 없음', []],
    ['--option 값 없음', ['--option']],
    ['--option ""', ['--option', '']],
    ['--option "  "', ['--option', '  ']],
    ['--option "" --option "  "', ['--option', '', '--option', '  ']],
  ];
  for (const [scopeLabel, scope] of scopes) {
    for (const [label, options] of optionless) {
      const result = runFail(dir, ['ask', ...scope, '--question', 'q', ...options]);
      assert.equal(result.status, 2, `${scopeLabel} ${label}: ${result.stderr}`);
      assert.match(result.stderr, /--option 값이 필요합니다/, `${scopeLabel} ${label}: ${result.stderr}`);
      assert.match(result.stderr, /답할 수 없/, `${scopeLabel} ${label}: ${result.stderr}`);
      assert.match(result.stderr, /도움말: node ".*cli\.ts" ask --help/, `${scopeLabel} ${label}: ${result.stderr}`);
    }
  }
  // 검증이 저장소 생성보다 먼저다 — 상태 파일은커녕 데이터 폴더도 만들어지지 않는다.
  assert.ok(!existsSync(join(dir, 'group_g1', '.graph-pi')), '그룹 상태 폴더가 만들어졌습니다');

  // 공백 라벨은 선택지가 아니다 — 비어 있지 않은 값만 버튼이 된다(빈 버튼을 만들지 않는다).
  const mixed = run(dir, ['ask', '--group', 'g1', '--writer', 's1', '--question', 'q', '--option', 'a', '--option', '  ']);
  assert.match(mixed, /^ok question /, mixed);
  const recorded = (await snapshot(dir)).questions.at(-1);
  assert.deepEqual(recorded?.questions[0]?.options, [{ label: 'a', description: '' }]);
});
