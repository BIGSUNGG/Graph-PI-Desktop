import { execFile } from 'node:child_process';
import { access, mkdir, rm } from 'node:fs/promises';
import { basename, posix, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { WorktreeRow } from '../../shared/contract/worktrees.ts';
import type { RunResult } from '../run-result.ts';

const runFile = promisify(execFile);
const GIT_TIMEOUT_MS = 15_000;
const GIT_MAX_BUFFER = 10 * 1024 * 1024;

export type CreateWorktreeInput = {
  repoPath: string;
  name: string;
  branch: string;
  base: string;
  groupFolder: string;
  repoFolderName?: string;
};

type GitOutput = { ok: true; stdout: string } | { ok: false; error: string };

function errorText(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const record = error as Record<string, unknown>;
    const stderr = record['stderr'];
    if (typeof stderr === 'string' && stderr.trim() !== '') return stderr.trim();
  }
  return error instanceof Error ? error.message : String(error);
}

async function git(args: string[]): Promise<GitOutput> {
  try {
    const { stdout } = await runFile('git', args, {
      timeout: GIT_TIMEOUT_MS,
      windowsHide: true,
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER,
    });
    return { ok: true, stdout };
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
}

/** 절대경로를 슬래시 경로로 정규화한다. 끝 슬래시 제거, Windows 드라이브 문자는 소문자. */
export function worktreeIdOf(path: string): string {
  const slashed = path.replace(/\\/g, '/');
  let normalized: string;
  if (/^[A-Za-z]:\//.test(slashed)) {
    normalized = posix.normalize(`/${slashed.slice(2)}`);
    normalized = `${slashed.slice(0, 1).toLowerCase()}:${normalized}`;
  } else {
    normalized = resolve(path).replace(/\\/g, '/');
  }
  normalized = normalized.replace(/\/+/g, '/');
  if (/^[A-Za-z]:/.test(normalized)) normalized = normalized.charAt(0).toLowerCase() + normalized.slice(1);
  if (normalized.length > 1) normalized = normalized.replace(/\/+$/, '');
  return normalized;
}

function displayNameOf(path: string): string {
  const parts = path.split(/[\\/]+/).filter((part) => part !== '');
  return parts[parts.length - 1] ?? '';
}

function parsePorcelain(stdout: string, repoPath: string): WorktreeRow[] {
  const blocks: string[][] = [];
  let current: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (line.trim() === '') {
      if (current.length > 0) {
        blocks.push(current);
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) blocks.push(current);

  const parsed: Array<{ path: string; branch: string }> = [];
  for (const block of blocks) {
    let path = '';
    let branch: string | null = null;
    let detached = false;
    for (const line of block) {
      if (line.startsWith('worktree ')) path = line.slice('worktree '.length).trim();
      else if (line === 'detached') detached = true;
      else if (line.startsWith('branch ')) {
        const raw = line.slice('branch '.length).trim();
        branch = raw.startsWith('refs/heads/') ? raw.slice('refs/heads/'.length) : raw;
      }
    }
    if (path === '') continue;
    parsed.push({ path, branch: detached || branch === null ? '(detached)' : branch });
  }
  const main = parsed[0];
  if (main === undefined) return [];
  const repoId = worktreeIdOf(main.path === '' ? repoPath : main.path);
  return parsed.map((entry, index) => ({
    id: worktreeIdOf(entry.path),
    displayName: displayNameOf(entry.path) || basename(entry.path),
    branch: entry.branch,
    path: entry.path,
    repoId,
    parentWorktreeId: null,
    isMainWorktree: index === 0,
  }));
}

export async function listWorktrees(repoPaths: readonly string[]): Promise<WorktreeRow[]> {
  const seenRepos = new Set<string>();
  const rows: WorktreeRow[] = [];
  for (const repoPath of repoPaths) {
    if (repoPath.trim() === '') continue;
    const repoKey = worktreeIdOf(repoPath);
    if (seenRepos.has(repoKey)) continue;
    seenRepos.add(repoKey);
    const output = await git(['-C', repoPath, 'worktree', 'list', '--porcelain']);
    if (!output.ok) continue;
    rows.push(...parsePorcelain(output.stdout, repoPath));
  }
  return rows;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

async function cleanupFailedCreate(repoPath: string, worktreePath: string, branch: string): Promise<void> {
  await git(['-C', repoPath, 'worktree', 'remove', '--force', worktreePath]);
  await git(['-C', repoPath, 'branch', '-D', branch]);
}

export async function createWorktree(req: CreateWorktreeInput): Promise<RunResult<WorktreeRow>> {
  const repoPath = req.repoPath;
  const fallbackName = displayNameOf(repoPath) || basename(repoPath);
  const repoFolderName = (req.repoFolderName?.trim() || fallbackName).replace(/[\\/]+$/, '');
  if (repoPath.trim() === '' || repoFolderName === '') {
    return { ok: false, error: '저장소 경로와 워크트리 폴더 이름이 필요합니다' };
  }
  const repositoryDir = resolve(req.groupFolder, 'repository');
  const worktreePath = resolve(repositoryDir, repoFolderName);
  try {
    await mkdir(repositoryDir, { recursive: true });
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
  const added = await git(['-C', repoPath, 'worktree', 'add', '-b', req.branch, worktreePath, req.base]);
  if (!added.ok) return added;

  const rows = await listWorktrees([repoPath]);
  const targetId = worktreeIdOf(worktreePath);
  const found = rows.find((row) => worktreeIdOf(row.path) === targetId);
  if (found === undefined) {
    await cleanupFailedCreate(repoPath, worktreePath, req.branch);
    return { ok: false, error: `워크트리 목록에서 새 워크트리를 찾지 못했습니다: ${worktreePath}` };
  }
  return { ok: true, result: found };
}

export async function removeWorktree(
  row: Pick<WorktreeRow, 'path' | 'repoId'>,
  opts: { force?: boolean } = {},
): Promise<RunResult<void>> {
  if (!(await pathExists(row.path))) {
    await git(['-C', row.repoId, 'worktree', 'prune']);
    return { ok: true, result: undefined };
  }
  const args = ['-C', row.repoId, 'worktree', 'remove'];
  if (opts.force === true) args.push('--force');
  args.push(row.path);
  const removed = await git(args);
  if (removed.ok) return { ok: true, result: undefined };
  // Windows에서 git 이 등록은 지웠는데 폴더 삭제만 실패할 수 있다. 그때는 등록이 정말 사라진 것을 확인한 뒤 폴더를 직접 지운다.
  if (worktreeIdOf(row.path) !== worktreeIdOf(row.repoId)) {
    const listed = await git(['-C', row.repoId, 'worktree', 'list', '--porcelain']);
    if (listed.ok) {
      const targetId = worktreeIdOf(row.path);
      const stillRegistered = parsePorcelain(listed.stdout, row.repoId).some(
        (item) => worktreeIdOf(item.path) === targetId,
      );
      if (!stillRegistered) {
        try {
          await rm(row.path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
          return { ok: true, result: undefined };
        } catch (error) {
          return { ok: false, error: errorText(error) };
        }
      }
    }
  }
  return removed;
}
