import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DISPLAY_NAME_EMPTY_MESSAGE, hubName, sessionName } from '../../shared/bots/names.ts';
import type { AgentCommandArgs, AgentCommandRecord, RouteRecord } from '../../shared/contract/harness.ts';
import type { WorktreeRow } from '../../shared/contract/worktrees.ts';
import type { RunResult } from '../run-result.ts';
import type { LaunchRequest } from '../pi/launch.ts';
import { createGroupStore } from '../state/groups.ts';
import type { GroupStore } from '../state/groups.ts';
import { runCommands } from './commands.ts';
import type { CommandDeps } from './commands.ts';
import {
  DELETING_RACE_MESSAGE,
  FIRST_PROMPT_REQUIRED_MESSAGE,
  NO_BOT_SESSION_MESSAGE,
  NO_HUB_MESSAGE,
  NOT_PROJECT_GROUP_MESSAGE,
  PROJECT_DELETING_REASON,
  PROJECT_NOT_FOUND_REASON,
  PROMPT_REQUIRED_MESSAGE,
  executeCreateGroup,
  executeCreateQuery,
  executeCreateSession,
  executeRemoveQuery,
  notOwnGroupMessage,
  notOwnProjectMessage,
  notQuerierMessage,
  planCreateGroup,
  planCreateProjectQuery,
  planCreateQuery,
  planCreateSession,
  presetInvalidMessage,
  queryExistsMessage,
  queryNameTakenMessage,
  repoNotInProjectMessage,
  roleInvalidMessage,
  worktreeNotAllowedMessage,
} from './create-commands.ts';
import type {
  CreateCommandDeps,
  CreateExecDeps,
  CreateGroupOk,
  GroupPlanView,
  CreateSessionOk,
  GroupView,
  ProjectView,
  RecordedSession,
  SessionPlanContext,
} from './create-commands.ts';

const REPO_WEB = join('C:', 'repos', 'web');
const REPO_API = join('C:', 'repos', 'api');
const REPO_OTHER = join('C:', 'repos', 'other');

const PROJECT: ProjectView = {
  id: 'p1',
  name: 'Nimbus',
  folder: join('C:', 'ws', 'nimbus'),
  repos: [
    { path: REPO_WEB },
    { path: REPO_API },
  ],
  deleting: null,
  botSessionId: 'bot-1',
  querySessions: {},
};

const GROUP: GroupView = {
  id: 'g1',
  name: 'Login',
  projectId: 'p1',
  worktreeIds: ['wt-own'],
  sessionNames: {},
  hubSessionId: 'hub-1',
  hubCwd: join('C:', 'ws', 'nimbus', 'group_login'),
  sessionRoles: {},
  sessionTerminals: {},
  preset: 'feature',
  mergeTarget: null,
};

function worktree(overrides: Partial<WorktreeRow>): WorktreeRow {
  return {
    id: 'wt',
    displayName: 'wt',
    branch: 'feat',
    path: join('C:', 'wt'),
    repoId: 'r-web',
    parentWorktreeId: null,
    isMainWorktree: false,
    ...overrides,
  };
}

const CONTEXT: SessionPlanContext = {
  worktrees: [
    worktree({ id: 'wt-own', repoId: 'r-other', path: join('C:', 'wt', 'own') }),
    worktree({ id: 'wt-web-feature', repoId: 'r-web', path: join('C:', 'wt', 'web-feature') }),
    worktree({ id: 'wt-web-main', repoId: 'r-web', isMainWorktree: true, path: REPO_WEB }),
    worktree({ id: 'wt-other', repoId: 'r-other', path: join('C:', 'wt', 'other') }),
  ],
  repoPathOf: (repoId) => ({ 'r-web': REPO_WEB, 'r-api': REPO_API, 'r-other': REPO_OTHER })[repoId] ?? null,
  routes: [],
};

function routeOf(overrides: Partial<RouteRecord>): RouteRecord {
  return {
    schemaVersion: 1,
    groupId: 'g1',
    id: 'route-1',
    seq: 1,
    writer: 'hub',
    at: '2026-12-13T00:00:00.000Z',
    type: 'route',
    listItemId: 'item-1',
    path: 'normal',
    risks: [],
    roles: ['architect', 'implementer', 'reviewer'],
    reason: 'CRUD',
    trigger: 'initial',
    attempt: 1,
    pathAttempt: 1,
    previousRouteId: null,
    failedAuditId: null,
    cause: null,
    krId: null,
    ...overrides,
  };
}

const SESSION_INPUT = { role: 'implementer', value: '구현자', repo: REPO_WEB, target: '', prompt: '로그인 폼을 만들어라' };

function expectOk<T extends { ok: boolean }>(plan: T): Extract<T, { ok: true }> {
  assert.equal(plan.ok, true, JSON.stringify(plan));
  return plan as Extract<T, { ok: true }>;
}

function expectError<T extends { ok: boolean }>(plan: T): string {
  assert.equal(plan.ok, false);
  const error = (plan as { error?: string }).error;
  assert.ok(error !== undefined);
  return error;
}

// ── planCreateGroup ─────────────────────────────────────────────

test('planCreateGroup: Manual 은 첫 프롬프트가 비어도 되고 폴더는 프로젝트 폴더 아래 group_<폴더> 다', () => {
  const plan = expectOk(planCreateGroup({ folder: 'login', value: ' Login ', preset: 'manual', prompt: undefined }, PROJECT, []));
  assert.equal(plan.name, 'Login');
  assert.equal(plan.preset, 'manual');
  assert.equal(plan.firstPrompt, '');
  assert.equal(plan.folder, join(PROJECT.folder, 'group_login'));
});

test('planCreateGroup: Feature·Loop 는 첫 프롬프트가 필요하다', () => {
  for (const preset of ['feature', 'loop']) {
    for (const prompt of [undefined, '', '   ']) {
      assert.equal(expectError(planCreateGroup({ folder: 'login', value: 'Login', preset, prompt }, PROJECT, [])), FIRST_PROMPT_REQUIRED_MESSAGE);
    }
    expectOk(planCreateGroup({ folder: 'login', value: 'Login', preset, prompt: '로그인을 만든다' }, PROJECT, []));
  }
});

test('planCreateGroup: 모르는 프리셋은 거부한다', () => {
  assert.equal(expectError(planCreateGroup({ folder: 'login', value: 'Login', preset: 'auto', prompt: 'x' }, PROJECT, [])), presetInvalidMessage('auto'));
  assert.equal(expectError(planCreateGroup({ folder: 'login', value: 'Login', preset: undefined, prompt: 'x' }, PROJECT, [])), presetInvalidMessage(''));
});

test('planCreateGroup: 같은 프로젝트 안의 중복 이름(- 형태·슬러그·대소문자)은 거부하고 다른 프로젝트 이름은 괜찮다', () => {
  const groups: GroupPlanView[] = [
    { id: 'g-login', name: 'Login Page', projectId: 'p1', preset: 'manual', mergeTarget: null, worktreeIds: [] },
    { id: 'g-billing', name: 'Billing', projectId: 'p2', preset: 'manual', mergeTarget: null, worktreeIds: [] },
  ];
  expectError(planCreateGroup({ folder: 'login', value: 'login-page', preset: 'manual', prompt: '' }, PROJECT, groups));
  expectError(planCreateGroup({ folder: 'login', value: 'LOGIN PAGE', preset: 'manual', prompt: '' }, PROJECT, groups));
  expectOk(planCreateGroup({ folder: 'login', value: 'Billing', preset: 'manual', prompt: '' }, PROJECT, groups));
});

test('planCreateGroup: 빈 이름·예약어·금지 문자·삭제 중 프로젝트를 거부한다', () => {
  for (const value of [null, '', '  ', 'Bot', '사용자', 'a/b', 'a"b']) {
    expectError(planCreateGroup({ folder: 'login', value, preset: 'manual', prompt: '' }, PROJECT, []));
  }
  const deleting: ProjectView = { ...PROJECT, deleting: { startedAt: '2026-12-06T00:00:00.000Z', lastError: null } };
  assert.equal(expectError(planCreateGroup({ folder: 'login', value: 'Login', preset: 'manual', prompt: '' }, deleting, [])), PROJECT_DELETING_REASON);
});

test('planCreateGroup: --folder 는 영문·숫자·-·_ 만 허용하고 없거나 비면 거부한다', () => {
  for (const folder of [undefined, '', '  ', '한글', 'a/b', 'a b']) {
    assert.equal(expectError(planCreateGroup({ value: 'Login', folder, preset: 'manual', prompt: '' }, PROJECT, [])), '--folder 는 영문, 숫자, -, _ 만 쓸 수 있습니다.');
  }
  const ok = expectOk(planCreateGroup({ value: 'Login', folder: 'login_2-A', preset: 'manual', prompt: '' }, PROJECT, []));
  assert.equal(ok.folder, join(PROJECT.folder, 'group_login_2-A'));
});

test('planCreateGroup: Merge 는 --target 필수·대상 존재·Merge 제외·중복 병합·워크트리 유무를 검사한다', () => {
  const target: GroupPlanView = { id: 'g1', name: 'Login', projectId: 'p1', preset: 'feature', mergeTarget: null, worktreeIds: ['wt-own'] };
  const mergeGroup: GroupPlanView = { id: 'gm', name: '병합-Login', projectId: 'p1', preset: 'merge', mergeTarget: { groupId: 'g1' }, worktreeIds: [] };
  const input = { folder: 'login-merge', value: '병합-Login', preset: 'merge', prompt: undefined };
  assert.equal(expectError(planCreateGroup(input, PROJECT, [])), 'Merge 프리셋은 --target 으로 대상 그룹을 정해야 합니다.');
  assert.equal(expectError(planCreateGroup({ ...input, target: '없음' }, PROJECT, [target])), '대상 그룹이 없습니다: 없음');
  assert.equal(expectError(planCreateGroup({ ...input, value: '새 병합', target: '병합-Login' }, PROJECT, [target, mergeGroup])), 'Merge 그룹은 병합 대상이 될 수 없습니다.');
  // 이미 병합 중인 대상은 새 이름이어도 거부한다.
  const merging: GroupPlanView = { ...mergeGroup, name: '진행 중 병합' };
  assert.equal(expectError(planCreateGroup({ ...input, target: 'Login' }, PROJECT, [target, merging])), '이미 병합 중입니다: 진행 중 병합');
  const empty: GroupPlanView = { ...target, id: 'g-empty', name: 'Empty', worktreeIds: [] };
  assert.equal(expectError(planCreateGroup({ ...input, target: 'Empty' }, PROJECT, [empty])), '대상 그룹에 병합할 워크트리가 없습니다.');
  const ok = expectOk(planCreateGroup({ ...input, target: 'Login' }, PROJECT, [target]));
  assert.equal(ok.preset, 'merge');
  assert.equal(ok.firstPrompt, '');
  assert.deepEqual(ok.mergeTarget, { groupId: 'g1', name: 'Login', worktreeIds: ['wt-own'] });
  const withPrompt = expectOk(planCreateGroup({ ...input, target: 'Login', prompt: '검증은 npm test' }, PROJECT, [target]));
  assert.equal(withPrompt.firstPrompt, '검증은 npm test');
});

// ── planCreateSession ───────────────────────────────────────────

test('planCreateSession: 번호는 만들 때 정해지고 지워진 세션의 이름도 다시 쓰지 않는다(결정 18)', () => {
  const first = expectOk(planCreateSession(SESSION_INPUT, GROUP, PROJECT, [], CONTEXT));
  assert.equal(first.displayName, '구현자');
  assert.equal(first.role, 'implementer');
  assert.equal(first.sessionName, sessionName('Login', '구현자'));
  assert.equal(first.repo?.path, REPO_WEB);
  assert.equal(first.target, null);
  assert.equal(first.worktreeName, 'login-guhyeonja');
  const third = expectOk(planCreateSession(SESSION_INPUT, GROUP, PROJECT, ['구현자', '구현자2'], CONTEXT));
  assert.equal(third.displayName, '구현자3');
  const fourth = expectOk(planCreateSession(SESSION_INPUT, GROUP, PROJECT, ['구현자', '구현자2', '구현자3'], CONTEXT));
  assert.equal(fourth.displayName, '구현자4');
});

test('planCreateSession: 같은 저장소에 같은 워크트리 이름이 있으면 -2, -3 을 붙인다(결정 31)', () => {
  const taken = (overrides: Partial<WorktreeRow>): WorktreeRow => worktree({ repoId: 'r-web', ...overrides });
  const plan = (worktrees: WorktreeRow[]): string =>
    expectOk(planCreateSession(SESSION_INPUT, GROUP, PROJECT, [], { ...CONTEXT, worktrees })).worktreeName;
  assert.equal(plan([]), 'login-guhyeonja');
  // 표시 이름·브랜치 마지막 조각·폴더 이름 어느 쪽이 같아도 겹친 것으로 본다(대소문자 무시).
  assert.equal(plan([taken({ id: 'a', displayName: 'Login-Guhyeonja' })]), 'login-guhyeonja-2');
  assert.equal(plan([taken({ id: 'a', branch: 'user/login-guhyeonja' })]), 'login-guhyeonja-2');
  assert.equal(plan([taken({ id: 'a', path: join('C:', 'wt', 'login-guhyeonja') })]), 'login-guhyeonja-2');
  assert.equal(
    plan([taken({ id: 'a', displayName: 'login-guhyeonja' }), taken({ id: 'b', displayName: 'login-guhyeonja-2' })]),
    'login-guhyeonja-3',
  );
  // 다른 저장소의 같은 이름은 겹치지 않는다. 저장소를 알 수 없는 행은 같은 저장소로 본다.
  assert.equal(plan([worktree({ id: 'a', repoId: 'r-api', displayName: 'login-guhyeonja' })]), 'login-guhyeonja');
  assert.equal(plan([worktree({ id: 'a', repoId: 'r-unknown', displayName: 'login-guhyeonja' })]), 'login-guhyeonja-2');
});

test('planCreateSession: 표시 이름이 달라도 슬러그가 같으면 워크트리 이름이 겹치지 않는다(검토 04c R-17)', () => {
  const first = expectOk(planCreateSession({ ...SESSION_INPUT, value: '로그인 구현' }, GROUP, PROJECT, [], CONTEXT));
  const clash = worktree({ id: 'a', repoId: 'r-web', displayName: first.worktreeName });
  const second = expectOk(planCreateSession({ ...SESSION_INPUT, value: '로그인-구현' }, GROUP, PROJECT, [], { ...CONTEXT, worktrees: [clash] }));
  assert.notEqual(second.worktreeName, first.worktreeName);
  assert.equal(second.worktreeName, `${first.worktreeName}-2`);
});

test('planCreateSession: 번호는 그룹마다 따로 센다', () => {
  const other: GroupView = { ...GROUP, id: 'g2', name: 'Billing' };
  assert.equal(expectOk(planCreateSession(SESSION_INPUT, other, PROJECT, [], CONTEXT)).displayName, '구현자');
});

test('planCreateSession: 모르는 역할·빈/예약 이름·빈 지시를 거부한다', () => {
  assert.equal(expectError(planCreateSession({ ...SESSION_INPUT, role: 'boss' }, GROUP, PROJECT, [], CONTEXT)), roleInvalidMessage('boss'));
  assert.equal(expectError(planCreateSession({ ...SESSION_INPUT, role: undefined }, GROUP, PROJECT, [], CONTEXT)), roleInvalidMessage(''));
  for (const value of [null, '', 'Bot', '사용자', '허브', 'a/b', 'a"b']) {
    expectError(planCreateSession({ ...SESSION_INPUT, value }, GROUP, PROJECT, [], CONTEXT));
  }
  expectError(planCreateSession({ ...SESSION_INPUT, prompt: '  ' }, GROUP, PROJECT, [], CONTEXT));
});

test('planCreateSession: 프로젝트에 없는 저장소를 거부하고 경로 끝 구분자·대소문자 차이는 같은 저장소로 본다', () => {
  assert.equal(expectError(planCreateSession({ ...SESSION_INPUT, repo: REPO_OTHER }, GROUP, PROJECT, [], CONTEXT)), repoNotInProjectMessage(REPO_OTHER));
  assert.equal(expectError(planCreateSession({ ...SESSION_INPUT, repo: undefined }, GROUP, PROJECT, [], CONTEXT)), repoNotInProjectMessage(''));
  assert.equal(expectOk(planCreateSession({ ...SESSION_INPUT, repo: `${REPO_API}\\` }, GROUP, PROJECT, [], CONTEXT)).repo?.path, REPO_API);
});

test('planCreateSession: planner·architect 는 워크트리 없이 일하고 repo 는 선택이며 --target 은 쓸 수 없다', () => {
  for (const role of ['planner', 'architect'] as const) {
    const plan = expectOk(planCreateSession({ ...SESSION_INPUT, role, repo: undefined }, GROUP, PROJECT, [], CONTEXT));
    assert.equal(plan.repo, null);
    assert.equal(plan.target, null);
    assert.equal(plan.worktree, false);
    assert.equal(plan.worktreeName, '');
    assert.equal(plan.displayName, '구현자');
  }
  const withRepo = expectOk(planCreateSession({ ...SESSION_INPUT, role: 'planner', repo: REPO_WEB }, GROUP, PROJECT, [], CONTEXT));
  assert.equal(withRepo.repo?.path, REPO_WEB);
  assert.equal(withRepo.worktree, false);
  // 주어진 저장소가 프로젝트에 없으면 planner·architect 도 거부한다.
  assert.equal(
    expectError(planCreateSession({ ...SESSION_INPUT, role: 'architect', repo: REPO_OTHER }, GROUP, PROJECT, [], CONTEXT)),
    repoNotInProjectMessage(REPO_OTHER),
  );
  for (const role of ['planner', 'architect'] as const) {
    assert.equal(
      expectError(planCreateSession({ ...SESSION_INPUT, role, repo: undefined, target: 'wt-own' }, GROUP, PROJECT, [], CONTEXT)),
      '기획자·설계자는 워크트리를 쓰지 않습니다',
    );
  }
  // 워크트리 역할은 기존대로 repo 가 필수이고 worktree=true 다.
  assert.equal(expectOk(planCreateSession(SESSION_INPUT, GROUP, PROJECT, [], CONTEXT)).worktree, true);
});

test('planCreateSession: --target 은 같은 그룹의 워크트리거나 프로젝트 저장소의 메인이 아닌 워크트리만 쓴다', () => {
  const own = expectOk(planCreateSession({ ...SESSION_INPUT, target: 'wt-own' }, GROUP, PROJECT, [], CONTEXT));
  assert.deepEqual(own.target, { id: 'wt-own', path: join('C:', 'wt', 'own') });
  const feature = expectOk(planCreateSession({ ...SESSION_INPUT, target: 'wt-web-feature' }, GROUP, PROJECT, [], CONTEXT));
  assert.equal(feature.target?.id, 'wt-web-feature');
  for (const target of ['wt-web-main', 'wt-other', 'wt-missing']) {
    assert.equal(expectError(planCreateSession({ ...SESSION_INPUT, target }, GROUP, PROJECT, [], CONTEXT)), worktreeNotAllowedMessage(target));
  }
});

test('planCreateSession: 허브가 없는 그룹·삭제 중 프로젝트를 거부한다', () => {
  expectError(planCreateSession(SESSION_INPUT, { ...GROUP, hubSessionId: null }, PROJECT, [], CONTEXT));
  const deleting: ProjectView = { ...PROJECT, deleting: { startedAt: '2026-12-06T00:00:00.000Z', lastError: null } };
  assert.equal(expectError(planCreateSession(SESSION_INPUT, GROUP, deleting, [], CONTEXT)), PROJECT_DELETING_REASON);
});

test('planCreateSession: Merge 그룹에서는 병합자만 만들고 병합자는 Merge 그룹에서만 만든다(D26)', () => {
  const mergeGroup: GroupView = { ...GROUP, id: 'gm', name: '병합-Login', preset: 'merge', mergeTarget: { groupId: 'g1' } };
  for (const role of ['planner', 'architect', 'implementer', 'senior', 'reviewer', 'knowledge']) {
    assert.equal(expectError(planCreateSession({ ...SESSION_INPUT, role }, mergeGroup, PROJECT, [], CONTEXT)), 'Merge 그룹에서는 병합자와 질의자만 만들 수 있습니다.');
  }
  assert.equal(expectError(planCreateSession({ ...SESSION_INPUT, role: 'merger' }, GROUP, PROJECT, [], CONTEXT)), '병합자는 Merge 그룹에서만 만들 수 있습니다.');
  const ok = expectOk(planCreateSession({ ...SESSION_INPUT, role: 'merger', value: '병합자' }, mergeGroup, PROJECT, [], CONTEXT));
  assert.equal(ok.role, 'merger');
  // --item 경로 검사에서도 merger 는 항상 허용된다(knowledge 처럼).
  const routed = { ...CONTEXT, routes: [routeOf({ roles: ['planner'] })] };
  expectOk(planCreateSession({ ...SESSION_INPUT, role: 'merger', value: '병합자', item: 'item-1' }, mergeGroup, PROJECT, [], routed));
});

// ── 실행 ────────────────────────────────────────────────────────

type Harness = {
  deps: CreateExecDeps;
  log: string[];
  launches: LaunchRequest[];
  worktreeRequests: Array<{ repoPath: string; name: string; branch: string; base: string; groupFolder?: string; repoFolderName?: string }>;
  store: GroupStore;
  cleanup: () => void;
};

function harness(overrides: Partial<CreateExecDeps> = {}): Harness {
  const dir = mkdtempSync(join(tmpdir(), 'gpd-create-'));
  const store = createGroupStore(join(dir, 'groups.json'));
  const log: string[] = [];
  const launches: LaunchRequest[] = [];
  const worktreeRequests: Harness['worktreeRequests'] = [];
  let counter = 0;
  const ok = <T>(result: T): RunResult<T> => ({ ok: true, result });
  const deps: CreateExecDeps = {
    groups: store,
    projects: {
      setQuerySession: async () => undefined,
      forgetQuerySession: async () => undefined,
    },
    async ensureFolder() {
      log.push('ensureFolder');
      return { existed: false };
    },
    async removeFolderIfEmpty() {
      log.push('removeFolderIfEmpty');
    },
    baseBranchOf: (repoPath) => (repoPath === REPO_WEB ? 'develop' : null),
    worktrees: () => CONTEXT.worktrees,
    repoPathOf: CONTEXT.repoPathOf,
    async createWorktree(req) {
      log.push('createWorktree');
      worktreeRequests.push(req);
      return ok(worktree({ id: `r-web::wt-${req.name}`, repoId: 'r-web', path: join('C:', 'wt', req.name) }));
    },
    async launch(req) {
      log.push('launch');
      launches.push(req);
      return ok({ sessionId: req.sessionId ?? 'none', terminalId: `term-${launches.length}` });
    },
    async closeTerminal(terminalId) {
      log.push(`closeTerminal ${terminalId}`);
      return ok(undefined);
    },
    isOpen: () => true,
    cliPath: () => join('C:', 'app', 'cli.ts'),
    newSessionId: () => {
      counter += 1;
      return `sess-${counter}`;
    },
    artifactDir: (groupFolder, itemId) => join(groupFolder, '.graph-pi', 'artifacts', itemId ?? ''),
    async addWikiWriter(wikiDirPath, sessionId) {
      log.push(`addWikiWriter ${wikiDirPath} ${sessionId}`);
    },
    async appendGroupEvent(projectId, input) {
      log.push(`appendGroupEvent ${projectId} ${input.state}`);
    },
    ...overrides,
  };
  return { deps, log, launches, worktreeRequests, store, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const GROUP_PLAN: CreateGroupOk = {
  ok: true,
  name: 'Login',
  folder: join(PROJECT.folder, 'group_login'),
  preset: 'feature',
  firstPrompt: '로그인을 만든다',
  mergeTarget: null,
};

test('executeCreateGroup: 폴더 → 등록 → 그룹 기록 → 허브 시작 순서로 실행하고 기록을 남긴다', async () => {
  const h = harness();
  try {
    const outcome = await executeCreateGroup(h.deps, PROJECT, GROUP_PLAN);
    assert.deepEqual(h.log, ['ensureFolder', 'launch', 'appendGroupEvent p1 created']);
    assert.equal(outcome.ok, true);
    const group = h.store.list()[0];
    assert.ok(group);
    assert.equal(group.name, 'Login');
    assert.equal(group.projectId, 'p1');
    assert.equal(group.hubCwd, GROUP_PLAN.folder);
    assert.equal(group.hubSessionId, 'sess-1');
    assert.equal(group.hubTerminalId, 'term-1');
    assert.equal(group.preset, 'feature');
    assert.equal(group.firstPrompt, '로그인을 만든다');
    assert.equal(outcome.ok && outcome.result, `group=${group.id} hub=sess-1 name=Login`);
  } finally {
    h.cleanup();
  }
});

test('executeCreateGroup: 그룹 사건 기록이 실패해도 그룹 생성은 성공한다', async () => {
  const h = harness({
    async appendGroupEvent() {
      throw new Error('wiki locked');
    },
  });
  try {
    const outcome = await executeCreateGroup(h.deps, PROJECT, GROUP_PLAN);
    assert.equal(outcome.ok, true);
    assert.equal(h.store.list().length, 1);
  } finally {
    h.cleanup();
  }
});

test('executeCreateGroup: 허브는 hub 역할·그룹 폴더·`<그룹>/허브` 제목으로 뜬다', async () => {
  const h = harness();
  try {
    await executeCreateGroup(h.deps, PROJECT, GROUP_PLAN);
    const launch = h.launches[0];
    assert.ok(launch);
    assert.equal(launch.role, 'hub');
    assert.equal(launch.cwd, GROUP_PLAN.folder);
    assert.equal(launch.title, hubName('Login'));
    assert.equal(launch.sessionId, 'sess-1');
    assert.equal(typeof launch.systemPrompt, 'function');
    const system = typeof launch.systemPrompt === 'function' ? launch.systemPrompt('sess-1') : '';
    const first = typeof launch.firstPrompt === 'function' ? launch.firstPrompt('sess-1') : '';
    assert.ok(system.includes(PROJECT.id));
    assert.ok(first.includes('로그인을 만든다'));
  } finally {
    h.cleanup();
  }
});

test('executeCreateGroup: Merge 그룹은 mergeTarget 을 기록하고 group 사건은 남기지 않으며 첫 컨텍스트에 대상을 싣는다', async () => {
  const h = harness();
  try {
    const plan = expectOk(planCreateGroup({ folder: 'login-merge', value: '병합-Login', preset: 'merge', prompt: undefined, target: 'Login' }, PROJECT, [
      { id: 'g1', name: 'Login', projectId: 'p1', preset: 'feature', mergeTarget: null, worktreeIds: ['wt-web-feature'] },
    ]));
    const outcome = await executeCreateGroup(h.deps, PROJECT, plan);
    assert.equal(outcome.ok, true);
    const group = h.store.list()[0];
    assert.ok(group);
    assert.equal(group.preset, 'merge');
    assert.deepEqual(group.mergeTarget, { groupId: 'g1' });
    assert.ok(!h.log.some((line) => line.startsWith('appendGroupEvent')));
    const launch = h.launches[0];
    assert.ok(launch);
    const system = typeof launch.systemPrompt === 'function' ? launch.systemPrompt('sess-1') : '';
    const first = typeof launch.firstPrompt === 'function' ? launch.firstPrompt('sess-1') : '';
    assert.ok(system.includes('병합 대상 그룹: "Login"(id: g1)'));
    assert.ok(system.includes(`repo=${REPO_WEB} branch=feat`));
    assert.ok(first.includes('병합자'));
    assert.ok(first.includes('reflect'));
  } finally {
    h.cleanup();
  }
});

test('executeCreateGroup: 허브를 못 띄우면 그룹 기록·만든 폴더를 되돌려 같은 이름으로 다시 만들 수 있다', async () => {
  const h = harness({
    async launch() {
      return { ok: false, error: 'boom' };
    },
  });
  try {
    const outcome = await executeCreateGroup(h.deps, PROJECT, GROUP_PLAN);
    assert.deepEqual(outcome, { ok: false, error: '허브를 시작하지 못했습니다: boom' });
    assert.deepEqual(h.store.list(), []);
    assert.ok(h.log.includes('removeFolderIfEmpty'));
    assert.ok(!h.log.some((line) => line.startsWith('appendGroupEvent')));
  } finally {
    h.cleanup();
  }
});

test('executeCreateGroup: 이미 있는 폴더는 쓰지 않고 실패하며 그 폴더를 건드리지 않는다(결정 37)', async () => {
  const h = harness({
    async ensureFolder() {
      return { existed: true };
    },
  });
  try {
    const outcome = await executeCreateGroup(h.deps, PROJECT, GROUP_PLAN);
    assert.deepEqual(outcome, { ok: false, error: `같은 이름의 폴더가 이미 있습니다: ${GROUP_PLAN.folder}. 다른 이름을 쓰세요.` });
    assert.deepEqual(h.store.list(), []);
    assert.ok(!h.log.includes('removeFolderIfEmpty'));
    assert.ok(!h.log.includes('launch'));
  } finally {
    h.cleanup();
  }
});

test('executeCreateGroup: 시작하는 동안 삭제가 시작되면 띄운 허브를 닫고 그룹을 남기지 않는다(R-03)', async () => {
  let open = true;
  const h = harness({
    isOpen: () => open,
    async launch(req) {
      open = false;
      return { ok: true, result: { sessionId: req.sessionId ?? 'none', terminalId: 'term-late' } };
    },
  });
  try {
    const outcome = await executeCreateGroup(h.deps, PROJECT, GROUP_PLAN);
    assert.deepEqual(outcome, { ok: false, error: '프로젝트를 삭제하는 중이라 중단했습니다.' });
    assert.deepEqual(h.store.list(), []);
    assert.ok(h.log.includes('closeTerminal term-late'));
    assert.ok(h.log.includes('removeFolderIfEmpty'));
    assert.ok(!h.log.some((line) => line.startsWith('appendGroupEvent')));
  } finally {
    h.cleanup();
  }
});

test('executeCreateGroup: 삭제 중인 프로젝트에는 폴더도 만들지 않는다(R-03)', async () => {
  const h = harness({ isOpen: () => false });
  try {
    const outcome = await executeCreateGroup(h.deps, PROJECT, GROUP_PLAN);
    assert.equal(outcome.ok, false);
    assert.deepEqual(h.log, []);
  } finally {
    h.cleanup();
  }
});

test('executeCreateGroup: 허브를 띄운 뒤 기록이 실패하면 띄운 허브 터미널도 닫는다(R-12)', async () => {
  const h = harness();
  const failing = { ...h.deps.groups, async setHubTerminal(): Promise<never> { throw new Error('write failed'); } };
  try {
    const outcome = await executeCreateGroup({ ...h.deps, groups: failing as typeof h.deps.groups }, PROJECT, GROUP_PLAN);
    assert.deepEqual(outcome, { ok: false, error: 'write failed' });
    assert.ok(h.log.includes('closeTerminal term-1'));
    assert.deepEqual(h.store.list(), []);
  } finally {
    h.cleanup();
  }
});

test('executeCreateGroup: 예외도 던지지 않고 결과로 돌려주며 되돌린다', async () => {
  const h = harness({
    async ensureFolder() {
      throw new Error('disk gone');
    },
  });
  try {
    const outcome = await executeCreateGroup(h.deps, PROJECT, GROUP_PLAN);
    assert.deepEqual(outcome, { ok: false, error: 'disk gone' });
    assert.deepEqual(h.store.list(), []);
  } finally {
    h.cleanup();
  }
});

async function groupWithHub(h: Harness): Promise<GroupView> {
  const group = await h.store.create({ name: 'Login', note: '', hubCwd: GROUP_PLAN.folder, projectId: 'p1' });
  await h.store.setHubSession(group.id, 'hub-1');
  const found = h.store.get(group.id);
  assert.ok(found);
  return found;
}

function sessionPlan(overrides: Partial<CreateSessionOk> = {}): CreateSessionOk {
  return {
    ok: true,
    role: 'implementer',
    displayName: '구현자2',
    sessionName: sessionName('Login', '구현자2'),
    repo: { path: REPO_WEB },
    prompt: '로그인 폼을 만들어라',
    target: null,
    worktree: true,
    worktreeName: 'login-gucheonja2',
    ...overrides,
  };
}

test('executeCreateSession: 새 워크트리를 만들어 그룹에 연결하고 역할 세션을 띄우며 역할·이름·터미널을 기록한다', async () => {
  const h = harness();
  try {
    const group = await groupWithHub(h);
    const outcome = await executeCreateSession(h.deps, group, PROJECT, sessionPlan());
    assert.deepEqual(h.log, ['createWorktree', 'launch']);
    assert.deepEqual(h.worktreeRequests, [{ repoPath: REPO_WEB, name: 'login-gucheonja2', branch: 'login-gucheonja2', base: 'develop', groupFolder: GROUP_PLAN.folder, repoFolderName: 'web' }]);
    const worktreeId = 'r-web::wt-login-gucheonja2';
    assert.deepEqual(outcome, { ok: true, result: `session=sess-1 name=구현자2 worktree=${worktreeId}` });
    const stored = h.store.get(group.id);
    assert.ok(stored);
    assert.deepEqual(stored.worktreeIds, [worktreeId]);
    assert.deepEqual(stored.sessionRoles, { 'sess-1': 'implementer' });
    assert.deepEqual(stored.sessionNames, { 'sess-1': '구현자2' });
    assert.deepEqual(stored.sessionTerminals, { 'sess-1': 'term-1' });
    const launch = h.launches[0];
    assert.ok(launch);
    assert.equal(launch.role, 'implementer');
    assert.equal(launch.cwd, join('C:', 'wt', 'login-gucheonja2'));
    assert.equal(launch.title, sessionName('Login', '구현자2'));
    assert.equal(launch.sessionId, 'sess-1');
    assert.equal(launch.firstPrompt, '로그인 폼을 만들어라');
    const system = typeof launch.systemPrompt === 'function' ? launch.systemPrompt('sess-1') : '';
    assert.ok(system.includes('hub-1'));
    assert.ok(system.includes('구현자2'));
  } finally {
    h.cleanup();
  }
});

test('executeCreateSession: 지식 관리자는 띄우기 전에 그 세션 id 를 위키 작성자로 등록하고 역할도 지식 관리자로 남는다', async () => {
  const h = harness();
  try {
    const group = await groupWithHub(h);
    const outcome = await executeCreateSession(h.deps, group, PROJECT, sessionPlan({ role: 'knowledge', displayName: '지식 관리자' }));
    assert.equal(outcome.ok, true);
    assert.deepEqual(h.log, ['createWorktree', `addWikiWriter ${join(GROUP_PLAN.folder, 'wiki')} sess-1`, 'launch']);
    assert.equal(h.launches[0]?.role, 'knowledge');
    assert.deepEqual(h.store.get(group.id)?.sessionRoles, { 'sess-1': 'knowledge' });
  } finally {
    h.cleanup();
  }
});

test('executeCreateSession: 병합자 세션은 mergeTargetGroupId 를 받아 대상 Group Wiki 를 읽는 지시를 받는다', async () => {
  const h = harness();
  try {
    const mergeGroup = await h.store.create({ name: '병합-Login', note: '', hubCwd: GROUP_PLAN.folder, projectId: 'p1', preset: 'merge', mergeTarget: { groupId: 'g1' } });
    await h.store.setHubSession(mergeGroup.id, 'hub-m');
    const group = h.store.get(mergeGroup.id);
    assert.ok(group);
    const outcome = await executeCreateSession(h.deps, group, PROJECT, sessionPlan({ role: 'merger', displayName: '병합자', worktreeName: 'byeonghap-login-byeonghapja', sessionName: sessionName('병합-Login', '병합자') }));
    assert.equal(outcome.ok, true);
    assert.equal(h.launches[0]?.role, 'merger');
    const system = typeof h.launches[0]?.systemPrompt === 'function' ? h.launches[0].systemPrompt('sess-1') : '';
    assert.ok(system.includes('group: "g1"'));
    assert.ok(system.includes('wiki_request(') && system.includes('root: true'));
  } finally {
    h.cleanup();
  }
});

test('executeCreateSession: 기준 브랜치를 모르면 main 으로 만든다', async () => {
  const h = harness();
  try {
    const group = await groupWithHub(h);
    await executeCreateSession(h.deps, group, PROJECT, sessionPlan({ repo: { path: REPO_API } }));
    assert.equal(h.worktreeRequests[0]?.repoPath, REPO_API);
    assert.equal(h.worktreeRequests[0]?.base, 'main');
  } finally {
    h.cleanup();
  }
});

test('executeCreateSession: --target 이 있으면 새 워크트리를 만들지 않고 그 경로에서 시작한다', async () => {
  const h = harness();
  try {
    const group = await groupWithHub(h);
    const target = { id: 'wt-web-feature', path: join('C:', 'wt', 'web-feature') };
    const outcome = await executeCreateSession(h.deps, group, PROJECT, sessionPlan({ target }));
    assert.deepEqual(h.log, ['launch']);
    assert.deepEqual(outcome, { ok: true, result: 'session=sess-1 name=구현자2 worktree=wt-web-feature' });
    assert.equal(h.launches[0]?.cwd, target.path);
  } finally {
    h.cleanup();
  }
});

test('executeCreateSession: 워크트리 없는 세션은 워크트리를 만들지 않고 그룹 폴더에서 시작하며 setSessionWorktree 를 쓰지 않는다', async () => {
  const h = harness();
  try {
    const group = await groupWithHub(h);
    const plan = expectOk(
      planCreateSession({ ...SESSION_INPUT, role: 'planner', value: '기획자', repo: undefined }, GROUP, PROJECT, [], CONTEXT),
    );
    const outcome = await executeCreateSession(h.deps, group, PROJECT, plan);
    assert.deepEqual(h.worktreeRequests, []);
    assert.deepEqual(h.log, ['launch']);
    assert.deepEqual(outcome, { ok: true, result: 'session=sess-1 name=기획자 worktree=none' });
    const stored = h.store.get(group.id);
    assert.ok(stored);
    assert.deepEqual(stored.worktreeIds, []);
    assert.deepEqual(stored.sessionWorktrees, {});
    assert.deepEqual(stored.sessionRoles, { 'sess-1': 'planner' });
    assert.deepEqual(stored.sessionNames, { 'sess-1': '기획자' });
    assert.deepEqual(stored.sessionTerminals, { 'sess-1': 'term-1' });
    const launch = h.launches[0];
    assert.ok(launch);
    assert.equal(launch.role, 'planner');
    assert.equal(launch.cwd, group.hubCwd);
    assert.equal(launch.title, sessionName('Login', '기획자'));
    assert.equal(launch.sessionId, 'sess-1');
  } finally {
    h.cleanup();
  }
});

test('executeCreateSession: 세션 시작이 실패해도 만든 워크트리는 지우지 않고 id 를 알려 준다', async () => {
  const h = harness({
    async launch() {
      return { ok: false, error: 'pi missing' };
    },
  });
  try {
    const group = await groupWithHub(h);
    const outcome = await executeCreateSession(h.deps, group, PROJECT, sessionPlan());
    assert.equal(outcome.ok, false);
    const error = outcome.ok ? '' : outcome.error;
    assert.ok(error.startsWith('세션을 시작하지 못했습니다: pi missing'));
    assert.ok(error.includes('r-web::wt-login-gucheonja2'));
    const stored = h.store.get(group.id);
    assert.deepEqual(stored?.sessionRoles, {});
  } finally {
    h.cleanup();
  }
});

test('executeCreateSession: 세션 기록이 실패하면 만들어진 워크트리·세션 id 를 오류에 싣는다(R-11)', async () => {
  const h = harness();
  try {
    const group = await groupWithHub(h);
    const failing = { ...h.deps.groups, async setSessionRole(): Promise<never> { throw new Error('write failed'); } };
    const outcome = await executeCreateSession({ ...h.deps, groups: failing as typeof h.deps.groups }, group, PROJECT, sessionPlan());
    assert.equal(outcome.ok, false);
    const error = outcome.ok ? '' : outcome.error;
    assert.ok(error.startsWith('write failed'));
    assert.ok(error.includes('워크트리 r-web::wt-login-gucheonja2'));
    assert.ok(error.includes('세션 sess-1'));
  } finally {
    h.cleanup();
  }
});

test('executeCreateSession: 삭제 중이면 아무것도 만들지 않고, 만드는 동안 삭제가 시작되면 띄운 세션을 닫는다(R-03)', async () => {
  const closed = harness({ isOpen: () => false });
  try {
    const group = await groupWithHub(closed);
    const outcome = await executeCreateSession(closed.deps, group, PROJECT, sessionPlan());
    assert.equal(outcome.ok, false);
    assert.ok(!closed.log.includes('createWorktree'));
    assert.ok(!closed.log.includes('launch'));
  } finally {
    closed.cleanup();
  }
  let open = true;
  const late = harness({
    isOpen: () => open,
    async launch(req) {
      open = false;
      return { ok: true, result: { sessionId: req.sessionId ?? 'none', terminalId: 'term-late' } };
    },
  });
  try {
    const group = await groupWithHub(late);
    const outcome = await executeCreateSession(late.deps, group, PROJECT, sessionPlan());
    assert.equal(outcome.ok, false);
    const error = outcome.ok ? '' : outcome.error;
    assert.ok(error.includes('프로젝트를 삭제하는 중이라 중단했습니다.'));
    assert.ok(error.includes('r-web::wt-login-gucheonja2'));
    assert.ok(late.log.includes('closeTerminal term-late'));
    assert.deepEqual(late.store.get(group.id)?.sessionRoles, {});
  } finally {
    late.cleanup();
  }
});

test('executeCreateSession: 워크트리 생성 실패는 세션을 띄우지 않는다', async () => {
  const failedWorktree = harness({
    async createWorktree() {
      return { ok: false, error: 'branch exists' };
    },
  });
  try {
    const group = await groupWithHub(failedWorktree);
    const outcome = await executeCreateSession(failedWorktree.deps, group, PROJECT, sessionPlan());
    assert.deepEqual(outcome, { ok: false, error: '워크트리를 만들지 못했습니다: branch exists' });
    assert.ok(!failedWorktree.log.includes('launch'));
  } finally {
    failedWorktree.cleanup();
  }
});

// ── runCommands 연결 ────────────────────────────────────────────

function command(overrides: Partial<AgentCommandRecord>): AgentCommandRecord {
  return {
    type: 'command',
    id: 'cmd-1',
    seq: 1,
    at: '2026-12-06T12:00:00.000Z',
    schemaVersion: 1,
    writer: 'bot-1',
    fromSessionId: 'bot-1',
    action: 'create-group',
    target: '',
    value: 'Checkout',
    status: 'pending',
    result: null,
    createdAt: '2026-12-06T12:00:00.000Z',
    executedAt: null,
    ...overrides,
  };
}

type Wired = { appended: AgentCommandRecord[]; created: string[]; run: (records: AgentCommandRecord[], create?: Partial<CreateCommandDeps>) => Promise<number> };

function wired(extraGroups: Record<string, GroupView> = {}): Wired {
  const appended: AgentCommandRecord[] = [];
  const created: string[] = [];
  const projects: Record<string, ProjectView> = {
    p1: PROJECT,
    p2: { ...PROJECT, id: 'p2', name: 'Ops', botSessionId: 'bot-2' },
    pd: { ...PROJECT, id: 'pd', name: 'Gone', botSessionId: 'bot-d', deleting: { startedAt: '2026-12-06T00:00:00.000Z', lastError: null } },
  };
  const groups: Record<string, GroupView> = {
    g1: GROUP,
    g2: { ...GROUP, id: 'g2', name: 'Billing', projectId: 'p2' },
    gd: { ...GROUP, id: 'gd', name: 'Old', projectId: 'pd' },
    gn: { ...GROUP, id: 'gn', name: 'Legacy', projectId: null },
    ...extraGroups,
  };
  const base: CreateCommandDeps = {
    project: (id) => projects[id] ?? null,
    group: (id) => groups[id] ?? null,
    groupsOf: () => Object.values(groups),
    botProjectOf: (sessionId) => Object.values(projects).find((project) => project.botSessionId === sessionId)?.id ?? null,
    worktrees: () => CONTEXT.worktrees,
    repoPathOf: CONTEXT.repoPathOf,
    routesOf: async () => [],
    async createGroup(project, plan) {
      created.push(`group:${project.id}:${plan.name}`);
      return { ok: true, result: `group=g-new hub=h name=${plan.name}` };
    },
    async createSession(group, _project, plan) {
      created.push(`session:${group.id}:${plan.displayName}`);
      return { ok: true, result: `session=s name=${plan.displayName} worktree=w` };
    },
    async createQuery(group, _project, plan) {
      created.push(`query:${group.id}:${plan.displayName}`);
      return { ok: true, result: `session=q name=${plan.sessionName}` };
    },
    async removeQuery(group, target) {
      created.push(`remove-query:${group.id}:${target}`);
      return { ok: true, result: '세션을 닫았습니다' };
    },
    async createProjectQuery(project, plan) {
      created.push(`project-query:${project.id}:${plan.displayName}`);
      return { ok: true, result: `session=q name=${plan.sessionName}` };
    },
    async removeProjectQuery(project, target) {
      created.push(`remove-project-query:${project.id}:${target}`);
      return { ok: true, result: '세션을 닫았습니다' };
    },
  };
  const legacy: CommandDeps = {
    removeWorktree: async () => ({ ok: true, result: undefined }),
    closeTerminal: async () => ({ ok: true, result: undefined }),
    renameWorktree: async () => undefined,
    renameSession: async () => undefined,
    append: async (record) => {
      appended.push(record);
    },
  };
  return {
    appended,
    created,
    run: (records, create = {}) =>
      runCommands(records, { worktreeName: () => null, terminalForSession: () => null }, { ...legacy, create: { ...base, ...create } }),
  };
}

test('runCommands: 봇의 create-group 은 계획대로 실행되고 done 으로 기록된다', async () => {
  const w = wired();
  const args: AgentCommandArgs = { preset: 'feature', prompt: '로그인을 만든다', folder: 'login' };
  await w.run([command({ projectId: 'p1', args })]);
  assert.deepEqual(w.created, ['group:p1:Checkout']);
  assert.equal(w.appended[0]?.status, 'done');
  assert.equal(w.appended[0]?.result, 'group=g-new hub=h name=Checkout');
});

test('runCommands: Merge create-group 은 record.target 을 대상 그룹 이름으로 넘겨 계획하고 --prompt 없이 실행한다', async () => {
  const w = wired();
  await w.run([command({ projectId: 'p1', action: 'create-group', target: 'Login', value: '병합-Login', args: { preset: 'merge', folder: 'login-merge' } })]);
  assert.deepEqual(w.created, ['group:p1:병합-Login']);
  assert.equal(w.appended[0]?.status, 'done');
  const bad = wired();
  await bad.run([command({ projectId: 'p1', action: 'create-group', target: '없는그룹', value: '병합-Login', args: { preset: 'merge', folder: 'login-merge' } })]);
  assert.deepEqual(bad.created, []);
  assert.equal(bad.appended[0]?.status, 'failed');
  assert.equal(bad.appended[0]?.result, '대상 그룹이 없습니다: 없는그룹');
});

test('runCommands: reflect 는 Merge 그룹에서 지식 관리자 반영을 요청하고 결과를 남긴다', async () => {
  const mergeGroup = { ...GROUP, id: 'gm', name: '병합-Login', preset: 'merge' as const, mergeTarget: { groupId: 'g1' } };
  const calls: string[][] = [];
  const w = wired({ gm: mergeGroup });
  await w.run(
    [command({ projectId: 'p1', groupId: 'gm', action: 'reflect', fromSessionId: 'hub-merge' })],
    {
      knowledge: {
        reflect: async (projectId, mergeGroupId, hubSessionId) => {
          calls.push([projectId, mergeGroupId, hubSessionId]);
          return { ok: true, result: undefined };
        },
      },
    },
  );
  assert.deepEqual(calls, [['p1', 'gm', 'hub-merge']]);
  assert.equal(w.appended[0]?.status, 'done');
  assert.equal(w.appended[0]?.result, '반영 대기 있음으로 알렸습니다');
});

test('runCommands: remove-group 은 봇만 지울 수 있고 반영 안 된 그룹은 거부하며 반영되면 워크트리 → 그룹 순서로 지운다', async () => {
  const removed: string[] = [];
  const base = {
    reflectionOf: async () => ({ state: 'reflected' as const, mergeGroupId: 'm1' }),
    removeWorktree: async (groupId: string, worktreeId: string) => {
      removed.push(`worktree:${groupId}:${worktreeId}`);
      return { ok: true, error: null };
    },
    removeGroupRecord: async (groupId: string) => {
      removed.push(`group:${groupId}`);
      return { ok: true, error: null };
    },
  };
  const w = wired();
  await w.run([command({ projectId: 'p1', action: 'remove-group', target: 'Login', value: null, fromSessionId: 'hub-1' })], base);
  assert.deepEqual(removed, []);
  assert.equal(w.appended[0]?.result, 'remove-group 은 봇만 쓸 수 있습니다.');
  await w.run([command({ id: 'r2', projectId: 'p1', action: 'remove-group', target: 'Login', value: null, fromSessionId: 'bot-1' })], {
    ...base,
    reflectionOf: async () => ({ state: 'pending', mergeGroupId: 'm1' }),
  });
  assert.deepEqual(removed, []);
  assert.equal(w.appended[1]?.result, '아직 Root 위키에 반영되지 않았습니다: Login');
  await w.run([command({ id: 'r3', projectId: 'p1', action: 'remove-group', target: 'Login', value: null, fromSessionId: 'bot-1' })], base);
  assert.deepEqual(removed, ['worktree:g1:wt-own', 'group:g1']);
  assert.equal(w.appended[2]?.status, 'done');
  assert.equal(w.appended[2]?.result, '그룹을 지웠습니다: Login');
});

test('runCommands: 계획이 거부되면 실행하지 않고 failed 와 이유를 남긴다', async () => {
  const w = wired();
  await w.run([command({ projectId: 'p1', args: { preset: 'feature', prompt: '', folder: 'login' } })]);
  assert.deepEqual(w.created, []);
  assert.equal(w.appended[0]?.status, 'failed');
  assert.equal(w.appended[0]?.result, FIRST_PROMPT_REQUIRED_MESSAGE);
});

test('runCommands: 다른 프로젝트의 봇은 이 프로젝트에 그룹을 만들거나 그룹에 세션을 만들 수 없다(M4)', async () => {
  const w = wired();
  await w.run([
    command({ id: 'a', projectId: 'p1', fromSessionId: 'bot-2', writer: 'bot-2', args: { preset: 'manual', prompt: '', folder: 'login' } }),
    command({ id: 'b', groupId: 'g1', action: 'create-session', fromSessionId: 'bot-2', writer: 'bot-2', value: '구현자', args: { role: 'implementer', repo: REPO_WEB, prompt: 'x' } }),
  ]);
  assert.deepEqual(w.created, []);
  assert.equal(w.appended[0]?.result, notOwnProjectMessage('Nimbus'));
  assert.equal(w.appended[1]?.result, notOwnGroupMessage('Login'));
});

test('runCommands: 프로젝트 봇의 create-query 는 그룹 없이 프로젝트 질의자를 만들고 remove-query 는 지운다(질의자세션 2단계)', async () => {
  const w = wired();
  await w.run([
    command({ id: 'q', projectId: 'p1', action: 'create-query', value: '의존성조사', args: { prompt: '의존성을 조사한다' } }),
    command({ id: 'r', projectId: 'p1', action: 'remove-query', target: 'Bot/의존성조사' }),
  ]);
  assert.deepEqual(w.created, ['project-query:p1:의존성조사', 'remove-project-query:p1:Bot/의존성조사']);
  assert.deepEqual(w.appended.map((record) => record.status), ['done', 'done']);
});

test('runCommands: 다른 프로젝트 봇은 이 프로젝트에 질의자를 만들 수 없다(M4)', async () => {
  const w = wired();
  await w.run([command({ projectId: 'p1', action: 'create-query', fromSessionId: 'bot-2', writer: 'bot-2', value: '조사', args: { prompt: 'x' } })]);
  assert.deepEqual(w.created, []);
  assert.equal(w.appended[0]?.result, notOwnProjectMessage('Nimbus'));
});

test('planCreateProjectQuery: 이름·질문·중복·봇 없음을 차례대로 검사한다', () => {
  assert.deepEqual(planCreateProjectQuery({ value: '', prompt: 'x' }, PROJECT), { ok: false, error: DISPLAY_NAME_EMPTY_MESSAGE });
  assert.deepEqual(planCreateProjectQuery({ value: '조사', prompt: ' ' }, PROJECT), { ok: false, error: PROMPT_REQUIRED_MESSAGE });
  const dup = { ...PROJECT, querySessions: { 'q-1': { name: '조사', terminalId: null } } };
  assert.deepEqual(planCreateProjectQuery({ value: '조사', prompt: 'x' }, dup), { ok: false, error: queryExistsMessage('Bot/조사') });
  assert.deepEqual(planCreateProjectQuery({ value: '조사', prompt: 'x' }, { ...PROJECT, botSessionId: null }), { ok: false, error: NO_BOT_SESSION_MESSAGE });
  assert.deepEqual(planCreateProjectQuery({ value: '조사', prompt: 'x' }, PROJECT), { ok: true, displayName: '조사', sessionName: 'Bot/조사', prompt: 'x' });
});

test('runCommands: 삭제 중인 프로젝트·없는 프로젝트의 명령은 실행하지 않는다(H6)', async () => {
  const w = wired();
  await w.run([
    command({ id: 'a', projectId: 'pd', fromSessionId: 'bot-d', args: { preset: 'manual', prompt: '', folder: 'login' } }),
    command({ id: 'b', projectId: 'missing', fromSessionId: 'x', args: { preset: 'manual', prompt: '', folder: 'login' } }),
    command({ id: 'c', groupId: 'gd', action: 'remove-worktree', target: 'wt-1', fromSessionId: 'hub-1', value: null }),
  ]);
  assert.deepEqual(w.created, []);
  assert.deepEqual(w.appended.map((record) => record.result), [PROJECT_DELETING_REASON, PROJECT_NOT_FOUND_REASON, PROJECT_DELETING_REASON]);
});

test('runCommands: create-session 은 프로젝트 그룹의 허브가 보낸 것만 실행하고 나머지는 이유와 함께 실패한다', async () => {
  const w = wired();
  const args: AgentCommandArgs = { role: 'reviewer', repo: REPO_WEB, prompt: '검토해라' };
  await w.run([
    command({ id: 'ok', groupId: 'g1', action: 'create-session', fromSessionId: 'hub-1', writer: 'hub-1', value: '리뷰어', args }),
    command({ id: 'legacy', groupId: 'gn', action: 'create-session', fromSessionId: 'hub-9', value: '리뷰어', args }),
    command({ id: 'wrong-scope', projectId: 'p1', action: 'create-session', value: '리뷰어', args }),
  ]);
  assert.deepEqual(w.created, ['session:g1:리뷰어']);
  assert.equal(w.appended[0]?.status, 'done');
  assert.equal(w.appended[1]?.result, NOT_PROJECT_GROUP_MESSAGE);
  assert.equal(w.appended[2]?.result, NOT_PROJECT_GROUP_MESSAGE);
});

test('runCommands: create-group 을 그룹 범위로 보내면 실패한다', async () => {
  const w = wired();
  await w.run([command({ groupId: 'g1', args: { preset: 'manual', prompt: '', folder: 'login' } })]);
  assert.deepEqual(w.created, []);
  assert.equal(w.appended[0]?.status, 'failed');
});

test('runCommands: create 연결이 없으면 create-group·create-session 은 이전처럼 거부한다', async () => {
  const appended: AgentCommandRecord[] = [];
  await runCommands(
    [command({ projectId: 'p1', args: { preset: 'manual', prompt: '', folder: 'login' } })],
    { worktreeName: () => null, terminalForSession: () => null },
    {
      removeWorktree: async () => ({ ok: true, result: undefined }),
      closeTerminal: async () => ({ ok: true, result: undefined }),
      renameWorktree: async () => undefined,
      renameSession: async () => undefined,
      append: async (record) => {
        appended.push(record);
      },
    },
  );
  assert.equal(appended[0]?.status, 'failed');
});

test('runCommands: 프로젝트 소속이 아닌 기존 명령은 create 연결이 있어도 그대로 실행된다', async () => {
  const w = wired();
  await w.run([command({ id: 'old', groupId: 'gn', action: 'remove-worktree', target: 'wt-1', value: null, fromSessionId: 'hub-9' })]);
  // worktreeName 이 null 이라 기존 규칙대로 거부된다(실행기가 프로젝트 검사에 막힌 것이 아니다).
  assert.equal(w.appended[0]?.result, '이 그룹의 워크트리를 찾을 수 없습니다: wt-1');
});

test('planCreateSession --item: 최신 경로가 허용한 역할만 만들고 item 을 돌려준다', () => {
  const context = {
    ...CONTEXT,
    routes: [
      routeOf({ id: 'route-old', seq: 1, path: 'simple', roles: ['implementer'] }),
      routeOf({ id: 'route-new', seq: 2 }),
    ],
  };
  const plan = planCreateSession({ ...SESSION_INPUT, role: 'architect', item: 'item-1' }, GROUP, PROJECT, [], context);
  const ok = expectOk(plan);
  assert.equal(ok.item, 'item-1');
});

test('planCreateSession --item: 경로에 없는 역할은 거부한다', () => {
  const context = { ...CONTEXT, routes: [routeOf({})] };
  const plan = planCreateSession({ ...SESSION_INPUT, role: 'planner', item: 'item-1' }, GROUP, PROJECT, [], context);
  const error = expectError(plan);
  assert.match(error, /경로\(normal\)에 없는 역할입니다: planner/);
  assert.match(error, /architect, implementer, reviewer/);
});

test('planCreateSession --item: 경로 기록이 없으면 먼저 route 를 남기라고 거부한다', () => {
  const plan = planCreateSession({ ...SESSION_INPUT, item: 'item-404' }, GROUP, PROJECT, [], CONTEXT);
  assert.match(expectError(plan), /경로가 기록되지 않은 항목입니다: item-404/);
});

test('executeCreateSession --item: 세션 워크트리와 산출물 폴더를 남긴다', async () => {
  const h = harness();
  const mapped: string[][] = [];
  const deps: CreateExecDeps = {
    ...h.deps,
    groups: {
      ...h.deps.groups,
      async setSessionWorktree(groupId, sessionId, worktreeId) {
        mapped.push([groupId, sessionId, worktreeId]);
      },
    },
  };
  try {
    const outcome = await executeCreateSession(
      deps,
      GROUP,
      PROJECT,
      expectOk(planCreateSession({ ...SESSION_INPUT, item: 'item-1' }, GROUP, PROJECT, [], { ...CONTEXT, routes: [routeOf({})] })),
    );
    assert.equal(outcome.ok, true);
    assert.equal(mapped[0]?.[0], 'g1');
    assert.equal(mapped[0]?.[1], 'sess-1');
    assert.match(mapped[0]?.[2] ?? '', /^r-web::wt-/);
    const prompt = h.launches[0]?.systemPrompt;
    assert.equal(typeof prompt, 'function');
    assert.ok((typeof prompt === 'function' ? prompt('sess-1') : '').includes(join(GROUP.hubCwd, '.graph-pi', 'artifacts', 'item-1')));
  } finally {
    h.cleanup();
  }
});

// ── 질의자(허브 전용) ───────────────────────────────────────────

const QUERY_INPUT = { value: '로그인 조사', prompt: '로그인 코드가 어디 있나?' };

test('planCreateQuery: 허브 폴더에서 읽기 전용 질의자를 만들고 이름·질문을 정한다', () => {
  const plan = expectOk(planCreateQuery(QUERY_INPUT, GROUP, PROJECT, []));
  assert.equal(plan.displayName, '로그인 조사');
  assert.equal(plan.sessionName, sessionName('Login', '로그인 조사'));
  assert.equal(plan.prompt, '로그인 코드가 어디 있나?');
  // 이름은 자동 번호를 붙이지 않는다(같은 이름은 이어 묻기 안내로 거부).
  assert.equal(expectOk(planCreateQuery({ ...QUERY_INPUT, value: '로그인 조사' }, GROUP, PROJECT, [])).displayName, '로그인 조사');
});

test('planCreateQuery: 빈 지시·빈 이름·허브 없음·삭제 중 프로젝트를 거부한다', () => {
  assert.equal(expectError(planCreateQuery({ ...QUERY_INPUT, prompt: '  ' }, GROUP, PROJECT, [])), PROMPT_REQUIRED_MESSAGE);
  for (const value of [null, '', 'Bot', '사용자', 'a/b']) {
    expectError(planCreateQuery({ ...QUERY_INPUT, value }, GROUP, PROJECT, []));
  }
  assert.equal(expectError(planCreateQuery(QUERY_INPUT, { ...GROUP, hubSessionId: null }, PROJECT, [])), NO_HUB_MESSAGE);
  const deleting: ProjectView = { ...PROJECT, deleting: { startedAt: '2026-12-06T00:00:00.000Z', lastError: null } };
  assert.equal(expectError(planCreateQuery(QUERY_INPUT, GROUP, deleting, [])), PROJECT_DELETING_REASON);
});

test('planCreateQuery: 같은 이름의 질의자는 이어 묻기로, 다른 역할 세션과 겹치면 다른 이름으로 안내한다', () => {
  const querier: RecordedSession = { name: '로그인 조사', role: 'querier' };
  assert.equal(
    expectError(planCreateQuery(QUERY_INPUT, GROUP, PROJECT, [querier])),
    queryExistsMessage(sessionName('Login', '로그인 조사')),
  );
  const implementer: RecordedSession = { name: '로그인 조사', role: 'implementer' };
  assert.equal(
    expectError(planCreateQuery(QUERY_INPUT, GROUP, PROJECT, [implementer])),
    queryNameTakenMessage(sessionName('Login', '로그인 조사')),
  );
  // 대소문자만 다른 이름도 겹친다.
  const upper: RecordedSession = { name: 'LOGIN', role: 'querier' };
  expectError(planCreateQuery({ ...QUERY_INPUT, value: 'login' }, GROUP, PROJECT, [upper]));
});

test('executeCreateQuery: 워크트리 없이 허브 폴더에서 querier 역할로 띄우고 역할·이름·터미널을 기록한다', async () => {
  const h = harness();
  try {
    const plan = expectOk(planCreateQuery(QUERY_INPUT, GROUP, PROJECT, []));
    // 기록은 저장된 그룹에만 남는다(없는 id 는 무시).
    const stored = await h.store.create({ name: 'Login', note: '', projectId: 'p1', hubCwd: GROUP.hubCwd });
    const target = { ...GROUP, id: stored.id };
    const outcome = await executeCreateQuery(h.deps, target, PROJECT, plan);
    assert.equal(outcome.ok, true);
    assert.equal(outcome.ok ? outcome.result : '', `session=sess-1 name=${sessionName('Login', '로그인 조사')}`);
    assert.deepEqual(h.worktreeRequests, []);
    assert.deepEqual(h.log, ['launch']);
    const launch = h.launches[0];
    assert.equal(launch?.role, 'querier');
    assert.equal(launch?.cwd, GROUP.hubCwd);
    assert.equal(launch?.title, sessionName('Login', '로그인 조사'));
    assert.equal(launch?.sessionId, 'sess-1');
    const firstPrompt = launch?.firstPrompt;
    assert.equal(typeof firstPrompt, 'string');
    assert.match(typeof firstPrompt === 'string' ? firstPrompt : '', /로그인 코드가 어디 있나\?/);
    const prompt = launch?.systemPrompt;
    assert.equal(typeof prompt, 'function');
    const text = typeof prompt === 'function' ? prompt('sess-1') : '';
    assert.match(text, /읽기 전용/u);
    assert.ok(text.includes(REPO_WEB), text);
    assert.match(text, /say\(\{text: "<내용>", to: "사용자"\}\)/u);
    assert.match(text, /hub-1/u);
    const group = h.store.get(stored.id);
    assert.equal(group?.sessionRoles['sess-1'], 'querier');
    assert.equal(group?.sessionNames['sess-1'], '로그인 조사');
    assert.equal(group?.sessionTerminals['sess-1'], 'term-1');
  } finally {
    h.cleanup();
  }
});

test('executeCreateQuery: 시작 실패·삭제 경합이면 결과로 알리고 띄운 터미널을 닫는다', async () => {
  const failing = harness({
    async launch() {
      return { ok: false, error: 'terminal offline' };
    },
  });
  try {
    const plan = expectOk(planCreateQuery(QUERY_INPUT, GROUP, PROJECT, []));
    const outcome = await executeCreateQuery(failing.deps, GROUP, PROJECT, plan);
    assert.equal(outcome.ok, false);
    assert.match(outcome.ok ? '' : outcome.error, /질의자를 시작하지 못했습니다/u);
  } finally {
    failing.cleanup();
  }

  const closing = harness({ isOpen: () => false });
  try {
    const plan = expectOk(planCreateQuery(QUERY_INPUT, GROUP, PROJECT, []));
    const outcome = await executeCreateQuery(closing.deps, GROUP, PROJECT, plan);
    assert.equal(outcome.ok ? '' : outcome.error, DELETING_RACE_MESSAGE);
  } finally {
    closing.cleanup();
  }
});

test('executeRemoveQuery: 터미널이 없거나 닫기에 실패해도 기록은 지운다(정리할 수 없는 질의자가 남지 않는다)', async () => {
  const h = harness({ closeTerminal: async () => ({ ok: false, error: 'terminal not found' }) });
  const forgotten: string[] = [];
  h.deps.groups = { ...h.deps.groups, forgetSession: async (_groupId, sessionId) => void forgotten.push(sessionId) };
  try {
    const group: GroupView = {
      ...GROUP,
      sessionNames: { 'sess-q': '로그인 조사', 'sess-gone': '옛 조사' },
      sessionRoles: { 'sess-q': 'querier', 'sess-gone': 'querier' },
      sessionTerminals: { 'sess-q': 'term-stale' },
    };
    assert.deepEqual(await executeRemoveQuery(h.deps, group, 'sess-q'), { ok: true, result: '기록을 지웠습니다(터미널 닫기 실패: terminal not found)' });
    assert.deepEqual(await executeRemoveQuery(h.deps, group, 'sess-gone'), { ok: true, result: '기록을 지웠습니다(기록된 터미널 없음)' });
    assert.deepEqual(forgotten, ['sess-q', 'sess-gone']);
  } finally {
    h.cleanup();
  }
});

test('executeRemoveQuery: 세션 id 와 `<그룹>/<이름>` 표기로 터미널을 닫고, 남의 세션은 거부한다', async () => {
  const h = harness();
  try {
    const group: GroupView = {
      ...GROUP,
      sessionNames: { 'sess-q': '로그인 조사', 'sess-impl': '구현자' },
      sessionRoles: { 'sess-q': 'querier', 'sess-impl': 'implementer' },
      sessionTerminals: { 'sess-q': 'term-q', 'sess-impl': 'term-impl' },
    };
    assert.deepEqual(await executeRemoveQuery(h.deps, group, 'sess-q'), { ok: true, result: '세션을 닫았습니다' });
    assert.deepEqual(await executeRemoveQuery(h.deps, group, sessionName('Login', '로그인 조사')), {
      ok: true,
      result: '세션을 닫았습니다',
    });
    assert.equal(expectError(await executeRemoveQuery(h.deps, group, sessionName('Login', '구현자'))), notQuerierMessage(sessionName('Login', '구현자')));
    assert.equal(expectError(await executeRemoveQuery(h.deps, group, 'nope')), notQuerierMessage('nope'));
    assert.deepEqual(
      h.log.filter((line) => line.startsWith('closeTerminal')),
      ['closeTerminal term-q', 'closeTerminal term-q'],
    );
  } finally {
    h.cleanup();
  }
});
