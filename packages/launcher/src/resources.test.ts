import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { filterMcpConfig, scanInstalledResources } from '../../../src/main/roles/installed.ts';
import { resolveLauncherResources } from './resources.ts';

const entry = fileURLToPath(new URL('./main.mjs', import.meta.url));

function fixture(): { agentDir: string; clean: () => void } {
  const root = mkdtempSync(join(tmpdir(), 'pi-launcher-resources-'));
  const agentDir = join(root, 'agent');
  mkdirSync(join(agentDir, 'skills', 'alpha'), { recursive: true });
  mkdirSync(join(agentDir, 'skills', 'beta'), { recursive: true });
  writeFileSync(
    join(agentDir, 'skills', 'alpha', 'SKILL.md'),
    '---\nname: alpha\ndescription: alpha skill\n---\n',
    'utf8',
  );
  writeFileSync(
    join(agentDir, 'skills', 'beta', 'SKILL.md'),
    '---\nname: beta\ndescription: beta skill\n---\n',
    'utf8',
  );
  mkdirSync(join(agentDir, 'extensions', 'one'), { recursive: true });
  writeFileSync(join(agentDir, 'extensions', 'one', 'index.ts'), 'export default function () {}\n', 'utf8');
  writeFileSync(join(agentDir, 'extensions', 'two.js'), 'export default function () {}\n', 'utf8');
  writeFileSync(
    join(agentDir, 'mcp.json'),
    JSON.stringify({
      mcpServers: {
        allowed: { command: 'node', args: ['server.js'] },
        denied: { command: 'node', args: ['other.js'] },
      },
      autoEnableCodemode: true,
    }),
    'utf8',
  );
  return { agentDir, clean: () => rmSync(root, { recursive: true, force: true }) };
}

test('설치 스캔은 스킬·확장 이름과 전역 MCP 서버를 찾는다', async () => {
  const { agentDir, clean } = fixture();
  try {
    const installed = await scanInstalledResources(agentDir);
    assert.deepEqual(installed.names, {
      skills: ['alpha', 'beta'],
      extensions: ['one', 'two'],
      mcp: ['allowed', 'denied'],
    });
  } finally {
    clean();
  }
});

test('런처는 허용된 이름의 파일 경로와 MCP 서버만 넘긴다', async () => {
  const { agentDir, clean } = fixture();
  try {
    const resolved = await resolveLauncherResources(agentDir, {
      skills: ['beta', 'alpha'],
      extensions: ['two'],
      mcp: ['allowed'],
    });
    assert.equal(resolved.skillPaths.length, 2);
    assert.ok(resolved.skillPaths.every((path) => path.endsWith('SKILL.md')));
    assert.equal(resolved.extensionPaths.length, 1);
    assert.ok(resolved.extensionPaths[0]?.endsWith('two.js'));
    assert.deepEqual(resolved.mcp?.servers.map((server) => server.name), ['allowed']);
    assert.equal(resolved.mcp?.autoEnableCodemode, true);
  } finally {
    clean();
  }
});

test('허용된 리소스가 없으면 경로와 MCP 확장을 비운다', async () => {
  const { agentDir, clean } = fixture();
  try {
    const resolved = await resolveLauncherResources(agentDir, { skills: [], extensions: [], mcp: [] });
    assert.deepEqual(resolved, { skillPaths: [], extensionPaths: [], mcp: null });
  } finally {
    clean();
  }
});

test('런처 세션은 허용한 스킬·확장만 로드하고 거부한 리소스는 실행하지 않는다', () => {
  const root = mkdtempSync(join(tmpdir(), 'pi-launcher-apply-'));
  const project = join(root, 'project');
  const agentDir = join(root, 'agent');
  const allowedMarker = join(root, 'allowed.marker');
  const blockedMarker = join(root, 'blocked.marker');
  try {
    mkdirSync(project, { recursive: true });
    mkdirSync(join(agentDir, 'skills', 'allowed-skill'), { recursive: true });
    mkdirSync(join(agentDir, 'skills', 'blocked-skill'), { recursive: true });
    mkdirSync(join(agentDir, 'extensions'), { recursive: true });
    writeFileSync(
      join(agentDir, 'skills', 'allowed-skill', 'SKILL.md'),
      '---\nname: allowed-skill\ndescription: ALLOWED_SKILL_MARKER\n---\nALLOWED_SKILL_BODY\n',
      'utf8',
    );
    writeFileSync(
      join(agentDir, 'skills', 'blocked-skill', 'SKILL.md'),
      '---\nname: blocked-skill\ndescription: BLOCKED_SKILL_MARKER\n---\nBLOCKED_SKILL_BODY\n',
      'utf8',
    );
    const extensionSource = (marker: string) =>
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'loaded');\nexport default function () {}\n`;
    writeFileSync(join(agentDir, 'extensions', 'allowed.ts'), extensionSource(allowedMarker), 'utf8');
    writeFileSync(join(agentDir, 'extensions', 'blocked.ts'), extensionSource(blockedMarker), 'utf8');
    const systemPath = join(root, 'system.md');
    writeFileSync(systemPath, 'LAUNCHER_SYSTEM_MARKER\n', 'utf8');
    const configPath = join(root, 'launch.json');
    writeFileSync(
      configPath,
      JSON.stringify({
        role: 'planner',
        cwd: project,
        agentDir,
        sessionId: 'sess-resources',
        systemPromptPath: systemPath,
        ctx: { dataDir: join(root, 'data'), projectDir: project, groupDir: '', stateDir: root },
        resources: { skills: ['allowed-skill'], extensions: ['allowed'], mcp: [] },
      }),
      'utf8',
    );
    const result = spawnSync(process.execPath, [entry, '--config', configPath, '--dump-system-prompt'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: join(root, 'home'),
        USERPROFILE: join(root, 'home'),
        PI_CODING_AGENT_DIR: join(root, 'leaked'),
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /LAUNCHER_SYSTEM_MARKER/);
    assert.match(result.stdout, /ALLOWED_SKILL_MARKER/);
    assert.doesNotMatch(result.stdout, /BLOCKED_SKILL_MARKER/);
    assert.doesNotMatch(result.stdout, /BLOCKED_SKILL_BODY/);
    assert.equal(existsSync(allowedMarker), true);
    assert.equal(existsSync(blockedMarker), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('런처 MCP 필터는 허용한 서버 설정만 남긴다', () => {
  const installed = {
    path: '/agent/mcp.json',
    servers: [
      { name: 'allowed', config: { command: 'node', args: ['allowed.js'] } },
      { name: 'denied', config: { command: 'node', args: ['denied.js'] } },
    ],
    errors: [],
    autoEnableCodemode: false,
  };
  const filtered = filterMcpConfig(installed, ['allowed']);
  assert.deepEqual(filtered.servers.map((server) => server.name), ['allowed']);
  assert.deepEqual(filtered.errors, []);
  assert.equal(filtered.autoEnableCodemode, false);
});
