/**
 * 선택된 그룹 워크트리의 미커밋 표시를 주기적으로 다시 읽는다(후속-미커밋표시, 결정 D1~D5).
 * 타이머는 ipc 가 만들고 여기서는 한 번의 폴링만 맡는다. React·Electron 없이 `node --test` 가 직접 읽는다.
 */
import type { WorktreeChanges, WorktreeChangesMap } from '../../shared/contract/index.ts';

/** 한 번 훑을 대상. 그룹의 화면 워크트리 id → 폴더 경로. */
export type DirtyTarget = { groupId: string; worktrees: ReadonlyMap<string, string> };

/** 폴링 주기(10초). 테스트는 `GP_DIRTY_POLL_MS` 로 줄인다. */
export const DIRTY_POLL_INTERVAL_MS = 10_000;

/** 같은 순간에 도는 `worktreeChanges` 호출 수 상한(결정 D3). */
export const DIRTY_POLL_CONCURRENCY = 2;

/** 주기 override. 잘못된 값은 기본값으로 돌린다(폴링이 멈추지 않게). */
export function dirtyPollIntervalMs(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : DIRTY_POLL_INTERVAL_MS;
}

/** 앞에서부터 `limit` 개씩만 동시에 실행한다. 결과 순서는 입력 순서를 지킨다. */
async function mapLimit<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item !== undefined) results[index] = await run(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export type DirtyPollerDeps = {
  /** 지금 폴링할 그룹의 워크트리. 그룹이 없거나 화면 워크트리가 없으면 null. */
  target: () => DirtyTarget | null;
  read: (path: string) => Promise<WorktreeChanges>;
  push: (sent: { groupId: string; changes: WorktreeChangesMap }) => void;
  concurrency?: number;
};

export type DirtyPoller = {
  /**
   * 한 번 훑는다. 앞선 폴링이 아직 돌고 있으면 주기 틱은 건너뛰고, `urgent` 틱은 그 폴링이 끝난 직후
   * 한 번 더 훑는다(그룹 전환, 결정 D1). 이번에 훑었으면 true.
   */
  tick(options?: { urgent?: boolean }): Promise<boolean>;
  /** main 이 들고 있는 마지막 맵. 아직 훑지 않았거나 그룹이 없으면 null. */
  latest(groupId: string | null): WorktreeChangesMap | null;
};

export function createDirtyPoller(deps: DirtyPollerDeps): DirtyPoller {
  const latestByGroup = new Map<string, WorktreeChangesMap>();
  const concurrency = deps.concurrency ?? DIRTY_POLL_CONCURRENCY;
  let running = false;
  let pending = false;

  /** 한 번 훑는다. 훑을 대상이 없으면 false. */
  const poll = async (): Promise<boolean> => {
    const target = deps.target();
    if (target === null) return false;
    const entries = [...target.worktrees.entries()];
    const kinds = await mapLimit(entries, concurrency, ([, path]) => deps.read(path));
    const changes: WorktreeChangesMap = {};
    entries.forEach(([id], index) => {
      changes[id] = kinds[index]?.kind ?? 'unchecked';
    });
    const last = latestByGroup.get(target.groupId);
    if (last !== undefined && JSON.stringify(last) === JSON.stringify(changes)) return true;
    latestByGroup.set(target.groupId, changes);
    deps.push({ groupId: target.groupId, changes });
    return true;
  };

  const tick = async (options: { urgent?: boolean } = {}): Promise<boolean> => {
    if (running) {
      // 주기 틱은 겹치지 않게 건너뛰지만, 진행 중에 요청된 즉시 틱은 끝난 뒤로 미룬다(그룹 전환, 결정 D1).
      if (options.urgent === true) pending = true;
      return false;
    }
    running = true;
    try {
      let polled = await poll();
      while (pending) {
        pending = false;
        polled = (await poll()) || polled;
      }
      return polled;
    } finally {
      running = false;
    }
  };

  return {
    tick,
    latest: (groupId) => (groupId === null ? null : (latestByGroup.get(groupId) ?? null)),
  };
}
