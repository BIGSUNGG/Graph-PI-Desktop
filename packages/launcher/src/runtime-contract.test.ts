import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  AgentSession,
  DefaultResourceLoader,
  InteractiveMode,
  ModelRuntime,
  SessionManager,
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  createAgentSessionServices,
  defineTool,
} from '@earendil-works/pi-coding-agent';
import { createHarnessTools } from '../../harness/src/tools/index.ts';
import { ROLE_DEFINITIONS, activeToolNames } from '../../../src/main/roles/definitions.ts';

test('런처 계약에 쓰는 런타임·도구·세션 API 가 있다', () => {
  for (const value of [
    AgentSession,
    DefaultResourceLoader,
    InteractiveMode,
    ModelRuntime,
    SessionManager,
    createAgentSessionRuntime,
    createAgentSessionServices,
    createAgentSessionFromServices,
    defineTool,
  ]) {
    assert.equal(typeof value, 'function');
  }
  assert.equal(typeof ModelRuntime.create, 'function');
  assert.equal(typeof ModelRuntime.prototype.getModel, 'function');
  assert.equal(typeof ModelRuntime.prototype.login, 'function');
  assert.equal(typeof ModelRuntime.prototype.logout, 'function');
  assert.equal(typeof ModelRuntime.prototype.getProviders, 'function');
  assert.equal(typeof ModelRuntime.prototype.getProviderAuthStatus, 'function');
  assert.equal(typeof ModelRuntime.prototype.listCredentials, 'function');
  assert.equal(typeof SessionManager.create, 'function');
  assert.equal(typeof SessionManager.open, 'function');
  assert.equal(typeof AgentSession.prototype.getActiveToolNames, 'function');
  assert.equal(typeof AgentSession.prototype.sendCustomMessage, 'function');
});

test('모든 역할 도구 allowlist 는 하네스 도구를 등록했을 때와 정확히 같다', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gpi-runtime-contract-'));
  const cwd = join(root, 'project');
  const agentDir = join(root, 'agent');
  mkdirSync(cwd);
  const dataDir = join(root, 'data');
  const modelRuntime = await ModelRuntime.create({
    authPath: join(dataDir, 'pi', 'auth.json'),
    modelsPath: join(dataDir, 'pi', 'models.json'),
  });
  const { SettingsManager } = await import('@earendil-works/pi-coding-agent');
  const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: false });
  const services = await createAgentSessionServices({
    cwd,
    agentDir,
    modelRuntime,
    settingsManager,
    resourceLoaderOptions: {
      systemPromptOverride: () => '',
      appendSystemPromptOverride: () => [],
      noContextFiles: true,
      noSkills: true,
      noExtensions: true,
    },
  });
  const sessionDir = join(dataDir, 'pi', 'sessions');
  const roles = Object.keys(ROLE_DEFINITIONS) as (keyof typeof ROLE_DEFINITIONS)[];
  for (const role of roles) {
    const expected = activeToolNames(role);
    const sessionManager = SessionManager.create(cwd, sessionDir, { id: `contract-${role}` });
    const customTools = createHarnessTools({
      dataDir,
      projectDir: cwd,
      groupDir: '',
      stateDir: root,
      role,
      sessionId: `contract-${role}`,
      cwd,
    });
    const created = await createAgentSessionFromServices({
      services,
      sessionManager,
      thinkingLevel: 'off',
      tools: expected,
      customTools: customTools as unknown as Parameters<typeof createAgentSessionFromServices>[0]['customTools'],
    });
    assert.deepEqual(created.session.getActiveToolNames(), expected, role);
    assert.equal(typeof Object.getPrototypeOf(created.session.agent).continue, 'function');
    created.session.dispose();
  }

  const planner = activeToolNames('planner');
  const bot = activeToolNames('bot');
  assert.ok(!bot.includes('audit'));
  assert.ok(!planner.includes('audit'));

  const dropManager = SessionManager.create(cwd, sessionDir, { id: 'contract-drop' });
  const dropped = await createAgentSessionFromServices({
    services,
    sessionManager: dropManager,
    thinkingLevel: 'off',
    tools: ['read', 'unknown_tool_name'],
    customTools: [],
  });
  assert.deepEqual(dropped.session.getActiveToolNames(), ['read']);
  dropped.session.dispose();
  await settingsManager.flush();
  await modelRuntime.settleCredentialWrites();
});

test('initialMessage 로 쓰는 session.prompt 는 @파일을 전개하지 않는다', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gpi-initial-message-'));
  const cwd = join(root, 'project');
  const agentDir = join(root, 'agent');
  const dataDir = join(root, 'data');
  mkdirSync(cwd);
  mkdirSync(join(dataDir, 'pi'), { recursive: true });
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
    });
    req.on('end', () => {
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'echo', object: 'model' }] }));
        return;
      }
      const parsed = JSON.parse(body) as { messages?: { role: string; content: unknown }[] };
      const lastUser = [...(parsed.messages ?? [])].reverse().find((message) => message.role === 'user');
      const content = lastUser?.content;
      const text =
        typeof content === 'string'
          ? content
          : Array.isArray(content)
            ? content.map((part) => (part as { text?: string }).text ?? '').join('')
            : '';
      requests.push(text);
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      const chunk = (delta: Record<string, unknown>, finish: string | null) =>
        `data: ${JSON.stringify({ id: 'chatcmpl-contract', object: 'chat.completion.chunk', created: 1, model: 'echo', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      res.write(chunk({ role: 'assistant', content: 'OK' }, null));
      res.write(chunk({}, 'stop'));
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address !== null && typeof address === 'object');
  writeFileSync(
    join(dataDir, 'pi', 'models.json'),
    JSON.stringify({
      providers: {
        contract: {
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          api: 'openai-completions',
          apiKey: 'contract-key',
          models: [{ id: 'echo' }],
        },
      },
    }),
  );
  const payload = join(root, 'payload.txt');
  writeFileSync(payload, 'PAYLOAD_MUST_NOT_EXPAND\n');
  const modelRuntime = await ModelRuntime.create({
    authPath: join(dataDir, 'pi', 'auth.json'),
    modelsPath: join(dataDir, 'pi', 'models.json'),
  });
  try {
    const model = modelRuntime.getModel('contract', 'echo');
    assert.ok(model !== undefined);
    const { SettingsManager } = await import('@earendil-works/pi-coding-agent');
    const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: false });
    const services = await createAgentSessionServices({
      cwd,
      agentDir,
      modelRuntime,
      settingsManager,
      resourceLoaderOptions: {
        systemPromptOverride: () => '',
        appendSystemPromptOverride: () => [],
        noContextFiles: true,
        noSkills: true,
        noExtensions: true,
      },
    });
    const sessionManager = SessionManager.create(cwd, join(dataDir, 'pi', 'sessions'), {
      id: 'contract-initial-message',
    });
    const created = await createAgentSessionFromServices({
      services,
      sessionManager,
      model,
      thinkingLevel: 'off',
      tools: [],
      customTools: [],
    });
    const literal = `@${payload} literal prompt`;
    await created.session.prompt(literal);
    assert.deepEqual(requests, [literal]);
    assert.ok(!requests[0]?.includes('PAYLOAD_MUST_NOT_EXPAND'));
    created.session.dispose();
    await settingsManager.flush();
  } finally {
    await modelRuntime.settleCredentialWrites();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
