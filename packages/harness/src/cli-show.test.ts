/**
 * `show` 필터(`--type`·`--status`·`--id`) CLI 테스트 — 실제 CLI 를 임시 데이터 폴더에서 돌린다.
 * 실행: `node --test packages/harness/src/cli-show.test.ts`
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { HarnessRecord, HarnessSnapshot, QuestionRecord } from '../../../src/shared/contract/harness.ts';
import { COMMAND_HELP } from './cli-help.ts';
import { stateFile } from './paths.ts';

const CLI = join(import.meta.dirname, 'cli.ts');

type Run = { status: number; stdout: string; stderr: string };

/** 자식 env — 테스트가 Pi 셸 안에서 돌아도 PI_SESSION_ID 가 새지 않게 지운다. 성공해도 stderr 를 돌려준다(경고 확인용). */
function run(data: string, argv: string[]): Run {
  const env: Record<string, string | undefined> = { ...process.env, GRAPH_PI_DATA_DIR: data };
  delete env['PI_SESSION_ID'];
  const result = spawnSync(process.execPath, [CLI, ...argv], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

function ok(data: string, argv: string[]): void {
  const result = run(data, argv);
  assert.equal(result.status, 0, `${argv.join(' ')}\n${result.stderr}`);
}

function tempData(label: string): string {
  return mkdtempSync(join(tmpdir(), `harness-show-${label}-`));
}

/** 그룹 g1 에 모든 종류의 레코드를 만든다. 질문 3개(pending 2·answered 1)·Goal 2개(active·paused). */
function groupFixture(label: string): string {
  const data = tempData(label);
  writeFileSync(join(data, 'groups.json'), JSON.stringify({ version: 1, groups: [{ id: 'g1', name: 'g1', hubCwd: join(data, 'group_g1') }] }));
  const w = ['--group', 'g1', '--writer', 'hub'];
  ok(data, ['goal', ...w, '--id', 'goal_1', '--objective', '목표', '--check', '확인']);
  ok(data, ['goal', ...w, '--id', 'goal_2', '--objective', '둘째', '--check', '확인', '--status', 'paused']);
  ok(data, ['list', ...w, '--id', 'item_1', '--title', '항목']);
  ok(data, ['loop', ...w, '--id', 'loop_1', '--goal', 'goal_1', '--target', 't', '--measure', 'm']);
  ok(data, ['audit', ...w, '--id', 'audit_1', '--goal', 'goal_1', '--verdict', 'rejected', '--summary', '요약']);
  ok(data, ['todo', ...w, '--id', 'todo_1', '--text', '할 일']);
  ok(data, ['say', ...w, '--id', 'msg_1', '--text', '안녕']);
  ok(data, ['ask', ...w, '--id', 'q_1', '--question', '질문1', '--option', 'a', '--option', 'b']);
  ok(data, ['ask', ...w, '--id', 'q_2', '--question', '질문2', '--option', 'a', '--option', 'b']);
  ok(data, ['ask', ...w, '--id', 'q_3', '--question', '질문3', '--option', 'a', '--option', 'b']);
  ok(data, ['command', ...w, '--id', 'cmd_1', '--action', 'rename-worktree', '--target', 'wt1', '--value', '이름']);
  // CLI 에는 답변 명령이 없다 — 앱이 하듯 같은 id 로 answered 레코드를 append 한다.
  const file = stateFile(join(data, 'group_g1'));
  const q3 = readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as HarnessRecord)
    .find((record): record is QuestionRecord => record.type === 'question' && record.id === 'q_3');
  assert.ok(q3);
  const answered: QuestionRecord = { ...q3, seq: 100, status: 'answered', answer: { 질문3: ['a'] }, answeredAt: '2026-12-07T00:00:00.000Z' };
  appendFileSync(file, `${JSON.stringify(answered)}\n`);
  return data;
}

/** 프로젝트 p1(그룹 g1)·p2 정의와 p1 프로젝트 범위 레코드(질문 2·메시지 1·명령 1). */
function projectFixture(label: string): string {
  const data = groupFixture(label);
  writeFileSync(
    join(data, 'projects.json'),
    JSON.stringify({
      version: 1,
      projects: [
        { id: 'p1', name: 'Nimbus 웹', slug: 'nimbus-web', folder: join(data, 'projects', 'nimbus'), repos: [], botSessionId: 'bot1' },
        { id: 'p2', name: '다른 프로젝트', slug: 'other', folder: join(data, 'projects', 'other'), repos: [], botSessionId: null },
      ],
    }),
  );
  writeFileSync(
    join(data, 'groups.json'),
    JSON.stringify({
      version: 1,
      groups: [{ id: 'g1', name: '고객 온보딩', preset: 'feature', projectId: 'p1', hubCwd: join(data, 'projects', 'nimbus', 'group_g1'), worktreePaths: {} }],
    }),
  );
  const w = ['--project', 'p1', '--writer', 'bot1'];
  ok(data, ['say', ...w, '--id', 'pmsg_1', '--to', 'Bot', '--text', '프로젝트 메시지']);
  ok(data, ['ask', ...w, '--id', 'pq_1', '--question', '프로젝트 질문1', '--option', 'a', '--option', 'b']);
  ok(data, ['ask', ...w, '--id', 'pq_2', '--question', '프로젝트 질문2', '--option', 'a', '--option', 'b']);
  ok(data, ['command', ...w, '--id', 'pcmd_1', '--action', 'create-group', '--value', '로그인', '--folder', 'login', '--preset', 'feature', '--prompt', '시작']);
  return data;
}

function records(result: Run): { type: string; id: string; status?: string }[] {
  assert.equal(result.status, 0, result.stderr);
  const parsed: unknown = JSON.parse(result.stdout);
  assert.ok(Array.isArray(parsed), '필터를 쓰면 출력은 레코드 배열이다');
  return parsed as { type: string; id: string; status?: string }[];
}

function ids(result: Run): string[] {
  return records(result).map((record) => record.id);
}

test('--type question --status pending: 대기 중인 질문 레코드만 배열로 낸다', () => {
  const data = groupFixture('pending');
  const shown = run(data, ['show', '--group', 'g1', '--type', 'question', '--status', 'pending']);
  assert.deepEqual(ids(shown), ['q_1', 'q_2']);
  assert.equal(shown.stdout, `${JSON.stringify(JSON.parse(shown.stdout), null, 2)}\n`, '형식은 들여쓰기 2칸 JSON + 개행');
  assert.deepEqual(records(shown).map((r) => r.type), ['question', 'question']);
});

test('--type question --status answered: 답이 온 질문만 낸다(answer 포함)', () => {
  const data = groupFixture('answered');
  const shown = records(run(data, ['show', '--group', 'g1', '--type', 'question', '--status', 'answered']));
  assert.deepEqual(shown.map((r) => r.id), ['q_3']);
  assert.deepEqual((shown[0] as unknown as QuestionRecord).answer, { 질문3: ['a'] });
});

test('--type 만: 그 종류의 레코드를 모두 낸다(같은 id 는 최신 레코드 하나)', () => {
  const data = groupFixture('type-only');
  assert.deepEqual(ids(run(data, ['show', '--group', 'g1', '--type', 'question'])), ['q_1', 'q_2', 'q_3']);
  assert.deepEqual(ids(run(data, ['show', '--group', 'g1', '--type', 'goal'])), ['goal_2', 'goal_1']);
  for (const [type, id] of [
    ['list_item', 'item_1'],
    ['loop', 'loop_1'],
    ['audit', 'audit_1'],
    ['todo', 'todo_1'],
    ['message', 'msg_1'],
    ['command', 'cmd_1'],
  ] as const) {
    assert.deepEqual(ids(run(data, ['show', '--group', 'g1', '--type', type])), [id], type);
  }
});

test('--status 만: 모든 종류에서 그 상태 값을 가진 레코드를 낸다(status 없는 레코드는 빠진다)', () => {
  const data = groupFixture('status-only');
  assert.deepEqual(ids(run(data, ['show', '--group', 'g1', '--status', 'pending'])).sort(), ['cmd_1', 'msg_1', 'q_1', 'q_2']);
  assert.deepEqual(ids(run(data, ['show', '--group', 'g1', '--status', 'paused'])), ['goal_2']);
  // 'queued' 는 list_item 의 state 라 status 필터에 걸리지 않는다.
  assert.deepEqual(records(run(data, ['show', '--group', 'g1', '--status', 'todo'])).map((r) => r.id), ['todo_1']);
});

test('--id 만: 어느 종류든 id 가 같은 레코드를 낸다', () => {
  const data = groupFixture('id-only');
  const shown = records(run(data, ['show', '--group', 'g1', '--id', 'goal_1']));
  assert.deepEqual(shown.map((r) => [r.type, r.id]), [['goal', 'goal_1']]);
  assert.deepEqual(ids(run(data, ['show', '--group', 'g1', '--id', 'cmd_1'])), ['cmd_1']);
});

test('세 필터는 AND 로 합쳐진다', () => {
  const data = groupFixture('and');
  assert.deepEqual(ids(run(data, ['show', '--group', 'g1', '--type', 'goal', '--status', 'paused'])), ['goal_2']);
  assert.deepEqual(ids(run(data, ['show', '--group', 'g1', '--type', 'question', '--status', 'pending', '--id', 'q_2'])), ['q_2']);
  assert.deepEqual(ids(run(data, ['show', '--group', 'g1', '--type', 'goal', '--id', 'goal_1'])), ['goal_1']);
  // 하나라도 맞지 않으면 빈 배열
  assert.deepEqual(ids(run(data, ['show', '--group', 'g1', '--type', 'question', '--status', 'pending', '--id', 'q_3'])), []);
  assert.deepEqual(ids(run(data, ['show', '--group', 'g1', '--type', 'todo', '--id', 'goal_1'])), []);
});

test('맞는 레코드가 없으면 빈 배열과 exit 0 이다', () => {
  const data = groupFixture('empty');
  const none = run(data, ['show', '--group', 'g1', '--type', 'question', '--status', 'canceled']);
  assert.equal(none.status, 0, none.stderr);
  assert.equal(none.stdout, '[]\n');
  assert.equal(run(data, ['show', '--group', 'g1', '--id', 'nope']).stdout, '[]\n');
  // 그룹 정의에 없는 id 는 상태 오류다(부모 결정).
  const missing = run(data, ['show', '--group', 'nobody', '--type', 'question']);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /그룹을 찾을 수 없습니다: nobody/u);
});

test('필터가 없으면 지금처럼 스냅샷 객체 전체를 낸다', () => {
  const data = groupFixture('unfiltered');
  const shown = run(data, ['show', '--group', 'g1']);
  assert.equal(shown.status, 0, shown.stderr);
  assert.equal(shown.stdout, `${JSON.stringify(JSON.parse(shown.stdout), null, 2)}\n`);
  const snapshot = JSON.parse(shown.stdout) as HarnessSnapshot;
  assert.equal(Array.isArray(snapshot), false);
  assert.equal(snapshot.availability, 'ok');
  assert.equal(snapshot.groupId, 'g1');
  assert.deepEqual(snapshot.questions.map((q) => q.id), ['q_1', 'q_2', 'q_3']);
  assert.deepEqual(snapshot.goals.map((g) => g.id), ['goal_2', 'goal_1']);
  assert.equal(snapshot.commands.length, 1);
});

test('프로젝트 범위: 프로젝트 저장소의 레코드만 거르고 project·groups 는 내지 않는다', () => {
  const data = projectFixture('project');
  assert.deepEqual(ids(run(data, ['show', '--project', 'p1', '--type', 'question'])), ['pq_1', 'pq_2']);
  assert.deepEqual(ids(run(data, ['show', '--project', 'p1', '--type', 'command', '--status', 'pending'])), ['pcmd_1']);
  assert.deepEqual(ids(run(data, ['show', '--project', 'p1', '--status', 'pending'])).sort(), ['pcmd_1', 'pmsg_1', 'pq_1', 'pq_2']);
  assert.deepEqual(ids(run(data, ['show', '--project', 'p1', '--id', 'q_1'])), [], '그룹 g1 의 레코드는 프로젝트 저장소에 없다');
  const shown = run(data, ['show', '--project', 'p1', '--type', 'question']);
  assert.equal(shown.stdout.includes('"botSessionId"'), false, 'project 정의는 필터 출력에 없다');
  assert.equal(shown.stdout.includes('"worktrees"'), false, 'groups 는 필터 출력에 없다');
});

test('프로젝트 범위: 필터가 없으면 project·groups·snapshot 전체를 낸다', () => {
  const data = projectFixture('project-unfiltered');
  const shown = run(data, ['show', '--project', 'p1']);
  assert.equal(shown.status, 0, shown.stderr);
  const view = JSON.parse(shown.stdout) as { project: { id: string }; groups: { id: string }[]; snapshot: HarnessSnapshot };
  assert.equal(view.project.id, 'p1');
  assert.deepEqual(view.groups.map((g) => g.id), ['g1']);
  assert.deepEqual(view.snapshot.questions.map((q) => q.id), ['pq_1', 'pq_2']);
});

test('프로젝트 범위: 프로젝트 정의가 없으면 필터가 있어도 상태 오류(exit 1)다', () => {
  const data = projectFixture('project-missing');
  const unknown = run(data, ['show', '--project', 'p9', '--type', 'question']);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /프로젝트를 찾을 수 없습니다: p9/u);
  assert.equal(unknown.stdout, '');
  const noDefs = run(tempData('project-nodefs'), ['show', '--project', 'p1', '--id', 'x']);
  assert.equal(noDefs.status, 1);
  assert.match(noDefs.stderr, /프로젝트 정의를 읽을 수 없습니다/u);
});

test('사용법 오류: 모르는 --type 은 허용 값을 알리고 exit 2, 아무것도 쓰지 않는다', () => {
  const data = tempData('bad-type');
  const bad = run(data, ['show', '--group', 'g1', '--type', 'bogus']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--type 값 'bogus' 는 쓸 수 없습니다/u);
  assert.match(bad.stderr, /goal\|list_item\|route\|loop\|audit\|todo\|question\|message\|command/u);
  assert.equal(bad.stdout, '');
  assert.deepEqual(readdirSync(data), []);
});

test('사용법 오류: --status 는 --type 이 있으면 그 종류의 상태 값만 허용한다', () => {
  const data = tempData('bad-status');
  const wrong = run(data, ['show', '--group', 'g1', '--type', 'question', '--status', 'done']);
  assert.equal(wrong.status, 2);
  assert.match(wrong.stderr, /--status 값 'done' 는 question 에서 쓸 수 없습니다/u);
  assert.match(wrong.stderr, /pending\|answered\|canceled/u);
  // 다른 종류의 상태 값(todo 의 done)도 이 종류에는 쓸 수 없다.
  assert.equal(run(data, ['show', '--group', 'g1', '--type', 'todo', '--status', 'pending']).status, 2);
  assert.deepEqual(readdirSync(data), []);
});

test('사용법 오류: --type 없는 --status 는 모든 종류의 상태 값 합집합만 허용한다', () => {
  const data = tempData('bad-status-union');
  const bad = run(data, ['show', '--group', 'g1', '--status', 'bogus']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--status 값 'bogus' 는 쓸 수 없습니다/u);
  for (const value of ['active', 'pending', 'answered', 'done', 'idle', 'delivered']) {
    assert.match(bad.stderr, new RegExp(value, 'u'), `허용 값에 ${value} 가 있어야 한다`);
  }
  assert.deepEqual(readdirSync(data), []);
});

test('사용법 오류: 상태 값이 없는 종류(list_item·audit)에 --status 를 주면 거부한다', () => {
  const data = tempData('no-status-kind');
  for (const type of ['list_item', 'audit']) {
    const bad = run(data, ['show', '--group', 'g1', '--type', type, '--status', 'queued']);
    assert.equal(bad.status, 2, type);
    assert.match(bad.stderr, new RegExp(`${type} 는 status 가 없습니다`, 'u'));
  }
  assert.deepEqual(readdirSync(data), []);
});

test('사용법 오류: 값이 없거나 비어 있는 필터 플래그는 exit 2 다', () => {
  const data = tempData('blank');
  for (const flag of ['type', 'status', 'id']) {
    for (const argv of [[`--${flag}`], [`--${flag}`, ''], [`--${flag}`, '  ']]) {
      const bad = run(data, ['show', '--group', 'g1', ...argv]);
      assert.equal(bad.status, 2, argv.join(' '));
      assert.match(bad.stderr, new RegExp(`--${flag} 값이 필요합니다`, 'u'));
    }
  }
  assert.equal(run(data, ['show', '--project', 'p1', '--type']).status, 2);
  assert.deepEqual(readdirSync(data), []);
});

const groupStatePath = (data: string): string => stateFile(join(data, 'group_g1'));
const projectStatePath = (data: string): string => stateFile(join(data, 'projects', 'nimbus', 'root'));

test('스키마 버전이 다른 상태 파일: 필터 출력은 상태 오류(exit 1)로 알리고, 필터 없는 출력은 그대로다', () => {
  const data = groupFixture('mismatch');
  const stale = JSON.stringify({ type: 'message', id: 'msg_future', groupId: 'g1', seq: 200, at: 'x', schemaVersion: 2, writer: 'w' });
  appendFileSync(groupStatePath(data), `${stale}\n`);
  const filtered = run(data, ['show', '--group', 'g1', '--type', 'question']);
  assert.equal(filtered.status, 1);
  assert.match(filtered.stderr, /스키마 버전 2/u);
  assert.equal(filtered.stdout, '', '낡은 형식의 레코드를 배열로 내지 않는다');
  const unfiltered = run(data, ['show', '--group', 'g1']);
  assert.equal(unfiltered.status, 0, unfiltered.stderr);
  assert.equal((JSON.parse(unfiltered.stdout) as HarnessSnapshot).availability, 'version-mismatch');
});

test('프로젝트 상태 파일의 스키마 버전이 다르면 프로젝트 범위 필터도 상태 오류(exit 1)다', () => {
  const data = projectFixture('mismatch-project');
  const stale = JSON.stringify({ type: 'message', id: 'pmsg_future', projectId: 'p1', seq: 200, at: 'x', schemaVersion: 2, writer: 'w' });
  appendFileSync(projectStatePath(data), `${stale}\n`);
  const filtered = run(data, ['show', '--project', 'p1', '--type', 'question']);
  assert.equal(filtered.status, 1);
  assert.match(filtered.stderr, /스키마 버전 2/u);
});

test('읽지 못한 줄이 있으면 필터 출력도 stderr 에 경고를 쓰고 stdout 배열과 exit 0 은 그대로다', () => {
  const data = groupFixture('warn');
  appendFileSync(groupStatePath(data), '{"broken json\n');
  const unfiltered = run(data, ['show', '--group', 'g1']);
  const warnings = (JSON.parse(unfiltered.stdout) as HarnessSnapshot).warnings;
  assert.ok(warnings.length > 0, '손상 줄이 있으면 필터 없는 출력에 warnings 가 있다');
  const filtered = run(data, ['show', '--group', 'g1', '--type', 'question', '--status', 'pending']);
  assert.equal(filtered.status, 0, filtered.stderr);
  assert.deepEqual(ids(filtered), ['q_1', 'q_2']);
  assert.deepEqual(filtered.stderr.trimEnd().split('\n'), warnings.map((warning) => `경고: ${warning}`));
});

test('프로젝트 범위 필터도 읽지 못한 줄이 있으면 stderr 에 경고를 쓴다', () => {
  const data = projectFixture('warn-project');
  appendFileSync(projectStatePath(data), '{"broken json\n');
  const filtered = run(data, ['show', '--project', 'p1', '--type', 'question']);
  assert.equal(filtered.status, 0, filtered.stderr);
  assert.deepEqual(ids(filtered), ['pq_1', 'pq_2']);
  assert.match(filtered.stderr, /^경고: .+/mu);
});

test('경고가 없으면 필터 출력의 stderr 는 비어 있다', () => {
  const data = groupFixture('no-warn');
  assert.equal(run(data, ['show', '--group', 'g1', '--type', 'question']).stderr, '');
});

test('help show: 세 필터 플래그와 예시를 설명한다', () => {
  const data = tempData('help');
  const help = run(data, ['help', 'show']);
  assert.equal(help.status, 0, help.stderr);
  for (const flag of ['--type', '--status', '--id']) assert.ok(help.stdout.includes(flag), `help show 에 ${flag} 가 없다`);
  assert.ok(help.stdout.includes('show --group g1 --type question --status pending'));
  assert.match(help.stdout, /show --project <id>/u);
  assert.deepEqual(readdirSync(data), []);
});

test('help show 는 검증이 허용하는 --type·--status 값을 빠짐없이 담는다(도움말과 검증이 갈라지지 않는다)', () => {
  const data = tempData('help-values');
  const help = run(data, ['help', 'show']).stdout;
  for (const bad of [['--type', 'bogus'], ['--status', 'bogus']]) {
    const allowed = /허용 값: (\S+)/u.exec(run(data, ['show', '--group', 'g1', ...bad]).stderr)?.[1];
    assert.ok(allowed, `${bad[0]} 오류에 허용 값이 있어야 한다`);
    for (const value of allowed.split('|')) assert.ok(help.includes(value), `help show 에 ${bad[0]} 값 ${value} 가 없다`);
  }
});

test('help show 의 종류별 상태 값은 --type <종류> --status 오류가 알리는 허용 값과 한 줄도 어긋나지 않는다', () => {
  const data = tempData('help-kinds');
  const help = run(data, ['help', 'show']).stdout;
  const withStatus = ['goal', 'loop', 'todo', 'question', 'message', 'command'];
  for (const type of withStatus) {
    const allowed = /허용 값: (\S+)/u.exec(run(data, ['show', '--group', 'g1', '--type', type, '--status', 'bogus']).stderr)?.[1];
    assert.ok(allowed, `${type} 의 --status 오류에 허용 값이 있어야 한다`);
    assert.ok(help.includes(`${type}: ${allowed.split('|').join(' | ')}`), `help show 의 ${type} 상태 값이 검증과 다르다: ${allowed}`);
  }
  // 도움말이 값을 나열하는 종류는 위 여섯 가지뿐이다(list_item·audit 는 status 가 없다).
  const listed = [...help.matchAll(/(\w+): [a-z]+ \| /gu)].map((match) => match[1]);
  assert.deepEqual(listed, withStatus);
});

test('list_item·audit 레코드는 status 필드가 없다(--status 가 걸리지 않는 종류와 같다)', () => {
  const data = groupFixture('no-status-field');
  for (const type of ['list_item', 'audit']) {
    const shown = records(run(data, ['show', '--group', 'g1', '--type', type]));
    assert.ok(shown.length > 0, type);
    for (const record of shown) assert.ok(!('status' in record), `${type} 레코드에 status 가 있다`);
  }
});

test('help show 의 모든 예시가 실제로 통과한다', () => {
  const data = projectFixture('help-examples');
  for (const example of COMMAND_HELP.show.examples) {
    const argv = example.split(' ').filter((token) => token !== '');
    const shown = run(data, argv);
    assert.equal(shown.status, 0, `${example}\n${shown.stderr}`);
  }
});
