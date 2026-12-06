import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createGroupStore } from './groups.ts';

function tempFile(): { file: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'gpd-groups-'));
  return { file: join(dir, 'groups.json'), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const BASE = { name: '로그인', note: '', parentRepo: 'C:/repo', hubCwd: 'C:/work/p/login' };

test('새 그룹: projectId·sessionRoles·sessionTerminals·hubRepoId 기본값', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createGroupStore(file);
    const group = await store.create(BASE);
    assert.equal(group.projectId, null);
    assert.deepEqual(group.sessionRoles, {});
    assert.deepEqual(group.sessionTerminals, {});
    assert.equal(group.hubRepoId, null);
    const inProject = await store.create({ ...BASE, name: '결제', projectId: 'p_1' });
    assert.equal(inProject.projectId, 'p_1');
  } finally {
    cleanup();
  }
});

test('구버전 레코드(새 필드 없음)는 프로젝트 없음·빈 기록으로 읽는다', () => {
  const { file, cleanup } = tempFile();
  try {
    writeFileSync(file, JSON.stringify({ version: 1, groups: [{ id: 'g_old', name: '옛 그룹', note: '', parentRepo: 'C:/r', hubSessionId: null }] }), 'utf8');
    const group = createGroupStore(file).get('g_old');
    assert.ok(group);
    assert.equal(group.projectId, null);
    assert.deepEqual(group.sessionRoles, {});
    assert.deepEqual(group.sessionTerminals, {});
    assert.equal(group.hubRepoId, null);
    assert.deepEqual(group.sessionNames, {});
  } finally {
    cleanup();
  }
});

test('손상된 새 필드는 기본값으로 걷어낸다(알 수 없는 역할·문자열이 아닌 터미널)', () => {
  const { file, cleanup } = tempFile();
  try {
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        groups: [
          {
            id: 'g_x',
            name: 'x',
            projectId: 7,
            hubRepoId: 3,
            sessionRoles: { a: 'planner', b: 'admin', c: 5 },
            sessionTerminals: { a: 't1', b: 9 },
          },
        ],
      }),
      'utf8',
    );
    const group = createGroupStore(file).get('g_x');
    assert.ok(group);
    assert.equal(group.projectId, null);
    assert.equal(group.hubRepoId, null);
    assert.deepEqual(group.sessionRoles, { a: 'planner' });
    assert.deepEqual(group.sessionTerminals, { a: 't1' });
  } finally {
    cleanup();
  }
});

test('setSessionName: 그 세션이 속한 그룹에만 쓴다(다른 그룹의 sessionNames 불변)', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createGroupStore(file);
    const a = await store.create(BASE);
    const b = await store.create({ ...BASE, name: '결제' });
    await store.setSessionName(a.id, 'sess-1', '구현자2');
    assert.deepEqual(store.get(a.id)?.sessionNames, { 'sess-1': '구현자2' });
    assert.deepEqual(store.get(b.id)?.sessionNames, {});
    // 기존 setAlias 는 모든 그룹에 쓴다. 그래서 번호 이름 저장에는 쓰지 않는다(결정 18, 검토 M1).
    await store.setAlias('session', 'sess-2', '수동 이름');
    assert.deepEqual(store.get(b.id)?.sessionNames, { 'sess-2': '수동 이름' });
  } finally {
    cleanup();
  }
});

test('setSessionRole·setSessionTerminal·setHubRepo·setProject 는 해당 그룹에만 쓰고 다시 읽힌다', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createGroupStore(file);
    const a = await store.create(BASE);
    const b = await store.create({ ...BASE, name: '결제' });
    await store.setSessionRole(a.id, 'sess-1', 'implementer');
    await store.setSessionTerminal(a.id, 'sess-1', 'term-1');
    await store.setHubRepo(a.id, 'repo-hub');
    await store.setProject(a.id, 'p_1');
    const reopened = createGroupStore(file);
    const loaded = reopened.get(a.id);
    assert.deepEqual(loaded?.sessionRoles, { 'sess-1': 'implementer' });
    assert.deepEqual(loaded?.sessionTerminals, { 'sess-1': 'term-1' });
    assert.equal(loaded?.hubRepoId, 'repo-hub');
    assert.equal(loaded?.projectId, 'p_1');
    assert.deepEqual(reopened.get(b.id)?.sessionRoles, {});
    assert.equal(reopened.get(b.id)?.projectId, null);
    await reopened.setProject(a.id, null);
    assert.equal(reopened.get(a.id)?.projectId, null);
  } finally {
    cleanup();
  }
});

test('없는 그룹 id 에 쓰기는 아무것도 바꾸지 않는다', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createGroupStore(file);
    const a = await store.create(BASE);
    await store.setSessionRole('g_none', 'sess-1', 'planner');
    await store.setSessionName('g_none', 'sess-1', 'x');
    assert.deepEqual(store.get(a.id)?.sessionRoles, {});
    assert.deepEqual(store.get(a.id)?.sessionNames, {});
  } finally {
    cleanup();
  }
});
