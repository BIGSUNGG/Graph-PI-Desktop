import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { directoryState, worktreeChanges } from './worktree-changes.ts';
import type { DirectoryState, GitResult, WorktreeChangesDeps } from './worktree-changes.ts';

/** 폴더 상태와 git 결과를 정해 둔 가짜. 불린 git 인자를 기록한다. */
function fakeDeps(folder: DirectoryState, status: GitResult): WorktreeChangesDeps & { gitCalls: (readonly string[])[] } {
  const gitCalls: (readonly string[])[] = [];
  return {
    gitCalls,
    directoryState: async () => folder,
    git: async (args) => {
      gitCalls.push(args);
      return status;
    },
  };
}

const OK = (stdout: string): GitResult => ({ code: 0, stdout, stderr: '' });

test('worktreeChanges: porcelain 출력이 비어 있으면 clean, 있으면 dirty', async () => {
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'directory' }, OK(''))), { kind: 'clean' });
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'directory' }, OK('\n  \n'))), { kind: 'clean' });
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'directory' }, OK('?? new.txt\n'))), { kind: 'dirty' });
});

test('worktreeChanges: 폴더가 없으면 absent 이고 git 을 부르지 않는다', async () => {
  const deps = fakeDeps({ kind: 'absent' }, OK('?? never.txt'));
  assert.deepEqual(await worktreeChanges('C:/gone', deps), { kind: 'absent' });
  assert.deepEqual(deps.gitCalls, []);
});

test('worktreeChanges: 폴더를 읽지 못하면 깨끗하다고 읽지 않고 unchecked(사유 그대로), git 도 부르지 않는다', async () => {
  const deps = fakeDeps({ kind: 'unreadable', reason: 'EACCES: permission denied' }, OK(''));
  assert.deepEqual(await worktreeChanges('C:/locked', deps), { kind: 'unchecked', reason: 'EACCES: permission denied' });
  assert.deepEqual(deps.gitCalls, []);
});

test('worktreeChanges: git 이 실패하면 unchecked 이고 stdout 에 변경이 있어도 dirty 로 읽지 않는다', async () => {
  const failed: GitResult = { code: 128, stdout: '?? x', stderr: 'fatal: not a git repository\n' };
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'directory' }, failed)), { kind: 'unchecked', reason: 'git: fatal: not a git repository' });
  // stderr 가 비어 있으면 종료 코드를 사유로 쓴다.
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'directory' }, { code: 3, stdout: '', stderr: '' })), {
    kind: 'unchecked',
    reason: 'git: 종료 코드 3',
  });
  // git 을 실행하지 못한 경우(없음·타임아웃)는 code -1.
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'directory' }, { code: -1, stdout: '', stderr: '' })), {
    kind: 'unchecked',
    reason: 'git: 실행하지 못했습니다',
  });
});

test('worktreeChanges: 대상 폴더에 대해 git -C <경로> status --porcelain 을 부른다', async () => {
  const deps = fakeDeps({ kind: 'directory' }, OK(''));
  await worktreeChanges('C:/some/wt', deps);
  assert.deepEqual(deps.gitCalls, [['-C', 'C:/some/wt', 'status', '--porcelain']]);
});

test('실제 git: 추적하지 않는 파일은 dirty, 비어 있는 저장소는 clean, git 저장소가 아닌 폴더는 unchecked, 없는 폴더는 absent', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gpd-wtchg-')));
  try {
    const repo = join(root, 'repo');
    mkdirSync(repo);
    execFileSync('git', ['init', '-q'], { cwd: repo, windowsHide: true });
    assert.deepEqual(await worktreeChanges(repo), { kind: 'clean' });
    writeFileSync(join(repo, 'new.txt'), 'x');
    assert.deepEqual(await worktreeChanges(repo), { kind: 'dirty' });

    // 저장소 밖의 임시 폴더는 부모에도 .git 이 없어야 git 이 실패한다. 테스트 임시 루트(OS 임시 폴더)는 저장소 안이 아니다.
    const plain = join(root, 'plain');
    mkdirSync(plain);
    const result = await worktreeChanges(plain);
    assert.equal(result.kind, 'unchecked');

    assert.deepEqual(await worktreeChanges(join(root, 'nope')), { kind: 'absent' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('directoryState: 없는 폴더만 absent 이고 그 밖의 stat 오류는 unreadable 이다', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gpd-dirstate-')));
  try {
    writeFileSync(join(root, 'a.txt'), 'a');
    assert.deepEqual(await directoryState(root), { kind: 'directory' });
    assert.deepEqual(await directoryState(join(root, 'nope')), { kind: 'absent' });
    assert.deepEqual(await directoryState(join(root, 'a.txt')), { kind: 'absent' });
    const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    assert.deepEqual(await directoryState(root, () => Promise.reject(denied)), { kind: 'unreadable', reason: 'EACCES: permission denied' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
