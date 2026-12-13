/**
 * 워크트리 폴더의 미커밋 변경을 git 으로 조회한다(UX-12). 워크트리 삭제 확인(`worktree:changes`)과
 * 프로젝트 삭제 조회(`projects/delete-wire.ts`)가 같은 판단을 쓴다.
 * git·폴더를 읽지 못하면 "깨끗하다"로 읽지 않고 `unchecked` 로 남긴다(검토 04c R-01, 04d M-4).
 */
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { dirname, join, resolve as resolvePath } from 'node:path';
import type { WorktreeChanges } from '../../shared/contract/index.ts';

export const GIT_TIMEOUT_MS = 15_000;

export type GitResult = { code: number; stdout: string; stderr: string };

/** git 실행 옵션. `ceiling` 은 `GIT_CEILING_DIRECTORIES` 로 넘겨 git 이 저장소를 찾으며 그 폴더 위로 올라가지 못하게 한다. `optionalLocks` 는 읽기 전용 조회가 index.lock 을 잡지 않게 한다(`GIT_OPTIONAL_LOCKS=0`). `signal` 이 중단되면 git 을 끝낸다(앱 종료 때 폴더를 붙잡지 않게). */
export type GitOptions = { ceiling?: string; optionalLocks?: boolean; signal?: AbortSignal };

/** `execFile` 콜백의 오류에서 쓰는 필드. 명령줄 전체가 든 `message` 는 사유에 쓰지 않는다. */
export type GitExecError = { code?: number | string | null; killed?: boolean; signal?: string | null };

/**
 * `execFile` 의 결과를 `GitResult` 로 옮긴다. git 이 종료 코드로 끝났으면 그 코드와 stderr 를 그대로 두고,
 * git 을 실행하지 못했거나(없음·출력 초과·시간 초과·신호) 종료 코드가 없으면 code -1 에 짧은 사유를 stderr 에 둔다.
 * 출력 초과를 먼저 가린다. Node 는 maxBuffer 를 넘겨도 자식을 SIGTERM 으로 죽이고 `killed` 를 세워 시간 초과와 겹치기 때문이다.
 */
export function gitResultOf(error: GitExecError | null, stdout: string, stderr: string): GitResult {
  if (error === null) return { code: 0, stdout, stderr };
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return { code: -1, stdout, stderr: 'git 출력이 너무 큽니다' };
  if (error.killed === true && error.signal === 'SIGTERM') return { code: -1, stdout, stderr: `시간 초과(${GIT_TIMEOUT_MS / 1000}초)` };
  if (error.signal !== undefined && error.signal !== null) return { code: -1, stdout, stderr: `신호로 종료됨(${error.signal})` };
  if (error.code === 'ENOENT') return { code: -1, stdout, stderr: 'git 을 찾지 못했습니다' };
  if (error.code === 'ABORT_ERR') return { code: -1, stdout, stderr: '취소됨' };
  return { code: typeof error.code === 'number' ? error.code : -1, stdout, stderr };
}

/** git 을 부르고 종료 코드를 그대로 돌려준다. 실행 자체가 안 되면(없음·타임아웃) code -1. */
export function git(args: readonly string[], options: GitOptions = {}): Promise<GitResult> {
  const env = {
    ...process.env,
    ...(options.ceiling === undefined ? {} : { GIT_CEILING_DIRECTORIES: options.ceiling }),
    ...(options.optionalLocks === true ? { GIT_OPTIONAL_LOCKS: '0' } : {}),
  };
  return new Promise((resolve) => {
    const signal = options.signal === undefined ? {} : { signal: options.signal };
    execFile('git', [...args], { timeout: GIT_TIMEOUT_MS, windowsHide: true, encoding: 'utf8', env, ...signal }, (error, stdout, stderr) => {
      resolve(gitResultOf(error, stdout ?? '', stderr ?? ''));
    });
  });
}

/**
 * 실패 사유 한 줄. 실행하지 못한 경우(code -1)는 `gitResultOf` 가 적은 사유를 그대로 쓰고,
 * git 이 종료 코드로 실패했으면 `git: <stderr 첫 줄>`, stderr 가 비어 있으면 `git: 종료 코드 N`.
 */
export function gitFailure(result: GitResult): string {
  const firstLine = result.stderr.split(/\r?\n/).find((line) => line.trim() !== '')?.trim() ?? '';
  if (result.code === -1) return firstLine !== '' ? firstLine : 'git 을 실행하지 못했습니다';
  return `git: ${firstLine !== '' ? firstLine : `종료 코드 ${result.code}`}`;
}

export type DirectoryState = { kind: 'directory' } | { kind: 'absent' } | { kind: 'unreadable'; reason: string };

/** 경로가 있는가(파일이든 폴더든). 없음(ENOENT·ENOTDIR)만 "없음" 이고, 권한·잠금 같은 다른 오류는 읽지 못함이다. */
type EntryState = { kind: 'present'; isDirectory: boolean } | { kind: 'absent' } | { kind: 'unreadable'; reason: string };
type StatFn = (path: string) => Promise<{ isDirectory(): boolean }>;

async function entryState(path: string, statFn: StatFn): Promise<EntryState> {
  try {
    return { kind: 'present', isDirectory: (await statFn(path)).isDirectory() };
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : '';
    if (code === 'ENOENT' || code === 'ENOTDIR') return { kind: 'absent' };
    return { kind: 'unreadable', reason: error instanceof Error ? error.message : String(error) };
  }
}

/** 워크트리 폴더 상태. 폴더가 아닌 것은 "없음" 으로 본다. */
export async function directoryState(path: string, statFn: StatFn = stat): Promise<DirectoryState> {
  const entry = await entryState(path, statFn);
  if (entry.kind !== 'present') return entry;
  return entry.isDirectory ? { kind: 'directory' } : { kind: 'absent' };
}

/**
 * 폴더 자신에 `.git` 이 있는가. 워크트리에서는 파일(`gitdir:` 포인터), 본 체크아웃에서는 폴더이고 둘 다 "있음" 이다.
 * 없으면 `git -C` 가 위쪽 폴더로 올라가 다른 저장소의 상태를 읽을 수 있어 조회하지 않는다.
 */
export type GitEntryState = { kind: 'present' } | { kind: 'absent' } | { kind: 'unreadable'; reason: string };

export async function gitEntryState(path: string, statFn: StatFn = stat): Promise<GitEntryState> {
  const entry = await entryState(join(path, '.git'), statFn);
  return entry.kind === 'present' ? { kind: 'present' } : entry;
}

export type WorktreeChangesDeps = {
  directoryState: (path: string) => Promise<DirectoryState>;
  gitEntryState: (path: string) => Promise<GitEntryState>;
  git: (args: readonly string[], options?: GitOptions) => Promise<GitResult>;
};

const REAL: WorktreeChangesDeps = { directoryState: (path) => directoryState(path), gitEntryState: (path) => gitEntryState(path), git };

export const NOT_A_GIT_WORKTREE = '워크트리 폴더가 git 저장소가 아닙니다';

/**
 * 폴더가 이미 없으면 미커밋 변경도 없다(`absent`). 폴더를 읽지 못했거나, 폴더에 `.git` 이 없거나, `git status` 가 실패하면 `unchecked`.
 * 변경은 `--porcelain` 출력이 비어 있지 않은 것이다. 사용자 git 설정(`status.showUntrackedFiles=no`, 서브모듈 무시)이 판정을 바꾸지 않도록
 * 추적하지 않는 파일과 서브모듈 변경을 설정과 무관하게 센다. 무시된(`.gitignore`) 파일은 세지 않는다.
 * `.git` 이 비어 있거나 무효여도 git 이 위쪽 저장소로 올라가 그 상태를 읽지 못하도록 부모 폴더를 `GIT_CEILING_DIRECTORIES` 로 막는다.
 * `.git` 존재 검사는 git 을 부르기 전의 빠른 거부와 사유용이고, 위쪽 탐색은 이 천장이 막는다.
 */
export async function worktreeChanges(path: string, deps: WorktreeChangesDeps = REAL, signal?: AbortSignal): Promise<WorktreeChanges> {
  const folder = await deps.directoryState(path);
  if (folder.kind === 'absent') return { kind: 'absent' };
  if (folder.kind === 'unreadable') return { kind: 'unchecked', reason: folder.reason };
  const dotGit = await deps.gitEntryState(path);
  if (dotGit.kind === 'absent') return { kind: 'unchecked', reason: NOT_A_GIT_WORKTREE };
  if (dotGit.kind === 'unreadable') return { kind: 'unchecked', reason: dotGit.reason };
  const status = await deps.git(['-C', path, 'status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'], {
    ceiling: resolvePath(dirname(path)),
    optionalLocks: true,
    ...(signal === undefined ? {} : { signal }),
  });
  if (status.code !== 0) return { kind: 'unchecked', reason: gitFailure(status) };
  return status.stdout.trim() !== '' ? { kind: 'dirty' } : { kind: 'clean' };
}
