import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  PROJECT_FOLDER_TAKEN_MESSAGE,
  PROJECT_NAME_DUPLICATE_MESSAGE,
  PROJECT_NAME_EMPTY_MESSAGE,
  PROJECT_NAME_FORBIDDEN_MESSAGE,
  PROJECT_SLUG_EMPTY_MESSAGE,
  REPO_DUPLICATE_MESSAGE,
  REPO_LIST_EMPTY_CREATE_MESSAGE,
  REPO_LIST_EMPTY_EDIT_MESSAGE,
  REPO_PATH_EMPTY_MESSAGE,
  REPO_PATH_RELATIVE_MESSAGE,
  createProjectStore,
  normalizeRepoPath,
  repoPathKey,
  takenFolderNames,
  validateProjectName,
  validateRepoAdd,
  validateRepoList,
  type ProjectRecord,
} from './projects.ts';

function tempFile(): { file: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'gpd-projects-'));
  return { file: join(dir, 'projects.json'), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function record(overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  return {
    id: 'p_1',
    name: 'Nimbus 웹',
    slug: 'nimbus-web',
    folder: 'C:/work/nimbus-web',
    folderRepoId: null,
    repos: [],
    botSessionId: null,
    botTerminalId: null,
    knowledgeSessionId: null,
    knowledgeTerminalId: null,
    deleting: null,
    createdAt: '2026-12-06T00:00:00.000Z',
    querySessions: {},
    ...overrides,
  };
}

test('저장소: 만들기·수정·봇 기록·삭제 표시·제거가 파일에 남고 다시 읽힌다', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createProjectStore(file);
    assert.deepEqual(store.list(), []);
    const created = await store.create({ name: 'Nimbus 웹', slug: 'nimbus-web', folder: 'C:/work/nimbus-web', repos: [{ path: 'C:/repos/web', orcaRepoId: null }] });
    assert.match(created.id, /^p_[0-9a-z]+$/);
    assert.equal(created.botSessionId, null);
    assert.equal(created.deleting, null);
    await store.update(created.id, { name: 'Nimbus 웹 2', folderRepoId: 'repo-1', repos: [{ path: 'C:/repos/web', orcaRepoId: 'r1' }] });
    await store.setBot(created.id, { sessionId: 'sess-bot', terminalId: 'term-bot' });
    await store.setDeleting(created.id, { startedAt: '2026-12-06T01:00:00.000Z', lastError: null });

    const reopened = createProjectStore(file);
    const loaded = reopened.get(created.id);
    assert.ok(loaded);
    assert.equal(loaded.name, 'Nimbus 웹 2');
    assert.equal(loaded.slug, 'nimbus-web', '이름을 바꿔도 슬러그는 그대로다');
    assert.equal(loaded.folder, 'C:/work/nimbus-web');
    assert.equal(loaded.folderRepoId, 'repo-1');
    assert.equal(loaded.botSessionId, 'sess-bot');
    assert.equal(loaded.botTerminalId, 'term-bot');
    assert.deepEqual(loaded.repos, [{ path: 'C:/repos/web', orcaRepoId: 'r1' }]);
    assert.deepEqual(loaded.deleting, { startedAt: '2026-12-06T01:00:00.000Z', lastError: null });

    // 앞선 시도가 남긴 브랜치 목록은 다시 읽어도 남는다(검토 04d M-1).
    const branches = [{ repoPath: 'C:/repos/web', branch: 'feat/a', force: true }];
    await reopened.setDeleting(created.id, { startedAt: 's', lastError: '삭제하지 못했습니다: x', branches });
    assert.deepEqual(createProjectStore(file).get(created.id)?.deleting?.branches, branches);

    await reopened.setDeleting(created.id, null);
    assert.equal(reopened.get(created.id)?.deleting, null);
    await reopened.remove(created.id);
    assert.deepEqual(createProjectStore(file).list(), []);
  } finally {
    cleanup();
  }
});

test('저장소: 프로젝트 질의자 기록을 저장·클리어하고 이름이 없는 값은 버린다(질의자세션 2단계)', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createProjectStore(file);
    const project = await store.create({ name: 'Nimbus', slug: 'nimbus', folder: 'C:/w/n', repos: [] });
    await store.setQuerySession(project.id, 'q-1', { name: '의존성조사', terminalId: 'term-q' });
    assert.deepEqual(createProjectStore(file).get(project.id)?.querySessions, { 'q-1': { name: '의존성조사', terminalId: 'term-q' } });
    await store.setQuerySession(project.id, 'q-1', { name: '의존성조사', terminalId: null });
    assert.equal(store.get(project.id)?.querySessions['q-1']?.terminalId, null);
    await store.forgetQuerySession(project.id, 'q-1');
    assert.deepEqual(createProjectStore(file).get(project.id)?.querySessions, {});

    writeFileSync(
      file,
      JSON.stringify({ version: 1, projects: [{ ...record(), querySessions: { good: { name: '조사', terminalId: 't' }, bad: { terminalId: 't' }, junk: 7 } }] }),
      'utf8',
    );
    assert.deepEqual(createProjectStore(file).list()[0]?.querySessions, { good: { name: '조사', terminalId: 't' } });
  } finally {
    cleanup();
  }
});

test('저장소: 같은 밀리초에 만든 프로젝트도 id 가 겹치지 않는다', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createProjectStore(file);
    const a = await store.create({ name: 'A', slug: 'a', folder: 'C:/w/a', repos: [] });
    const b = await store.create({ name: 'B', slug: 'b', folder: 'C:/w/b', repos: [] });
    assert.notEqual(a.id, b.id);
  } finally {
    cleanup();
  }
});

test('저장소: 파일이 없으면 빈 목록으로 시작하고 쓸 수 있다(처음 실행)', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createProjectStore(file);
    assert.deepEqual(store.list(), []);
    assert.equal(store.loadError(), null);
    assert.equal(store.missing(), true);
    await store.create({ name: 'A', slug: 'a', folder: 'C:/w/a', repos: [] });
    assert.equal(store.missing(), false, '한 번 쓰면 파일이 생긴다');
    const reread = createProjectStore(file);
    assert.equal(reread.list().length, 1);
    assert.equal(reread.missing(), false);
  } finally {
    cleanup();
  }
});

test('저장소: 깨진 JSON·모양이 다른 JSON 은 덮어쓰지 않는다 — 복사본을 남기고 쓰기를 거부한다(검토 04b H1)', async () => {
  for (const [label, content] of [
    ['깨진 JSON', '{ not json'],
    ['모양이 다른 JSON', JSON.stringify({ version: 1, projects: 'x' })],
    ['배열 루트', '[]'],
  ] as const) {
    const { file, cleanup } = tempFile();
    try {
      writeFileSync(file, content, 'utf8');
      const store = createProjectStore(file);
      assert.deepEqual(store.list(), [], label);
      const reason = store.loadError();
      assert.ok(reason?.includes('projects.json'), label + ': 사유가 있어야 한다');
      for (const write of [
        () => store.create({ name: 'A', slug: 'a', folder: 'C:/w/a', repos: [] }),
        () => store.update('p_x', { name: 'B' }),
        () => store.setBot('p_x', { sessionId: 's', terminalId: 't' }),
        () => store.setDeleting('p_x', null),
        () => store.remove('p_x'),
      ]) {
        await assert.rejects(write(), /projects\.json 을 읽을 수 없어 저장하지 않습니다/, label);
      }
      assert.equal(readFileSync(file, 'utf8'), content, label + ': 원본은 그대로여야 한다');
      const copies = readdirSync(dirname(file)).filter((name) => name.includes('.broken-'));
      assert.equal(copies.length, 1, label + ': 복사본 하나');
      assert.equal(readFileSync(join(dirname(file), copies[0] ?? ''), 'utf8'), content, label + ': 복사본 내용');
    } finally {
      cleanup();
    }
  }
});

test('저장소: 쓰기가 한 번 실패해도 다음 쓰기는 이어서 성공하고 메모리는 디스크와 맞는다(검토 04b M3)', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createProjectStore(file);
    const kept = await store.create({ name: 'A', slug: 'a', folder: 'C:/w/a', repos: [] });
    // 쓰기 대상 .tmp 자리를 폴더로 막아 한 번만 실패시킨다.
    const blocker = file + '.tmp';
    mkdirSync(blocker);
    await assert.rejects(store.create({ name: 'B', slug: 'b', folder: 'C:/w/b', repos: [] }));
    assert.deepEqual(store.list().map((p) => p.name), ['A'], '실패한 변경은 메모리에서도 되돌린다');
    rmSync(blocker, { recursive: true });
    const next = await store.create({ name: 'C', slug: 'c', folder: 'C:/w/c', repos: [] });
    assert.notEqual(next.id, kept.id);
    assert.deepEqual(createProjectStore(file).list().map((p) => p.name), ['A', 'C']);
  } finally {
    cleanup();
  }
});

test('저장소: 필드가 빠진 레코드는 기본값을 채우고 식별 필드가 없는 항목은 버린다', () => {
  const { file, cleanup } = tempFile();
  try {
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        projects: [
          { id: 'p_a', name: 'A', slug: 'a', folder: 'C:/w/a', repos: [{ path: 'C:/r/x' }, { nope: 1 }], deleting: { startedAt: 's' } },
          { id: 'p_b', name: 'B' },
          'junk',
        ],
      }),
      'utf8',
    );
    const list = createProjectStore(file).list();
    assert.equal(list.length, 1);
    assert.deepEqual(list[0], {
      id: 'p_a',
      name: 'A',
      slug: 'a',
      folder: 'C:/w/a',
      folderRepoId: null,
      repos: [{ path: 'C:/r/x', orcaRepoId: null }],
      botSessionId: null,
      botTerminalId: null,
      knowledgeSessionId: null,
      knowledgeTerminalId: null,
      querySessions: {},
      deleting: { startedAt: 's', lastError: null },
      createdAt: '',
    });
  } finally {
    cleanup();
  }
});

test('저장소: 쓰기는 tmp 파일을 남기지 않고 JSON 한 벌만 쓴다', async () => {
  const { file, cleanup } = tempFile();
  try {
    const store = createProjectStore(file);
    await store.create({ name: 'A', slug: 'a', folder: 'C:/w/a', repos: [] });
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { version: number; projects: unknown[] };
    assert.equal(saved.version, 1);
    assert.equal(saved.projects.length, 1);
  } finally {
    cleanup();
  }
});

test('normalizeRepoPath·repoPathKey: 끝 구분자와 대소문자·구분자 차이를 같게 본다', () => {
  assert.equal(normalizeRepoPath('C:\\Repos\\Web\\'), normalizeRepoPath('C:\\Repos\\Web'));
  assert.equal(normalizeRepoPath('  C:\\Repos\\Web  '), normalizeRepoPath('C:\\Repos\\Web'));
  assert.equal(repoPathKey('C:/repos/web', 'win32'), repoPathKey('c:\\Repos\\WEB\\', 'win32'));
  assert.notEqual(repoPathKey('/repos/Web', 'linux'), repoPathKey('/repos/web', 'linux'));
});

test('validateProjectName: 빈 값·금지 문자·빈 슬러그·중복·작업 폴더 겹침 순서와 문구', () => {
  const projects = [record({ id: 'p_1', name: 'Nimbus 웹', slug: 'nimbus-web' })];
  const taken = takenFolderNames(projects, ['gogaek']);
  assert.equal(validateProjectName('  ', projects, taken), PROJECT_NAME_EMPTY_MESSAGE);
  assert.equal(validateProjectName('a"b', projects, taken), PROJECT_NAME_FORBIDDEN_MESSAGE);
  assert.equal(validateProjectName('a' + String.fromCharCode(10) + 'b', projects, taken), PROJECT_NAME_FORBIDDEN_MESSAGE);
  assert.equal(validateProjectName('!!!', projects, taken), PROJECT_SLUG_EMPTY_MESSAGE);
  for (const reserved of ['con', 'NUL', 'Com1', 'lpt9', 'aux.txt']) {
    assert.equal(validateProjectName(reserved, projects, taken), 'Windows에서 쓸 수 없는 이름입니다.', reserved + ' 은 Windows 예약 장치 이름(결정 29)');
  }
  assert.equal(validateProjectName('console', projects, taken), null);
  assert.equal(validateProjectName('Nimbus 웹', projects, taken), PROJECT_NAME_DUPLICATE_MESSAGE);
  assert.equal(validateProjectName('NIMBUS WEB', projects, taken), PROJECT_FOLDER_TAKEN_MESSAGE, '슬러그가 같으면 폴더 겹침(대소문자 무시)');
  assert.equal(validateProjectName('Gogaek', projects, taken), PROJECT_FOLDER_TAKEN_MESSAGE, 'Orca 저장소 폴더 이름과 겹침');
  assert.equal(validateProjectName('새 프로젝트', projects, taken), null);
});

test('validateProjectName: 이름 변경은 자기 자신과 겹치지 않는다', () => {
  const projects = [record({ id: 'p_1', name: 'Nimbus 웹', slug: 'nimbus-web' }), record({ id: 'p_2', name: 'Ops', slug: 'ops' })];
  assert.equal(validateProjectName('Nimbus 웹', projects, takenFolderNames(projects, [], 'p_1'), 'p_1'), null);
  assert.equal(validateProjectName('Ops', projects, takenFolderNames(projects, [], 'p_1'), 'p_1'), PROJECT_NAME_DUPLICATE_MESSAGE);
});

test('validateProjectName: 프로젝트 이름에는 / 를 쓸 수 있다(폴더는 슬러그가 정한다)', () => {
  assert.equal(validateProjectName('a/b', [], []), null);
});

test('validateRepoList: 생성·편집의 빈 목록 문구, 중복, 사용 중인 저장소 제거', () => {
  assert.equal(validateRepoList([], [], 'create'), REPO_LIST_EMPTY_CREATE_MESSAGE);
  assert.equal(validateRepoList([], [], 'edit'), REPO_LIST_EMPTY_EDIT_MESSAGE);
  assert.equal(validateRepoList(['C:/r/web', 'c:\\R\\web\\'], []), REPO_DUPLICATE_MESSAGE);
  assert.equal(validateRepoList(['C:/r/api'], ['C:/r/web', 'c:/r/WEB']), '워크트리 2개가 사용 중이라 제거할 수 없습니다');
  assert.equal(validateRepoList(['C:/r/api', 'C:/r/web'], ['c:/r/web']), null);
});

test('validateRepoAdd: 빈 경로·이미 추가함·프로젝트 작업 폴더 이름과 같은 폴더', () => {
  const projects = [record({ slug: 'nimbus-web' })];
  assert.equal(validateRepoAdd('   ', projects), REPO_PATH_EMPTY_MESSAGE);
  assert.equal(validateRepoAdd('C:/r/web', projects, ['c:\\R\\web\\']), REPO_DUPLICATE_MESSAGE);
  assert.equal(validateRepoAdd('C:/r/Nimbus-Web', projects), PROJECT_FOLDER_TAKEN_MESSAGE);
  assert.equal(validateRepoAdd('C:/r/web', projects, ['C:/r/api']), null);
});

test('validateRepoAdd(결정 46): 상대 경로·~ 는 거부하고 절대 경로는 통과한다', () => {
  const projects = [record({ slug: 'nimbus-web' })];
  for (const path of ['web', './web', '../r/web', '~/web', 'r/web']) {
    assert.equal(validateRepoAdd(path, projects), REPO_PATH_RELATIVE_MESSAGE, path);
  }
  assert.equal(validateRepoAdd('  C:/r/web  ', projects), null, '앞뒤 공백은 떼고 본다');
  // 검토 04g F7: Windows 의 드라이브 없는 경로(`/x`·`\x`)는 현재 드라이브 기준이라 절대 경로로 보지 않는다. UNC 는 절대다.
  if (process.platform === 'win32') {
    for (const path of ['/r/web', '\\r\\web']) assert.equal(validateRepoAdd(path, projects), REPO_PATH_RELATIVE_MESSAGE, path);
    assert.equal(validateRepoAdd('\\\\server\\share\\web', projects), null);
  } else {
    assert.equal(validateRepoAdd('/r/web', projects), null);
  }
  assert.equal(REPO_PATH_RELATIVE_MESSAGE, '저장소 경로는 절대 경로로 입력하세요.');
});
