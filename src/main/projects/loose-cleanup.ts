/**
 * 시작 시 자동 삭제([[30-specs/SPEC-bots]] `시작 시 자동 삭제`): 프로젝트에 속하지 않은 그룹을 확인 없이 지운다.
 *
 * 순서는 그룹 삭제(UX-10)와 같다. 그룹이 소유한 워크트리를 force 없이 하나씩 지우고(Orca 가 거부하면 남기고 계속),
 * 그 뒤 `removeGroup`(= `groupEditor.remove`: 터미널 닫기·기록 삭제·폴더 규칙)으로 그룹을 지운다.
 * 이미 없는 그룹·워크트리는 건너뛰므로 다시 실행해도 안전하고, 중간에 멈추면 다음 시작에 남은 것만 처리한다.
 *
 * - 그룹·프로젝트 저장소를 읽지 못했으면(`loadError`) 아무것도 지우지 않고 로그만 남긴다. 모든 그룹이 고아로 보일 수 있다.
 *   `projects.json` 이 없는데 프로젝트에 속한 그룹이 있을 때도 같다(`missing`): 목록이 비어 그 그룹이 모두 고아로 보인다. 옛 그룹(`projectId` 없음)만 있으면 지운다.
 *   이때 그 그룹들이 가리키던 프로젝트 id 를 `keptProjectIds` 에 저장한다. 이후 시작에서는 파일이 생겨 프로젝트 목록이 있어도, 저장된 id 를 가리키는 그룹은 지우지 않는다(사이드바에는 그리지 않고 로그만 남긴다).
 * - Orca 가 없으면(`orcaReady: false`) Orca 가 필요한 그룹(`needsOrca`)은 미룬다. 연결된 뒤 `run({ orcaReady: true })` 로 다시 부른다.
 * - 지운 그룹 수와 Orca 에 남은 워크트리 수는 실행을 거듭해 합산한다(`summary`) — 배너가 즉시 삭제와 미룬 삭제를 하나로 보인다.
 */
import type { MutationResult } from '../../shared/contract/index.ts';
import type { GroupRecord, GroupStore } from '../state/groups.ts';
import { looseGroupIds, needsOrca } from '../state/loose-groups.ts';
import type { ProjectStore } from '../state/projects.ts';

/** 워크트리 하나를 지운 결과. `gone` 은 Orca 에 이미 없어 지울 것이 없었다는 뜻이다. */
export type WorktreeOutcome = { status: 'removed' } | { status: 'gone' } | { status: 'kept'; reason: string };

export type KeptWorktree = { groupId: string; worktreeId: string; path: string; reason: string };

export type LooseCleanupResult = {
  /** 이번 실행에서 지운 그룹 id. */
  removed: string[];
  /** Orca 가 지우지 못해 Orca 에 남은 워크트리(그 그룹은 지웠다). */
  kept: KeptWorktree[];
  /** Orca 연결을 기다리며 미룬 그룹 id. */
  deferred: string[];
};

export type LooseCleanupDeps = {
  groups: Pick<GroupStore, 'list' | 'loadError'>;
  projects: Pick<ProjectStore, 'list' | 'loadError' | 'missing'>;
  /** 자동 삭제에서 지키는 프로젝트 id 의 저장소(앱 설정). `add` 는 쓰기가 실패하면 던질 수 있다. */
  keptProjectIds: { list(): readonly string[]; add(ids: readonly string[]): void };
  /** 그룹이 소유한 워크트리 하나를 force 없이 지운다. 거부는 `kept` 로 돌려주고, 예기치 못한 오류만 던진다. */
  removeWorktree(groupId: string, worktreeId: string): Promise<WorktreeOutcome>;
  removeGroup(groupId: string): Promise<MutationResult>;
  log(message: string): void;
};

export type LooseGroupCleanup = {
  run(options: { orcaReady: boolean }): Promise<LooseCleanupResult>;
  /** 마지막 실행이 Orca 를 기다리며 미룬 그룹이 남아 있는가. */
  hasDeferred(): boolean;
  /**
   * 지금 자동 삭제 대상으로 남아 있는 그룹 id(미룬 그룹, 지우다 실패한 그룹). 화면·펌프는 이 그룹을 보지 않는다.
   * 저장 파일을 읽지 못하거나 `projects.json` 이 없어 자동 삭제를 건너뛰는 동안은 비운다 — 그때는 모든 그룹이 고아로 보여 전부 숨겨질 수 있다.
   */
  pendingIds(): string[];
  /** 지금까지 지운 그룹 수와 Orca 에 남긴 워크트리 수(배너 문구의 재료). */
  summary(): { groups: number; kept: number };
};

export function createLooseGroupCleanup(deps: LooseCleanupDeps): LooseGroupCleanup {
  let deferredCount = 0;
  const total = { groups: 0, kept: 0 };

  /** 자동 삭제를 건너뛰는 까닭을 담은 로그 문구. 건너뛰지 않으면 null. */
  const skipMessage = (): string | null => {
    const loadError = deps.groups.loadError() ?? deps.projects.loadError();
    if (loadError !== null) return `자동 삭제를 건너뜁니다(저장 파일을 읽지 못함): ${loadError}`;
    if (deps.projects.missing() && deps.groups.list().some((group) => group.projectId !== null)) {
      return '자동 삭제를 건너뜁니다(projects.json 이 없는데 프로젝트에 속한 그룹이 있음)';
    }
    return null;
  };

  /** 프로젝트 목록과 지키기로 한 id 를 합친, '있는 프로젝트' id. */
  const knownProjectIds = (): string[] => [...deps.projects.list().map((project) => project.id), ...deps.keptProjectIds.list()];

  /**
   * 건너뛰는 이유가 `projects.json` 없음이면 그 그룹들이 가리키던 프로젝트 id 를 저장하고, 건너뜀 로그에 덧붙일 문구를 돌려준다.
   * 저장 실패는 문구로만 남긴다(건너뛰기는 그대로). 그 밖의 이유로 건너뛰면 빈 문자열이다.
   */
  const rememberOrphanProjects = (): string => {
    if (deps.projects.loadError() !== null || deps.groups.loadError() !== null || !deps.projects.missing()) return '';
    const ids = [...new Set(deps.groups.list().flatMap((group) => (group.projectId === null ? [] : [group.projectId])))];
    try {
      deps.keptProjectIds.add(ids);
      return ` — 그 그룹의 프로젝트 id ${ids.length}개를 저장했습니다(이후 시작에서 이 id 를 가리키는 그룹은 지우지 않음)`;
    } catch (error) {
      return ` — 프로젝트 id 를 저장하지 못했습니다: ${String(error)}`;
    }
  };

  /** 그룹 하나를 지운다. 지웠으면 남은 워크트리 목록을, 못 지웠으면(다음 시작에 다시 처리) null 을 돌려준다. */
  const cleanGroup = async (group: GroupRecord): Promise<KeptWorktree[] | null> => {
    const kept: KeptWorktree[] = [];
    for (const worktreeId of group.worktreeIds) {
      try {
        const outcome = await deps.removeWorktree(group.id, worktreeId);
        if (outcome.status === 'kept') {
          const path = group.worktreePaths[worktreeId] ?? '';
          kept.push({ groupId: group.id, worktreeId, path, reason: outcome.reason });
        } else if (outcome.status === 'gone') {
          // Orca 스냅샷에 행이 없어도 이렇게 보인다. 알림에는 세지 않으므로 남은 워크트리를 찾을 단서를 로그에 둔다.
          deps.log(`자동 삭제: 그룹 ${group.id} 의 워크트리 ${worktreeId} 는 Orca 의 워크트리 목록에 없어 지우지 않았습니다.`);
        }
      } catch (error) {
        deps.log(`자동 삭제: 그룹 ${group.id} 의 워크트리 ${worktreeId} 를 지우다 실패했습니다. 다음 시작에 다시 시도합니다: ${String(error)}`);
        return null;
      }
    }
    try {
      const result = await deps.removeGroup(group.id);
      if (!result.ok) {
        deps.log(`자동 삭제: 그룹 ${group.id} 를 지우지 못했습니다. 다음 시작에 다시 시도합니다: ${result.error ?? ''}`);
        return null;
      }
    } catch (error) {
      deps.log(`자동 삭제: 그룹 ${group.id} 를 지우다 실패했습니다. 다음 시작에 다시 시도합니다: ${String(error)}`);
      return null;
    }
    return kept;
  };

  return {
    async run({ orcaReady }) {
      const result: LooseCleanupResult = { removed: [], kept: [], deferred: [] };
      const skip = skipMessage();
      if (skip !== null) {
        deps.log(`${skip}${rememberOrphanProjects()}`);
        deferredCount = 0;
        return result;
      }
      const groups = deps.groups.list();
      const projectIds = knownProjectIds();
      const ids = new Set(looseGroupIds(groups, projectIds));
      const listed = new Set(deps.projects.list().map((project) => project.id));
      for (const group of groups) {
        if (group.projectId !== null && !listed.has(group.projectId) && !ids.has(group.id)) {
          deps.log(`자동 삭제: 그룹 ${group.id} 는 저장된 프로젝트 id ${group.projectId} 를 가리켜 지우지 않습니다(사이드바에는 그리지 않습니다).`);
        }
      }
      for (const group of groups) {
        if (!ids.has(group.id)) continue;
        if (!orcaReady && needsOrca(group)) {
          result.deferred.push(group.id);
          continue;
        }
        const kept = await cleanGroup(group);
        if (kept === null) continue;
        result.removed.push(group.id);
        result.kept.push(...kept);
        for (const item of kept) deps.log(`자동 삭제: 워크트리를 Orca 에 남겼습니다(${item.path || item.worktreeId}): ${item.reason}`);
      }
      deferredCount = result.deferred.length;
      total.groups += result.removed.length;
      total.kept += result.kept.length;
      return result;
    },
    hasDeferred: () => deferredCount > 0,
    pendingIds() {
      if (skipMessage() !== null) return [];
      return looseGroupIds(deps.groups.list(), knownProjectIds());
    },
    summary: () => ({ ...total }),
  };
}
