import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { slugify } from '../../shared/slug.ts';
import { EMPTY_USAGE, type PiSession, type SessionFileInfo } from '../../shared/contract/pi.ts';
import type { OrcaRunResult } from '../orca/cli.ts';
import type { LaunchRequest } from '../pi/launch.ts';
import { createProjectStore, repoPathKey, validateRepoList, type ProjectStore } from '../state/projects.ts';
import { excludedSessionIds } from '../state/pump-targets.ts';
import { groupSessions } from '../pi/lineage.ts';
import {
  BOT_RESUME_PROMPT,
  NOT_GIT_MESSAGE,
  ORCA_REQUIRED_CREATE_MESSAGE,
  ORCA_REQUIRED_REPO_REMOVE_MESSAGE,
  ORCA_REQUIRED_REPO_USAGE_MESSAGE,
  PROJECT_DELETING_MESSAGE,
  PROJECT_MISSING_MESSAGE,
  botStartError,
  createProjectService,
  usedRepoPathsOf,
  type ProjectServiceDeps,
} from './service.ts';

const ROOT = 'C:/work/spaces';
const REPO_A = 'C:/code/web';
const REPO_B = 'C:/code/api';

type Harness = {
  deps: ProjectServiceDeps;
  projects: ProjectStore;
  calls: string[];
  launches: LaunchRequest[];
  closed: string[];
  cleanup: () => void;
  state: {
    reachable: boolean;
    folderNames: string[];
    notGit: Set<string>;
    registerError: string | null;
    launchError: string | null;
    sessionFiles: Set<string>;
    used: string[];
    now: number;
    existing: boolean;
  };
};

function harness(): Harness {
  const dir = mkdtempSync(join(tmpdir(), 'gpd-service-'));
  const projects = createProjectStore(join(dir, 'projects.json'));
  const calls: string[] = [];
  const launches: LaunchRequest[] = [];
  const closed: string[] = [];
  const state: Harness['state'] = {
    reachable: true,
    folderNames: [],
    notGit: new Set(),
    registerError: null,
    launchError: null,
    sessionFiles: new Set(),
    used: [],
    now: Date.parse('2026-12-06T10:00:00Z'),
    existing: false,
  };
  let counter = 0;
  let terminals = 0;
  const deps: ProjectServiceDeps = {
    projects,
    workspaceRoot: ROOT,
    orcaReachable: () => state.reachable,
    orcaRepos: () => [{ path: REPO_A, repoId: 'repo-a' }],
    listFolderNames: async () => state.folderNames,
    gitTopLevel: async (path) => (state.notGit.has(path) ? null : path),
    ensureFolder: async (path) => {
      calls.push(`ensureFolder ${path}`);
      return { existed: state.existing };
    },
    removeFolderIfEmpty: async (path) => {
      calls.push(`removeFolder ${path}`);
    },
    registerFolder: async (path): Promise<OrcaRunResult<{ repoId: string }>> => {
      calls.push(`registerFolder ${path}`);
      return state.registerError === null ? { ok: true, result: { repoId: 'folder-repo' } } : { ok: false, error: state.registerError };
    },
    hideRepo: async (repoId) => {
      calls.push(`hideRepo ${repoId}`);
      return { ok: true, result: undefined };
    },
    usedRepoPaths: () => state.used,
    launch: async (req) => {
      calls.push(`launch ${req.role}`);
      launches.push(req);
      if (state.launchError !== null) return { ok: false, error: state.launchError };
      return { ok: true, result: { sessionId: req.sessionId ?? 'unexpected', terminalId: `term-${(terminals += 1)}` } };
    },
    closeTerminal: async (terminalId) => {
      closed.push(terminalId);
    },
    sessionFileExists: (sessionId) => state.sessionFiles.has(sessionId),
    cliPath: () => 'C:/app/cli.ts',
    now: () => state.now,
    newSessionId: () => `bot-session-${(counter += 1)}`,
  };
  return { deps, projects, calls, launches, closed, state, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function file(sessionId: string, cwd: string): SessionFileInfo {
  return { sessionId, filePath: `C:/sessions/${sessionId}.jsonl`, cwd, parentSessionId: null, createdAt: '2026-12-06T09:00:00Z', mtimeMs: 1, sizeBytes: 1 };
}

function session(id: string, cwd: string, overrides: Partial<PiSession> = {}): PiSession {
  return {
    id,
    groupId: 'p_x',
    title: id,
    worktreeId: cwd,
    model: null,
    state: 'running',
    startedAt: '2026-12-06T09:00:00Z',
    lastActivityAt: '2026-12-06T09:00:00Z',
    usage: EMPTY_USAGE,
    parentSessionId: null,
    isAudit: false,
    isHub: false,
    filePath: null,
    pendingLaunch: false,
    ...overrides,
  };
}

test('만들기: 폴더 등록 → 레코드 → 봇 시작 순서로 하고 프로젝트 폴더는 <루트>/<슬러그>다', async () => {
  const h = harness();
  try {
    const service = createProjectService(h.deps);
    const result = await service.create({ name: ' Nimbus 웹 ', repos: [REPO_A, REPO_B] });
    assert.equal(result.ok, true);
    assert.equal(result.error, null);
    assert.equal(result.botError, null);
    const folder = `${ROOT}/${slugify('Nimbus 웹')}`.replace(/\//g, '\\');
    assert.deepEqual(h.calls.map((call) => call.replace(/\//g, '\\')), [
      `ensureFolder ${folder}`,
      `registerFolder ${folder}`,
      'launch bot',
    ]);
    const project = h.projects.get(result.projectId ?? '');
    assert.ok(project !== null);
    assert.equal(project.name, 'Nimbus 웹');
    assert.equal(project.slug, slugify('Nimbus 웹'));
    assert.equal(project.folderRepoId, 'folder-repo');
    assert.deepEqual(project.repos.map((repo) => repo.orcaRepoId), ['repo-a', null]);
    assert.equal(project.botSessionId, 'bot-session-1');
    assert.equal(project.botTerminalId, 'term-1');
  } finally {
    h.cleanup();
  }
});

test('만들기: 봇은 role bot, 프로젝트 폴더 cwd, 같은 세션 id 로 시작하고 지시문에 프로젝트 정보가 있다', async () => {
  const h = harness();
  try {
    const service = createProjectService(h.deps);
    await service.create({ name: 'Nimbus 웹', repos: [REPO_A] });
    const request = h.launches[0];
    assert.ok(request !== undefined);
    assert.equal(request.role, 'bot');
    assert.equal(request.sessionId, 'bot-session-1');
    assert.equal(request.title, 'Nimbus 웹 · Bot');
    assert.equal(request.resume, undefined);
    const system = typeof request.systemPrompt === 'function' ? request.systemPrompt('bot-session-1') : request.systemPrompt;
    const stored = h.projects.list()[0];
    assert.ok(stored !== undefined && stored.repos[0] !== undefined);
    assert.ok(typeof system === 'string' && system.includes('bot-session-1') && system.includes('Nimbus 웹') && system.includes(stored.repos[0].path));
    assert.equal(request.cwd, stored.folder);
    assert.ok(typeof system === 'string' && system.includes('C:/app/cli.ts'));
  } finally {
    h.cleanup();
  }
});

test('만들기: 봇 시작이 실패해도 프로젝트는 남고 botError 를 돌려주며 세션 id 는 저장된다', async () => {
  const h = harness();
  try {
    h.state.launchError = 'orca: terminal create 실패';
    const service = createProjectService(h.deps);
    const result = await service.create({ name: 'Nimbus 웹', repos: [REPO_A] });
    assert.equal(result.ok, true);
    assert.equal(result.botError, botStartError('orca: terminal create 실패'));
    const project = h.projects.get(result.projectId ?? '');
    assert.ok(project !== null);
    assert.equal(project.botSessionId, 'bot-session-1');
    assert.equal(project.botTerminalId, null);
  } finally {
    h.cleanup();
  }
});

test('만들기: 검증 오류는 아무것도 만들지 않는다(이름·저장소·git·Orca)', async () => {
  const h = harness();
  try {
    const service = createProjectService(h.deps);
    assert.equal((await service.create({ name: '  ', repos: [REPO_A] })).error, '프로젝트 이름을 입력하세요.');
    assert.equal((await service.create({ name: 'A', repos: [] })).error, '저장소를 하나 이상 추가하세요.');
    assert.equal((await service.create({ name: 'A', repos: [REPO_A, REPO_A] })).error, '이미 추가한 저장소입니다.');
    h.state.notGit.add(REPO_B);
    assert.equal((await service.create({ name: 'A', repos: [REPO_B] })).error, NOT_GIT_MESSAGE);
    h.state.reachable = false;
    assert.equal((await service.create({ name: 'A', repos: [REPO_A] })).error, ORCA_REQUIRED_CREATE_MESSAGE);
    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.projects.list(), []);
  } finally {
    h.cleanup();
  }
});

test('만들기: 같은 이름·같은 작업 폴더(디스크·Orca 저장소 폴더)는 거부한다', async () => {
  const h = harness();
  try {
    const service = createProjectService(h.deps);
    assert.equal((await service.create({ name: 'Nimbus', repos: [REPO_A] })).ok, true);
    assert.equal((await service.create({ name: 'Nimbus', repos: [REPO_A] })).error, '이미 있는 프로젝트 이름입니다.');
    h.state.folderNames = ['Billing'];
    assert.equal((await service.create({ name: 'billing', repos: [REPO_A] })).error, '같은 이름의 작업 폴더가 이미 있습니다.');
    // Orca 에 등록된 저장소 폴더 이름(web)과 슬러그가 같으면 거부한다.
    assert.equal((await service.create({ name: 'web', repos: [REPO_B] })).error, '같은 이름의 작업 폴더가 이미 있습니다.');
  } finally {
    h.cleanup();
  }
});

test('만들기: 폴더를 Orca 에 등록하지 못하면 우리가 만든 빈 폴더를 되돌리고 레코드는 만들지 않는다', async () => {
  const h = harness();
  try {
    h.state.registerError = 'selector_not_found';
    const service = createProjectService(h.deps);
    const result = await service.create({ name: 'Nimbus', repos: [REPO_A] });
    assert.equal(result.ok, false);
    assert.equal(result.error, '프로젝트 폴더를 Orca에 등록하지 못했습니다: selector_not_found');
    assert.ok(h.calls.some((call) => call.startsWith('removeFolder ')));
    assert.deepEqual(h.projects.list(), []);
    // 이미 있던 폴더는 지우지 않는다.
    h.calls.length = 0;
    h.state.existing = true;
    await service.create({ name: 'Nimbus', repos: [REPO_A] });
    assert.ok(!h.calls.some((call) => call.startsWith('removeFolder ')));
  } finally {
    h.cleanup();
  }
});

test('만들기: 프로젝트 기록을 못 만들면 등록을 숨기고 우리가 만든 폴더를 되돌린다(검토 04c R-15)', async () => {
  const h = harness();
  try {
    const failing = { ...h.projects, async create(): Promise<never> { throw new Error('projects.json 을 읽을 수 없어 저장하지 않습니다'); } };
    const service = createProjectService({ ...h.deps, projects: failing as typeof h.projects });
    const result = await service.create({ name: 'Nimbus', repos: [REPO_A] });
    assert.equal(result.ok, false);
    assert.ok(result.error?.includes('저장하지 않습니다'));
    assert.ok(h.calls.includes('hideRepo folder-repo'));
    assert.ok(h.calls.some((call) => call.startsWith('removeFolder ')));
    assert.ok(!h.calls.includes('launch bot'));
  } finally {
    h.cleanup();
  }
});

async function created(h: Harness) {
  const service = createProjectService(h.deps);
  const result = await service.create({ name: 'Nimbus 웹', repos: [REPO_A, REPO_B] });
  assert.equal(result.ok, true);
  h.calls.length = 0;
  h.launches.length = 0;
  return { service, projectId: result.projectId ?? '' };
}

test('편집: 이름을 바꿔도 슬러그·폴더·봇 세션은 그대로이고 새 저장소는 git 검사를 받는다', async () => {
  const h = harness();
  try {
    const { service, projectId } = await created(h);
    const before = h.projects.get(projectId);
    assert.ok(before !== null);
    const renamed = await service.update({ projectId, name: 'Nimbus Web', repos: [REPO_A, REPO_B] });
    assert.deepEqual(renamed, { ok: true, error: null });
    const after = h.projects.get(projectId);
    assert.ok(after !== null);
    assert.equal(after.name, 'Nimbus Web');
    assert.equal(after.slug, before.slug);
    assert.equal(after.folder, before.folder);
    assert.equal(after.botSessionId, before.botSessionId);
    h.state.notGit.add('C:/code/docs');
    assert.equal((await service.update({ projectId, name: 'Nimbus Web', repos: [REPO_A, 'C:/code/docs'] })).error, NOT_GIT_MESSAGE);
    assert.equal((await service.update({ projectId, name: 'Nimbus Web', repos: [REPO_A, 'C:/code/ui'] })).ok, true);
    assert.deepEqual(h.projects.get(projectId)?.repos.map((repo) => repo.path), [REPO_A, 'C:/code/ui'].map((p) => p.replace(/\//g, '\\')));
  } finally {
    h.cleanup();
  }
});

test('편집: 워크트리가 쓰는 저장소는 빼지 못하고, 이름·저장소 규칙은 만들 때와 같다', async () => {
  const h = harness();
  try {
    const { service, projectId } = await created(h);
    h.state.used = [REPO_B, REPO_B];
    assert.equal((await service.update({ projectId, name: 'Nimbus 웹', repos: [REPO_A] })).error, '워크트리 2개가 사용 중이라 제거할 수 없습니다');
    h.state.used = [];
    assert.equal((await service.update({ projectId, name: 'Nimbus 웹', repos: [] })).error, '저장소를 하나 이상 남기세요.');
    assert.equal((await service.update({ projectId, name: '   ', repos: [REPO_A] })).error, '프로젝트 이름을 입력하세요.');
    assert.equal((await service.create({ name: 'Other', repos: [REPO_A] })).ok, true);
    assert.equal((await service.update({ projectId, name: 'other', repos: [REPO_A] })).error, '같은 이름의 작업 폴더가 이미 있습니다.', '대소문자만 다른 이름은 슬러그가 같아 폴더가 겹친다');
    assert.equal((await service.update({ projectId, name: 'Other', repos: [REPO_A] })).error, '이미 있는 프로젝트 이름입니다.');
    assert.equal((await service.update({ projectId: 'nope', name: 'x', repos: [REPO_A] })).error, PROJECT_MISSING_MESSAGE);
  } finally {
    h.cleanup();
  }
});

test('편집(결정 42): Orca 에 연결되지 않으면 저장소를 빼지 못하지만 이름 변경·저장소 추가는 된다', async () => {
  const h = harness();
  try {
    const { service, projectId } = await created(h);
    assert.equal((await service.update({ projectId, name: 'Nimbus 웹', repos: [REPO_A, REPO_B, 'C:/code/ui'] })).ok, true);
    h.state.reachable = false;
    assert.equal((await service.update({ projectId, name: 'Nimbus 웹', repos: [REPO_A, REPO_B] })).error, ORCA_REQUIRED_REPO_REMOVE_MESSAGE);
    assert.equal(h.projects.get(projectId)?.repos.length, 3, '거부하면 저장소 목록은 그대로다');
    assert.equal((await service.update({ projectId, name: 'Nimbus Web', repos: [REPO_A, REPO_B, 'C:/code/ui', 'C:/code/docs'] })).ok, true, '이름 변경·추가는 Orca 가 없어도 된다');
    assert.equal(h.projects.get(projectId)?.name, 'Nimbus Web');
  } finally {
    h.cleanup();
  }
});

test('저장소 검사: 대화상자가 추가 즉시 보이는 오류와 정규화된 경로를 돌려준다', async () => {
  const h = harness();
  try {
    const { service } = await created(h);
    assert.deepEqual(await service.checkRepo({ path: '  ', repos: [] }), { ok: false, error: '저장소 경로를 입력하세요.' });
    assert.deepEqual(await service.checkRepo({ path: REPO_B, repos: [REPO_B] }), { ok: false, error: '이미 추가한 저장소입니다.' });
    h.state.notGit.add('C:/code/docs');
    assert.deepEqual(await service.checkRepo({ path: 'C:/code/docs', repos: [] }), { ok: false, error: NOT_GIT_MESSAGE });
    assert.deepEqual(await service.checkRepo({ path: 'C:/code/nimbus-wep', repos: [] }), { ok: false, error: '같은 이름의 작업 폴더가 이미 있습니다.' });
    const ok = await service.checkRepo({ path: ` ${REPO_B}/ `, repos: [REPO_A] });
    assert.equal(ok.ok, true);
    assert.equal(ok.ok ? repoPathKey(ok.path) : '', repoPathKey(REPO_B));
  } finally {
    h.cleanup();
  }
});

test('저장소 사용 수: 워크트리가 쓰는 프로젝트 저장소만 개수와 함께 돌려준다', async () => {
  const h = harness();
  try {
    const { service, projectId } = await created(h);
    assert.deepEqual(await service.repoUsage(projectId), { ok: true, used: [] });
    h.state.used = [REPO_A, `${REPO_A}/`, 'C:/code/elsewhere'];
    const usage = await service.repoUsage(projectId);
    assert.equal(usage.ok, true);
    assert.deepEqual(usage.ok ? usage.used.map((entry) => entry.count) : [], [2]);
    assert.deepEqual(await service.repoUsage('nope'), { ok: false, error: PROJECT_MISSING_MESSAGE });
    h.state.reachable = false;
    assert.deepEqual(await service.repoUsage(projectId), { ok: false, error: ORCA_REQUIRED_REPO_USAGE_MESSAGE }, '결정 42: Orca 에 연결되지 않으면 사용 수를 모른다');
  } finally {
    h.cleanup();
  }
});

test('편집: 삭제 중인 프로젝트는 고치지 못한다', async () => {
  const h = harness();
  try {
    const { service, projectId } = await created(h);
    await h.projects.setDeleting(projectId, { startedAt: '2026-12-06T10:00:00Z', lastError: null });
    assert.equal((await service.update({ projectId, name: 'x', repos: [REPO_A] })).error, PROJECT_DELETING_MESSAGE);
  } finally {
    h.cleanup();
  }
});

test('봇 다시 시작: 세션 파일이 있으면 같은 id 로 이어 시작하고 옛 터미널을 닫는다', async () => {
  const h = harness();
  try {
    const { service, projectId } = await created(h);
    h.state.sessionFiles.add('bot-session-1');
    assert.deepEqual(await service.restartBot(projectId), { ok: true, error: null });
    assert.deepEqual(h.closed, ['term-1']);
    const request = h.launches[0];
    assert.ok(request !== undefined);
    assert.equal(request.sessionId, 'bot-session-1');
    assert.deepEqual(request.resume, { prompt: BOT_RESUME_PROMPT });
    assert.equal(h.projects.get(projectId)?.botTerminalId, 'term-2');
  } finally {
    h.cleanup();
  }
});

test('봇 다시 시작: 세션 파일이 없으면 처음부터 같은 id 로 시작한다', async () => {
  const h = harness();
  try {
    const { service, projectId } = await created(h);
    assert.deepEqual(await service.restartBot(projectId), { ok: true, error: null });
    const request = h.launches[0];
    assert.ok(request !== undefined);
    assert.equal(request.sessionId, 'bot-session-1');
    assert.equal(request.resume, undefined);
  } finally {
    h.cleanup();
  }
});

test('봇 다시 시작: 시작 실패·없는 프로젝트·삭제 중 프로젝트는 오류 결과이고 삭제 중에는 시작하지 않는다', async () => {
  const h = harness();
  try {
    const { service, projectId } = await created(h);
    h.state.launchError = 'boom';
    assert.deepEqual(await service.restartBot(projectId), { ok: false, error: botStartError('boom') });
    assert.equal((await service.restartBot('nope')).error, PROJECT_MISSING_MESSAGE);
    h.launches.length = 0;
    h.state.launchError = null;
    await h.projects.setDeleting(projectId, { startedAt: '2026-12-06T10:00:00Z', lastError: null });
    assert.equal((await service.restartBot(projectId)).error, PROJECT_DELETING_MESSAGE);
    assert.equal(h.launches.length, 0);
  } finally {
    h.cleanup();
  }
});

test('봇 시작: 띄우는 동안 삭제가 시작되면 띄운 봇을 닫고 기록하지 않는다(검토 04c R-03)', async () => {
  const h = harness();
  try {
    const { projectId } = await created(h);
    const before = h.projects.get(projectId)?.botTerminalId ?? null;
    const deps: ProjectServiceDeps = {
      ...h.deps,
      launch: async (req) => {
        await h.projects.setDeleting(projectId, { startedAt: '2026-12-06T10:00:00Z', lastError: null });
        return h.deps.launch(req);
      },
    };
    const racing = createProjectService(deps);
    const result = await racing.restartBot(projectId);
    assert.equal(result.ok, false);
    assert.ok(result.error?.includes(PROJECT_DELETING_MESSAGE));
    assert.equal(h.closed.length >= 1, true);
    assert.equal(h.projects.get(projectId)?.botTerminalId ?? null, before);
  } finally {
    h.cleanup();
  }
});

test('ensureBot: 봇 세션이 살아 있으면 아무것도 하지 않는다', async () => {
  const h = harness();
  try {
    const { service, projectId } = await created(h);
    const folder = h.projects.get(projectId)?.folder ?? '';
    await service.ensureBot(projectId, [session('bot-session-1', folder)]);
    assert.equal(h.launches.length, 0);
  } finally {
    h.cleanup();
  }
});

test('ensureBot: 프로젝트 폴더의 다른 세션은 채택하지 않고(결정 35) 기록된 id 로 새로 시작하되 1분 안에는 다시 시도하지 않는다', async () => {
  const h = harness();
  try {
    const { service, projectId } = await created(h);
    const folder = h.projects.get(projectId)?.folder ?? '';
    const recorded = h.projects.get(projectId)?.botSessionId ?? null;
    assert.ok(recorded !== null);
    // 사용자가 프로젝트 폴더에서 직접 띄운 세션이 있어도 기록된 봇 세션 id 를 바꾸지 않는다.
    await service.ensureBot(projectId, [session('user-direct', folder)]);
    assert.equal(h.projects.get(projectId)?.botSessionId, recorded);
    // create 가 방금 시도했으므로(같은 시각) 재시도 대기다.
    assert.equal(h.launches.length, 0);
    h.state.now += 61_000;
    await service.ensureBot(projectId, [session('user-direct', folder)]);
    assert.equal(h.launches.length, 1);
    assert.equal(h.launches[0]?.sessionId, recorded, '같은 세션 id 로 새로 시작한다');
    assert.equal(h.projects.get(projectId)?.botSessionId, recorded);
    assert.deepEqual(h.closed, ['term-1'], '이전 터미널은 닫는다');
    h.state.now += 10_000;
    await service.ensureBot(projectId, []);
    assert.equal(h.launches.length, 1);
  } finally {
    h.cleanup();
  }
});

test('ensureBot(검토 04e R-02): 봇 세션 파일이 있으면 같은 세션 id 로 이어 시작하고(처음 프롬프트를 다시 넣지 않는다), 없으면 새로 시작한다', async () => {
  const h = harness();
  try {
    const { service, projectId } = await created(h);
    h.state.now += 61_000;
    h.state.sessionFiles.add('bot-session-1');
    await service.ensureBot(projectId, []);
    assert.equal(h.launches.length, 1);
    assert.equal(h.launches[0]?.sessionId, 'bot-session-1');
    assert.deepEqual(h.launches[0]?.resume, { prompt: BOT_RESUME_PROMPT });
    // 세션 파일이 없으면 새 시작(첫 프롬프트)이다.
    h.state.sessionFiles.clear();
    h.state.now += 61_000;
    await service.ensureBot(projectId, []);
    assert.equal(h.launches.length, 2);
    assert.equal(h.launches[1]?.resume, undefined);
  } finally {
    h.cleanup();
  }
});

test('ensureBot: 삭제 중인 프로젝트·Orca 연결 없음·없는 프로젝트는 건너뛴다', async () => {
  const h = harness();
  try {
    const { service, projectId } = await created(h);
    h.state.now += 61_000;
    h.state.reachable = false;
    await service.ensureBot(projectId, []);
    h.state.reachable = true;
    await service.ensureBot('nope', []);
    await h.projects.setDeleting(projectId, { startedAt: '2026-12-06T10:00:00Z', lastError: null });
    await service.ensureBot(projectId, []);
    assert.equal(h.launches.length, 0);
  } finally {
    h.cleanup();
  }
});

test('봇 세션 id 는 시작 전에 저장되어 계보에서 제외된다(검토 L5)', async () => {
  const h = harness();
  try {
    h.state.launchError = 'boom';
    const service = createProjectService(h.deps);
    const result = await service.create({ name: 'Nimbus', repos: [REPO_A] });
    const project = h.projects.get(result.projectId ?? '');
    assert.ok(project !== null);
    const group = { id: 'g1', projectId: project.id };
    assert.deepEqual(excludedSessionIds(group, h.projects.list()), ['bot-session-1']);
    const groupFolder = `${project.folder}/feature`;
    const files = [file('bot-session-1', project.folder), file('hub-1', groupFolder)];
    const base = { groupId: 'g1', groupRoots: [groupFolder], primarySessionId: 'hub-1' };
    // 그룹의 허브는 기록된 세션 id 로만 정한다(결정 32): 프로젝트 폴더의 봇은 제외하지 않아도 계보에 들어오지 않는다.
    assert.deepEqual(groupSessions(files, base).map((item) => item.id), ['hub-1']);
    assert.deepEqual(groupSessions(files, { ...base, excludeSessionIds: excludedSessionIds(group, h.projects.list()) }).map((item) => item.id), ['hub-1']);
  } finally {
    h.cleanup();
  }
});

test('usedRepoPathsOf: 이 프로젝트 그룹의 워크트리만 저장소 경로로 바꿔 센다', () => {
  const groups = [
    { projectId: 'p1', worktreeIds: ['w1', 'w2', 'w3'] },
    { projectId: 'p2', worktreeIds: ['w4'] },
    { projectId: null, worktreeIds: ['w5'] },
  ];
  const paths: Record<string, string | null> = { w1: REPO_A, w2: REPO_A, w3: 'C:/code/ui', w4: REPO_B, w5: REPO_B };
  const project = { id: 'p1', repos: [{ path: REPO_A, orcaRepoId: null }, { path: REPO_B, orcaRepoId: null }] };
  assert.deepEqual(usedRepoPathsOf(project, groups, (id) => paths[id] ?? null), [REPO_A, REPO_A, 'C:/code/ui']);
});

test('usedRepoPathsOf(결정 42): 저장소를 알 수 없는 워크트리는 프로젝트의 모든 저장소를 쓰는 것으로 센다', () => {
  const groups = [{ projectId: 'p1', worktreeIds: ['w1', 'w2'] }];
  const project = { id: 'p1', repos: [{ path: REPO_A, orcaRepoId: null }, { path: REPO_B, orcaRepoId: null }] };
  const used = usedRepoPathsOf(project, groups, (id) => (id === 'w1' ? REPO_A : null));
  assert.deepEqual(used, [REPO_A, REPO_A, REPO_B]);
  assert.equal(validateRepoList([REPO_A], used, 'edit'), '워크트리 1개가 사용 중이라 제거할 수 없습니다', 'REPO_B 는 미해석 워크트리 때문에 사용 중이다');
});
