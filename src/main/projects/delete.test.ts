import assert from 'node:assert/strict';
import test from 'node:test';
import { repoPathKey as repoKey } from '../state/projects.ts';
import type { Project, ProjectDeletePreview } from '../../shared/contract/bots.ts';
import type { OrcaWorktree } from '../../shared/contract/orca.ts';
import type { OrcaRunResult } from '../orca/cli.ts';
import {
  DELETE_CHANGED_MESSAGE,
  DELETE_NAME_MISMATCH_MESSAGE,
  ORCA_REQUIRED_DELETE_MESSAGE,
  deleteProject,
  executeProjectDelete,
  isStrictlyInside,
  planProjectDelete,
  previewProjectDelete,
  samePreview,
} from './delete.ts';
import type { DeleteFacts, DeleteGroup, DeleteProjectDeps, ProjectDeletePlan } from './delete.ts';

// 경로는 슬래시로 쓴다(Windows 에서도 path.resolve 가 같은 키로 바꾼다).
const ROOT = 'C:/ws';
const SESSIONS = 'C:/home/.pi/agent/sessions';
const DATA = 'C:/data';
const PROJECT_FOLDER = `${ROOT}/nimbus`;

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    name: 'Nimbus',
    slug: 'nimbus',
    folder: PROJECT_FOLDER,
    folderRepoId: 'repo-folder',
    repos: [
      { path: 'C:/repos/web', orcaRepoId: 'r-web' },
      { path: 'C:/repos/api', orcaRepoId: 'r-api' },
    ],
    botSessionId: 'bot-1',
    botTerminalId: 'term-bot',
    knowledgeSessionId: null,
    knowledgeTerminalId: null,
    deleting: null,
    createdAt: '2026-12-06T00:00:00.000Z',
    querySessions: {},
    ...overrides,
  };
}

function group(overrides: Partial<DeleteGroup> = {}): DeleteGroup {
  return {
    id: 'g1',
    name: 'feature',
    worktreeIds: ['wt-web', 'wt-api'],
    worktreeNames: { 'wt-web': '웹', 'wt-api': 'API' },
    hubSessionId: 'hub-1',
    hubTerminalId: 'term-hub',
    hubCwd: `${PROJECT_FOLDER}/group_feature`,
    hubRepoId: 'repo-g1',
    sessionRoles: { 'impl-1': 'implementer' },
    sessionTerminals: { 'impl-1': 'term-impl' },
    ...overrides,
  };
}

function wt(id: string, repoId: string, branch: string, main = false): OrcaWorktree {
  return { id, displayName: id, branch, path: `C:/wt/${id}`, repoId, parentWorktreeId: null, isMainWorktree: main };
}

function facts(overrides: Partial<DeleteFacts> = {}): DeleteFacts {
  return {
    project: project(),
    groups: [group()],
    otherGroups: [],
    worktrees: [
      wt('main-web', 'r-web', 'main', true),
      wt('main-api', 'r-api', 'develop', true),
      wt('wt-web', 'r-web', 'feat/login'),
      wt('wt-api', 'r-api', 'feat/login-api'),
    ],
    repoPathOf: (repoId) => ({ 'r-web': 'C:/repos/web', 'r-api': 'C:/repos/api' })[repoId] ?? null,
    sessionFiles: [
      { id: 'bot-1', filePath: `${SESSIONS}/bot-1.jsonl` },
      { id: 'hub-1', filePath: `${SESSIONS}/hub-1.jsonl` },
      { id: 'impl-1', filePath: `${SESSIONS}/impl-1.jsonl` },
      { id: 'user-own', filePath: `${SESSIONS}/user-own.jsonl` },
    ],
    dirtyPaths: new Set<string>(),
    unmerged: [],
    uncheckedPaths: new Map<string, string>(),
    uncheckedRepos: new Map<string, string>(),
    sessionsRoot: SESSIONS,
    dataDir: DATA,
    ...overrides,
  };
}

test('isStrictlyInside: 안쪽만 true, 자기 자신·바깥·.. 탈출·다른 드라이브는 false', () => {
  assert.equal(isStrictlyInside('C:/ws', 'C:/ws/nimbus'), true);
  assert.equal(isStrictlyInside('C:/ws', 'C:/ws'), false);
  assert.equal(isStrictlyInside('C:/ws', 'C:/ws2/nimbus'), false);
  assert.equal(isStrictlyInside('C:/ws', 'C:/ws/../other'), false);
  assert.equal(isStrictlyInside('C:/ws', 'C:/other'), false);
  if (process.platform === 'win32') {
    assert.equal(isStrictlyInside('C:/ws', 'D:/ws/nimbus'), false);
    assert.equal(isStrictlyInside('C:/WS', 'c:/ws/Nimbus'), true);
  }
});

test('계획: 메인 워크트리와 본 체크아웃의 현재 브랜치는 지우지 않고 제외 항목으로 알린다', () => {
  const plan = planProjectDelete(facts());
  assert.deepEqual(plan.worktrees.map((w) => w.id), ['wt-web', 'wt-api']);
  assert.deepEqual(plan.branches.map((b) => b.branch), ['feat/login', 'feat/login-api']);
  assert.deepEqual(plan.preview.excluded, [
    { kind: 'main-worktree', name: 'web' },
    { kind: 'main-branch', name: 'web · main' },
    { kind: 'main-worktree', name: 'api' },
    { kind: 'main-branch', name: 'api · develop' },
  ]);
});

test('계획: 워크트리 브랜치가 본 체크아웃의 현재 브랜치와 같으면 브랜치는 지우지 않는다', () => {
  const plan = planProjectDelete(
    facts({ worktrees: [wt('main-web', 'r-web', 'main', true), wt('wt-web', 'r-web', 'main')], groups: [group({ worktreeIds: ['wt-web'] })] }),
  );
  assert.equal(plan.worktrees.length, 1);
  assert.deepEqual(plan.branches, []);
});

test('계획: 이미 Orca 에 없는 워크트리와 다른 그룹과 겹치는 id 는 한 번만 센다', () => {
  const plan = planProjectDelete(
    facts({ groups: [group({ worktreeIds: ['wt-web', 'gone'] }), group({ id: 'g2', worktreeIds: ['wt-web'] })] }),
  );
  assert.deepEqual(plan.worktrees.map((w) => w.id), ['wt-web']);
  assert.equal(plan.preview.groups, 2);
});

test('계획: 미커밋 변경이 있는 워크트리와 병합되지 않은 브랜치를 목록으로 알린다', () => {
  const plan = planProjectDelete(
    facts({
      dirtyPaths: new Set(['C:/wt/wt-api']),
      unmerged: [{ repoPath: 'C:/repos/web', branch: 'feat/login' }, { repoPath: 'C:/repos/api', branch: 'unrelated' }],
    }),
  );
  assert.deepEqual(plan.preview.dirty, [{ name: 'API', branch: 'feat/login-api', path: 'C:/wt/wt-api' }]);
  assert.deepEqual(plan.preview.unmerged, [{ repo: 'web', branch: 'feat/login' }]);
});

test('계획(결정 22): 앱이 기록한 세션 파일만 지우고 사용자가 직접 띄운 세션은 남긴다', () => {
  const plan = planProjectDelete(facts());
  assert.deepEqual(plan.sessionFiles, [`${SESSIONS}/bot-1.jsonl`, `${SESSIONS}/hub-1.jsonl`, `${SESSIONS}/impl-1.jsonl`]);
  assert.ok(!plan.sessionFiles.some((file) => file.includes('user-own')));
});

test('계획: pi 세션 폴더 밖의 세션 파일 경로는 지우지 않고 따로 알린다', () => {
  const plan = planProjectDelete(
    facts({ sessionFiles: [{ id: 'bot-1', filePath: 'C:/Users/me/Documents/secret.jsonl' }, { id: 'hub-1', filePath: `${SESSIONS}/../escape.jsonl` }] }),
  );
  assert.deepEqual(plan.sessionFiles, []);
  assert.equal(plan.rejectedSessionFiles.length, 2);
});

test('계획: 고정 데이터 폴더 상태 경로는 따로 지우지 않는다(폴더와 함께 지워진다)', () => {
  const plan = planProjectDelete(facts());
  assert.deepEqual(plan.stateDirs, []);
});

test('계획(검토 04c R-01): git 조회가 실패한 워크트리·저장소는 확인 불가로 보이고 강제로 지우지 않는다', () => {
  const plan = planProjectDelete(
    facts({
      uncheckedPaths: new Map([['C:/wt/wt-web', 'git: fatal: not a git repository']]),
      uncheckedRepos: new Map([[repoKey('C:/repos/api'), 'git: 실행하지 못했습니다']]),
    }),
  );
  assert.deepEqual(plan.worktrees.map((item) => [item.id, item.force]), [['wt-web', false], ['wt-api', true]]);
  assert.deepEqual(plan.branches.map((item) => [item.branch, item.force]), [['feat/login', true], ['feat/login-api', false]]);
  assert.deepEqual(plan.preview.unchecked, [
    { kind: 'worktree', name: '웹', path: 'C:/wt/wt-web', reason: 'git: fatal: not a git repository' },
    { kind: 'branches', name: 'api', path: 'C:/repos/api', reason: 'git: 실행하지 못했습니다' },
  ]);
  // 확인 불가 목록이 바뀌면 사용자가 본 목록과 달라진 것이다(결정 21).
  const clean = planProjectDelete(facts()).preview;
  assert.equal(samePreview(clean, plan.preview), false);
  assert.deepEqual(clean.unchecked, []);
});

test('계획: 터미널은 봇·허브·역할 세션 핸들 모두', () => {
  assert.deepEqual(planProjectDelete(facts()).terminals.sort(), ['term-bot', 'term-hub', 'term-impl']);
});

test('계획: 프로젝트 폴더는 지정 위치와 무관하게 지우되 루트·데이터 폴더는 지우지 않는다', () => {
  const norm = (value: string | null): string | null => value?.replaceAll('\\', '/') ?? null;
  assert.equal(norm(planProjectDelete(facts()).projectFolder), PROJECT_FOLDER);
  assert.equal(norm(planProjectDelete(facts({ project: project({ folder: 'C:/elsewhere/nimbus' }) })).projectFolder), 'C:/elsewhere/nimbus');
  assert.equal(planProjectDelete(facts({ project: project({ folder: ROOT }) })).projectFolder, null);
  assert.equal(planProjectDelete(facts({ project: project({ folder: DATA }) })).projectFolder, null);
});

test('계획: 그룹 폴더가 프로젝트 폴더 안이 아니면 지우지 않고 따로 알린다', () => {
  const plan = planProjectDelete(facts({ groups: [group({ hubCwd: 'C:/legacy/feature' })] }));
  assert.deepEqual(plan.groupFolders, []);
  assert.deepEqual(plan.rejectedFolders, ['C:/legacy/feature']);
});

test('비교(결정 21): 개수가 같아도 그룹·워크트리 id 가 바뀌면 다르다. 실행 중 세션 수는 비교하지 않는다', () => {
  const base = planProjectDelete(facts()).preview;
  assert.equal(samePreview(base, { ...base, runningSessions: 0 }), true);
  assert.equal(samePreview(base, { ...base, worktreeIds: ['wt-web', 'other'] }), false);
  assert.equal(samePreview(base, { ...base, groupIds: ['g9'] }), false);
  assert.equal(samePreview(base, { ...base, dirty: [{ name: 'x', branch: 'b', path: 'C:/wt/x' }] }), false);
  assert.equal(samePreview(base, { ...base, unmerged: [{ repo: 'web', branch: 'b' }] }), false);
});

// ---- 집행 ----

type Call = string;

function execDeps(calls: Call[], overrides: Partial<DeleteProjectDeps> = {}): DeleteProjectDeps & { removedGroups: string[]; removedProjects: string[] } {
  const ok = (): OrcaRunResult<void> => ({ ok: true, result: undefined });
  const removedGroups: string[] = [];
  const removedProjects: string[] = [];
  let deleting: Project['deleting'] = null;
  const deps: DeleteProjectDeps = {
    closeTerminal: async (id) => (calls.push(`close ${id}`), ok()),
    removeWorktree: async (id, force) => (calls.push(force ? `rm-worktree ${id}` : `rm-worktree ${id} no-force`), ok()),
    listWorktreeIds: async () => ({ ok: true, result: [] }),
    deleteBranch: async (repo, branch, force) => (calls.push(force ? `branch ${repo} ${branch}` : `branch ${repo} ${branch} safe`), ok()),
    removePath: async (path) => (calls.push(`rm ${path.replaceAll('\\', '/')}`), ok()),
    listDir: async () => [],
    hideRepo: async (id) => (calls.push(`hide ${id}`), ok()),
    removeGroup: async (id) => void (calls.push(`group ${id}`), removedGroups.push(id)),
    removeProject: async (id) => void (calls.push(`project ${id}`), removedProjects.push(id)),
    orcaReachable: () => true,
    getProject: () => project({ deleting }),
    setDeleting: async (_id, value) => { calls.push(value === null ? 'deleting off' : `deleting on ${value.lastError ?? ''}`); deleting = value; },
    failPendingCommands: async (groupIds) => void calls.push(`fail-pending ${groupIds.join(',')}`),
    plan: async () => planProjectDelete(facts({ project: project({ deleting }) })),
    now: () => '2026-12-06T10:00:00.000Z',
    ...overrides,
  };
  return Object.assign(deps, { removedGroups, removedProjects });
}

function request(preview: ProjectDeletePreview): { projectId: string; confirmName: string; confirmedPreview: ProjectDeletePreview } {
  return { projectId: 'p1', confirmName: 'Nimbus', confirmedPreview: preview };
}

test('삭제: 순서는 삭제 중 표시 → 명령 실패 처리 → 터미널 → 워크트리 → 브랜치 → 세션 파일 → 상태 폴더 → 그룹 폴더 → 그룹 → 프로젝트 폴더 → 프로젝트 기록', async () => {
  const calls: Call[] = [];
  const deps = execDeps(calls);
  const result = await deleteProject(deps, request(planProjectDelete(facts()).preview));
  assert.deepEqual(result, { ok: true, error: null, kept: [] });
  const norm = calls.map((call) => call.replaceAll('C:/', '/'));
  assert.deepEqual(norm.slice(0, 5), ['deleting on ', 'fail-pending g1', 'close term-bot', 'close term-hub', 'close term-impl']);
  const index = (prefix: string): number => norm.findIndex((call) => call.startsWith(prefix));
  assert.ok(index('rm-worktree wt-web') > index('close term-impl'));
  assert.ok(index('branch') > index('rm-worktree wt-api'));
  assert.ok(index('rm /home/.pi/agent/sessions/bot-1.jsonl') > index('branch'));
  assert.ok(index('hide repo-g1') > index('rm /home/.pi/agent/sessions/impl-1.jsonl'));
  assert.ok(index('hide repo-folder') > index('hide repo-g1'));
  assert.equal(norm.at(-3), 'rm /ws/nimbus');
  assert.equal(norm.at(-2), 'group g1');
  assert.equal(norm.at(-1), 'project p1');
  assert.deepEqual(deps.removedGroups, ['g1']);
  assert.deepEqual(deps.removedProjects, ['p1']);
});

test('삭제(검토 04d M-1): 브랜치 삭제가 실패하면 세션·상태를 지우지 않고 멈추며, 워크트리가 이미 사라진 재시도에서도 그 브랜치를 다시 지운다', async () => {
  const calls: Call[] = [];
  let failBranch = true;
  let worktreesGone = false;
  let stored = null as Project['deleting'];
  const deps = execDeps(calls, {
    getProject: () => project({ deleting: stored }),
    setDeleting: async (_id, value) => void (calls.push(value === null ? 'deleting off' : `deleting on ${value.lastError ?? ''}`), (stored = value)),
    plan: async (current) =>
      planProjectDelete(
        facts({
          project: current,
          // 첫 시도가 워크트리를 지웠으므로 재시도 때 Orca 에는 본 체크아웃만 남아 있다.
          ...(worktreesGone ? { worktrees: [wt('main-web', 'r-web', 'main', true), wt('main-api', 'r-api', 'develop', true)] } : {}),
        }),
      ),
    deleteBranch: async (repo, branch) => {
      calls.push(`branch ${repo} ${branch}`);
      return failBranch && branch === 'feat/login-api' ? { ok: false, error: 'locked' } : { ok: true, result: undefined };
    },
  });
  const shown = planProjectDelete(facts()).preview;
  const first = await deleteProject(deps, request(shown));
  assert.equal(first.ok, false);
  assert.match(first.error ?? '', /^삭제하지 못했습니다: 브랜치 feat\/login-api: locked/);
  // 브랜치에서 멈췄다: 세션 파일·상태 폴더·그룹·프로젝트 기록은 그대로다.
  assert.ok(!calls.some((call) => call.startsWith('rm /') || call.startsWith('rm C:/') || call.startsWith('group') || call.startsWith('project')), calls.join(' | '));
  assert.equal(stored?.branches?.length, 2);

  failBranch = false;
  worktreesGone = true;
  calls.length = 0;
  // 재시도: 다시 연 미리보기에도 지울 브랜치가 보인다.
  const retryPreview = (await deps.plan(project({ deleting: stored }))).preview;
  assert.deepEqual(retryPreview.unmerged, []);
  const second = await deleteProject(deps, request(retryPreview));
  assert.deepEqual(second, { ok: true, error: null, kept: [] });
  assert.ok(calls.includes('branch C:/repos/api feat/login-api'), calls.join(' | '));
  assert.deepEqual(deps.removedProjects, ['p1']);
});

test('삭제(검토 04e R-01): 기록한 브랜치가 있는 재시도에서 목록이 바뀌어도(changed) 기록을 잃지 않고, 새 목록을 확인하면 그 브랜치를 지운다', async () => {
  const calls: Call[] = [];
  const recorded: NonNullable<Project['deleting']> = {
    startedAt: 'x',
    lastError: '삭제하지 못했습니다: 브랜치 feat/login-api: locked',
    branches: [{ repoPath: 'C:/repos/api', branch: 'feat/login-api', force: true }],
  };
  let stored: Project['deleting'] = recorded;
  // 앞선 시도가 워크트리를 지웠으므로 Orca 에는 본 체크아웃만 남아 있다.
  const mains = [wt('main-web', 'r-web', 'main', true), wt('main-api', 'r-api', 'develop', true)];
  const factsFor = (current: Project, unmerged: boolean): DeleteFacts =>
    facts({ project: current, worktrees: mains, unmerged: unmerged ? [{ repoPath: 'C:/repos/api', branch: 'feat/login-api' }] : [] });
  const deps = execDeps(calls, {
    getProject: () => project({ deleting: stored }),
    setDeleting: async (_id, value) => void (calls.push(value === null ? 'deleting off' : `deleting on ${value.lastError ?? ''}`), (stored = value)),
    // 확인한 뒤 그 브랜치가 병합되지 않은 것으로 바뀌었다.
    plan: async (current) => planProjectDelete(factsFor(current, true)),
  });
  const shown = planProjectDelete(factsFor(project({ deleting: recorded }), false)).preview;
  const changed = await deleteProject(deps, request(shown));
  assert.ok(!changed.ok && 'changed' in changed && changed.changed === true);
  // 되돌린 상태가 시도 전과 같다: 기록한 브랜치가 남아 있다.
  assert.deepEqual(stored, recorded);
  assert.ok(!calls.some((call) => call.startsWith('branch') || call.startsWith('rm') || call.startsWith('project')), calls.join(' | '));

  // 새 목록(그 브랜치 포함)을 확인하면 계획에 그 브랜치가 있고 지워진다.
  assert.ok('preview' in changed);
  assert.deepEqual(changed.preview.unmerged, [{ repo: 'api', branch: 'feat/login-api' }]);
  const second = await deleteProject(deps, request(changed.preview));
  assert.deepEqual(second, { ok: true, error: null, kept: [] });
  assert.ok(calls.includes('branch C:/repos/api feat/login-api'), calls.join(' | '));
  assert.deepEqual(deps.removedProjects, ['p1']);
});

test('계획(검토 04d M-1): 기록된 브랜치는 이 프로젝트의 저장소 것만, 본 체크아웃의 현재 브랜치는 빼고 다시 계획한다', () => {
  const plan = planProjectDelete(
    facts({
      worktrees: [wt('main-web', 'r-web', 'main', true)],
      project: project({
        deleting: {
          startedAt: 'x',
          lastError: null,
          branches: [
            { repoPath: 'C:/repos/web', branch: 'feat/login', force: true },
            { repoPath: 'C:/repos/web', branch: 'main', force: true },
            { repoPath: 'C:/elsewhere/other', branch: 'feat/x', force: true },
          ],
        },
      }),
    }),
  );
  assert.deepEqual(plan.worktrees, []);
  assert.deepEqual(plan.branches.map((b) => [b.repoPath, b.branch]), [['C:/repos/web', 'feat/login']]);
});

test('삭제: 프로젝트 이름이 다르면 아무것도 하지 않는다', async () => {
  const calls: Call[] = [];
  const result = await deleteProject(execDeps(calls), { ...request(planProjectDelete(facts()).preview), confirmName: 'nimbus' });
  assert.deepEqual(result, { ok: false, error: DELETE_NAME_MISMATCH_MESSAGE });
  assert.deepEqual(calls, []);
});

test('삭제: Orca 연결이 없으면 아무것도 하지 않는다', async () => {
  const calls: Call[] = [];
  const result = await deleteProject(execDeps(calls, { orcaReachable: () => false }), request(planProjectDelete(facts()).preview));
  assert.deepEqual(result, { ok: false, error: ORCA_REQUIRED_DELETE_MESSAGE });
  assert.deepEqual(calls, []);
});

test('삭제(결정 21): 멈춘 뒤 목록이 달라졌으면 삭제 중 표시를 끄고 새 목록을 돌려주며 아무것도 지우지 않는다', async () => {
  const calls: Call[] = [];
  const shown = planProjectDelete(facts()).preview;
  let planCalls = 0;
  const deps = execDeps(calls, {
    plan: async () => (planCalls++ === 0 ? planProjectDelete(facts()) : planProjectDelete(facts({ dirtyPaths: new Set(['C:/wt/wt-web']) }))),
  });
  const result = await deleteProject(deps, request(shown));
  assert.equal(result.ok, false);
  assert.ok('changed' in result && result.changed === true);
  assert.equal(result.error, DELETE_CHANGED_MESSAGE);
  assert.ok('preview' in result && result.preview.dirty.length === 1);
  assert.equal(calls.at(-1), 'deleting off');
  assert.ok(!calls.some((call) => call.startsWith('rm') || call.startsWith('branch') || call.startsWith('group') || call.startsWith('project')));
  assert.deepEqual(deps.removedProjects, []);
});

test('삭제: 이미 없는 것은 성공이다(워크트리 삭제가 실패해도 목록에 없으면 통과)', async () => {
  const calls: Call[] = [];
  const deps = execDeps(calls, {
    removeWorktree: async (id) => (calls.push(`rm-worktree ${id}`), { ok: false, error: 'selector_not_found' }),
    listWorktreeIds: async () => ({ ok: true, result: [] }),
  });
  const result = await deleteProject(deps, request(planProjectDelete(facts()).preview));
  assert.equal(result.ok, true);
  assert.deepEqual(deps.removedProjects, ['p1']);
});

test('삭제: 한 단계가 실패하면 그룹·프로젝트 기록을 남기고 lastError 에 쓰며, 다시 시도하면 끝까지 간다', async () => {
  const calls: Call[] = [];
  let failSession = true;
  const deps = execDeps(calls, {
    removePath: async (path) => {
      calls.push(`rm ${path.replaceAll('\\', '/')}`);
      if (failSession && path.replaceAll('\\', '/').endsWith('hub-1.jsonl')) return { ok: false, error: 'EBUSY' };
      return { ok: true, result: undefined };
    },
  });
  const first = await deleteProject(deps, request(planProjectDelete(facts()).preview));
  assert.equal(first.ok, false);
  assert.match(first.error ?? '', /^삭제하지 못했습니다: .*hub-1\.jsonl.*EBUSY/);
  assert.deepEqual(deps.removedProjects, []);
  assert.deepEqual(deps.removedGroups, []);
  assert.ok(calls.some((call) => call.startsWith('deleting on 삭제하지 못했습니다')));

  failSession = false;
  const second = await deleteProject(deps, request(planProjectDelete(facts()).preview));
  assert.deepEqual(second, { ok: true, error: null, kept: [] });
  assert.deepEqual(deps.removedProjects, ['p1']);
});

test('삭제(검토 04c R-01): 확인 불가 워크트리는 --force 없이, 확인 불가 저장소의 브랜치는 안전 삭제(-d)로 지운다', async () => {
  const calls: Call[] = [];
  const plan = planProjectDelete(
    facts({
      uncheckedPaths: new Map([['C:/wt/wt-web', 'git: 실패']]),
      uncheckedRepos: new Map([[repoKey('C:/repos/api'), 'git: 실패']]),
    }),
  );
  await executeProjectDelete(execDeps(calls), plan);
  assert.ok(calls.includes('rm-worktree wt-web no-force'));
  assert.ok(calls.includes('rm-worktree wt-api'));
  assert.ok(calls.includes('branch C:/repos/web feat/login'));
  assert.ok(calls.includes('branch C:/repos/api feat/login-api safe'));
});

test('삭제(검토 04c R-02): 워크트리를 못 지우면 세션 파일·상태 폴더·그룹 기록을 하나도 지우지 않는다', async () => {
  const calls: Call[] = [];
  const deps = execDeps(calls, {
    removeWorktree: async (id) => (calls.push(`rm-worktree ${id}`), id === 'wt-api' ? { ok: false, error: 'busy' } : { ok: true, result: undefined }),
    listWorktreeIds: async () => ({ ok: true, result: ['wt-api'] }),
  });
  const result = await deleteProject(deps, request(planProjectDelete(facts()).preview));
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /^삭제하지 못했습니다: 워크트리 API: busy/);
  assert.ok(!calls.some((call) => call.startsWith('rm ') || call.startsWith('branch') || call.startsWith('hide') || call.startsWith('group') || call.startsWith('project')), calls.join(' | '));
  assert.deepEqual(deps.removedGroups, []);
  assert.deepEqual(deps.removedProjects, []);
  assert.ok(calls.some((call) => call.startsWith('deleting on 삭제하지 못했습니다')));
});

test('삭제: 워크트리가 남아 있으면 브랜치는 건드리지 않고 실패로 돌려준다', async () => {
  const calls: Call[] = [];
  const deps = execDeps(calls, {
    removeWorktree: async () => ({ ok: false, error: 'busy' }),
    listWorktreeIds: async () => ({ ok: true, result: ['wt-web', 'wt-api'] }),
  });
  const result = await deleteProject(deps, request(planProjectDelete(facts()).preview));
  assert.equal(result.ok, false);
  assert.ok(!calls.some((call) => call.startsWith('branch')));
  assert.deepEqual(deps.removedProjects, []);
});

test('삭제: 프로젝트 폴더를 통째로 지우고 바깥 저장소 경로는 건드리지 않는다', async () => {
  const calls: Call[] = [];
  const deps = execDeps(calls);
  const result = await deleteProject(deps, request(planProjectDelete(facts()).preview));
  assert.deepEqual(result, { ok: true, error: null, kept: [] });
  const norm = calls.map((call) => call.replaceAll('C:/', '/'));
  assert.ok(norm.includes('rm /ws/nimbus'), norm.join(' | '));
  assert.ok(!norm.some((call) => call.startsWith('rm /repos/')), norm.join(' | '));
  assert.deepEqual(deps.removedGroups, ['g1']);
  assert.deepEqual(deps.removedProjects, ['p1']);
});

test('삭제: 다른 프로젝트 폴더 안의 워크트리처럼 프로젝트 폴더 밖 그룹 폴더는 지우지 않고 기록만 정리한다', async () => {
  const calls: Call[] = [];
  const moved = group({ id: 'g2', name: 'billing', worktreeIds: [], worktreeNames: {}, hubCwd: 'C:/ws/ops/group_billing', hubRepoId: 'repo-g2', hubSessionId: null, hubTerminalId: null, sessionRoles: {}, sessionTerminals: {} });
  const movedFacts = facts({ groups: [group(), moved] });
  const deps = execDeps(calls, { plan: async (current) => planProjectDelete(facts({ project: current, groups: [group(), moved] })) });
  assert.deepEqual(await deleteProject(deps, request(planProjectDelete(movedFacts).preview)), { ok: true, error: null, kept: [] });
  const norm = calls.map((call) => call.replaceAll('C:/', '/'));
  assert.ok(!norm.includes('rm /ws/ops/group_billing'), norm.join(' | '));
  assert.ok(norm.includes('hide repo-g2'));
  assert.deepEqual(deps.removedGroups, ['g1', 'g2']);
});

test('삭제: 계획의 kept 가 비어도 폴더 삭제 결과만 성공이면 된다', async () => {
  const calls: Call[] = [];
  const deps = execDeps(calls, { removePath: async (path) => { calls.push(`rm ${path.replaceAll('\\', '/')}`); return path.endsWith('nimbus') ? { ok: false, error: '잠김' } : { ok: true, result: undefined }; } });
  const result = await deleteProject(deps, request(planProjectDelete(facts()).preview));
  assert.equal(result.ok, false);
  assert.ok(result.ok === false && result.error.includes('프로젝트 폴더: 잠김'));
  assert.deepEqual(deps.removedProjects, []);
});

test('삭제: 프로젝트 폴더가 이미 없어도 폴더 삭제 호출은 성공으로 보고 기록을 지운다', async () => {
  const calls: Call[] = [];
  const deps = execDeps(calls, { listDir: async () => null, removePath: async (path) => (calls.push(`rm ${path.replaceAll('\\', '/')}`), { ok: true, result: undefined }) });
  const result = await deleteProject(deps, request(planProjectDelete(facts()).preview));
  assert.equal(result.ok, true);
  assert.ok(calls.some((call) => call.endsWith('/ws/nimbus')));
  assert.deepEqual(deps.removedProjects, ['p1']);
});

test('삭제: 작업공간 숨기기가 repo_not_found 이면 이미 없는 것으로 보고 이어간다', async () => {
  const calls: Call[] = [];
  const deps = execDeps(calls, { hideRepo: async () => ({ ok: false, error: 'repo_not_found' }) });
  const result = await deleteProject(deps, request(planProjectDelete(facts()).preview));
  assert.equal(result.ok, true);
});

test('삭제: 계획 단계에서 예외가 나도 lastError 로 남기고 던지지 않는다', async () => {
  const calls: Call[] = [];
  const deps = execDeps(calls, {
    plan: async () => {
      throw new Error('git 을 실행할 수 없습니다');
    },
  });
  const result = await deleteProject(deps, request(planProjectDelete(facts()).preview));
  assert.equal(result.ok, false);
  assert.equal(result.error, '삭제하지 못했습니다: git 을 실행할 수 없습니다');
  assert.ok(calls.some((call) => call.startsWith('deleting on 삭제하지 못했습니다: git')));
});

test('미리보기: 없는 프로젝트는 오류, 있으면 계획의 미리보기', async () => {
  const calls: Call[] = [];
  const deps = execDeps(calls);
  assert.deepEqual(await previewProjectDelete({ ...deps, getProject: () => null }, 'x'), { ok: false, error: '프로젝트를 찾을 수 없습니다.' });
  const view = await previewProjectDelete(deps, 'p1');
  assert.ok(view.ok && view.preview.groups === 1 && view.preview.worktrees === 2);
});

test('미리보기: 목록을 만들다 던져도 오류 결과로 돌려준다(검토 04c R-09)', async () => {
  const deps = execDeps([]);
  const failing = {
    ...deps,
    plan: async (): Promise<never> => {
      throw new Error('EACCES: permission denied');
    },
  };
  assert.deepEqual(await previewProjectDelete(failing, 'p1'), { ok: false, error: '삭제 목록을 만들지 못했습니다: EACCES: permission denied' });
});

test('집행: 계획에 없는 것은 어떤 의존성도 부르지 않는다(빈 계획)', async () => {
  const calls: Call[] = [];
  const empty: ProjectDeletePlan = {
    projectId: 'p1',
    groupIds: [],
    terminals: [],
    worktrees: [],
    branches: [],
    sessionFiles: [],
    rejectedSessionFiles: [],
    stateDirs: [],
    groupFolders: [],
    groupRepos: [],
    rejectedFolders: [],
    folderRepoId: null,
    projectFolder: null,
    preview: { groups: 0, worktrees: 0, queriers: 0, groupIds: [], worktreeIds: [], dirty: [], unmerged: [], excluded: [], unchecked: [], kept: [], runningSessions: 0 },
  };
  const result = await executeProjectDelete(execDeps(calls), empty);
  assert.deepEqual(result, { ok: true, errors: [], kept: [] });
  assert.deepEqual(calls, ['project p1']);
});
