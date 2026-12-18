import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));
const entry = join(here, 'main.mjs');

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'gpi-launcher-test-'));
  const data = join(root, 'data');
  const project = join(root, 'project');
  const home = join(root, 'home');
  mkdirSync(project, { recursive: true });
  mkdirSync(join(home, '.agents', 'skills', 'home-skill'), { recursive: true });
  mkdirSync(join(home, '.pi', 'agent', 'skills', 'pi-home-skill'), { recursive: true });
  mkdirSync(join(project, '.pi', 'skills', 'project-skill'), { recursive: true });
  mkdirSync(join(data, 'pi', 'agent'), { recursive: true });
  writeFileSync(join(root, 'AGENTS.md'), 'PARENT_AGENTS_SECRET\n');
  writeFileSync(join(project, 'AGENTS.md'), 'PROJECT_AGENTS_SECRET\n');
  writeFileSync(join(project, '.pi', 'SYSTEM.md'), 'PROJECT_SYSTEM_SECRET\n');
  writeFileSync(join(data, 'pi', 'agent', 'AGENTS.md'), 'AGENT_AGENTS_SECRET\n');
  writeFileSync(join(project, '.pi', 'skills', 'project-skill', 'SKILL.md'), 'PROJECT_SKILL_SECRET\n');
  writeFileSync(join(home, '.agents', 'skills', 'home-skill', 'SKILL.md'), 'HOME_SKILL_SECRET\n');
  writeFileSync(join(home, '.pi', 'agent', 'skills', 'pi-home-skill', 'SKILL.md'), 'PI_HOME_SKILL_SECRET\n');
  const system = join(root, 'system.md');
  writeFileSync(system, 'LAUNCHER_SYSTEM_MARKER\n');
  const config = {
    role: 'planner',
    cwd: project,
    agentDir: join(data, 'pi', 'agent'),
    sessionId: 'sess-contract-1',
    systemPromptPath: system,
    ctx: { dataDir: data, projectDir: project, groupDir: '', stateDir: project },
    resources: { skills: [], extensions: [], mcp: [] },
  };
  const configPath = join(root, 'launch.json');
  writeFileSync(configPath, `${JSON.stringify(config)}\n`);
  return { root, config, configPath };
}

const ROLES = ['bot', 'hub', 'planner', 'architect', 'implementer', 'senior', 'reviewer', 'querier', 'knowledge', 'merger', 'auditor'];

test('--dump-system-prompt 는 역할별 지정 시스템 프롬프트를 격리해 읽는다', () => {
  for (const role of ROLES) {
    const { root, config, configPath } = fixture();
    writeFileSync(configPath, `${JSON.stringify({ ...config, role })}
`);
    const result = spawnSync(process.execPath, [entry, '--config', configPath, '--dump-system-prompt'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: join(root, 'home'),
        USERPROFILE: join(root, 'home'),
        PI_CODING_AGENT_DIR: join(root, 'leaked-agent'),
        GRAPH_PI_AGENT_DIR: join(root, 'leaked-graph'),
      },
    });
    assert.equal(result.status, 0, `${role}: ${result.stderr}`);
    assert.match(result.stdout, /LAUNCHER_SYSTEM_MARKER/);
    assert.doesNotMatch(result.stdout, /You are an expert coding assistant|Available tools/i);
    assert.doesNotMatch(result.stdout, /PARENT_AGENTS_SECRET/);
    assert.doesNotMatch(result.stdout, /PROJECT_AGENTS_SECRET/);
    assert.doesNotMatch(result.stdout, /PROJECT_SYSTEM_SECRET/);
    assert.doesNotMatch(result.stdout, /AGENT_AGENTS_SECRET/);
    assert.doesNotMatch(result.stdout, /PROJECT_SKILL_SECRET/);
    assert.doesNotMatch(result.stdout, /HOME_SKILL_SECRET/);
    assert.doesNotMatch(result.stdout, /PI_HOME_SKILL_SECRET/);
  }
});

test('손상된 launch.json 은 사용법 오류로 종료한다', () => {
  const { root } = fixture();
  const bad = join(root, 'bad.json');
  writeFileSync(bad, JSON.stringify({ role: 'planner' }));
  const result = spawnSync(process.execPath, [entry, '--config', bad], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /launcher:/);
});
