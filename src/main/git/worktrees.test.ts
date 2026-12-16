import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  createWorktree,
  listWorktrees,
  removeWorktree,
  worktreeIdOf,
} from './worktrees.ts';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).trim();
}

function makeRepo(): { root: string; repo: string } {
  const root = mkdtempSync(join(tmpdir(), 'gpd-git-worktrees-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  git(repo, 'init');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(repo, 'README.md'), 'hello\n', 'utf8');
  git(repo, 'add', 'README.md');
  git(repo, 'commit', '-m', 'initial');
  return { root, repo };
}

function gitBranchExists(repo: string, branch: string): boolean {
  try {
    git(repo, 'rev-parse', '--verify', `refs/heads/${branch}`);
    return true;
  } catch {
    return false;
  }
}

test('worktreeIdOf: 슬래시·끝 슬래시·Windows 드라이브 문자를 정규화한다', () => {
  assert.equal(worktreeIdOf('C:\\Repo\\Worktree\\'), 'c:/Repo/Worktree');
  assert.equal(worktreeIdOf('C:/Repo/Worktree/'), 'c:/Repo/Worktree');
  const resolved = resolve('/tmp/example/');
  assert.equal(worktreeIdOf('/tmp/example/'), worktreeIdOf(resolved));
  assert.equal(worktreeIdOf('/tmp/example/').endsWith('/tmp/example'), true);
});

test('git 워크트리 목록: 주 워크트리와 생성 행을 읽고 중복 저장소를 건너뛴다', async () => {
  const { root, repo } = makeRepo();
  try {
    const main = await listWorktrees([repo]);
    assert.equal(main.length, 1);
    const mainRow = main[0]!;
    assert.equal(mainRow.id, worktreeIdOf(repo));
    assert.equal(mainRow.repoId, mainRow.id);
    assert.equal(mainRow.path, repo.replace(/\\/g, '/'));
    assert.equal(mainRow.isMainWorktree, true);
    assert.equal(mainRow.parentWorktreeId, null);

    const groupFolder = join(root, 'group');
    mkdirSync(groupFolder);
    const created = await createWorktree({
      repoPath: repo,
      name: 'feature',
      branch: 'feature-x',
      base: 'HEAD',
      groupFolder,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const expectedPath = resolve(groupFolder, 'repository', 'repo');
    assert.equal(created.result.branch, 'feature-x');
    assert.equal(created.result.isMainWorktree, false);
    assert.equal(created.result.id, worktreeIdOf(expectedPath));
    assert.equal(created.result.repoId, mainRow.id);
    assert.equal(created.result.displayName, 'repo');
    assert.equal(existsSync(created.result.path), true);

    const all = await listWorktrees([repo, repo]);
    assert.equal(all.length, 2);
    assert.deepEqual(all.map((row) => row.id).sort(), [mainRow.id, created.result.id].sort());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('git 워크트리 생성 실패는 되돌리고, 삭제는 브랜치를 남기며 없는 폴더는 prune 후 성공한다', async () => {
  const { root, repo } = makeRepo();
  try {
    const groupFolder = join(root, 'group');
    mkdirSync(groupFolder);
    const failed = await createWorktree({
      repoPath: repo,
      name: 'bad',
      branch: 'bad-base',
      base: 'no-such-ref',
      groupFolder,
    });
    assert.equal(failed.ok, false);
    assert.equal(gitBranchExists(repo, 'bad-base'), false);

    const created = await createWorktree({
      repoPath: repo,
      name: 'feature',
      branch: 'feature-y',
      base: 'HEAD',
      groupFolder,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const row = created.result;
    const removed = await removeWorktree({ path: row.path, repoId: row.repoId });
    assert.deepEqual(removed, { ok: true, result: undefined });
    assert.equal(existsSync(row.path), false);
    assert.equal(gitBranchExists(repo, 'feature-y'), true);

    const second = await createWorktree({
      repoPath: repo,
      name: 'second',
      branch: 'feature-z',
      base: 'HEAD',
      groupFolder,
    });
    assert.equal(second.ok, true);
    if (!second.ok) return;
    rmSync(second.result.path, { recursive: true, force: true });
    const pruned = await removeWorktree({ path: second.result.path, repoId: second.result.repoId });
    assert.deepEqual(pruned, { ok: true, result: undefined });
    const afterPrune = await listWorktrees([repo]);
    assert.equal(afterPrune.some((item) => item.id === second.result.id), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('git 워크트리 삭제: 변경이 있으면 force 없이는 실패하고 force 로 지운다', async () => {
  const { root, repo } = makeRepo();
  try {
    const groupFolder = join(root, 'group');
    mkdirSync(groupFolder);
    const created = await createWorktree({
      repoPath: repo,
      name: 'dirty',
      branch: 'dirty-branch',
      base: 'HEAD',
      groupFolder,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    writeFileSync(join(created.result.path, 'untracked.txt'), 'dirty', 'utf8');

    const refused = await removeWorktree({ path: created.result.path, repoId: created.result.repoId });
    assert.equal(refused.ok, false);
    assert.equal(existsSync(created.result.path), true);

    const forced = await removeWorktree(
      { path: created.result.path, repoId: created.result.repoId },
      { force: true },
    );
    assert.equal(forced.ok, true);
    assert.equal(existsSync(created.result.path), false);
    assert.equal(gitBranchExists(repo, 'dirty-branch'), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('git 워크트리 목록: detached 워크트리는 (detached) 브랜치로 읽는다', async () => {
  const { root, repo } = makeRepo();
  try {
    const detachedPath = join(root, 'detached');
    git(repo, 'worktree', 'add', '--detach', detachedPath, 'HEAD');
    const rows = await listWorktrees([repo]);
    const row = rows.find((item) => item.id === worktreeIdOf(detachedPath));
    assert.ok(row);
    assert.equal(row.branch, '(detached)');
    assert.equal(row.isMainWorktree, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('git 워크트리 삭제: 등록은 사라지고 폴더만 남으면 폴더를 지운다', async () => {
  const { root, repo } = makeRepo();
  try {
    const groupFolder = join(root, 'group');
    mkdirSync(groupFolder);
    const created = await createWorktree({
      repoPath: repo,
      name: 'orphan',
      branch: 'orphan-branch',
      base: 'HEAD',
      groupFolder,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const row = created.result;
    const adminMatch = /gitdir: (.+)/u.exec(readFileSync(join(row.path, '.git'), 'utf8'));
    assert.ok(adminMatch);
    rmSync(resolve(adminMatch[1]!.trim()), { recursive: true, force: true });
    assert.equal((await listWorktrees([repo])).some((item) => item.id === row.id), false);

    const removed = await removeWorktree({ path: row.path, repoId: row.repoId }, { force: true });
    assert.deepEqual(removed, { ok: true, result: undefined });
    assert.equal(existsSync(row.path), false);
    assert.equal(gitBranchExists(repo, 'orphan-branch'), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
