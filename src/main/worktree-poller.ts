import type { WorktreeSnapshot } from '../shared/contract/worktrees.ts';

export type WorktreePoller = {
  start(): void;
  stop(): void;
  get(): WorktreeSnapshot;
  refreshNow(): Promise<WorktreeSnapshot>;
  onChange(cb: (snapshot: WorktreeSnapshot) => void): () => void;
};

const DEFAULT_INTERVAL_MS = 3_000;
const MIN_INTERVAL_MS = 250;

function blankSnapshot(): WorktreeSnapshot {
  return { fetchedAt: '', worktrees: [] };
}

export function createWorktreePoller(opts: {
  intervalMs?: number;
  fetch: () => Promise<WorktreeSnapshot>;
}): WorktreePoller {
  const intervalMs = Math.max(MIN_INTERVAL_MS, opts.intervalMs ?? DEFAULT_INTERVAL_MS);
  let current: WorktreeSnapshot = blankSnapshot();
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight: Promise<WorktreeSnapshot> | null = null;
  const listeners = new Set<(snapshot: WorktreeSnapshot) => void>();

  const publish = (next: WorktreeSnapshot): WorktreeSnapshot => {
    current = next;
    for (const listener of [...listeners]) {
      try {
        listener(next);
      } catch {
        // 구독자 예외가 폴링을 멈추지 않는다.
      }
    }
    return next;
  };

  const runOnce = async (): Promise<WorktreeSnapshot> => {
    let fresh: WorktreeSnapshot;
    try {
      fresh = await opts.fetch();
    } catch {
      return current;
    }
    return publish(fresh);
  };

  const refreshNow = (): Promise<WorktreeSnapshot> => {
    if (inFlight !== null) return inFlight;
    const task = runOnce().finally(() => {
      inFlight = null;
    });
    inFlight = task;
    return task;
  };

  return {
    start(): void {
      if (timer !== null) return;
      void refreshNow();
      timer = setInterval(() => {
        void refreshNow();
      }, intervalMs);
    },
    stop(): void {
      if (timer === null) return;
      clearInterval(timer);
      timer = null;
    },
    get(): WorktreeSnapshot {
      return current;
    },
    refreshNow,
    onChange(cb): () => void {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}
