import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createGroupStore } from '../state/groups.ts';
import { createProjectStore } from '../state/projects.ts';
import {
  GROUP_MISSING_MESSAGE,
  GROUP_PROJECT_DELETING_MESSAGE,
  GROUP_PROJECT_MISSING_MESSAGE,
  MOVE_ORCA_REQUIRED_MESSAGE,
  MOVE_WORKTREE_UNKNOWN_MESSAGE,
  createGroupEditor,
  groupMoveFailedMessage,
  groupSavePartialMessage,
  moveNameClashMessage,
  moveRepoMissingMessage,
} from './group-edit.ts';

const WEB = 'C:/repos/web';
const API = 'C:/repos/api';

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'gpd-gedit-'));
  const groups = createGroupStore(join(dir, 'groups.json'));
  const projects = createProjectStore(join(dir, 'projects.json'));
  const nimbus = await projects.create({
    name: 'Nimbus',
    slug: 'nimbus',
    folder: 'C:/ws/nimbus',
    repos: [{ path: WEB, orcaRepoId: 'r-web' }],
  });
  const ops = await projects.create({
    name: 'Ops',
    slug: 'ops',
    folder: 'C:/ws/ops',
    repos: [{ path: WEB, orcaRepoId: 'r-web' }, { path: API, orcaRepoId: 'r-api' }],
  });
  const repoOf: Record<string, string> = { 'wt-web': WEB, 'wt-api': API };
  const calls: string[] = [];
  const orca = { reachable: true };
  const cleanupDeps = {
    orcaReachable: () => orca.reachable,
    workspacesRoot: () => 'C:/ws',
    closeTerminal: async (terminalId: string) => {
      calls.push(`close ${terminalId}`);
    },
    hideRepo: async (repoId: string) => {
      calls.push(`hide ${repoId}`);
    },
    removeFolderIfEmpty: async (path: string) => {
      calls.push(`rmdir ${path}`);
    },
  };
  const editor = createGroupEditor({ groups, projects, repoPathOfWorktree: (id) => repoOf[id] ?? null, ...cleanupDeps });
  return { groups, projects, nimbus, ops, editor, calls, cleanupDeps, orca, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const BASE = { name: '로그인', note: '', parentRepo: 'C:/legacy', hubCwd: 'C:/ws/nimbus/login' };

test('이동: 프로젝트 없음 → 프로젝트, 폴더·허브는 그대로다', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    const group = await groups.create({ ...BASE, name: '결제' });
    await groups.setHubSession(group.id, 'hub-1');
    assert.deepEqual(await editor.move({ groupId: group.id, projectId: nimbus.id }), { ok: true, error: null });
    const moved = groups.get(group.id);
    assert.equal(moved?.projectId, nimbus.id);
    assert.equal(moved?.hubCwd, BASE.hubCwd);
    assert.equal(moved?.hubSessionId, 'hub-1');
  } finally {
    cleanup();
  }
});

test('이동: 프로젝트 없음으로도 옮길 수 있다(결정 17)', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    const group = await groups.create({ ...BASE, projectId: nimbus.id });
    assert.deepEqual(await editor.move({ groupId: group.id, projectId: null }), { ok: true, error: null });
    assert.equal(groups.get(group.id)?.projectId, null);
  } finally {
    cleanup();
  }
});

test('이동: 워크트리가 쓰는 저장소가 대상 프로젝트에 없으면 막고 저장소 이름을 알린다', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    const group = await groups.create(BASE);
    await groups.linkWorktree(group.id, 'wt-web', 'C:/wt/web');
    await groups.linkWorktree(group.id, 'wt-api', 'C:/wt/api');
    const result = await editor.move({ groupId: group.id, projectId: nimbus.id });
    assert.deepEqual(result, { ok: false, error: moveRepoMissingMessage(['api'], 'Nimbus') });
    assert.equal(result.error, '이동할 수 없습니다: 워크트리가 쓰는 저장소(api)가 Nimbus 프로젝트에 없습니다. 프로젝트 편집에서 저장소를 먼저 추가하세요.');
    assert.equal(groups.get(group.id)?.projectId, null);
  } finally {
    cleanup();
  }
});

test('이동: 저장소 경로 비교는 대소문자·끝 구분자를 무시한다(Windows)', async () => {
  const { groups, nimbus, ops, projects, cleanupDeps, cleanup } = await setup();
  try {
    void ops;
    const editor = createGroupEditor({ groups, projects, repoPathOfWorktree: () => 'C:/Repos/Web/', ...cleanupDeps });
    const group = await groups.create(BASE);
    await groups.linkWorktree(group.id, 'wt-web', 'C:/wt/web');
    const result = await editor.move({ groupId: group.id, projectId: nimbus.id });
    assert.equal(result.ok, process.platform === 'win32');
  } finally {
    cleanup();
  }
});

test('이동(결정 42): 저장소를 알 수 없는 워크트리가 있으면 거부한다', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    const group = await groups.create(BASE);
    await groups.linkWorktree(group.id, 'wt-web', 'C:/wt/web');
    await groups.linkWorktree(group.id, 'wt-unknown', 'C:/wt/u');
    const result = await editor.move({ groupId: group.id, projectId: nimbus.id });
    assert.deepEqual(result, { ok: false, error: MOVE_WORKTREE_UNKNOWN_MESSAGE });
    assert.equal(result.error, '워크트리 저장소를 확인할 수 없어 옮길 수 없습니다.');
    assert.equal(groups.get(group.id)?.projectId, null, '거부하면 아무것도 바꾸지 않는다');
    assert.deepEqual(await editor.move({ groupId: group.id, projectId: nimbus.id, dryRun: true }), { ok: false, error: MOVE_WORKTREE_UNKNOWN_MESSAGE });
    // 프로젝트 없음으로 나가는 이동은 저장소 검사가 없다.
    const inNimbus = await groups.create({ ...BASE, name: '결제', projectId: nimbus.id });
    await groups.linkWorktree(inNimbus.id, 'wt-unknown', 'C:/wt/u');
    assert.equal((await editor.move({ groupId: inNimbus.id, projectId: null })).ok, true);
  } finally {
    cleanup();
  }
});

test('이동(결정 42): Orca 에 연결되지 않으면 거부하고 같은 프로젝트로의 이동은 그대로 성공이다', async () => {
  const { groups, nimbus, editor, orca, cleanup } = await setup();
  try {
    const group = await groups.create(BASE);
    orca.reachable = false;
    assert.deepEqual(await editor.move({ groupId: group.id, projectId: nimbus.id }), { ok: false, error: MOVE_ORCA_REQUIRED_MESSAGE });
    assert.equal(MOVE_ORCA_REQUIRED_MESSAGE, 'Orca 연결이 없어 옮길 수 없습니다');
    assert.equal(groups.get(group.id)?.projectId, null);
    const inNimbus = await groups.create({ ...BASE, name: '결제', projectId: nimbus.id });
    assert.deepEqual(await editor.move({ groupId: inNimbus.id, projectId: nimbus.id }), { ok: true, error: null });
    orca.reachable = true;
    assert.equal((await editor.move({ groupId: group.id, projectId: nimbus.id })).ok, true);
  } finally {
    cleanup();
  }
});

test('이동: 대상 프로젝트에 같은 이름의 그룹이 있으면 막는다(대소문자·- 형식 포함)', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    await groups.create({ ...BASE, name: 'Login Page', projectId: nimbus.id });
    const group = await groups.create({ ...BASE, name: 'login-page' });
    const result = await editor.move({ groupId: group.id, projectId: nimbus.id });
    assert.deepEqual(result, { ok: false, error: moveNameClashMessage('Nimbus') });
    assert.equal(result.error, '이동할 수 없습니다: Nimbus 프로젝트에 같은 이름의 그룹이 있습니다.');
  } finally {
    cleanup();
  }
});

test('이동: 옛 이름 규칙 위반(예: Bot)은 중복이 아니면 이동을 막지 않는다', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    const group = await groups.create({ ...BASE, name: 'Bot' });
    assert.equal((await editor.move({ groupId: group.id, projectId: nimbus.id })).ok, true);
  } finally {
    cleanup();
  }
});

test('이동: 없는 그룹·없는 프로젝트·삭제 중인 프로젝트는 막는다', async () => {
  const { groups, projects, nimbus, ops, editor, cleanup } = await setup();
  try {
    const group = await groups.create(BASE);
    assert.deepEqual(await editor.move({ groupId: 'nope', projectId: nimbus.id }), { ok: false, error: GROUP_MISSING_MESSAGE });
    assert.deepEqual(await editor.move({ groupId: group.id, projectId: 'p_nope' }), { ok: false, error: GROUP_PROJECT_MISSING_MESSAGE });
    await projects.setDeleting(nimbus.id, { startedAt: 'x', lastError: null });
    assert.deepEqual(await editor.move({ groupId: group.id, projectId: nimbus.id }), { ok: false, error: GROUP_PROJECT_DELETING_MESSAGE });
    const inNimbus = await groups.create({ ...BASE, name: '결제', projectId: nimbus.id });
    assert.deepEqual(await editor.move({ groupId: inNimbus.id, projectId: ops.id }), { ok: false, error: GROUP_PROJECT_DELETING_MESSAGE });
  } finally {
    cleanup();
  }
});

test('이동: 같은 프로젝트로 옮기면 아무것도 바꾸지 않고 성공한다', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    const group = await groups.create({ ...BASE, projectId: nimbus.id });
    assert.deepEqual(await editor.move({ groupId: group.id, projectId: nimbus.id }), { ok: true, error: null });
  } finally {
    cleanup();
  }
});

test('편집: 이름·메모를 바꾸고 폴더·허브 세션·프로젝트는 그대로다(프로젝트 그룹은 부모 저장소를 무시한다)', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    const group = await groups.create({ ...BASE, projectId: nimbus.id });
    await groups.setHubSession(group.id, 'hub-1');
    const result = await editor.update({ groupId: group.id, name: ' 로그인 개선 ', note: '메모', parentRepo: 'C:/other' });
    assert.deepEqual(result, { ok: true, error: null });
    const edited = groups.get(group.id);
    assert.equal(edited?.name, '로그인 개선');
    assert.equal(edited?.note, '메모');
    assert.equal(edited?.parentRepo, 'C:/legacy');
    assert.equal(edited?.hubCwd, BASE.hubCwd);
    assert.equal(edited?.hubSessionId, 'hub-1');
    assert.equal(edited?.projectId, nimbus.id);
  } finally {
    cleanup();
  }
});

test('편집: 프로젝트 없음 그룹은 부모 저장소도 바꾼다', async () => {
  const { groups, editor, cleanup } = await setup();
  try {
    const group = await groups.create(BASE);
    assert.equal((await editor.update({ groupId: group.id, name: '로그인', note: '', parentRepo: 'C:/new' })).ok, true);
    assert.equal(groups.get(group.id)?.parentRepo, 'C:/new');
    assert.equal((await editor.update({ groupId: group.id, name: '로그인', note: '' })).ok, true);
    assert.equal(groups.get(group.id)?.parentRepo, 'C:/new');
  } finally {
    cleanup();
  }
});

test('편집: 새 이름은 @ 이름 규칙을 따른다(빈 값·예약어·금지 문자·같은 프로젝트 중복·Windows 예약 이름)', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    await groups.create({ ...BASE, name: '결제', projectId: nimbus.id });
    const group = await groups.create({ ...BASE, name: '로그인', projectId: nimbus.id });
    const edit = (name: string) => editor.update({ groupId: group.id, name, note: '' });
    assert.deepEqual(await edit('   '), { ok: false, error: '그룹 이름을 입력하세요.' });
    assert.equal((await edit('bot')).error, '쓸 수 없는 이름입니다. Bot·사용자와 / " 줄바꿈은 쓸 수 없습니다.');
    assert.equal((await edit('a/b')).ok, false);
    assert.equal((await edit('a"b')).ok, false);
    assert.deepEqual(await edit('결제'), { ok: false, error: '이미 있는 그룹 이름입니다.' });
    assert.equal((await edit('CON')).error, 'Windows에서 쓸 수 없는 이름입니다.');
    assert.equal(groups.get(group.id)?.name, '로그인');
    // 다른 프로젝트의 같은 이름은 허용된다.
    const solo = await groups.create({ ...BASE, name: '결제' });
    assert.equal((await editor.update({ groupId: solo.id, name: '결제', note: '새 메모' })).ok, true);
  } finally {
    cleanup();
  }
});

test('편집: 이름을 바꾸지 않으면 옛 이름이 규칙에 어긋나도 메모만 저장할 수 있다', async () => {
  const { groups, editor, cleanup } = await setup();
  try {
    const group = await groups.create({ ...BASE, name: 'Bot' });
    assert.equal((await editor.update({ groupId: group.id, name: 'Bot', note: '메모만' })).ok, true);
    assert.equal(groups.get(group.id)?.note, '메모만');
  } finally {
    cleanup();
  }
});

test('편집: 없는 그룹·삭제 중인 프로젝트의 그룹은 막는다', async () => {
  const { groups, projects, nimbus, editor, cleanup } = await setup();
  try {
    assert.deepEqual(await editor.update({ groupId: 'nope', name: 'x', note: '' }), { ok: false, error: GROUP_MISSING_MESSAGE });
    const group = await groups.create({ ...BASE, projectId: nimbus.id });
    await projects.setDeleting(nimbus.id, { startedAt: 'x', lastError: null });
    assert.deepEqual(await editor.update({ groupId: group.id, name: '새', note: '' }), { ok: false, error: GROUP_PROJECT_DELETING_MESSAGE });
  } finally {
    cleanup();
  }
});

test('저장(결정 45): 이동과 이름·메모를 한 요청으로 저장하고, 이름은 옮겨 갈 프로젝트의 그룹과 비교한다', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    const group = await groups.create({ ...BASE, name: '로그인' });
    const result = await editor.update({ groupId: group.id, name: '인증', note: '메모', parentRepo: 'C:/ignored', projectId: nimbus.id });
    assert.deepEqual(result, { ok: true, error: null });
    const saved = groups.get(group.id);
    assert.equal(saved?.projectId, nimbus.id);
    assert.equal(saved?.name, '인증');
    assert.equal(saved?.note, '메모');
    assert.equal(saved?.parentRepo, 'C:/legacy', '프로젝트 그룹이 되면 부모 저장소는 받지 않는다');
    // 프로젝트 없음 으로 빼면서 부모 저장소를 함께 저장한다.
    const back = await editor.update({ groupId: group.id, name: '인증', note: '', parentRepo: 'C:/new', projectId: null });
    assert.equal(back.ok, true);
    assert.equal(groups.get(group.id)?.projectId, null);
    assert.equal(groups.get(group.id)?.parentRepo, 'C:/new');
  } finally {
    cleanup();
  }
});

test('저장(결정 45): 이동 검사에 걸리면 이름·메모도 저장하지 않는다', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    const group = await groups.create({ ...BASE });
    await groups.linkWorktree(group.id, 'wt-api', 'C:/wt/api');
    const result = await editor.update({ groupId: group.id, name: '새 이름', note: '새 메모', projectId: nimbus.id });
    assert.deepEqual(result, { ok: false, error: moveRepoMissingMessage(['api'], 'Nimbus') });
    const unchanged = groups.get(group.id);
    assert.equal(unchanged?.projectId, null);
    assert.equal(unchanged?.name, '로그인');
    assert.equal(unchanged?.note, '');
  } finally {
    cleanup();
  }
});

test('저장(결정 45): 새 이름이 옮겨 갈 프로젝트에서 겹치면 이동도 저장하지 않는다', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    await groups.create({ ...BASE, name: '결제', projectId: nimbus.id });
    const group = await groups.create({ ...BASE, name: '로그인' });
    const result = await editor.update({ groupId: group.id, name: '결제', note: '', projectId: nimbus.id });
    assert.deepEqual(result, { ok: false, error: '이미 있는 그룹 이름입니다.' });
    assert.equal(groups.get(group.id)?.projectId, null);
    assert.equal(groups.get(group.id)?.name, '로그인');
  } finally {
    cleanup();
  }
});

test('저장(결정 45): 이름·메모 저장이 실패하면 이동은 저장됐다고 알린다', async () => {
  const { groups, projects, nimbus, cleanupDeps, cleanup } = await setup();
  try {
    const group = await groups.create({ ...BASE });
    const failing = { ...groups, update: () => Promise.reject(new Error('디스크 가득')) } as typeof groups;
    const editor = createGroupEditor({ groups: failing, projects, repoPathOfWorktree: () => null, ...cleanupDeps });
    const result = await editor.update({ groupId: group.id, name: '새 이름', note: '', projectId: nimbus.id });
    assert.deepEqual(result, { ok: false, error: groupSavePartialMessage('디스크 가득') });
    assert.equal(groups.get(group.id)?.projectId, nimbus.id, '이동은 저장됐다');
    assert.equal(groups.get(group.id)?.name, '로그인');
  } finally {
    cleanup();
  }
});

test('이동 저장이 실패하면 예외로 새지 않고 아무것도 저장하지 않은 오류로 돌려준다(검토 04g F4)', async () => {
  const { groups, projects, nimbus, cleanupDeps, cleanup } = await setup();
  try {
    const group = await groups.create(BASE);
    const failing = { ...groups, setProject: () => Promise.reject(new Error('디스크 가득')) } as typeof groups;
    const editor = createGroupEditor({ groups: failing, projects, repoPathOfWorktree: () => null, ...cleanupDeps });
    const expected = { ok: false, error: groupMoveFailedMessage('디스크 가득') };
    assert.deepEqual(await editor.update({ groupId: group.id, name: '새 이름', note: '', projectId: nimbus.id }), expected);
    assert.deepEqual(await editor.move({ groupId: group.id, projectId: nimbus.id }), expected);
    assert.equal(groups.get(group.id)?.projectId, null);
    assert.equal(groups.get(group.id)?.name, '로그인', '이름도 저장하지 않았다');
  } finally {
    cleanup();
  }
});

test('이동: dryRun 은 같은 검사를 하고 옮기지는 않는다(그룹 편집 대화상자의 즉시 오류)', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    const group = await groups.create(BASE);
    await groups.linkWorktree(group.id, 'wt-api', 'C:/wt/api');
    assert.deepEqual(await editor.move({ groupId: group.id, projectId: nimbus.id, dryRun: true }), {
      ok: false,
      error: moveRepoMissingMessage(['api'], 'Nimbus'),
    });
    const other = await groups.create({ ...BASE, name: '결제' });
    assert.deepEqual(await editor.move({ groupId: other.id, projectId: nimbus.id, dryRun: true }), { ok: true, error: null });
    assert.equal(groups.get(other.id)?.projectId, null, 'dryRun 은 프로젝트를 바꾸지 않는다');
  } finally {
    cleanup();
  }
});

test('삭제: 허브·세션 터미널을 닫고 폴더 저장소를 숨기고 빈 그룹 폴더를 걷은 뒤 기록을 지운다', async () => {
  const { groups, nimbus, editor, calls, cleanup } = await setup();
  try {
    const group = await groups.create({ ...BASE, projectId: nimbus.id, hubCwd: 'C:/ws/nimbus/login' });
    await groups.setHubTerminal(group.id, 't-hub');
    await groups.setSessionTerminal(group.id, 's-1', 't-s1');
    await groups.setHubRepo(group.id, 'r-hub');
    assert.deepEqual(await editor.remove(group.id), { ok: true, error: null });
    assert.equal(groups.get(group.id), null);
    assert.deepEqual(calls.slice().sort(), ['close t-hub', 'close t-s1', 'hide r-hub', 'rmdir C:/ws/nimbus/login']);
  } finally {
    cleanup();
  }
});

test('삭제(결정 47): 이동한 그룹의 폴더도 위치와 상관없이 작업 폴더 루트 아래이면 걷는다(옛 프로젝트 폴더 안, 프로젝트 없음으로 뺀 그룹 포함)', async () => {
  const { groups, ops, editor, calls, cleanup } = await setup();
  try {
    // nimbus 에서 만든 그룹을 ops 로 옮긴 상태: 폴더는 옛 프로젝트 폴더(C:/ws/nimbus) 안에 남아 있다.
    const moved = await groups.create({ ...BASE, name: 'a', projectId: ops.id, hubCwd: 'C:/ws/nimbus/login' });
    await groups.setHubRepo(moved.id, 'r-moved');
    // 프로젝트 없음으로 뺀 그룹: 폴더 저장소 등록(hubRepoId)이 앱이 만든 폴더라는 표지다.
    const out = await groups.create({ ...BASE, name: 'b', hubCwd: 'C:/ws/ops/pay' });
    await groups.setHubRepo(out.id, 'r-out');
    await editor.remove(moved.id);
    await editor.remove(out.id);
    assert.deepEqual(calls, ['hide r-moved', 'rmdir C:/ws/nimbus/login', 'hide r-out', 'rmdir C:/ws/ops/pay']);
  } finally {
    cleanup();
  }
});

test('삭제(결정 47): 작업 폴더 루트 밖의 폴더와 앱이 만들지 않은 옛 프로젝트 없음 그룹의 폴더는 건드리지 않는다', async () => {
  const { groups, nimbus, editor, calls, cleanup } = await setup();
  try {
    const outside = await groups.create({ ...BASE, name: 'a', projectId: nimbus.id, hubCwd: 'C:/elsewhere/login' });
    const legacy = await groups.create({ ...BASE, name: 'b', hubCwd: 'C:/ws/nimbus/legacy' });
    const root = await groups.create({ ...BASE, name: 'c', projectId: nimbus.id, hubCwd: 'C:/ws' });
    await editor.remove(outside.id);
    await editor.remove(legacy.id);
    await editor.remove(root.id);
    assert.deepEqual(calls, []);
    assert.equal(groups.list().length, 0);
  } finally {
    cleanup();
  }
});

test('삭제: 없는 그룹과 삭제 중인 프로젝트의 그룹은 지우지 않고, 정리 실패는 기록 삭제를 막지 않는다', async () => {
  const { groups, projects, nimbus, cleanupDeps, cleanup } = await setup();
  try {
    const failing = createGroupEditor({
      groups,
      projects,
      repoPathOfWorktree: () => null,
      orcaReachable: () => true,
      closeTerminal: () => Promise.reject(new Error('닫지 못함')),
      hideRepo: () => Promise.reject(new Error('숨기지 못함')),
      workspacesRoot: () => 'C:/ws',
      removeFolderIfEmpty: () => Promise.reject(new Error('지우지 못함')),
    });
    assert.deepEqual(await failing.remove('nope'), { ok: false, error: GROUP_MISSING_MESSAGE });

    const group = await groups.create({ ...BASE, projectId: nimbus.id, hubCwd: 'C:/ws/nimbus/login' });
    await groups.setHubTerminal(group.id, 't-hub');
    await groups.setHubRepo(group.id, 'r-hub');
    await projects.setDeleting(nimbus.id, { startedAt: 's', lastError: null });
    assert.deepEqual(await createGroupEditor({ groups, projects, repoPathOfWorktree: () => null, ...cleanupDeps }).remove(group.id), {
      ok: false,
      error: GROUP_PROJECT_DELETING_MESSAGE,
    });
    assert.ok(groups.get(group.id));

    await projects.setDeleting(nimbus.id, null);
    assert.deepEqual(await failing.remove(group.id), { ok: true, error: null });
    assert.equal(groups.get(group.id), null);
  } finally {
    cleanup();
  }
});
