import assert from 'node:assert/strict';
import { mkdirSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import type { RoleModels } from '../../shared/contract/bots.ts';
import {
  LAUNCH_SHELL,
  NODE_MISSING_MESSAGE,
  buildLauncherCommand,
  groupScope,
  launchDirOf,
  launchRoleSession,
  launcherEntryPath,
  projectScope,
  resolveNodeExecutable,
  type LaunchDeps,
} from './launch.ts';
import { findSessionFile, resumeModeOf } from './session-file.ts';
import { roleResourcesFile } from '../roles/resources.ts';

const BLANK_MODELS: RoleModels = {
  bot: { model: null, thinking: null },
  hub: { model: null, thinking: null },
  planner: { model: null, thinking: null },
  architect: { model: null, thinking: null },
  implementer: { model: null, thinking: null },
  senior: { model: null, thinking: null },
  reviewer: { model: null, thinking: null },
  merger: { model: null, thinking: null },
  querier: { model: null, thinking: null },
  knowledge: { model: null, thinking: null },
  auditor: { model: null, thinking: null },
};

function setup(options: { roleModels?: RoleModels; createTerminal?: LaunchDeps['createTerminal'] } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'gpi-launch-'));
  const calls: Array<{ cwd: string; title: string; command: string; shell: string; sessionId: string }> = [];
  const deps: LaunchDeps = {
    dataDir,
    roleModels: options.roleModels ?? BLANK_MODELS,
    guardExtension: null,
    createTerminal: options.createTerminal ?? (async (req) => {
      calls.push(req);
      return { ok: true, result: { terminalId: 'term-1' } };
    }),
  };
  return { deps, calls, dataDir };
}

function writeSession(dataDir: string, sessionId: string, cwd: string, records: unknown[]) {
  const dir = join(dataDir, 'pi', 'sessions', 'project');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `2026-01-01T00-00-00-000Z_${sessionId}.jsonl`);
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id: sessionId, timestamp: '2026-01-01T00:00:00.000Z', cwd }),
    ...records.map((record) => JSON.stringify(record)),
  ];
  writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return file;
}

test('역할 시작은 launch.json·system.md·first.md 를 쓰고 node 런처 명령을 만든다', async () => {
  const { deps, calls } = setup({ roleModels: { ...BLANK_MODELS, planner: { model: 'openrouter/vendor/model', thinking: 'high' } } });
  const scope = projectScope(join(deps.dataDir, 'projects', 'p'));
  const result = await launchRoleSession(deps, {
    role: 'planner',
    cwd: 'C:/p',
    scope,
    title: '계획',
    sessionId: 'sess-1',
    systemPrompt: (id) => `시스템 ${id}`,
    firstPrompt: '첫 질문',
  });
  assert.equal(result.ok, true);
  const dir = launchDirOf(scope.stateDir, 'sess-1');
  assert.equal(readFileSync(join(dir, 'system.md'), 'utf8'), '시스템 sess-1');
  assert.equal(readFileSync(join(dir, 'first.md'), 'utf8'), '첫 질문');
  const config = JSON.parse(readFileSync(join(dir, 'launch.json'), 'utf8'));
  assert.equal(config.role, 'planner');
  assert.equal(config.systemPromptPath, join(dir, 'system.md'));
  assert.equal(config.firstPromptPath, join(dir, 'first.md'));
  assert.equal(config.model, 'openrouter/vendor/model');
  assert.equal(config.thinking, 'high');
  assert.equal(config.agentDir, join(deps.dataDir, 'pi', 'agent'));
  assert.deepEqual(config.ctx, { dataDir: deps.dataDir, projectDir: scope.projectDir, groupDir: '', stateDir: scope.stateDir });
  assert.deepEqual(config.resources, { skills: [], extensions: [], mcp: [] });
  assert.equal(calls[0]?.shell, LAUNCH_SHELL);
  assert.match(calls[0]?.command ?? '', /--config/);
  assert.ok(calls[0]?.command.includes(join(dir, 'launch.json')));
  assert.equal(existsSync(join(dir, 'resume-1.md')), false);
});

test('역할 시작은 저장된 역할 리소스 허용 목록을 다음 세션 launch.json 에 싣는다', async () => {
  const { deps } = setup();
  const saved = {
    version: 1,
    roles: { planner: { skills: ['skill-a'], extensions: ['ext-a'], mcp: ['mcp-a'] } },
  };
  writeFileSync(roleResourcesFile(deps.dataDir), JSON.stringify(saved), 'utf8');
  const scope = projectScope(join(deps.dataDir, 'projects', 'p'));
  const result = await launchRoleSession(deps, {
    role: 'planner',
    cwd: 'C:/p',
    scope,
    title: '계획',
    sessionId: 'sess-resources',
    systemPrompt: '시스템',
  });
  assert.equal(result.ok, true);
  const config = JSON.parse(readFileSync(join(launchDirOf(scope.stateDir, 'sess-resources'), 'launch.json'), 'utf8'));
  assert.deepEqual(config.resources, { skills: ['skill-a'], extensions: ['ext-a'], mcp: ['mcp-a'] });
});

test('재개는 마지막 메시지 role 로 continue/custom-message 를 고르고 message 를 설정에 넣는다', async () => {
  const { deps, calls, dataDir } = setup();
  const scope = groupScope(join(dataDir, 'projects', 'p'), join(dataDir, 'projects', 'p', 'group_g1'));
  const file = writeSession(dataDir, 'sess-2', 'C:/p', [
    { type: 'message', message: { role: 'assistant', content: '완료' } },
    { type: 'message', message: { role: 'user', content: '계속' } },
  ]);
  assert.equal(await resumeModeOf(file), 'continue');
  const result = await launchRoleSession(deps, { role: 'bot', cwd: 'C:/p', scope, title: 'b', sessionId: 'sess-2', resume: { prompt: 'A' } });
  assert.equal(result.ok, true);
  const config = JSON.parse(readFileSync(join(launchDirOf(scope.stateDir, 'sess-2'), 'launch.json'), 'utf8'));
  assert.equal(config.sessionFile, file);
  assert.deepEqual(config.resume, { mode: 'continue', message: 'A' });
  assert.equal(config.firstPromptPath, undefined);
  writeSession(dataDir, 'sess-3', 'C:/p', [{ type: 'message', message: { role: 'assistant', content: '질문' } }]);
  const found = await findSessionFile('sess-3', join(dataDir, 'pi', 'sessions'));
  assert.ok(found !== null);
  assert.equal(await resumeModeOf(found), 'custom-message');
  assert.equal(calls.length, 1);
});

test('재개 세션 파일이 없으면 터미널을 만들지 않고 오류를 돌려준다', async () => {
  const { deps, calls } = setup();
  const res = await launchRoleSession(deps, {
    role: 'bot',
    cwd: 'C:/p',
    scope: projectScope(join(deps.dataDir, 'projects', 'p')),
    title: 'b',
    sessionId: 'missing',
    resume: { prompt: 'x' },
  });
  assert.equal(res.ok, false);
  assert.equal(calls.length, 0);
});

test('이어하기는 session id 가 필요하고 잘못된 id 는 파일을 만들지 않는다', async () => {
  const { deps, calls, dataDir } = setup();
  assert.deepEqual(
    await launchRoleSession(deps, {
      role: 'bot', cwd: 'C:/p', scope: projectScope(join(dataDir, 'projects', 'p')), title: 'b', sessionId: null, resume: { prompt: 'x' },
    }),
    { ok: false, error: '재개에는 세션 id 가 필요합니다' },
  );
  const bad = await launchRoleSession(deps, { role: 'bot', cwd: 'C:/p', scope: projectScope(join(dataDir, 'projects', 'p')), title: 'b', sessionId: '../x' });
  assert.equal(bad.ok, false);
  assert.equal(calls.length, 0);
  assert.equal(existsSync(join(dataDir, 'projects', 'p')), false);
});

test('user-direct 세션은 명시 모델·사고 수준을 설정에 넣고 userDirect 를 표시한다', async () => {
  const { deps } = setup();
  const scope = projectScope(join(deps.dataDir, 'projects', 'p'));
  const res = await launchRoleSession(deps, { role: 'user-direct', cwd: 'C:/p', scope, title: 'u', sessionId: 'sess-u', firstPrompt: '안녕', model: 'x/y', thinking: 'low' });
  assert.equal(res.ok, true);
  const config = JSON.parse(readFileSync(join(launchDirOf(scope.stateDir, 'sess-u'), 'launch.json'), 'utf8'));
  assert.equal(config.role, 'user-direct');
  assert.equal(config.userDirect, true);
  assert.equal(config.model, 'x/y');
  assert.equal(config.thinking, 'low');
  assert.equal(config.systemPromptPath, undefined);
});

test('터미널 생성 실패는 그대로 돌려주고 노드가 없으면 정해진 문구로 실패한다', async () => {
  const { deps } = setup({ createTerminal: async () => ({ ok: false, error: 'terminal: selector_not_found' }) });
  const res = await launchRoleSession(deps, { role: 'bot', cwd: 'C:/p', scope: projectScope(join(deps.dataDir, 'projects', 'p')), title: 'b', sessionId: 'b-1' });
  assert.deepEqual(res, { ok: false, error: 'terminal: selector_not_found' });

  const oldPath = process.env['PATH'];
  process.env['PATH'] = '';
  try {
    assert.throws(() => resolveNodeExecutable(), { message: NODE_MISSING_MESSAGE });
    const missing = await launchRoleSession(deps, { role: 'bot', cwd: 'C:/p', scope: projectScope(join(deps.dataDir, 'projects', 'p')), title: 'b', sessionId: 'b-2' });
    assert.deepEqual(missing, { ok: false, error: NODE_MISSING_MESSAGE });
  } finally {
    process.env['PATH'] = oldPath;
  }
  assert.ok(launcherEntryPath().endsWith(join('packages', 'launcher', 'src', 'main.mjs')));
  assert.match(buildLauncherCommand({ dataDir: deps.dataDir, scope: projectScope(join(deps.dataDir, 'projects', 'p')), sessionId: 'b-1' }), /launcher/);
});

test('첫 프롬프트의 @파일 표기는 확장하지 않고 first.md 에 그대로 쓴다', async () => {
  const { deps } = setup();
  const scope = projectScope(join(deps.dataDir, 'projects', 'p'));
  const res = await launchRoleSession(deps, {
    role: 'planner',
    cwd: 'C:/p',
    scope,
    title: 'p',
    sessionId: 'sess-at',
    firstPrompt: '@README.md 확인',
  });
  assert.equal(res.ok, true);
  const config = JSON.parse(readFileSync(join(launchDirOf(scope.stateDir, 'sess-at'), 'launch.json'), 'utf8'));
  assert.equal(readFileSync(config.firstPromptPath, 'utf8'), '@README.md 확인');
});

test('노드가 있으면 buildLauncherCommand 가 런처 진입 파일과 설정 경로를 인용한다', async () => {
  const { dataDir } = setup();
  const scope = projectScope(join(dataDir, 'projects', 'p'));
  const command = buildLauncherCommand({ dataDir, scope, sessionId: 'sess-1' });
  assert.ok(command.includes(dirname(launcherEntryPath())));
  assert.ok(command.includes('--config'));
  assert.ok(command.includes(join(launchDirOf(scope.stateDir, 'sess-1'), 'launch.json')));
});
