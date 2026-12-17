/**
 * 프로젝트 범위(`--project`, ADR-0013) CLI 테스트: 범위 플래그 규칙, 프로젝트 상태 파일, create-group·create-session 검증, `show --project`.
 * 실행: `node --test packages/harness/src/cli-project.test.ts`
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { rootDir as appRootDir, stateFile as appStateFile } from '../../../src/main/paths.ts';
import type { AgentCommandRecord } from '../../../src/shared/contract/harness.ts';
import { rootDir, stateFile } from './paths.ts';

const CLI = join(import.meta.dirname, 'cli.ts');

/** 자식 env — 테스트가 Pi 셸 안에서 돌아도 PI_SESSION_ID 가 새지 않게 지운다. */
function childEnv(data: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, GRAPH_PI_DATA_DIR: data };
  delete env['PI_SESSION_ID'];
  return env;
}

type Run = { status: number; stdout: string; stderr: string };

function run(data: string, argv: string[]): Run {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...argv], {
      encoding: 'utf8',
      env: childEnv(data),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { status: failure.status ?? -1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' };
  }
}

function tempData(label: string): string {
  return mkdtempSync(join(tmpdir(), `harness-project-${label}-`));
}

function seedProjects(data: string, folder = join(data, 'projects', 'p1')): void {
  writeFileSync(join(data, 'projects.json'), JSON.stringify({
    version: 1,
    projects: [{ id: 'p1', name: 'Nimbus 웹', slug: 'nimbus-web', folder, repos: [], botSessionId: 'bot1' }],
  }));
}

function seedGroup(data: string, hubCwd = join(data, 'projects', 'p1', 'group_g1')): void {
  writeFileSync(join(data, 'groups.json'), JSON.stringify({
    version: 1,
    groups: [{ id: 'g1', name: '고객 온보딩', preset: 'feature', projectId: 'p1', hubCwd, worktreePaths: {} }],
  }));
}

function groupStatePath(data: string): string {
  return stateFile(join(data, 'projects', 'p1', 'group_g1'));
}

function readLines(file: string): Record<string, unknown>[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

test('프로젝트 상태 파일 경로는 앱(src/main/paths.ts)과 같은 규칙이다', () => {
  const data = tempData('paths');
  const before = process.env['GRAPH_PI_DATA_DIR'];
  process.env['GRAPH_PI_DATA_DIR'] = data;
  try {
    const folder = join(data, 'projects', 'p1');
    assert.equal(stateFile(rootDir(folder)), appStateFile(appRootDir(folder)));
    assert.equal(stateFile(rootDir(folder)), join(folder, 'root', '.graph-pi', 'state.jsonl'));
  } finally {
    if (before === undefined) delete process.env['GRAPH_PI_DATA_DIR'];
    else process.env['GRAPH_PI_DATA_DIR'] = before;
  }
});

test('say·ask·command(create-group) 는 프로젝트 root/.graph-pi/state.jsonl 에 projectId 만 담아 순서대로 쓴다', () => {
  const data = tempData('write');
  seedProjects(data);
  const said = run(data, ['say', '--project', 'p1', '--writer', 'bot1', '--to', '로그인/허브', '--text', '시작하세요']);
  assert.equal(said.status, 0, said.stderr);
  assert.match(said.stdout, /^ok message \S+ seq=1\n$/u);
  const asked = run(data, ['ask', '--project', 'p1', '--writer', 'bot1', '--question', '이름은?', '--option', 'a', '--option', 'b']);
  assert.equal(asked.status, 0, asked.stderr);
  const created = run(data, [
    'command', '--project', 'p1', '--writer', 'bot1', '--action', 'create-group',
    '--value', '로그인', '--folder', 'login', '--preset', 'feature', '--prompt', '로그인 화면을 만든다',
  ]);
  assert.equal(created.status, 0, created.stderr);
  assert.match(created.stdout, /^ok command \S+ seq=3\n$/u);

  const lines = readLines(stateFile(rootDir(join(data, 'projects', 'p1'))));
  assert.deepEqual(lines.map((line) => line['seq']), [1, 2, 3]);
  for (const line of lines) {
    assert.equal(line['projectId'], 'p1');
    assert.equal('groupId' in line, false, `groupId 가 남았습니다: ${JSON.stringify(line)}`);
  }
  assert.equal(lines[0]?.['toSessionId'], '로그인/허브');
  assert.equal(lines[0]?.['fromSessionId'], 'bot1');
  const command = lines[2] as unknown as AgentCommandRecord;
  assert.equal(command.action, 'create-group');
  assert.equal(command.target, '');
  assert.equal(command.value, '로그인');
  assert.deepEqual(command.args, { folder: 'login', preset: 'feature', prompt: '로그인 화면을 만든다' });
  assert.equal(command.status, 'pending');
  // 그룹 범위 폴더는 만들지 않는다.
  assert.equal(existsSync(join(data, 'projects', 'p1', 'group_g1')), false);
});

test('--group 과 --project 는 정확히 하나만: 둘 다·둘 다 없음·빈 값은 exit 2 이고 아무것도 쓰지 않는다', () => {
  const data = tempData('scope');
  const both = run(data, ['say', '--group', 'g1', '--project', 'p1', '--text', 'x']);
  assert.equal(both.status, 2);
  assert.match(both.stderr, /--group 과 --project 는 함께 쓸 수 없습니다/u);
  const none = run(data, ['say', '--text', 'x']);
  assert.equal(none.status, 2);
  assert.match(none.stderr, /--group 또는 --project 값이 필요합니다/u);
  const blank = run(data, ['say', '--project', '  ', '--text', 'x']);
  assert.equal(blank.status, 2);
  assert.match(blank.stderr, /--project 값이 필요합니다/u);
  assert.deepEqual(readdirSync(data), []);
});

test('--project 범위에서는 command·say·ask·show 만 쓴다', () => {
  const data = tempData('commands');
  for (const argv of [
    ['goal', '--project', 'p1', '--objective', 'x', '--check', 'y'],
    ['list', '--project', 'p1', '--title', 'x'],
    ['todo', '--project', 'p1', '--text', 'x'],
    ['archive', '--project', 'p1'],
  ]) {
    const failed = run(data, argv);
    assert.equal(failed.status, 2, argv.join(' '));
    assert.match(failed.stderr, /--project 범위에서는 \S+ 명령을 쓸 수 없습니다/u);
  }
  assert.deepEqual(readdirSync(data), []);
});

test('create-group 은 --value·--preset·--prompt 가 필요하고 프리셋 값을 검증하며 --project 범위만 쓴다', () => {
  const data = tempData('create-group');
  const base = ['command', '--project', 'p1', '--action', 'create-group'];
  const full = ['--value', '로그인', '--folder', 'login', '--preset', 'feature', '--prompt', '만든다'];
  const cases: { argv: string[]; pattern: RegExp }[] = [
    { argv: [...base, '--preset', 'feature', '--prompt', '만든다'], pattern: /--value 값이 필요합니다/u },
    { argv: [...base, '--value', '로그인', '--preset', 'feature', '--prompt', '만든다'], pattern: /--folder 값이 필요합니다/u },
    { argv: [...base, '--value', '로그인', '--folder', 'login', '--prompt', '만든다'], pattern: /--preset 값이 필요합니다/u },
    { argv: [...base, '--value', '로그인', '--folder', 'login', '--preset', 'feature'], pattern: /--prompt 값이 필요합니다/u },
    { argv: [...base, '--value', '로그인', '--folder', 'login', '--preset', 'feture', '--prompt', '만든다'], pattern: /--preset/u },
    { argv: [...base, '--value', '로그인', '--folder', 'bad name', '--preset', 'feature', '--prompt', '만든다'], pattern: /--folder 는 영문, 숫자, -, _ 만 쓸 수 있습니다/u },
    { argv: [...base, ...full, '--target', 'wt1'], pattern: /--target 는 create-group 에서 쓰지 않습니다/u },
    { argv: [...base, ...full, '--role', 'planner'], pattern: /--role 는 create-group 에서 쓰지 않습니다/u },
    { argv: ['command', '--group', 'g1', '--action', 'create-group', ...full], pattern: /create-group 는 --project 범위 명령입니다/u },
  ];
  for (const { argv, pattern } of cases) {
    const failed = run(data, argv);
    assert.equal(failed.status, 2, argv.join(' '));
    assert.match(failed.stderr, pattern, argv.join(' '));
  }
  assert.deepEqual(readdirSync(data), []);
});

test('create-session 은 --role·--value·--prompt 가 필요하고 planner·architect 는 --repo 를 생략하며 --group 범위에서 args 를 기록한다', () => {
  const data = tempData('create-session');
  const base = ['command', '--group', 'g1', '--writer', 'hub1', '--action', 'create-session'];
  const full = ['--role', 'implementer', '--value', '구현자', '--repo', 'C:/work/web', '--prompt', '구현한다'];
  const cases: { argv: string[]; pattern: RegExp }[] = [
    { argv: [...base, '--value', '구현자', '--repo', 'r', '--prompt', 'p'], pattern: /--role 값이 필요합니다/u },
    { argv: [...base, '--role', 'implementer', '--repo', 'r', '--prompt', 'p'], pattern: /--value 값이 필요합니다/u },
    { argv: [...base, '--role', 'implementer', '--value', '구현자', '--prompt', 'p'], pattern: /--repo 값이 필요합니다/u },
    { argv: [...base, '--role', 'implementer', '--value', '구현자', '--repo', 'r'], pattern: /--prompt 값이 필요합니다/u },
    { argv: [...base, ...full.map((token) => (token === 'implementer' ? 'coder' : token))], pattern: /--role/u },
    { argv: [...base, ...full, '--preset', 'feature'], pattern: /--preset 는 create-session 에서 쓰지 않습니다/u },
    { argv: ['command', '--project', 'p1', '--action', 'create-session', ...full], pattern: /create-session 는 --group 범위 명령입니다/u },
  ];
  for (const { argv, pattern } of cases) {
    const failed = run(data, argv);
    assert.equal(failed.status, 2, argv.join(' '));
    assert.match(failed.stderr, pattern, argv.join(' '));
  }
  assert.deepEqual(readdirSync(data), []);
  seedGroup(data);

  const ok = run(data, [...base, ...full, '--target', 'wt1']);
  assert.equal(ok.status, 0, ok.stderr);
  const line = readLines(groupStatePath(data))[0] as unknown as AgentCommandRecord;
  assert.equal(line.groupId, 'g1');
  assert.equal(line.action, 'create-session');
  assert.equal(line.target, 'wt1');
  assert.equal(line.value, '구현자');
  assert.deepEqual(line.args, { role: 'implementer', repo: 'C:/work/web', prompt: '구현한다' });

  for (const [role, value] of [['planner', '기획자'], ['architect', '설계자']] as const) {
    const planned = run(data, [...base, '--role', role, '--value', value, '--prompt', '정리한다']);
    assert.equal(planned.status, 0, planned.stderr);
    const records = readLines(groupStatePath(data)) as unknown as AgentCommandRecord[];
    const record = records.at(-1);
    assert.equal(record?.value, value);
    assert.deepEqual(record?.args, { role, prompt: '정리한다' });
  }
});

test('create-query 는 --value·--prompt 만 받고 args 에 prompt 를 남긴다', () => {
  const data = tempData('create-query');
  const base = ['command', '--group', 'g1', '--writer', 'hub1', '--action', 'create-query'];
  const cases: { argv: string[]; pattern: RegExp }[] = [
    { argv: [...base, '--prompt', '어디 있나'], pattern: /--value 값이 필요합니다/u },
    { argv: [...base, '--value', '로그인 조사'], pattern: /--prompt 값이 필요합니다/u },
    { argv: [...base, '--value', 'x', '--prompt', 'y', '--role', 'reviewer'], pattern: /--role 는 create-query 에서 쓰지 않습니다/u },
    { argv: [...base, '--value', 'x', '--prompt', 'y', '--target', 'wt1'], pattern: /--target 는 create-query 에서 쓰지 않습니다/u },
  ];
  for (const { argv, pattern } of cases) {
    const failed = run(data, argv);
    assert.equal(failed.status, 2, argv.join(' '));
    assert.match(failed.stderr, pattern, argv.join(' '));
  }
  assert.deepEqual(readdirSync(data), []);
  seedGroup(data);

  const ok = run(data, [...base, '--value', '로그인 조사', '--prompt', '로그인 코드가 어디 있나']);
  assert.equal(ok.status, 0, ok.stderr);
  const line = readLines(groupStatePath(data))[0] as unknown as AgentCommandRecord;
  assert.equal(line.action, 'create-query');
  assert.equal(line.value, '로그인 조사');
  assert.deepEqual(line.args, { prompt: '로그인 코드가 어디 있나' });
});

test('remove-query 는 --target 만 받고 결과가 보드 조작 기록으로 남는다', () => {
  const data = tempData('remove-query');
  const base = ['command', '--group', 'g1', '--writer', 'hub1', '--action', 'remove-query'];
  const extra = run(data, [...base, '--target', 'q1', '--value', 'x']);
  assert.equal(extra.status, 2);
  assert.match(extra.stderr, /--value 는 remove-query 에서 쓰지 않습니다/u);
  assert.deepEqual(readdirSync(data), []);
  seedGroup(data);

  const ok = run(data, [...base, '--target', 'q1']);
  assert.equal(ok.status, 0, ok.stderr);
  const line = readLines(groupStatePath(data))[0] as unknown as AgentCommandRecord;
  assert.equal(line.action, 'remove-query');
  assert.equal(line.target, 'q1');
  assert.equal('args' in line, false);
});

test('create-session 은 --role querier 를 받지 않는다', () => {
  const data = tempData('session-querier');
  const failed = run(data, [
    'command', '--group', 'g1', '--action', 'create-session', '--role', 'querier', '--value', '조사',
    '--repo', 'C:/work/web', '--prompt', '조사한다',
  ]);
  assert.equal(failed.status, 2);
  assert.match(failed.stderr, /create-query 를 쓰세요/u);
  assert.deepEqual(readdirSync(data), []);
});

test('기존 보드 조작은 그대로 --target 이 필요하고 새 플래그를 쓰지 않는다', () => {
  const data = tempData('legacy');
  const missing = run(data, ['command', '--group', 'g1', '--action', 'remove-worktree']);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /--target 값이 필요합니다/u);
  const extra = run(data, ['command', '--group', 'g1', '--action', 'rename-worktree', '--target', 'wt1', '--value', 'x', '--prompt', 'y']);
  assert.equal(extra.status, 2);
  assert.match(extra.stderr, /--prompt 는 rename-worktree 에서 쓰지 않습니다/u);
  assert.deepEqual(readdirSync(data), []);
  seedGroup(data);

  const ok = run(data, ['command', '--group', 'g1', '--action', 'rename-worktree', '--target', 'wt1', '--value', '로그인 API']);
  assert.equal(ok.status, 0, ok.stderr);
  const line = readLines(groupStatePath(data))[0] as unknown as AgentCommandRecord;
  assert.equal(line.target, 'wt1');
  assert.equal('args' in line, false);
});

test('show --project: 저장소 경로·그룹·허브 이름·워크트리 브랜치·명령 결과를 보여 준다', () => {
  const data = tempData('show');
  const repo = join(data, 'web');
  mkdirSync(repo);
  execFileSync('git', ['init', '-q', '-b', 'main', repo], { stdio: 'ignore' });
  writeFileSync(
    join(data, 'projects.json'),
    JSON.stringify({
      version: 1,
      projects: [
        { id: 'p1', name: 'Nimbus 웹', slug: 'nimbus-web', folder: join(data, 'projects', 'nimbus'), repos: [{ path: repo }], botSessionId: 'bot1' },
        { id: 'p2', name: '다른 프로젝트', slug: 'other', folder: join(data, 'projects', 'other'), repos: [], botSessionId: null },
      ],
    }),
  );
  writeFileSync(
    join(data, 'groups.json'),
    JSON.stringify({
      version: 1,
      groups: [
        { id: 'g1', name: '고객 온보딩', preset: 'feature', projectId: 'p1', hubCwd: join(data, 'projects', 'nimbus', 'group_gogaek-onboding'), worktreePaths: { wt1: repo, wt2: join(data, 'missing') } },
        { id: 'g2', name: '남의 그룹', preset: 'manual', projectId: 'p2', hubCwd: join(data, 'projects', 'other', 'group_x'), worktreePaths: {} },
      ],
    }),
  );
  assert.equal(run(data, ['command', '--group', 'g1', '--writer', 'hub1', '--action', 'rename-worktree', '--target', 'wt1', '--value', '이름']).status, 0);
  assert.equal(run(data, ['say', '--project', 'p1', '--writer', 'bot1', '--to', 'Bot', '--text', '안녕']).status, 0);

  const shown = run(data, ['show', '--project', 'p1']);
  assert.equal(shown.status, 0, shown.stderr);
  const view = JSON.parse(shown.stdout) as {
    project: { id: string; name: string; repos: string[]; botSessionId: string | null };
    groups: { id: string; hubName: string; preset: string; worktrees: { id: string; path: string; branch: string | null }[]; commands: { action: string; status: string }[] }[];
    snapshot: { projectId: string; messages: { toSessionId: string }[] };
  };
  assert.equal(view.project.name, 'Nimbus 웹');
  assert.deepEqual(view.project.repos, [repo]);
  assert.equal(view.project.botSessionId, 'bot1');
  assert.equal(view.groups.length, 1, '다른 프로젝트의 그룹이 섞이면 안 된다');
  const group = view.groups[0];
  assert.equal(group?.id, 'g1');
  assert.equal(group?.hubName, '고객-온보딩/허브');
  assert.equal(group?.preset, 'feature');
  assert.deepEqual(group?.worktrees.map((w) => [w.id, w.branch]), [['wt1', 'main'], ['wt2', null]]);
  assert.deepEqual(group?.commands.map((c) => [c.action, c.status]), [['rename-worktree', 'pending']]);
  assert.equal(view.snapshot.projectId, 'p1');
  assert.deepEqual(view.snapshot.messages.map((m) => m.toSessionId), ['Bot']);
});

test('show --project: 프로젝트·정의 파일이 없으면 상태 오류(exit 1)로 알린다', () => {
  const data = tempData('show-missing');
  const noFile = run(data, ['show', '--project', 'p1']);
  assert.equal(noFile.status, 1);
  assert.match(noFile.stderr, /프로젝트 정의를 읽을 수 없습니다/u);
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ version: 1, projects: [] }));
  const unknown = run(data, ['show', '--project', 'p9']);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /프로젝트를 찾을 수 없습니다: p9/u);
});

test('show --project: 그룹 정의 파일이 깨졌거나 읽을 수 없으면 빈 목록이 아니라 상태 오류(exit 1)다(검토 04b H2)', () => {
  const data = tempData('show-groups-broken');
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ version: 1, projects: [{ id: 'p1', name: 'N', folder: join(data, 'projects', 'p1'), repos: [] }] }));
  // 파일이 없을 때만 그룹 없는 프로젝트다.
  const missing = run(data, ['show', '--project', 'p1']);
  assert.equal(missing.status, 0, missing.stderr);
  writeFileSync(join(data, 'groups.json'), '{ not json');
  const broken = run(data, ['show', '--project', 'p1']);
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /그룹 정의를 읽을 수 없습니다/u);
  writeFileSync(join(data, 'groups.json'), JSON.stringify({ version: 1, groups: 'x' }));
  const shape = run(data, ['show', '--project', 'p1']);
  assert.equal(shape.status, 1);
  assert.match(shape.stderr, /그룹 정의 형식이 맞지 않습니다/u);
});
