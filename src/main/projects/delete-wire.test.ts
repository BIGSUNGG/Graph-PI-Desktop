import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { HarnessSnapshot } from '../../shared/contract/harness.ts';
import type { AgentCommandRecord } from '../../shared/contract/harness.ts';
import { EMPTY_ORCA_SNAPSHOT } from '../../shared/contract/orca.ts';
import type { OrcaSnapshot } from '../../shared/contract/orca.ts';
import { createGroupStore } from '../state/groups.ts';
import { createProjectStore } from '../state/projects.ts';
import { directoryState, NOT_A_GIT_WORKTREE } from '../git/worktree-changes.ts';
import { projectDeleteDeps } from './delete-wire.ts';
import type { DeleteWireInput } from './delete-wire.ts';

// 실제 git 으로 미커밋 변경·병합되지 않은 브랜치·브랜치 삭제 조회를 확인한다(임시 저장소만 쓴다).
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

type Env = { root: string; repo: string; mainBranch: string; wtA: string; wtB: string; cleanup: () => void };

function makeRepo(): Env {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gpd-dwire-')));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'a.txt'), 'a');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  const mainBranch = git(repo, 'branch', '--show-current');
  const wtA = join(root, 'wt-a');
  const wtB = join(root, 'wt-b');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/a', wtA);
  writeFileSync(join(wtA, 'only-in-a.txt'), 'a');
  git(wtA, 'add', '.');
  git(wtA, 'commit', '-q', '-m', 'a');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/b', wtB);
  writeFileSync(join(wtB, 'dirty.txt'), 'untracked');
  return { root, repo, mainBranch, wtA, wtB, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

function emptyHarness(commands: AgentCommandRecord[] = []): HarnessSnapshot {
  return { availability: 'ok', groupId: 'g', schemaVersion: 1, goals: [], listItems: [], loops: [], audits: [], todos: [], questions: [], messages: [], commands, warnings: [] };
}

test('실제 git: 미커밋 변경 워크트리·병합되지 않은 브랜치를 미리보기에 담고, 브랜치 삭제는 멱등이다', async () => {
  const env = makeRepo();
  const saved = { ...process.env };
  process.env['GRAPH_PI_DATA_DIR'] = join(env.root, 'data');
  process.env['GRAPH_PI_WORKSPACES_DIR'] = join(env.root, 'ws');
  process.env['PI_SESSIONS_DIR'] = join(env.root, 'sessions');
  try {
    const groups = createGroupStore(join(env.root, 'groups.json'));
    const projects = createProjectStore(join(env.root, 'projects.json'));
    const project = await projects.create({
      name: 'P',
      slug: 'p',
      folder: join(env.root, 'ws', 'p'),
      repos: [{ path: env.repo, orcaRepoId: 'r1' }],
    });
    const group = await groups.create({ name: '기능', note: '', parentRepo: env.repo, hubCwd: join(env.root, 'ws', 'p', 'feature'), projectId: project.id });
    await groups.linkWorktree(group.id, 'wt-a', env.wtA);
    await groups.linkWorktree(group.id, 'wt-b', env.wtB);
    const snapshot: OrcaSnapshot = {
      ...EMPTY_ORCA_SNAPSHOT,
      reachable: true,
      projects: [{ id: 'proj', displayName: 'repo', path: env.repo, repoIds: ['r1'] }],
      worktrees: [
        { id: 'main', displayName: 'repo', branch: env.mainBranch, path: env.repo, repoId: 'r1', parentWorktreeId: null, isMainWorktree: true },
        { id: 'wt-a', displayName: 'wt-a', branch: 'feat/a', path: env.wtA, repoId: 'r1', parentWorktreeId: null },
        { id: 'wt-b', displayName: 'wt-b', branch: 'feat/b', path: env.wtB, repoId: 'r1', parentWorktreeId: null },
      ],
    };
    const input: DeleteWireInput = {
      projects,
      groups,
      orca: {
        get: () => snapshot,
        refresh: async () => snapshot,
        closeTerminal: async () => ({ ok: true, result: undefined }),
        removeWorktree: async () => ({ ok: true, result: undefined }),
        listWorktrees: async () => ({ ok: true, result: snapshot.worktrees }),
        hideRepo: async () => ({ ok: true, result: undefined }),
      },
      files: () => [],
      harness: { readSnapshot: async () => emptyHarness(), append: async () => undefined },
    };
    const deps = projectDeleteDeps(input);
    const plan = await deps.plan(project);
    assert.equal(plan.preview.worktrees, 2);
    assert.deepEqual(plan.preview.unchecked, [], 'git 이 모두 성공하면 확인 불가가 없다');
    assert.deepEqual(plan.preview.dirty.map((item) => item.branch), ['feat/b']);
    assert.deepEqual(plan.preview.unmerged, [{ repo: 'repo', branch: 'feat/a' }]);
    assert.deepEqual(plan.branches.map((b) => b.branch).sort(), ['feat/a', 'feat/b']);
    assert.ok(plan.preview.excluded.some((item) => item.kind === 'main-branch' && item.name === `repo · ${env.mainBranch}`));

    // 체크아웃 중이 아닌 브랜치를 지운다 → 한 번 더 지워도(이미 없음) 성공한다.
    git(env.repo, 'worktree', 'remove', '--force', env.wtB);
    assert.deepEqual(await deps.deleteBranch(env.repo, 'feat/b', true), { ok: true, result: undefined });
    assert.equal(git(env.repo, 'branch', '--list', 'feat/b'), '');
    assert.deepEqual(await deps.deleteBranch(env.repo, 'feat/b', true), { ok: true, result: undefined });
    // 체크아웃 중인 브랜치(워크트리가 남은 feat/a)는 git 이 거부하고 오류를 돌려준다.
    const refused = await deps.deleteBranch(env.repo, 'feat/a', true);
    assert.equal(refused.ok, false);

    // 파일 삭제는 없는 경로도 성공이고, 폴더 조회는 없는 폴더에 null 이다.
    assert.deepEqual(await deps.removePath(join(env.root, 'nothing')), { ok: true, result: undefined });
    assert.equal(await deps.listDir(join(env.root, 'nothing')), null);
    assert.ok((await deps.listDir(env.repo))?.includes('a.txt'));
    const target = join(env.root, 'removable');
    mkdirSync(join(target, 'inner'), { recursive: true });
    assert.deepEqual(await deps.removePath(target), { ok: true, result: undefined });
    assert.equal(existsSync(target), false);
  } finally {
    for (const key of ['GRAPH_PI_DATA_DIR', 'GRAPH_PI_WORKSPACES_DIR', 'PI_SESSIONS_DIR']) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    env.cleanup();
  }
});

test('실제 git(검토 04c R-01): git 조회가 실패하면 깨끗하다고 읽지 않고 확인 불가로 남겨 강제 삭제를 막는다', async () => {
  const env = makeRepo();
  const saved = { ...process.env };
  process.env['GRAPH_PI_DATA_DIR'] = join(env.root, 'data');
  process.env['GRAPH_PI_WORKSPACES_DIR'] = join(env.root, 'ws');
  process.env['PI_SESSIONS_DIR'] = join(env.root, 'sessions');
  try {
    const groups = createGroupStore(join(env.root, 'groups.json'));
    const projects = createProjectStore(join(env.root, 'projects.json'));
    const project = await projects.create({ name: 'P', slug: 'p', folder: join(env.root, 'ws', 'p'), repos: [{ path: env.repo, orcaRepoId: 'r1' }] });
    const group = await groups.create({ name: '기능', note: '', parentRepo: env.repo, hubCwd: join(env.root, 'ws', 'p', 'feature'), projectId: project.id });
    // .git 이 있지만 git 이 읽지 못하는 워크트리(깨진 gitdir 포인터): git status 가 128 로 실패한다.
    const broken = join(env.root, 'not-a-worktree');
    mkdirSync(broken);
    writeFileSync(join(broken, 'precious.txt'), 'x');
    writeFileSync(join(broken, '.git'), `gitdir: ${join(env.root, 'nowhere')}\n`);
    await groups.linkWorktree(group.id, 'wt-broken', broken);
    const snapshot: OrcaSnapshot = {
      ...EMPTY_ORCA_SNAPSHOT,
      reachable: true,
      projects: [{ id: 'proj', displayName: 'repo', path: env.repo, repoIds: ['r1'] }],
      worktrees: [
        { id: 'main', displayName: 'repo', branch: env.mainBranch, path: env.repo, repoId: 'r1', parentWorktreeId: null, isMainWorktree: true },
        { id: 'wt-broken', displayName: 'broken', branch: 'feat/broken', path: broken, repoId: 'r1', parentWorktreeId: null },
      ],
    };
    const removed: Array<{ id: string; force: boolean | undefined }> = [];
    const deps = projectDeleteDeps({
      projects,
      groups,
      orca: {
        get: () => snapshot,
        refresh: async () => snapshot,
        closeTerminal: async () => ({ ok: true, result: undefined }),
        removeWorktree: async (id, opts) => (removed.push({ id, force: opts?.force }), { ok: true, result: undefined }),
        listWorktrees: async () => ({ ok: true, result: snapshot.worktrees }),
        hideRepo: async () => ({ ok: true, result: undefined }),
      },
      files: () => [],
      harness: { readSnapshot: async () => emptyHarness(), append: async () => undefined },
    });
    const plan = await deps.plan(project);
    assert.deepEqual(plan.preview.dirty, []);
    assert.equal(plan.preview.unchecked.length, 1);
    assert.equal(plan.preview.unchecked[0]?.kind, 'worktree');
    assert.equal(plan.preview.unchecked[0]?.path, broken);
    assert.match(plan.preview.unchecked[0]?.reason ?? '', /^git: /);
    assert.deepEqual(plan.worktrees.map((item) => item.force), [false]);
    // 집행: --force 없이 지우도록 Orca 에 넘긴다.
    await deps.removeWorktree('wt-broken', false);
    assert.deepEqual(removed, [{ id: 'wt-broken', force: false }]);
    await deps.removeWorktree('wt-broken', true);
    assert.deepEqual(removed[1], { id: 'wt-broken', force: true });
  } finally {
    for (const key of ['GRAPH_PI_DATA_DIR', 'GRAPH_PI_WORKSPACES_DIR', 'PI_SESSIONS_DIR']) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    env.cleanup();
  }
});

test('실제 git(UX-12 N5·N6): .git 이 없거나 비어 있는 워크트리는 위쪽 저장소가 깨끗해도 확인 불가로 남고 --force 없이 지운다', async () => {
  const env = makeRepo();
  const saved = { ...process.env };
  process.env['GRAPH_PI_DATA_DIR'] = join(env.root, 'data');
  process.env['GRAPH_PI_WORKSPACES_DIR'] = join(env.root, 'ws');
  process.env['PI_SESSIONS_DIR'] = join(env.root, 'sessions');
  try {
    const groups = createGroupStore(join(env.root, 'groups.json'));
    const projects = createProjectStore(join(env.root, 'projects.json'));
    const project = await projects.create({ name: 'P', slug: 'p', folder: join(env.root, 'ws', 'p'), repos: [{ path: env.repo, orcaRepoId: 'r1' }] });
    const group = await groups.create({ name: '기능', note: '', parentRepo: env.repo, hubCwd: join(env.root, 'ws', 'p', 'feature'), projectId: project.id });
    // 저장소 안의 무시된 폴더. 위쪽 저장소만 보면 "변경 없음" 이라 깨끗하다고 잘못 읽는다.
    const noGit = join(env.repo, 'no-dotgit');
    const emptyGit = join(env.repo, 'empty-dotgit');
    mkdirSync(noGit);
    mkdirSync(join(emptyGit, '.git'), { recursive: true });
    for (const dir of [noGit, emptyGit]) writeFileSync(join(dir, 'precious.txt'), 'x');
    writeFileSync(join(env.repo, '.gitignore'), 'no-dotgit/\nempty-dotgit/\n');
    git(env.repo, 'add', '.gitignore');
    git(env.repo, 'commit', '-q', '-m', 'ignore');
    assert.equal(git(noGit, 'status', '--porcelain'), '', '재현 조건: 위쪽 저장소가 읽는 상태는 깨끗하다');
    await groups.linkWorktree(group.id, 'wt-nogit', noGit);
    await groups.linkWorktree(group.id, 'wt-emptygit', emptyGit);
    const snapshot: OrcaSnapshot = {
      ...EMPTY_ORCA_SNAPSHOT,
      reachable: true,
      projects: [{ id: 'proj', displayName: 'repo', path: env.repo, repoIds: ['r1'] }],
      worktrees: [
        { id: 'main', displayName: 'repo', branch: env.mainBranch, path: env.repo, repoId: 'r1', parentWorktreeId: null, isMainWorktree: true },
        { id: 'wt-nogit', displayName: 'nogit', branch: 'feat/nogit', path: noGit, repoId: 'r1', parentWorktreeId: null },
        { id: 'wt-emptygit', displayName: 'emptygit', branch: 'feat/emptygit', path: emptyGit, repoId: 'r1', parentWorktreeId: null },
      ],
    };
    const removed: Array<{ id: string; force: boolean | undefined }> = [];
    const deps = projectDeleteDeps({
      projects,
      groups,
      orca: {
        get: () => snapshot,
        refresh: async () => snapshot,
        closeTerminal: async () => ({ ok: true, result: undefined }),
        removeWorktree: async (id, opts) => (removed.push({ id, force: opts?.force }), { ok: true, result: undefined }),
        listWorktrees: async () => ({ ok: true, result: snapshot.worktrees }),
        hideRepo: async () => ({ ok: true, result: undefined }),
      },
      files: () => [],
      harness: { readSnapshot: async () => emptyHarness(), append: async () => undefined },
    });
    const plan = await deps.plan(project);
    assert.deepEqual(plan.preview.dirty, [], '깨끗하다고도 변경 있음이라고도 읽지 않는다');
    assert.deepEqual(plan.preview.unchecked.map((item) => item.path).sort(), [emptyGit, noGit].sort());
    const reasonOf = (path: string): string => plan.preview.unchecked.find((item) => item.path === path)?.reason ?? '';
    assert.equal(reasonOf(noGit), NOT_A_GIT_WORKTREE);
    assert.match(reasonOf(emptyGit), /not a git repository/);
    assert.deepEqual(plan.worktrees.map((item) => item.force), [false, false]);
    // 집행은 계획의 force 를 그대로 Orca 에 넘긴다.
    for (const item of plan.worktrees) await deps.removeWorktree(item.id, item.force);
    assert.deepEqual(removed, [
      { id: 'wt-nogit', force: false },
      { id: 'wt-emptygit', force: false },
    ]);
  } finally {
    for (const key of ['GRAPH_PI_DATA_DIR', 'GRAPH_PI_WORKSPACES_DIR', 'PI_SESSIONS_DIR']) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    env.cleanup();
  }
});

test('실제 git(검토 04c R-10): 안전 삭제(-d)는 병합되지 않은 브랜치를 거부하고 - 로 시작하는 이름은 옵션으로 읽지 않고 거부한다', async () => {
  const env = makeRepo();
  const saved = { ...process.env };
  process.env['GRAPH_PI_DATA_DIR'] = join(env.root, 'data');
  try {
    const deps = projectDeleteDeps({
      projects: createProjectStore(join(env.root, 'projects.json')),
      groups: createGroupStore(join(env.root, 'groups.json')),
      orca: {
        get: () => EMPTY_ORCA_SNAPSHOT,
        refresh: async () => EMPTY_ORCA_SNAPSHOT,
        closeTerminal: async () => ({ ok: true, result: undefined }),
        removeWorktree: async () => ({ ok: true, result: undefined }),
        listWorktrees: async () => ({ ok: true, result: [] }),
        hideRepo: async () => ({ ok: true, result: undefined }),
      },
      files: () => [],
      harness: { readSnapshot: async () => emptyHarness(), append: async () => undefined },
    });
    git(env.repo, 'worktree', 'remove', '--force', env.wtA);
    // feat/a 는 본 체크아웃에 병합되지 않은 커밋이 있다: -d 는 거부하고 브랜치가 남는다.
    const refused = await deps.deleteBranch(env.repo, 'feat/a', false);
    assert.equal(refused.ok, false);
    assert.notEqual(git(env.repo, 'branch', '--list', 'feat/a'), '');
    // 병합 안 된 것을 강제로 지우는 것은 미리보기에서 사용자가 확인한 경우(force: true)뿐이다.
    assert.deepEqual(await deps.deleteBranch(env.repo, 'feat/a', true), { ok: true, result: undefined });
    const option = await deps.deleteBranch(env.repo, '--help', true);
    assert.equal(option.ok, false);
    assert.match(option.ok ? '' : option.error, /올바르지 않습니다/);
  } finally {
    if (saved['GRAPH_PI_DATA_DIR'] === undefined) delete process.env['GRAPH_PI_DATA_DIR'];
    else process.env['GRAPH_PI_DATA_DIR'] = saved['GRAPH_PI_DATA_DIR'];
    env.cleanup();
  }
});

test('삭제 시작: 그룹의 대기 중 명령만 실패 처리해 같은 상태 파일에 append 한다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gpd-dwire-'));
  try {
    const groups = createGroupStore(join(dir, 'groups.json'));
    const projects = createProjectStore(join(dir, 'projects.json'));
    const appended: Array<{ groupId: string; id: string; status: string; result: string | null }> = [];
    const base = {
      type: 'command' as const,
      groupId: 'g1',
      seq: 1,
      at: '2026-12-06T00:00:00.000Z',
      schemaVersion: 1,
      writer: 'hub' as const,
      fromSessionId: 'hub',
      action: 'remove-worktree' as const,
      target: 'wt',
      value: null,
      result: null,
      createdAt: '2026-12-06T00:00:00.000Z',
      executedAt: null,
    };
    const deps = projectDeleteDeps({
      projects,
      groups,
      orca: {
        get: () => EMPTY_ORCA_SNAPSHOT,
        refresh: async () => EMPTY_ORCA_SNAPSHOT,
        closeTerminal: async () => ({ ok: true, result: undefined }),
        removeWorktree: async () => ({ ok: true, result: undefined }),
        listWorktrees: async () => ({ ok: true, result: [] }),
        hideRepo: async () => ({ ok: true, result: undefined }),
      },
      files: () => [],
      harness: {
        readSnapshot: async () => emptyHarness([{ ...base, id: 'c1', status: 'pending' }, { ...base, id: 'c2', status: 'done' }]),
        append: async (groupId, record) => {
          if (record.type === 'command') appended.push({ groupId, id: record.id, status: record.status, result: record.result });
        },
      },
    });
    await deps.failPendingCommands(['g1']);
    assert.deepEqual(appended, [{ groupId: 'g1', id: 'c1', status: 'failed', result: '프로젝트를 삭제하는 중입니다.' }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('directoryState: 없는 폴더만 absent 이고 그 밖의 stat 오류는 unreadable 이다(검토 M-4)', async () => {
  const env = makeRepo();
  try {
    assert.deepEqual(await directoryState(env.repo), { kind: 'directory' });
    assert.deepEqual(await directoryState(join(env.root, 'nope')), { kind: 'absent' });
    assert.deepEqual(await directoryState(join(env.repo, 'a.txt')), { kind: 'absent' });
    const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    assert.deepEqual(await directoryState(env.repo, () => Promise.reject(denied)), { kind: 'unreadable', reason: 'EACCES: permission denied' });
    const notDir = Object.assign(new Error('ENOTDIR'), { code: 'ENOTDIR' });
    assert.deepEqual(await directoryState(env.repo, () => Promise.reject(notDir)), { kind: 'absent' });
  } finally {
    env.cleanup();
  }
});
