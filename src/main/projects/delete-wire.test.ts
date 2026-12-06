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
    assert.deepEqual(plan.preview.dirty.map((item) => item.branch), ['feat/b']);
    assert.deepEqual(plan.preview.unmerged, [{ repo: 'repo', branch: 'feat/a' }]);
    assert.deepEqual(plan.branches.map((b) => b.branch).sort(), ['feat/a', 'feat/b']);
    assert.ok(plan.preview.excluded.some((item) => item.kind === 'main-branch' && item.name === `repo · ${env.mainBranch}`));

    // 체크아웃 중이 아닌 브랜치를 지운다 → 한 번 더 지워도(이미 없음) 성공한다.
    git(env.repo, 'worktree', 'remove', '--force', env.wtB);
    assert.deepEqual(await deps.deleteBranch(env.repo, 'feat/b'), { ok: true, result: undefined });
    assert.equal(git(env.repo, 'branch', '--list', 'feat/b'), '');
    assert.deepEqual(await deps.deleteBranch(env.repo, 'feat/b'), { ok: true, result: undefined });
    // 체크아웃 중인 브랜치(워크트리가 남은 feat/a)는 git 이 거부하고 오류를 돌려준다.
    const refused = await deps.deleteBranch(env.repo, 'feat/a');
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
