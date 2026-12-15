import type { WorktreeRow, WorktreeSnapshot } from '../shared/contract/worktrees.ts';
import { createWorktree as createGitWorktree, listWorktrees, removeWorktree as removeGitWorktree, worktreeIdOf } from './git/worktrees.ts';
import type { CreateWorktreeInput } from './git/worktrees.ts';
import type { RunResult } from './run-result.ts';
import { createWorktreePoller } from './worktree-poller.ts';

export type WorktreeService = {
  start(): void;
  stop(): void;
  get(): WorktreeSnapshot;
  refresh(): Promise<WorktreeSnapshot>;
  onChange(cb: (snapshot: WorktreeSnapshot) => void): () => void;
  createWorktree(req: CreateWorktreeInput): Promise<RunResult<WorktreeRow>>;
  removeWorktree(row: Pick<WorktreeRow, 'path' | 'repoId'>, opts?: { force?: boolean }): Promise<RunResult<void>>;
};

function repoKey(id: string): string {
  return process.platform === 'win32' ? id.toLowerCase() : id;
}

function uniqueRepos(paths: readonly string[]): Array<{ path: string; key: string }> {
  const seen = new Set<string>();
  const out: Array<{ path: string; key: string }> = [];
  for (const path of paths) {
    if (typeof path !== 'string' || path.trim() === '') continue;
    const key = repoKey(worktreeIdOf(path));
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ path, key });
  }
  return out;
}

export function createWorktreeService(deps: { repoPaths: () => string[]; intervalMs?: number }): WorktreeService {
  let lastByRepo = new Map<string, { rows: WorktreeRow[]; requestedId: string }>();

  const fetchSnapshot = async (): Promise<WorktreeSnapshot> => {
    const paths = deps.repoPaths();
    const fresh = await listWorktrees(paths);
    const requested = uniqueRepos(paths);
    const next = new Map<string, { rows: WorktreeRow[]; requestedId: string }>();
    const rows: WorktreeRow[] = [];
    const seenRows = new Set<string>();
    for (const repo of requested) {
      const requestedId = repo.key;
      const freshRows = fresh.filter((row) => repoKey(row.repoId) === requestedId);
      const prior = lastByRepo.get(requestedId);
      const chosen = freshRows.length > 0 ? freshRows : (prior?.rows ?? []);
      if (chosen.length > 0) next.set(requestedId, { rows: chosen, requestedId });
      for (const row of chosen) {
        if (seenRows.has(row.id)) continue;
        seenRows.add(row.id);
        rows.push(row);
      }
    }
    lastByRepo = next;
    return { fetchedAt: new Date().toISOString(), worktrees: rows };
  };

  const poller = createWorktreePoller({ intervalMs: deps.intervalMs, fetch: fetchSnapshot });

  return {
    start: () => poller.start(),
    stop: () => poller.stop(),
    get: () => poller.get(),
    refresh: () => poller.refreshNow(),
    onChange: (cb) => poller.onChange(cb),
    async createWorktree(req) {
      const result = await createGitWorktree(req);
      if (result.ok) await poller.refreshNow();
      return result;
    },
    async removeWorktree(row, opts) {
      const result = await removeGitWorktree(row, opts);
      if (result.ok) await poller.refreshNow();
      return result;
    },
  };
}
