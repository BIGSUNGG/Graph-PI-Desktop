/**
 * 프로젝트 저장소 준비: 예정된 복제(`git clone`)와 새 저장소(`git init`)를 표 순서대로 실행한다.
 *
 * 실행 중 취소(AbortSignal)되거나 실패하면 이번 실행에서 만든 폴더를 전부 되돌린다.
 * git 프로세스는 주입할 수 있다(단위 테스트). 기본값은 실제 `git` 이다.
 */
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { mkdir, rm, rmdir, stat } from 'node:fs/promises';
import type { ProjectRepoPhase } from '../../shared/contract/bots.ts';

export type RepoRunItem =
  | { index: number; kind: 'clone'; url: string; dest: string }
  | { index: number; kind: 'init'; dest: string };

export type RepoRunOptions = {
  signal: AbortSignal;
  onProgress?: (index: number, status: ProjectRepoPhase) => void;
  gitExecutable?: string;
};

export type RepoRunResult = { ok: true } | { ok: false; canceled: boolean; error: string };

/** 주입 가능한 최소 자식 프로세스 표면. */
export type RepoChild = {
  stderr: { on(event: 'data', listener: (chunk: string | Uint8Array) => void): void } | null;
  on(event: 'error', listener: (error: Error & { code?: string }) => void): void;
  on(event: 'close', listener: (code: number | null) => void): void;
  kill(): void;
};

export type RepoRunnerDeps = {
  spawnProcess?: (command: string, args: string[], options: { windowsHide: boolean; stdio: ['ignore', 'ignore', 'pipe'] }) => RepoChild;
};

const GIT_MISSING_MESSAGE = 'git 을 찾을 수 없습니다';
const CLONE_FAILED_PREFIX = '복제하지 못했습니다: ';
const INIT_FAILED_PREFIX = '저장소를 만들지 못했습니다: ';
const ROLLED_BACK_SUFFIX = '. 만든 폴더는 모두 되돌렸습니다.';
const CANCELED_MESSAGE = '취소했습니다.';

type ExecResult = { code: number | null; stderr: string; error: (Error & { code?: string }) | null };

function hasStringCode(error: Error | null): error is Error & { code?: string } {
  return error !== null;
}

/** 자식 프로세스 하나를 끝까지 기다린다. AbortSignal 을 받으면 kill 하고 close 를 기다린다. */
function runGit(command: string, args: string[], signal: AbortSignal, deps: RepoRunnerDeps): Promise<ExecResult> {
  if (signal.aborted) return Promise.resolve({ code: null, stderr: '', error: null });
  // SAFETY: Node ChildProcess 는 이 표면의 모든 메서드를 갖는다(stderr 는 파이프일 때만 non-null 이라 타입만 좁힌다).
  const spawnProcess =
    deps.spawnProcess ??
    ((cmd, argv, options) => spawn(cmd, argv, options) as unknown as RepoChild);
  return new Promise((resolve) => {
    let stderr = '';
    let spawnError: (Error & { code?: string }) | null = null;
    let child: RepoChild;
    try {
      child = spawnProcess(command, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (error) {
      resolve({ code: null, stderr: '', error: error instanceof Error ? error : new Error(String(error)) });
      return;
    }
    let settled = false;
    const finish = (code: number | null): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      resolve({ code, stderr, error: hasStringCode(spawnError) ? spawnError : null });
    };
    const onAbort = (): void => {
      try {
        child.kill();
      } catch {
        // 이미 끝난 프로세스다.
      }
    };
    signal.addEventListener('abort', onAbort, { once: true });
    child.stderr?.on('data', (chunk) => {
      stderr += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    });
    child.on('error', (error) => {
      spawnError = error;
    });
    child.on('close', (code) => finish(code));
  });
}

function lastLine(text: string): string {
  const lines = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return lines.at(-1) ?? '';
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

type Created = { dest: string; existed: boolean; parents: readonly string[] };

/** dest 를 만들기 전에 없던 상위 폴더들(가장 가까운 것부터). 롤백 때 빈 폴더만 지운다. */
async function missingParents(dest: string): Promise<string[]> {
  const missing: string[] = [];
  let dir = dirname(dest);
  while (!(await pathExists(dir))) {
    missing.push(dir);
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return missing;
}

async function rollback(created: readonly Created[]): Promise<void> {
  for (const entry of created.toReversed()) {
    await rm(entry.dest, { recursive: true, force: true }).catch(() => undefined);
    if (entry.existed) await mkdir(entry.dest, { recursive: true }).catch(() => undefined);
    for (const parent of entry.parents) await rmdir(parent).catch(() => undefined);
  }
}

export async function runRepoItems(items: readonly RepoRunItem[], options: RepoRunOptions, deps: RepoRunnerDeps = {}): Promise<RepoRunResult> {
  const git = options.gitExecutable ?? 'git';
  const created: Created[] = [];
  for (const item of items) {
    if (options.signal.aborted) {
      await rollback(created);
      return { ok: false, canceled: true, error: CANCELED_MESSAGE };
    }
    const existed = await pathExists(item.dest);
    created.push({ dest: item.dest, existed, parents: existed ? [] : await missingParents(item.dest) });
    if (item.kind === 'clone') {
      options.onProgress?.(item.index, 'cloning');
      const result = await runGit(git, ['clone', '--', item.url, item.dest], options.signal, deps);
      if (options.signal.aborted) {
        await rollback(created);
        return { ok: false, canceled: true, error: CANCELED_MESSAGE };
      }
      if (result.error?.code === 'ENOENT') {
        await rollback(created);
        return { ok: false, canceled: false, error: GIT_MISSING_MESSAGE };
      }
      if (result.code !== 0) {
        options.onProgress?.(item.index, 'failed');
        await rollback(created);
        const detail = lastLine(result.stderr) || (result.error?.message ?? '');
        const base = `${CLONE_FAILED_PREFIX}${item.url}${ROLLED_BACK_SUFFIX}`;
        return { ok: false, canceled: false, error: detail === '' ? base : `${base} ${detail}` };
      }
      options.onProgress?.(item.index, 'done');
      continue;
    }
    options.onProgress?.(item.index, 'creating');
    try {
      await mkdir(item.dest, { recursive: true });
    } catch (error) {
      options.onProgress?.(item.index, 'failed');
      await rollback(created);
      const detail = error instanceof Error ? error.message : String(error);
      return { ok: false, canceled: false, error: `${INIT_FAILED_PREFIX}${item.dest}${ROLLED_BACK_SUFFIX} ${detail}` };
    }
    const result = await runGit(git, ['init', item.dest], options.signal, deps);
    if (options.signal.aborted) {
      await rollback(created);
      return { ok: false, canceled: true, error: CANCELED_MESSAGE };
    }
    if (result.error?.code === 'ENOENT') {
      await rollback(created);
      return { ok: false, canceled: false, error: GIT_MISSING_MESSAGE };
    }
    if (result.code !== 0) {
      options.onProgress?.(item.index, 'failed');
      await rollback(created);
      const detail = lastLine(result.stderr) || (result.error?.message ?? '');
      const base = `${INIT_FAILED_PREFIX}${item.dest}${ROLLED_BACK_SUFFIX}`;
      return { ok: false, canceled: false, error: detail === '' ? base : `${base} ${detail}` };
    }
    options.onProgress?.(item.index, 'done');
  }
  return { ok: true };
}
