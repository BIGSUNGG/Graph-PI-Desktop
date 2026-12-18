import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HARNESS_TOOL_NAMES, activeToolNames } from '../../../../src/main/roles/definitions.ts';
import { createHarnessStore } from '../store.ts';
import { rootDir, stateFile } from '../paths.ts';
import type { HarnessSnapshot } from '../../../../src/shared/contract/index.ts';
import { createHarnessTools, HarnessToolError } from './index.ts';
import { runVerifyCommand } from './verify.ts';
import { readVerifyRequests } from './verify.ts';
import { addEntry } from '../verify/allowlist.ts';
import type { HarnessToolContext, ToolDefinition, ToolRole } from './index.ts';

function fixture(role: ToolRole = 'hub', shared?: string) {
  const data = shared ?? mkdtempSync(join(tmpdir(), 'harness-tools-'));
  const projectDir = join(data, 'projects', 'p1');
  const groupDir = join(data, 'group_g1');
  mkdirSync(projectDir, { recursive: true });
  mkdirSync(groupDir, { recursive: true });
  mkdirSync(join(projectDir, 'root'), { recursive: true });
  writeFileSync(
    join(data, 'projects.json'),
    JSON.stringify({ version: 1, projects: [{ id: 'p1', name: 'P', slug: 'p', folder: projectDir, repos: [] }] }),
  );
  writeFileSync(
    join(data, 'groups.json'),
    JSON.stringify({ version: 1, groups: [{ id: 'g1', name: 'g1', projectId: 'p1', hubCwd: groupDir }] }),
  );
  const groupRole = role !== 'bot' && !(role === 'querier' && false);
  const ctx: HarnessToolContext = {
    dataDir: data,
    projectDir,
    groupDir: groupRole ? groupDir : '',
    stateDir: groupRole ? groupDir : join(projectDir, 'root'),
    role,
    sessionId: `${role}-1`,
    cwd: role === 'bot' ? projectDir : groupDir,
  };
  const tools = new Map<string, ToolDefinition>(createHarnessTools(ctx).map((tool) => [tool.name, tool]));
  const call = async (name: string, params: Record<string, unknown>): Promise<string> => {
    const tool = tools.get(name);
    assert.ok(tool, `도구 없음: ${name}`);
    const result = await tool.execute('call-1', params);
    return result.content.map((item) => item.text).join('\n');
  };
  const snapshot = async (): Promise<HarnessSnapshot> =>
    await createHarnessStore({ stateFile: stateFile(groupDir) }).snapshot('g1');
  return { data, ctx, tools, call, snapshot, groupDir };
}

async function rejects(promise: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof HarnessToolError, String(error));
    assert.equal(error.code, code);
    return true;
  });
}

test('createHarnessTools 는 정의된 37개 이름과 1:1 이고 역할 도구는 모두 그 집합 안에 있다', () => {
  const { tools } = fixture();
  assert.deepEqual([...tools.keys()].sort(), [...HARNESS_TOOL_NAMES].sort());
  assert.equal(tools.size, 37);
  const all = new Set<string>(HARNESS_TOOL_NAMES);
  for (const role of ['bot', 'hub', 'querier', 'reviewer', 'auditor', 'planner', 'architect', 'implementer', 'senior', 'knowledge'] as const) {
    for (const name of activeToolNames(role)) {
      if (!['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'].includes(name)) assert.ok(all.has(name), `${role}: ${name}`);
    }
  }
});

test('goal create 는 허브가 만들고 제출·완료·중단은 기존 action 으로 동작한다', async () => {
  const { call, snapshot, tools } = fixture('hub');
  const out = await call('goal', { action: 'create', objective: '로그인 API 완성', check: ['테스트 통과'], verify: 'npm test' });
  assert.match(out, /^ok goal \S+/);
  const items = (await snapshot()).goals;
  assert.equal(items.length, 1);
  assert.equal(items[0]?.objective, '로그인 API 완성');
  assert.equal(items[0]?.status, 'active');
  // create 는 허브 전용이다.
  const implementer = fixture('implementer').tools.get('goal');
  await rejects(implementer!.execute('c', { action: 'create', objective: 'x', check: ['y'] }), 'guard_denied');
  // objective/check 누락은 usage.
  await rejects(tools.get('goal')!.execute('c', { action: 'create', objective: 'x' }), 'usage');
  await rejects(tools.get('goal')!.execute('c', { action: 'create', check: ['y'] }), 'usage');
});

test('audit 는 허브가 record(verdict/gate)를, 감사자가 start/finish/skip 을 쓴다', async () => {
  const hub = fixture('hub');
  await hub.call('goal', { action: 'create', objective: '목표', check: ['조건'] });
  const goalId = (await hub.snapshot()).goals[0]!.id;
  const out = await hub.call('audit', { action: 'record', goalId, verdict: 'approved' });
  assert.match(out, /^ok audit \S+/);
  const audits = (await hub.snapshot()).audits;
  assert.equal(audits.length, 1);
  assert.equal(audits[0]?.verdict, 'approved');
  await rejects(hub.call('audit', { action: 'record', goalId }), 'usage');
  await rejects(hub.call('audit', { action: 'start', goalId }), 'guard_denied');

  const auditor = fixture('auditor', hub.data);
  await rejects(auditor.call('audit', { action: 'record', goalId, verdict: 'approved' }), 'guard_denied');
  const started = await auditor.call('audit', { action: 'start', goalId });
  assert.match(started, /^ok audit \S+/);
});

test('say 는 허브가 Bot 에게 보낼 때 프로젝트 범위를 쓴다', async () => {
  const hub = fixture('hub');
  const out = await hub.call('say', { to: 'Bot', text: '보고' });
  assert.match(out, /^전달됨: say-\S+/);
  // 허브에서 사용자에게 보내는 말은 그룹 범위다.
  const user = await hub.call('say', { to: '사용자', text: '안내' });
  assert.match(user, /^전달됨: say-\S+/);
});

test('ask: 허브·봇·기획자·설계자만 쓸 수 있고 planner·architect 질문은 그룹 범위로 기록된다', async () => {
  const aborted = new AbortController();
  aborted.abort();
  const askWith = async (role: 'hub' | 'planner' | 'architect'): Promise<void> => {
    const { tools, snapshot } = fixture(role);
    await assert.rejects(tools.get('ask')!.execute('c', { question: '범위?', options: ['포함', '제외'] }, aborted.signal), (error: unknown) => {
      assert.ok(error instanceof HarnessToolError);
      assert.equal(error.code, 'ask_cancelled');
      return true;
    });
    const questions = (await snapshot()).questions;
    assert.equal(questions.length, 1, role);
    assert.equal(questions[0]?.sessionId, `${role}-1`);
    assert.equal(questions[0]?.groupId, 'g1');
  };
  for (const role of ['hub', 'planner', 'architect'] as const) await askWith(role);

  // 봇 질문은 프로젝트 범위다.
  const bot = fixture('bot');
  await assert.rejects(bot.tools.get('ask')!.execute('c', { question: '그룹?', options: ['새 그룹', '기존'] }, aborted.signal), (error: unknown) => {
    assert.ok(error instanceof HarnessToolError);
    assert.equal(error.code, 'ask_cancelled');
    return true;
  });
  const project = await createHarnessStore({ stateFile: stateFile(rootDir(bot.ctx.projectDir)), scope: 'project' }).snapshot('p1');
  assert.equal(project.questions[0]?.sessionId, 'bot-1');
  assert.equal(project.questions[0]?.projectId, 'p1');

  // 질문할 수 없는 역할은 기록 없이 거부된다.
  for (const role of ['implementer', 'senior', 'reviewer', 'auditor', 'querier', 'knowledge'] as const) {
    const denied = fixture(role);
    await rejects(denied.tools.get('ask')!.execute('c', { question: '범위?', options: ['포함'] }), 'guard_denied');
    assert.equal((await denied.snapshot()).questions.length, 0, role);
  }
});

test('허브가 아닌 역할은 git_merge·create_session 을 쓸 수 없다', async () => {
  const reviewer = fixture('reviewer');
  await rejects(reviewer.call('git_merge', { ref: 'main' }), 'git_scope');
  await rejects(reviewer.call('create_session', { role: 'implementer', name: 'x', repo: 'r', prompt: 'p' }), 'guard_denied');
});

test('create_session: planner·architect 는 repo 를 생략할 수 있고 다른 역할은 repo 가 필요하다', async () => {
  const hub = fixture('hub');
  const tool = hub.tools.get('create_session');
  assert.ok(tool);
  assert.deepEqual(tool.parameters.required, ['role', 'name', 'prompt']);
  // 다른 역할은 도구가 usage 로 먼저 거부한다.
  await rejects(hub.call('create_session', { role: 'implementer', name: '구현자', prompt: 'p' }), 'usage');
  // planner·architect 는 repo 없이 도구 검사를 통과해 CLI 로 간다(상태 파일을 열 수 없으면 CLI 오류가 돌아온다).
  mkdirSync(join(hub.groupDir, '.graph-pi', 'state.jsonl'), { recursive: true });
  for (const role of ['planner', 'architect']) {
    await rejects(hub.call('create_session', { role, name: '기획자', prompt: 'p' }), 'command_rejected');
  }
});

test('verify: 허용 목록·역할·셸 문자를 거부하고, 허용된 명령은 출력 50KB 로 자른다', async () => {
  const reviewer = fixture('reviewer');
  await rejects(reviewer.call('verify', { command: 'node run.js' }), 'verify_not_allowed');
  await rejects(reviewer.call('verify', { command: 'node a && node b' }), 'verify_not_allowed');
  await rejects(fixture('hub').call('verify', { command: 'node run.js' }), 'verify_not_allowed');
  writeFileSync(join(reviewer.ctx.cwd, 'run.js'), "console.log('A'.repeat(200 * 1024));");
  await addEntry(reviewer.data, 'p1', { command: 'node run.js', kind: 'exact', addedBy: 'user', reason: 'test' });
  const out = await reviewer.call('verify', { command: 'node run.js' });
  assert.ok(out.startsWith('exit 0\n'), out.slice(0, 40));
  assert.ok(out.includes('바이트 생략'), '50KB 초과 출력이 잘리지 않았다');
  assert.ok(Buffer.byteLength(out, 'utf8') < 60 * 1024, `출력이 너무 크다: ${Buffer.byteLength(out, 'utf8')}`);
  const request = await reviewer.call('request_verify', { command: 'node other.js', reason: '검증 필요' });
  assert.match(request, /^requested vr-/);
  const records = await readVerifyRequests(reviewer.ctx.projectDir);
  assert.equal(records.length, 1);
  assert.equal(records[0]?.command, 'node other.js');
  assert.equal(records[0]?.groupId, 'g1');
});

test('verify: 제한 시간을 넘긴 명령은 timedOut 으로 끝난다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-verify-'));
  writeFileSync(join(dir, 'slow.js'), 'setTimeout(() => {}, 5000);');
  const run = await runVerifyCommand(dir, ['node', 'slow.js'], 150);
  assert.equal(run.timedOut, true);
});

test('git 도구: 임시 저장소에서 status·log·diff·merge·충돌 abort 가 동작한다', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'harness-git-'));
  const git = (...args: string[]): string =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 'T');
  git('config', 'commit.gpgsign', 'false');
  git('checkout', '-q', '-b', 'main');
  writeFileSync(join(repo, 'a.txt'), 'one\n');
  git('add', '.');
  git('commit', '-q', '-m', 'first');
  const hub = fixture('hub');
  hub.ctx.cwd = repo;
  assert.match(await hub.call('git_status', {}), /^## main/m);
  assert.match(await hub.call('git_log', { limit: 5 }), /first/);
  git('checkout', '-q', '-b', 'feat');
  writeFileSync(join(repo, 'a.txt'), 'two\n');
  git('commit', '-q', '-am', 'second');
  git('checkout', '-q', 'main');
  assert.match(await hub.call('git_diff', { ref: 'feat' }), /-two/);
  await hub.call('git_merge', { ref: 'feat' });
  assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8').replace(/\r\n/g, '\n'), 'two\n');
  git('checkout', '-q', '-b', 'other', 'HEAD~1');
  writeFileSync(join(repo, 'a.txt'), 'other\n');
  git('commit', '-q', '-am', 'other');
  git('checkout', '-q', 'main');
  const conflict = await hub.call('git_merge', { ref: 'other' });
  assert.ok(conflict.includes('CONFLICT'), conflict);
  await hub.call('git_merge_abort', {});
  assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8').replace(/\r\n/g, '\n'), 'two\n');
  // 질의자는 log·diff 만 쓸 수 있고 merge 는 거부된다.
  const querier = fixture('querier');
  querier.ctx.cwd = repo;
  assert.match(await querier.call('git_log', {}), /first/);
  await rejects(querier.call('git_merge', { ref: 'feat' }), 'git_scope');
});


