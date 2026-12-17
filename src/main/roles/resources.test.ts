import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROLE_SLOTS } from '../../shared/contract/bots.ts';
import { ROLE_DEFINITIONS } from './definitions.ts';
import {
  emptyRoleResources,
  loadRoleResources,
  normalizeRoleResources,
  resolveRoleResources,
  saveRoleResources,
} from './resources.ts';

function tempDir(): { dir: string; clean: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'pi-role-resources-'));
  return { dir, clean: () => rmSync(dir, { recursive: true, force: true }) };
}

test('기본값은 모든 역할이 빈 목록이고 파일이 없으면 그대로 읽힌다', async () => {
  const { dir, clean } = tempDir();
  try {
    const empty = emptyRoleResources();
    assert.deepEqual(Object.keys(empty).sort(), [...ROLE_SLOTS].sort());
    for (const role of ROLE_SLOTS) assert.deepEqual(empty[role], { skills: [], extensions: [], mcp: [] });
    assert.deepEqual(await loadRoleResources(dir), empty);
    const resolved = resolveRoleResources('planner', empty.planner, { skills: [], extensions: [], mcp: [] });
    assert.deepEqual(resolved.effective, { skills: [], extensions: [], mcp: [] });
    assert.deepEqual(resolved.fixed, { skills: [], extensions: [], mcp: [] });
    assert.deepEqual(resolved.missingFixed, []);
  } finally {
    clean();
  }
});

test('저장은 버전 1 로 정규화하고 다시 읽는 값이 같다', async () => {
  const { dir, clean } = tempDir();
  try {
    const saved = await saveRoleResources(dir, {
      planner: { skills: [' b ', 'a', 'b', ''], extensions: ['e'], mcp: ['m', 'm'] },
      unknown: { skills: ['ignored'], extensions: [], mcp: [] },
    });
    for (const role of ROLE_SLOTS) {
      if (role === 'planner') continue;
      assert.deepEqual(saved[role], { skills: [], extensions: [], mcp: [] });
    }
    assert.deepEqual(saved.planner, { skills: ['b', 'a'], extensions: ['e'], mcp: ['m'] });
    assert.deepEqual(await loadRoleResources(dir), saved);
    const onDisk = JSON.parse(readFileSync(join(dir, 'role-resources.json'), 'utf8')) as {
      version: number;
      roles: unknown;
    };
    assert.equal(onDisk.version, 1);
    assert.deepEqual(onDisk.roles, saved);
  } finally {
    clean();
  }
});

test('잘못된 파일 버전과 저장 입력은 거부한다', async () => {
  const { dir, clean } = tempDir();
  try {
    writeFileSync(join(dir, 'role-resources.json'), JSON.stringify({ version: 2, roles: {} }), 'utf8');
    await assert.rejects(loadRoleResources(dir), /version/);
    assert.throws(() => normalizeRoleResources(null), /객체/);
    assert.throws(() => normalizeRoleResources({ planner: { skills: [1], extensions: [], mcp: [] } }), /배열/);
  } finally {
    clean();
  }
});

test('고정 리소스가 먼저이고 사용자 중복은 무시하며 설치되지 않은 고정 항목을 알린다', () => {
  const planner = ROLE_DEFINITIONS.planner;
  const previous = planner.fixedResources;
  try {
    planner.fixedResources = {
      skills: ['fixed', 'missing-fixed'],
      extensions: ['fixed-ext'],
      mcp: ['fixed-mcp'],
    };
    const resolved = resolveRoleResources(
      'planner',
      {
        skills: ['fixed', 'user-skill', 'missing-fixed'],
        extensions: ['fixed-ext', 'user-ext'],
        mcp: ['user-mcp', 'fixed-mcp'],
      },
      {
        skills: ['fixed', 'user-skill', 'missing-fixed'],
        extensions: ['fixed-ext', 'user-ext'],
        mcp: ['fixed-mcp', 'user-mcp'],
      },
    );
    assert.deepEqual(resolved.fixed, planner.fixedResources);
    assert.deepEqual(resolved.effective, {
      skills: ['fixed', 'missing-fixed', 'user-skill'],
      extensions: ['fixed-ext', 'user-ext'],
      mcp: ['fixed-mcp', 'user-mcp'],
    });
    assert.deepEqual(resolved.missingFixed, []);
    const missing = resolveRoleResources('planner', emptyRoleResources().planner, {
      skills: ['fixed', 'user-skill'],
      extensions: ['fixed-ext'],
      mcp: ['fixed-mcp', 'user-mcp'],
    });
    assert.deepEqual(missing.effective, {
      skills: ['fixed', 'missing-fixed'],
      extensions: ['fixed-ext'],
      mcp: ['fixed-mcp'],
    });
    assert.deepEqual(missing.missingFixed, ['missing-fixed']);
  } finally {
    planner.fixedResources = previous;
  }
});
