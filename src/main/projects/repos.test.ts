import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type RepoChild, type RepoRunnerDeps, type RepoRunItem, runRepoItems } from './repos.ts';

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'graphpi-repos-'));
}

function git(args: string[], cwd: string): void {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
}

/** 커밋이 하나 있는 원본 저장소와 그 bare 복제본을 만든다. 복제 URL 은 file:// 로 넘긴다. */
function makeBareSource(root: string): { url: string } {
  const source = join(root, 'source');
  mkdirSync(source);
  git(['init'], source);
  git(['config', 'user.email', 'test@example.com'], source);
  git(['config', 'user.name', 'Test'], source);
  writeFileSync(join(source, 'README.md'), 'hello\n');
  git(['add', 'README.md'], source);
  git(['commit', '-m', 'init'], source);
  const bare = join(root, 'bare.git');
  git(['clone', '--bare', source, bare], root);
  return { url: pathToFileURL(bare).href };
}

type FakeChild = RepoChild & {
  killed: boolean;
  fail: (error: Error & { code?: string }) => void;
  close: (code: number | null) => void;
};

function fakeChild(emit: (child: FakeChild) => void): FakeChild {
  const onError: Array<(error: Error & { code?: string }) => void> = [];
  const onClose: Array<(code: number | null) => void> = [];
  const child = {
    killed: false,
    stderr: null,
    on(event: 'error' | 'close', listener: ((error: Error & { code?: string }) => void) | ((code: number | null) => void)): void {
      if (event === 'error') onError.push(listener as (error: Error & { code?: string }) => void);
      else onClose.push(listener as (code: number | null) => void);
    },
    kill(): void {
      child.killed = true;
      for (const listener of onClose) listener(null);
    },
    fail(error: Error & { code?: string }): void {
      for (const listener of onError) listener(error);
    },
    close(code: number | null): void {
      for (const listener of onClose) listener(code);
    },
  };
  emit(child);
  return child;
}

test('복제 성공: 로컬 bare 저장소(file://)를 받을 폴더로 복제하고 상태를 알린다', async () => {
  const root = tempDir();
  try {
    const { url } = makeBareSource(root);
    const dest = join(root, 'cloned');
    const events: Array<[number, string]> = [];
    const result = await runRepoItems([{ index: 0, kind: 'clone', url, dest }], {
      signal: new AbortController().signal,
      onProgress: (index, status) => events.push([index, status]),
    });
    assert.deepEqual(result, { ok: true });
    assert.ok(existsSync(join(dest, 'README.md')));
    assert.deepEqual(events, [
      [0, 'cloning'],
      [0, 'done'],
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('git init: 폴더를 만들고 저장소로 초기화하며 상태를 알린다', async () => {
  const root = tempDir();
  try {
    const dest = join(root, 'fresh');
    const events: Array<[number, string]> = [];
    const result = await runRepoItems([{ index: 3, kind: 'init', dest }], {
      signal: new AbortController().signal,
      onProgress: (index, status) => events.push([index, status]),
    });
    assert.deepEqual(result, { ok: true });
    assert.ok(existsSync(join(dest, '.git')));
    assert.deepEqual(events, [
      [3, 'creating'],
      [3, 'done'],
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('실패 시 롤백: 앞서 만든 것과 이번에 받던 폴더를 모두 되돌리고 오류를 돌려준다', async () => {
  const root = tempDir();
  try {
    const first = join(root, 'first');
    const failedDest = join(root, 'failed');
    const missingUrl = pathToFileURL(join(root, 'nope.git')).href;
    const items: RepoRunItem[] = [
      { index: 1, kind: 'init', dest: first },
      { index: 2, kind: 'clone', url: missingUrl, dest: failedDest },
    ];
    const result = await runRepoItems(items, { signal: new AbortController().signal });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.canceled, false);
    assert.ok(result.error.startsWith(`복제하지 못했습니다: ${missingUrl}. 만든 폴더는 모두 되돌렸습니다.`), result.error);
    assert.equal(existsSync(first), false, '앞서 만든 폴더도 되돌린다');
    assert.equal(existsSync(failedDest), false, '받던 폴더도 남기지 않는다');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('취소 시 롤백: 실행 중인 git 을 죽이고 이번 실행에서 만든 폴더를 되돌린다', async () => {
  const root = tempDir();
  try {
    const controller = new AbortController();
    let child: FakeChild | null = null;
    const deps: RepoRunnerDeps = {
      spawnProcess: () =>
        (child = fakeChild((spawned) => {
          setTimeout(() => {
            spawned.close(0);
          }, 1000);
          setTimeout(() => controller.abort(), 0);
        })),
    };
    const dest = join(root, 'slow');
    const result = await runRepoItems([{ index: 0, kind: 'clone', url: 'https://example.com/x.git', dest }], { signal: controller.signal }, deps);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.canceled, true);
    assert.equal(result.error, '취소했습니다.');
    assert.ok(child !== null);
    assert.equal((child as FakeChild).killed, true);
    assert.equal(existsSync(dest), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('git 없음: 실행 파일을 찾지 못하면 안내 문구로 실패하고 폴더를 되돌린다', async () => {
  const root = tempDir();
  try {
    const dest = join(root, 'x');
    const deps: RepoRunnerDeps = {
      spawnProcess: () =>
        fakeChild((child) => {
          setTimeout(() => {
            child.fail(Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }));
            child.close(null);
          }, 0);
        }),
    };
    const result = await runRepoItems([{ index: 0, kind: 'init', dest }], { signal: new AbortController().signal }, deps);
    assert.deepEqual(result, { ok: false, canceled: false, error: 'git 을 찾을 수 없습니다' });
    assert.equal(existsSync(dest), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('init 실패: 종료 코드가 0 이 아니면 마지막 stderr 줄을 사유로 남기고 폴더를 되돌린다', async () => {
  const root = tempDir();
  try {
    const dest = join(root, 'y');
    const deps: RepoRunnerDeps = {
      spawnProcess: () =>
        fakeChild((child) => {
          setTimeout(() => child.close(1), 0);
        }),
    };
    const result = await runRepoItems([{ index: 0, kind: 'init', dest }], { signal: new AbortController().signal }, deps);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.ok(result.error.startsWith(`저장소를 만들지 못했습니다: ${dest}. 만든 폴더는 모두 되돌렸습니다.`), result.error);
    assert.equal(existsSync(dest), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
