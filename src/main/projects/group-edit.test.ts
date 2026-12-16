import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createGroupStore } from '../state/groups.ts';
import { createProjectStore } from '../state/projects.ts';
import { GROUP_MISSING_MESSAGE, GROUP_PROJECT_DELETING_MESSAGE, createGroupEditor } from './group-edit.ts';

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
  const calls: string[] = [];
  const cleanupDeps = {
    closeTerminal: async (terminalId: string) => {
      calls.push(`close ${terminalId}`);
    },
    hideRepo: async (repoId: string) => {
      calls.push(`hide ${repoId}`);
    },
    removeFolder: async (path: string) => {
      calls.push(`rmdir ${path}`);
    },
    appendGroupEvent: async (projectId: string, input: { groupId: string; name: string; state: string }) => {
      calls.push(`event ${projectId} ${input.name} ${input.state}`);
    },
  };
  const editor = createGroupEditor({ groups, projects, ...cleanupDeps });
  return { groups, projects, nimbus, ops, editor, calls, cleanupDeps, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const BASE = { name: '로그인', note: '', hubCwd: 'C:/ws/nimbus/group_login' };

test('편집: 이름·메모를 바꾸고 폴더·허브 세션·프로젝트는 그대로다', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    const group = await groups.create({ ...BASE, projectId: nimbus.id });
    await groups.setHubSession(group.id, 'hub-1');
    const result = await editor.update({ groupId: group.id, name: ' 로그인 개선 ', note: '메모' });
    assert.deepEqual(result, { ok: true, error: null });
    const edited = groups.get(group.id);
    assert.equal(edited?.name, '로그인 개선');
    assert.equal(edited?.note, '메모');
    assert.equal(edited?.hubCwd, BASE.hubCwd);
    assert.equal(edited?.hubSessionId, 'hub-1');
    assert.equal(edited?.projectId, nimbus.id);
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

test('삭제: 허브·세션 터미널을 닫고 폴더 저장소를 숨기고 빈 그룹 폴더를 걷은 뒤 기록을 지운다', async () => {
  const { groups, nimbus, editor, calls, cleanup } = await setup();
  try {
    const group = await groups.create({ ...BASE, projectId: nimbus.id, hubCwd: 'C:/ws/nimbus/group_login' });
    await groups.setHubTerminal(group.id, 't-hub');
    await groups.setSessionTerminal(group.id, 's-1', 't-s1');
    await groups.setHubRepo(group.id, 'r-hub');
    assert.deepEqual(await editor.remove(group.id), { ok: true, error: null });
    assert.equal(groups.get(group.id), null);
    assert.ok(calls.includes(`event ${nimbus.id} 로그인 deleted`));
    assert.deepEqual(calls.slice().sort(), [`event ${nimbus.id} 로그인 deleted`, 'close t-hub', 'close t-s1', 'hide r-hub', 'rmdir C:/ws/nimbus/group_login'].sort());
  } finally {
    cleanup();
  }
});

test('삭제: 소속 프로젝트 폴더 밖의 그룹 폴더는 걷지 않는다(다른 프로젝트 폴더·프로젝트 없음 그룹)', async () => {
  const { groups, ops, editor, calls, cleanup } = await setup();
  try {
    // 옛 데이터: 다른 프로젝트 폴더 안에 남은 그룹 폴더.
    const inOtherProject = await groups.create({ ...BASE, name: 'a', projectId: ops.id, hubCwd: 'C:/ws/nimbus/group_login' });
    await groups.setHubRepo(inOtherProject.id, 'r-moved');
    // 옛 `프로젝트 없음` 그룹: 폴더 저장소 등록(hubRepoId)이 앱이 만든 폴더라는 표지다.
    const legacy = await groups.create({ ...BASE, name: 'b', hubCwd: 'C:/ws/ops/pay' });
    await groups.setHubRepo(legacy.id, 'r-out');
    await editor.remove(inOtherProject.id);
    await editor.remove(legacy.id);
    assert.deepEqual(calls, ['hide r-moved', `event ${ops.id} a deleted`, 'hide r-out']);
  } finally {
    cleanup();
  }
});

test('삭제: 프로젝트 폴더 밖 그룹 폴더는 건드리지 않는다', async () => {
  const { groups, nimbus, editor, calls, cleanup } = await setup();
  try {
    const outside = await groups.create({ ...BASE, name: 'a', projectId: nimbus.id, hubCwd: 'C:/elsewhere/login' });
    const legacy = await groups.create({ ...BASE, name: 'b', hubCwd: 'C:/ws/nimbus/legacy' });
    const root = await groups.create({ ...BASE, name: 'c', projectId: nimbus.id, hubCwd: 'C:/ws' });
    await editor.remove(outside.id);
    await editor.remove(legacy.id);
    await editor.remove(root.id);
    assert.deepEqual(calls, [`event ${nimbus.id} a deleted`, `event ${nimbus.id} c deleted`]);
    assert.equal(groups.list().length, 0);
  } finally {
    cleanup();
  }
});

test('삭제: 없는 그룹과 삭제 중인 프로젝트의 그룹은 지우지 않고, 정리 실패는 기록 삭제를 막지 않는다', async () => {
  const { groups, projects, nimbus, cleanupDeps, calls, cleanup } = await setup();
  try {
    const failing = createGroupEditor({
      groups,
      projects,
      closeTerminal: () => Promise.reject(new Error('닫지 못함')),
      hideRepo: () => Promise.reject(new Error('숨기지 못함')),
      removeFolder: () => Promise.reject(new Error('지우지 못함')),
      appendGroupEvent: async (projectId: string, input: { name: string; state: string }) => {
        cleanupDeps.appendGroupEvent(projectId, { groupId: 'x', ...input });
      },
    });
    assert.deepEqual(await failing.remove('nope'), { ok: false, error: GROUP_MISSING_MESSAGE });

    const group = await groups.create({ ...BASE, projectId: nimbus.id, hubCwd: 'C:/ws/nimbus/group_login' });
    await groups.setHubTerminal(group.id, 't-hub');
    await groups.setHubRepo(group.id, 'r-hub');
    await projects.setDeleting(nimbus.id, { startedAt: 's', lastError: null });
    assert.deepEqual(await createGroupEditor({ groups, projects, ...cleanupDeps }).remove(group.id), {
      ok: false,
      error: GROUP_PROJECT_DELETING_MESSAGE,
    });
    assert.ok(groups.get(group.id));

    await projects.setDeleting(nimbus.id, null);
    assert.deepEqual(await failing.remove(group.id), { ok: true, error: null });
    assert.equal(groups.get(group.id), null);
    assert.ok(calls.includes(`event ${nimbus.id} 로그인 deleted`));
  } finally {
    cleanup();
  }
});


test('삭제: Merge 그룹은 Root deleted 사건을 남기지 않고 일반 Feature 그룹은 남긴다', async () => {
  const { groups, nimbus, editor, calls, cleanup } = await setup();
  try {
    const merge = await groups.create({ ...BASE, name: '병합-로그인', preset: 'merge', mergeTarget: { groupId: 'g-login' }, projectId: nimbus.id });
    await editor.remove(merge.id);
    assert.ok(!calls.some((call) => call.includes('병합-로그인')));
    const feature = await groups.create({ ...BASE, name: '결제', preset: 'feature', projectId: nimbus.id });
    await editor.remove(feature.id);
    assert.ok(calls.includes(`event ${nimbus.id} 결제 deleted`));
  } finally {
    cleanup();
  }
});
