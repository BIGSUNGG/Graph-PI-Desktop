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
  createGroupEditor,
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
  const editor = createGroupEditor({ groups, projects, repoPathOfWorktree: (id) => repoOf[id] ?? null });
  return { groups, projects, nimbus, ops, editor, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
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
  const { groups, nimbus, ops, projects, cleanup } = await setup();
  try {
    void ops;
    const editor = createGroupEditor({ groups, projects, repoPathOfWorktree: () => 'C:/Repos/Web/' });
    const group = await groups.create(BASE);
    await groups.linkWorktree(group.id, 'wt-web', 'C:/wt/web');
    const result = await editor.move({ groupId: group.id, projectId: nimbus.id });
    assert.equal(result.ok, process.platform === 'win32');
  } finally {
    cleanup();
  }
});

test('이동: 저장소를 모르는 워크트리는 검사에서 빠진다(알려진 제한)', async () => {
  const { groups, nimbus, editor, cleanup } = await setup();
  try {
    const group = await groups.create(BASE);
    await groups.linkWorktree(group.id, 'wt-unknown', 'C:/wt/u');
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
