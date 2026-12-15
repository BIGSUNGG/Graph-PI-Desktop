import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createWorktreeService } from './worktree-service.ts';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).trim();
}

function makeRepo(): { root: string; repo: string } {
  const root = mkdtempSync(join(tmpdir(), 'gpd-worktree-service-'));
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

test('워크트리 서비스: 조회·생성·삭제가 스냅샷과 구독자에 반영된다', async () => {
  const { root, repo } = makeRepo();
  try {
    const service = createWorktreeService({ repoPaths: () => [repo, repo], intervalMs: 10_000 });
    assert.deepEqual(service.get(), { fetchedAt: '', worktrees: [] });
    const events: number[] = [];
    service.onChange((value) => events.push(value.worktrees.length));

    const initial = await service.refresh();
    assert.equal(initial.worktrees.length, 1);
    assert.equal(Number.isNaN(Date.parse(initial.fetchedAt)), false);
    assert.equal(events.length, 1);

    const groupFolder = join(root, 'group');
    mkdirSync(groupFolder);
    const created = await service.createWorktree({
      repoPath: repo,
      name: 'feature',
      branch: 'feature-service',
      base: 'HEAD',
      groupFolder,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.equal(service.get().worktrees.length, 2);
    assert.ok(service.get().worktrees.some((row) => row.id === created.result.id));

    const removed = await service.removeWorktree({
      path: created.result.path,
      repoId: created.result.repoId,
    });
    assert.deepEqual(removed, { ok: true, result: undefined });
    assert.equal(service.get().worktrees.length, 1);

    const failed = await service.createWorktree({
      repoPath: repo,
      name: 'bad',
      branch: 'bad-service',
      base: 'no-such-ref',
      groupFolder,
    });
    assert.equal(failed.ok, false);
    assert.equal(service.get().worktrees.length, 1);

    const beforeFailure = service.get().worktrees;
    const moved = `${repo}-moved`;
    renameSync(repo, moved);
    try {
      await service.refresh();
      assert.deepEqual(service.get().worktrees, beforeFailure);
    } finally {
      renameSync(moved, repo);
    }
    assert.equal(existsSync(repo), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
