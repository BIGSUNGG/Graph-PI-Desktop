import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { RoleModels } from '../../shared/contract/bots.ts';
import type { OrcaRunResult } from '../orca/cli.ts';
import { LAUNCH_SHELL, buildPiArgs, groupScope, launchDirOf, launchRoleSession, projectScope, toShellCommand, type LaunchDeps, type LaunchEnv, type PiLaunchInput } from './launch.ts';

// 이 파일은 백슬래시·줄바꿈을 상수로 만들어 쓴다(경로·제어 문자 리터럴이 편집 도구에서 깨지지 않게).
const BS = String.fromCharCode(92);
const projDir = (dataDir: string): string => join(dataDir, 'projects', 'p');
const hubDir = (dataDir: string): string => join(projDir(dataDir), 'group_g1');
const botScope = (deps: LaunchDeps) => projectScope(projDir(deps.dataDir));
const hubScope = (deps: LaunchDeps) => groupScope(projDir(deps.dataDir), hubDir(deps.dataDir));
const envOf = (dataDir: string, groupDir: string | null = null, sessionId = 'sess-1'): LaunchEnv => ({ dataDir, projectDir: 'C:/project', groupDir, sessionId });

const NL = String.fromCharCode(10);
const CR = String.fromCharCode(13);
const win = (...parts: string[]): string => parts.join(BS);

const EXCLUDE = ['--exclude-tools', 'read,edit,write', '--no-extensions', '--no-mcp'];

function input(patch: Partial<PiLaunchInput> = {}): PiLaunchInput {
  return { role: 'bot', sessionId: 'sess-1', model: null, thinking: null, systemPromptFile: null, firstPromptFile: null, guardExtension: null, ...patch };
}

const BLANK_MODELS: RoleModels = {
  bot: { model: null, thinking: null },
  hub: { model: null, thinking: null },
  planner: { model: null, thinking: null },
  architect: { model: null, thinking: null },
  implementer: { model: null, thinking: null },
  senior: { model: null, thinking: null },
  reviewer: { model: null, thinking: null },
  knowledge: { model: null, thinking: null },
  merger: { model: null, thinking: null },
  querier: { model: null, thinking: null },
  auditor: { model: null, thinking: null },
};

test('역할별 pi 도구 인자는 D9 표와 같다', () => {
  const table = {
    bot: EXCLUDE,
    hub: EXCLUDE,
    planner: ['--no-mcp'],
    architect: ['--no-mcp'],
    implementer: [],
    senior: [],
    reviewer: ['--exclude-tools', 'edit,write', '--no-mcp'],
    // 질의자는 리뷰어처럼 읽기 전용이지만 저장소를 넘나들 수 있게 허브 폴더에서 뜬다(launch 는 cwd 만 받는다).
    querier: ['--exclude-tools', 'edit,write', '--no-mcp'],
    knowledge: ['--exclude-tools', 'edit', '--no-mcp'],
    merger: ['--no-mcp'],
    auditor: ['--tools', 'read,grep,find,ls,bash', '--no-extensions', '--no-mcp'],
  };
  for (const [role, expected] of Object.entries(table)) {
    assert.deepEqual(buildPiArgs(input({ role: role as PiLaunchInput['role'] })), [...expected, '--session-id', 'sess-1'], role);
  }
});

test('가드 확장은 모든 역할에 -e 로 붙고 봇은 --no-extensions 와 함께 받는다', () => {
  const guard = 'C:/app/packages/harness/src/wiki/guard.ts';
  assert.deepEqual(buildPiArgs(input({ role: 'implementer', guardExtension: guard })), ['-e', guard, '--session-id', 'sess-1']);
  for (const role of ['bot', 'hub', 'planner', 'architect', 'implementer', 'senior', 'reviewer', 'querier', 'knowledge', 'merger', 'auditor'] as const) {
    const args = buildPiArgs(input({ role, guardExtension: guard }));
    assert.equal(args[args.indexOf('-e') + 1], guard, role);
    if (role === 'bot' || role === 'hub') assert.ok(args.includes('--no-extensions'), role);
  }
  assert.ok(!buildPiArgs(input({ role: 'implementer' })).includes('-e'));
  assert.throws(() => buildPiArgs(input({ role: 'bot', guardExtension: 'a"b' })), /\"/);
});

test('모델·사고 수준이 비어 있으면 인자를 만들지 않는다', () => {
  assert.deepEqual(buildPiArgs(input({ role: 'planner' })), ['--no-mcp', '--session-id', 'sess-1']);
  assert.deepEqual(buildPiArgs(input({ role: 'planner', model: '  ' })), ['--no-mcp', '--session-id', 'sess-1']);
});

test('모델 id 의 : 는 그대로 두고 사고 수준은 --thinking 으로 따로 준다', () => {
  const args = buildPiArgs(input({ role: 'planner', model: 'openrouter/vendor/model:free', thinking: 'high' }));
  assert.deepEqual(args, ['--no-mcp', '--model', 'openrouter/vendor/model:free', '--thinking', 'high', '--session-id', 'sess-1']);
});

test('--session-id 와 시스템·첫 프롬프트 파일 인자 순서, --name 은 없다', () => {
  const args = buildPiArgs(input({ systemPromptFile: 'C:/d/system.md', firstPromptFile: 'C:/d/first.md' }));
  assert.deepEqual(args, [...EXCLUDE, '--session-id', 'sess-1', '--append-system-prompt', 'C:/d/system.md', '@C:/d/first.md']);
  assert.ok(!args.includes('--name'));
});

test('빈 인자·쌍따옴표·제어 문자가 든 값은 만들지 않고 오류다', () => {
  assert.throws(() => buildPiArgs(input({ model: 'a"b' })), /"/);
  assert.throws(() => buildPiArgs(input({ model: `a${NL}b` })), /제어/);
  assert.throws(() => buildPiArgs(input({ systemPromptFile: '' })), /비어/);
  assert.throws(() => buildPiArgs(input({ firstPromptFile: 'C:/a"b.md' })), /"/);
  assert.throws(() => buildPiArgs(input({ sessionId: 'bad id' })), /세션 id/);
  assert.throws(() => buildPiArgs(input({ sessionId: '../x' })), /세션 id/);
  assert.throws(() => buildPiArgs(input({ thinking: 'turbo' as never })), /사고 수준/);
});

test('명령은 맨 앞에 $env:GRAPH_PI_DATA_DIR 를 붙이고 모든 인자를 작은따옴표로 감싼다', () => {  const dataDir = win('C:', 'Users', 'a b', 'data');
  const command = toShellCommand(['--session-id', 'sess-1'], envOf(dataDir));
  assert.equal(command, `$env:GRAPH_PI_DATA_DIR='${dataDir}'; $env:GRAPH_PI_PROJECT_DIR='C:/project'; $env:GRAPH_PI_SESSION_ID='sess-1'; pi '--session-id' 'sess-1'`);
});

test('공백·한글 경로도 한 인자로 감싼다', () => {
  const arg = `@${win('C:', 'Users', '홍 길동', 'launch', 'first.md')}`;
  const command = toShellCommand([arg], envOf('C:/data'));
  assert.ok(command.endsWith(` pi '${arg}'`), command);
});

test('작은따옴표로 취급되는 다섯 문자를 같은 문자 두 번으로 바꾼다', () => {
  const command = toShellCommand(["a'‘’‚‛b"], envOf('C:/data'));
  assert.ok(command.endsWith(" pi 'a''‘‘’’‚‚‛‛b'"), command);
});

test('dataDir 의 작은따옴표류도 같은 규칙으로 이스케이프한다', () => {
  const dataDir = win('C:', "Users", "o'brien", '김’철수', 'data');
  const command = toShellCommand(['x'], envOf(dataDir));
  const expected = win('C:', 'Users', "o''brien", '김’’철수', 'data');
  assert.ok(command.startsWith(`$env:GRAPH_PI_DATA_DIR='${expected}'; $env:GRAPH_PI_PROJECT_DIR='C:/project'; $env:GRAPH_PI_SESSION_ID='sess-1'; pi `), command);
});

test('줄바꿈·제어 문자·쌍따옴표·빈 인자·잘못된 dataDir 은 오류다', () => {
  assert.throws(() => toShellCommand([`a${NL}b`], envOf('C:/data')), /제어/);
  assert.throws(() => toShellCommand([`a${CR}b`], envOf('C:/data')), /제어/);
  assert.throws(() => toShellCommand(['a"b'], envOf('C:/data')), /"/);
  assert.throws(() => toShellCommand([''], envOf('C:/data')), /비어/);
  assert.throws(() => toShellCommand(['x'], envOf(`C:/da${NL}ta`)), /제어/);
  assert.throws(() => toShellCommand(['x'], envOf('C:/da"ta')), /"/);
  assert.throws(() => toShellCommand(['x'], envOf('')), /비어/);
});

// 실제 powershell.exe(5.1) 로 인용 결과를 확인한다: `pi` 자리에 인자를 파일로 적는 함수를 놓고 같은 한 줄 명령을 실행한다.
test('powershell.exe 가 인용한 인자와 환경 변수를 그대로 받는다', { skip: process.platform !== 'win32' }, () => {
  const work = mkdtempSync(join(tmpdir(), 'gp-launch-'));
  const echo = join(work, 'echo.js');
  const out = join(work, 'out.json');
  writeFileSync(
    echo,
    "require('node:fs').writeFileSync(process.argv[2], JSON.stringify({ env: process.env.GRAPH_PI_DATA_DIR, argv: process.argv.slice(3) }), 'utf8')",
  );
  const args = [
    '--exclude-tools',
    'read,edit,write',
    "it's",
    'a’b‘c‚d‛e',
    '$x & (get-date); y',
    win('C:', '홍 길동', 'first.md'),
    `@${win('C:', 'a b', 'first.md')}`,
  ];
  const dataDir = win('C:', 'Users', "o'brien", '김’철수', 'data');
  // shim 의 경로도 같은 규칙으로 인용한다: 사용자 폴더에 `'` 가 있어도 테스트가 깨지지 않게 한다(검토 04a L8).
  // shim 은 실제 `pi.ps1` 이 아니라 함수다. 실제 pi.ps1 경유 실행은 [미실측].
  const q = (text: string): string => `'${text.replace(/['‘’‚‛]/g, (c) => c + c)}'`;
  const shim = `function pi { & ${q(process.execPath)} ${q(echo)} ${q(out)} @args }`;
  const script = `${shim}; ${toShellCommand(args, envOf(dataDir))}`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const env = { ...process.env };
  // bash 에서 상속된 PSModulePath 는 5.1 의 모듈 자동 로드를 깨뜨린다(실측).
  delete env['PSModulePath'];
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { env, encoding: 'utf8' });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), { env: dataDir, argv: args });
});

type CreateReq = { cwd: string; title: string; command: string; shell: string };

function setup(patch: Partial<LaunchDeps> = {}): { deps: LaunchDeps; calls: CreateReq[]; dataDir: string } {
  const dataDir = mkdtempSync(join(tmpdir(), 'gp-launch-data-'));
  const calls: CreateReq[] = [];
  const createTerminal = async (req: CreateReq): Promise<OrcaRunResult<{ terminalId: string }>> => {
    calls.push(req);
    return { ok: true, result: { terminalId: 'term_1' } };
  };
  return { deps: { dataDir, roleModels: BLANK_MODELS, createTerminal, guardExtension: null, ...patch }, calls, dataDir };
}

test('새 시작: 파일을 쓰고 powershell.exe 로 terminal create 를 부른다', async () => {
  const { deps, calls, dataDir } = setup();
  const res = await launchRoleSession(deps, {
    role: 'hub',
    cwd: hubDir(dataDir),
    title: '고객-온보딩/허브',
    sessionId: 'hub-1',
    scope: hubScope(deps),
    systemPrompt: (id) => `시스템 ${id}`,
    firstPrompt: '첫 프롬프트',
  });
  assert.deepEqual(res, { ok: true, result: { sessionId: 'hub-1', terminalId: 'term_1' } });
  const dir = launchDirOf(hubDir(dataDir), 'hub-1');
  assert.equal(readFileSync(join(dir, 'system.md'), 'utf8'), '시스템 hub-1');
  assert.equal(readFileSync(join(dir, 'first.md'), 'utf8'), '첫 프롬프트');
  assert.equal(calls.length, 1);
  const call = calls[0];
  assert.ok(call);
  assert.equal(call.shell, LAUNCH_SHELL);
  assert.equal(call.cwd, hubDir(dataDir));
  assert.equal(call.title, '고객-온보딩/허브');
  const head = `$env:GRAPH_PI_DATA_DIR='${dataDir}'; $env:GRAPH_PI_PROJECT_DIR='${projDir(dataDir)}'; $env:GRAPH_PI_SESSION_ID='hub-1'; $env:GRAPH_PI_GROUP_DIR='${hubDir(dataDir)}'; $env:GRAPH_PI_ROLE='hub'; pi '--exclude-tools' 'read,edit,write' '--no-extensions' '--no-mcp' '--session-id' 'hub-1'`;
  assert.ok(call.command.startsWith(head), call.command);
  assert.ok(!call.command.includes('고객-온보딩'), '이름은 명령줄에 넣지 않는다');
  assert.ok(!call.command.includes('--name'));
});

test('역할별 모델·사고 수준을 설정에서 읽고 역할 세션에는 제한 인자가 없다', async () => {
  const roleModels: RoleModels = { ...BLANK_MODELS, implementer: { model: 'openai/gpt-x:free', thinking: 'high' } };
  const { deps, calls } = setup({ roleModels });
  await launchRoleSession(deps, { role: 'implementer', cwd: 'C:/wt', title: 't', sessionId: 's-impl', scope: hubScope(deps), firstPrompt: 'go' });
  const command = calls[0]?.command ?? '';
  assert.ok(command.includes("'--model' 'openai/gpt-x:free' '--thinking' 'high' '--session-id' 's-impl'"), command);
  assert.ok(!command.includes('--exclude-tools'));
});

test('sessionId 가 null 이면 새 id 를 정해 돌려준다', async () => {
  const { deps, calls } = setup();
  const res = await launchRoleSession(deps, { role: 'bot', cwd: 'C:/p', title: 'Bot', sessionId: null, scope: botScope(deps) });
  assert.ok(res.ok);
  assert.match(res.result.sessionId, /^[0-9a-f-]{36}$/);
  assert.ok((calls[0]?.command ?? '').includes(`'--session-id' '${res.result.sessionId}'`));
});

test('재개: 같은 --session-id, 시스템 프롬프트 파일 재전달, @resume-<n>.md', async () => {
  const { deps, calls, dataDir } = setup();
  const base = { role: 'hub', cwd: hubDir(dataDir), title: 'h', sessionId: 'hub-1', scope: hubScope(deps) } as const;
  await launchRoleSession(deps, { ...base, systemPrompt: 'SYS', firstPrompt: 'F' });
  await launchRoleSession(deps, { ...base, resume: { prompt: '이어서 1' } });
  await launchRoleSession(deps, { ...base, resume: { prompt: '이어서 2' } });
  const dir = launchDirOf(hubDir(dataDir), 'hub-1');
  assert.deepEqual(readdirSync(dir).sort(), ['first.md', 'resume-1.md', 'resume-2.md', 'system.md']);
  assert.equal(readFileSync(join(dir, 'resume-2.md'), 'utf8'), '이어서 2');
  const second = calls[1]?.command ?? '';
  assert.ok(second.includes("'--session-id' 'hub-1'"), second);
  assert.ok(second.includes(`'--append-system-prompt' '${join(dir, 'system.md')}'`), second);
  assert.ok(second.endsWith(`'@${join(dir, 'resume-1.md')}'`), second);
  assert.ok((calls[2]?.command ?? '').endsWith(`'@${join(dir, 'resume-2.md')}'`));
});

test('같은 세션의 재개가 겹쳐도 프롬프트 파일이 서로 덮어쓰이지 않는다', async () => {
  const { deps, calls, dataDir } = setup();
  const base = { role: 'hub', cwd: hubDir(dataDir), title: 'h', sessionId: 'hub-1', scope: hubScope(deps) } as const;
  await launchRoleSession(deps, { ...base, systemPrompt: 'SYS', firstPrompt: 'F' });
  const results = await Promise.all([
    launchRoleSession(deps, { ...base, resume: { prompt: '동시 A' } }),
    launchRoleSession(deps, { ...base, resume: { prompt: '동시 B' } }),
    launchRoleSession(deps, { ...base, resume: { prompt: '동시 C' } }),
  ]);
  assert.ok(results.every((r) => r.ok));
  const dir = launchDirOf(hubDir(dataDir), 'hub-1');
  const prompts = ['resume-1.md', 'resume-2.md', 'resume-3.md'].map((name) => readFileSync(join(dir, name), 'utf8')).sort();
  assert.deepEqual(prompts, ['동시 A', '동시 B', '동시 C']);
  // 각 호출은 자기 프롬프트가 든 서로 다른 파일을 `@` 로 받는다.
  const files = calls.slice(1).map((call) => /'@([^']+)'$/.exec(call.command)?.[1]);
  assert.equal(new Set(files).size, 3);
});

test('재개에는 세션 id 가 필요하고 형식이 맞지 않는 id 는 파일도 터미널도 만들지 않는다', async () => {
  const { deps, calls, dataDir } = setup();
  const noId = await launchRoleSession(deps, { role: 'bot', cwd: 'C:/p', title: 'b', sessionId: null, scope: botScope(deps), resume: { prompt: 'x' } });
  assert.deepEqual(noId, { ok: false, error: '재개에는 세션 id 가 필요합니다' });
  const bad = await launchRoleSession(deps, { role: 'bot', cwd: 'C:/p', title: 'b', sessionId: `..${BS}x`, scope: botScope(deps) });
  assert.equal(bad.ok, false);
  assert.equal(calls.length, 0);
  assert.equal(existsSync(projDir(dataDir)), false);
});

test('쉘 인용이 거부한 값은 터미널을 만들지 않고 오류로 돌려준다', async () => {
  const { deps, calls } = setup({ roleModels: { ...BLANK_MODELS, bot: { model: 'bad"model', thinking: null } } });
  const res = await launchRoleSession(deps, { role: 'bot', cwd: 'C:/p', title: 'b', sessionId: 'b-1', scope: botScope(deps) });
  assert.equal(res.ok, false);
  assert.equal(calls.length, 0);
});

test('terminal create 실패는 그대로 돌려준다', async () => {
  const { deps } = setup({ createTerminal: async () => ({ ok: false, error: 'orca: selector_not_found' }) });
  const res = await launchRoleSession(deps, { role: 'bot', cwd: 'C:/p', title: 'b', sessionId: 'b-1', scope: botScope(deps) });
  assert.deepEqual(res, { ok: false, error: 'orca: selector_not_found' });
});
