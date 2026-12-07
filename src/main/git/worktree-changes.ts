/**
 * 워크트리 폴더의 미커밋 변경을 git 으로 조회한다(UX-12). 워크트리 삭제 확인(`worktree:changes`)과
 * 프로젝트 삭제 조회(`projects/delete-wire.ts`)가 같은 판단을 쓴다.
 * git·폴더를 읽지 못하면 "깨끗하다"로 읽지 않고 `unchecked` 로 남긴다(검토 04c R-01, 04d M-4).
 */
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import type { WorktreeChanges } from '../../shared/contract/index.ts';

export const GIT_TIMEOUT_MS = 15_000;

export type GitResult = { code: number; stdout: string; stderr: string };

/** git 을 부르고 종료 코드를 그대로 돌려준다. 실행 자체가 안 되면(없음·타임아웃) code -1. */
export function git(args: readonly string[]): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile('git', [...args], { timeout: GIT_TIMEOUT_MS, windowsHide: true, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error === null) resolve({ code: 0, stdout, stderr });
      else resolve({ code: typeof error.code === 'number' ? error.code : -1, stdout: stdout ?? '', stderr: stderr || error.message });
    });
  });
}

export function gitFailure(result: GitResult): string {
  return `git: ${result.stderr.trim() || (result.code === -1 ? '실행하지 못했습니다' : `종료 코드 ${result.code}`)}`;
}

export type DirectoryState = { kind: 'directory' } | { kind: 'absent' } | { kind: 'unreadable'; reason: string };

/** 워크트리 폴더 상태. 없음(ENOENT·ENOTDIR)만 "없음" 이고, 권한·잠금 같은 다른 오류는 읽지 못함이다. */
export async function directoryState(path: string, statFn: (path: string) => Promise<{ isDirectory(): boolean }> = stat): Promise<DirectoryState> {
  try {
    return (await statFn(path)).isDirectory() ? { kind: 'directory' } : { kind: 'absent' };
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : '';
    if (code === 'ENOENT' || code === 'ENOTDIR') return { kind: 'absent' };
    return { kind: 'unreadable', reason: error instanceof Error ? error.message : String(error) };
  }
}

export type WorktreeChangesDeps = {
  directoryState: (path: string) => Promise<DirectoryState>;
  git: (args: readonly string[]) => Promise<GitResult>;
};

const REAL: WorktreeChangesDeps = { directoryState: (path) => directoryState(path), git };

/**
 * 폴더가 이미 없으면 미커밋 변경도 없다(`absent`). 폴더를 읽지 못했거나 `git status` 가 실패하면 `unchecked`.
 * 변경은 `--porcelain` 출력이 비어 있지 않은 것이다(추적하지 않는 파일 포함).
 */
export async function worktreeChanges(path: string, deps: WorktreeChangesDeps = REAL): Promise<WorktreeChanges> {
  const folder = await deps.directoryState(path);
  if (folder.kind === 'absent') return { kind: 'absent' };
  if (folder.kind === 'unreadable') return { kind: 'unchecked', reason: folder.reason };
  const status = await deps.git(['-C', path, 'status', '--porcelain']);
  if (status.code !== 0) return { kind: 'unchecked', reason: gitFailure(status) };
  return status.stdout.trim() !== '' ? { kind: 'dirty' } : { kind: 'clean' };
}
