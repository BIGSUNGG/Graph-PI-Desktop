import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createGroupStore, sessionTerminalOf, type GroupRecord } from './groups.ts';

function tempFile(): { file: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'gpd-groups-'));
  return { file: join(dir, 'groups.json'), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const BASE = { name: '로그인', note: '', hubCwd: 'C:/work/p/login' };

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

test('구버전 레코드(새 필드 없음, 지워진 옛 필드 parentRepo 포함)는 프로젝트 없음·빈 기록으로 읽는다', () => {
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

test('setSessionRole·setSessionTerminal·setSessionWorktree·setHubRepo 는 해당 그룹에만 쓰고 다시 읽힌다', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createGroupStore(file);
    const a = await store.create({ ...BASE, projectId: 'p_1' });
    const b = await store.create({ ...BASE, name: '결제' });
    await store.setSessionRole(a.id, 'sess-1', 'implementer');
    await store.setSessionTerminal(a.id, 'sess-1', 'term-1');
    await store.setSessionWorktree(a.id, 'sess-1', 'wt-1');
    await store.setHubRepo(a.id, 'repo-hub');
    const reopened = createGroupStore(file);
    const loaded = reopened.get(a.id);
    assert.deepEqual(loaded?.sessionRoles, { 'sess-1': 'implementer' });
    assert.deepEqual(loaded?.sessionTerminals, { 'sess-1': 'term-1' });
    assert.deepEqual(loaded?.sessionWorktrees, { 'sess-1': 'wt-1' });
    assert.equal(loaded?.hubRepoId, 'repo-hub');
    assert.equal(loaded?.projectId, 'p_1');
    assert.deepEqual(reopened.get(b.id)?.sessionRoles, {});
    assert.equal(reopened.get(b.id)?.projectId, null);
  } finally {
    cleanup();
  }
});

test('Merge 그룹의 mergeTarget 과 병합자 역할은 저장·재읽기되고 손상된 mergeTarget 은 null 이다', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createGroupStore(file);
    const merge = await store.create({ ...BASE, preset: 'merge', mergeTarget: { groupId: 'g-target' } });
    await store.setSessionRole(merge.id, 'sess-merger', 'merger');
    const reopened = createGroupStore(file);
    assert.equal(reopened.get(merge.id)?.preset, 'merge');
    assert.deepEqual(reopened.get(merge.id)?.mergeTarget, { groupId: 'g-target' });
    assert.equal(reopened.get(merge.id)?.sessionRoles['sess-merger'], 'merger');

    writeFileSync(file, JSON.stringify({ version: 1, groups: [{ ...merge, mergeTarget: { groupId: 7 } }] }), 'utf8');
    assert.equal(createGroupStore(file).get(merge.id)?.mergeTarget, null);
  } finally {
    cleanup();
  }
});

test('forgetTerminal: 그 터미널을 세션·워크트리·허브 기록에서만 지운다', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createGroupStore(file);
    const group = await store.create(BASE);
    await store.setSessionTerminal(group.id, 'sess-a', 'term-closed');
    await store.setSessionTerminal(group.id, 'sess-b', 'term-live');
    await store.setWorktreeTerminal(group.id, 'wt1', 'term-closed');
    await store.setHubTerminal(group.id, 'term-closed');

    await store.forgetTerminal(group.id, 'term-closed');
    const after = store.get(group.id);
    assert.deepEqual(after?.sessionTerminals, { 'sess-b': 'term-live' });
    assert.deepEqual(after?.worktreeTerminals, {});
    assert.equal(after?.hubTerminalId, null);
    // 파일에도 남는다(앱을 다시 켜도 낡은 핸들이 돌아오지 않는다).
    assert.deepEqual(createGroupStore(file).get(group.id)?.sessionTerminals, { 'sess-b': 'term-live' });

    // 다른 핸들은 그대로다.
    await store.forgetTerminal(group.id, 'term-none');
    assert.deepEqual(store.get(group.id)?.sessionTerminals, { 'sess-b': 'term-live' });
    assert.equal(store.get(group.id)?.hubTerminalId, null);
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

test('동시에 부른 세터가 서로의 변경을 덮어쓰지 않는다(검토 04b L3)', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createGroupStore(file);
    const a = await store.create(BASE);
    await Promise.all([
      store.setSessionName(a.id, 'sess-1', '구현자'),
      store.setSessionRole(a.id, 'sess-1', 'implementer'),
      store.setSessionTerminal(a.id, 'sess-1', 'term-1'),
      store.setHubRepo(a.id, 'repo-hub'),
    ]);
    const loaded = createGroupStore(file).get(a.id);
    assert.deepEqual(loaded?.sessionNames, { 'sess-1': '구현자' });
    assert.deepEqual(loaded?.sessionRoles, { 'sess-1': 'implementer' });
    assert.deepEqual(loaded?.sessionTerminals, { 'sess-1': 'term-1' });
    assert.equal(loaded?.hubRepoId, 'repo-hub');
  } finally {
    cleanup();
  }
});

test('깨진 파일은 덮어쓰지 않는다 — 복사본을 남기고 쓰기를 거부한다(검토 04b H1)', async () => {
  for (const content of ['{ not json', JSON.stringify({ version: 1, groups: 'x' }), '[]']) {
    const { file, cleanup } = tempFile();
    try {
      writeFileSync(file, content, 'utf8');
      const store = createGroupStore(file);
      assert.deepEqual(store.list(), []);
      assert.ok(store.loadError()?.includes('groups.json'));
      await assert.rejects(store.create(BASE), /groups\.json 을 읽을 수 없어 저장하지 않습니다/);
      await store.update('g_x', { name: '없는 그룹', note: '' }); // 없는 그룹은 아무것도 쓰지 않는다
      assert.equal(readFileSync(file, 'utf8'), content);
      assert.equal(readdirSync(dirname(file)).filter((name) => name.includes('.broken-')).length, 1);
    } finally {
      cleanup();
    }
  }
});

test('파일이 없으면 처음 실행이라 loadError 가 없고 쓸 수 있다', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createGroupStore(file);
    assert.equal(store.loadError(), null);
    await store.create(BASE);
    assert.equal(createGroupStore(file).list().length, 1);
  } finally {
    cleanup();
  }
});

test('쓰기가 한 번 실패해도 다음 쓰기는 성공하고 실패한 변경은 메모리에서도 되돌린다(검토 04b M3)', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createGroupStore(file);
    const a = await store.create(BASE);
    mkdirSync(`${file}.tmp`);
    await assert.rejects(store.update(a.id, { name: '새 이름', note: '' }));
    assert.equal(store.get(a.id)?.name, '로그인');
    rmSync(`${file}.tmp`, { recursive: true });
    await store.update(a.id, { name: '새 이름', note: '' });
    assert.equal(createGroupStore(file).get(a.id)?.name, '새 이름');
  } finally {
    cleanup();
  }
});

test('update: 이름·메모만 바꾼다. 폴더·허브 세션은 그대로다', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createGroupStore(file);
    const group = await store.create(BASE);
    await store.setHubSession(group.id, 'hub-1');
    await store.update(group.id, { name: '로그인 개선', note: '메모' });
    const edited = store.get(group.id);
    assert.equal(edited?.name, '로그인 개선');
    assert.equal(edited?.note, '메모');
    assert.equal(edited?.hubCwd, BASE.hubCwd);
    assert.equal(edited?.hubSessionId, 'hub-1');
    assert.equal(createGroupStore(file).get(group.id)?.name, '로그인 개선');
  } finally {
    cleanup();
  }
});

/** 터미널 기록만 바꾼 그룹 레코드. `sessionTerminalOf` 는 순수 함수라 파일을 거치지 않고 레코드를 직접 만든다. */
async function recordWith(overrides: Partial<GroupRecord>): Promise<GroupRecord> {
  const { file, cleanup } = tempFile();
  try {
    const created = await createGroupStore(file).create({ ...BASE, hubCwd: 'C:/Work/P/Login' });
    return { ...created, ...overrides };
  } finally {
    cleanup();
  }
}

test('sessionTerminalOf: 역할 세션 기록이 허브·워크트리 기록보다 먼저다', async () => {
  const group = await recordWith({
    hubTerminalId: 'term-hub',
    worktreeIds: ['wt1'],
    worktreePaths: { wt1: 'C:/wt/one' },
    worktreeTerminals: { wt1: 'term-wt1' },
    sessionTerminals: { 'role-1': 'term-role', 'hub-1': 'term-hub-recorded' },
  });
  assert.equal(sessionTerminalOf(group, { id: 'role-1', worktreeId: 'C:/wt/one' }), 'term-role');
  assert.equal(sessionTerminalOf(group, { id: 'hub-1', worktreeId: 'C:/Work/P/Login' }), 'term-hub-recorded');
  // 기록이 없는 세션은 cwd 로 찾는다.
  assert.equal(sessionTerminalOf(group, { id: 'other', worktreeId: 'C:/wt/one' }), 'term-wt1');
});

test('sessionTerminalOf: 허브 폴더의 세션은 허브 터미널을 쓴다(구분자·대소문자·끝 구분자 무시)', async () => {
  const group = await recordWith({ hubTerminalId: 'term-hub' });
  assert.equal(sessionTerminalOf(group, { id: 's', worktreeId: 'c:\\work\\p\\login\\' }), 'term-hub');
  // 허브 터미널을 기록하지 않았으면 허브 폴더여도 없다(워크트리로 넘어가지 않는다).
  assert.equal(sessionTerminalOf({ ...group, hubTerminalId: null }, { id: 's', worktreeId: 'C:/Work/P/Login' }), null);
});

test('sessionTerminalOf: 세션 cwd 경로를 워크트리 id 로 되돌려 그 워크트리 터미널을 쓴다', async () => {
  const group = await recordWith({
    worktreeIds: ['wt1', 'wt2'],
    worktreePaths: { wt1: 'C:\\WT\\One', wt2: 'C:/wt/two' },
    worktreeTerminals: { wt1: 'term-wt1' },
  });
  assert.equal(sessionTerminalOf(group, { id: 's', worktreeId: 'c:/wt/one/' }), 'term-wt1');
  // 워크트리 id 문자열은 경로가 아니다.
  assert.equal(sessionTerminalOf(group, { id: 's', worktreeId: 'wt1' }), null);
  // 경로는 맞지만 터미널을 기록하지 않은 워크트리.
  assert.equal(sessionTerminalOf(group, { id: 's', worktreeId: 'C:/wt/two' }), null);
  // 하위 폴더는 같은 경로가 아니다.
  assert.equal(sessionTerminalOf(group, { id: 's', worktreeId: 'C:/wt/one/sub' }), null);
});

test('sessionTerminalOf: 다른 세션의 터미널 기록은 허브·워크트리 기록으로 쓰지 않는다', async () => {
  const group = await recordWith({
    hubTerminalId: 'term-b',
    worktreeIds: ['wt1'],
    worktreePaths: { wt1: 'C:/wt/one' },
    worktreeTerminals: { wt1: 'term-b' },
    sessionTerminals: { 'sess-b': 'term-b' },
  });
  // 자기 기록이 있는 세션은 그대로 쓴다.
  assert.equal(sessionTerminalOf(group, { id: 'sess-b', worktreeId: 'C:/wt/one' }), 'term-b');
  // 기록이 없어진 세션(A)은 B 의 터미널로 대신 가지 않는다 — 남의 pi 에 글을 보내지 않는다.
  assert.equal(sessionTerminalOf(group, { id: 'sess-a', worktreeId: 'C:/wt/one' }), null);
  assert.equal(sessionTerminalOf(group, { id: 'sess-a', worktreeId: 'C:/Work/P/Login' }), null);
});

test('sessionTerminalOf: 기록이 없으면 null 이다', async () => {
  const group = await recordWith({});
  assert.equal(sessionTerminalOf(group, { id: 's', worktreeId: 'C:/elsewhere' }), null);
  assert.equal(sessionTerminalOf(group, { id: 's', worktreeId: null }), null);
});

test('sessionTerminalOf: 빈 hubCwd 는 빈 cwd·null cwd 를 허브로 만들지 않는다', async () => {
  const group = await recordWith({ hubCwd: '', hubTerminalId: 'term-hub', worktreeIds: ['wt1'], worktreePaths: { wt1: '' }, worktreeTerminals: { wt1: 'term-wt1' } });
  assert.equal(sessionTerminalOf(group, { id: 's', worktreeId: '' }), null);
  assert.equal(sessionTerminalOf(group, { id: 's', worktreeId: null }), null);
  // 빈 경로의 워크트리도 빈 cwd 와 같다고 보지 않는다.
  assert.equal(sessionTerminalOf(group, { id: 's', worktreeId: '   ' }), null);
});
