/**
 * 그룹 이동(결정 17)과 그룹 편집(결정 24).
 * 이동은 상태 기록만 바꾼다: 그룹 폴더(`<프로젝트 폴더>/<그룹 슬러그>`)·허브 세션·워크트리는 그대로다.
 * 이름 변경도 폴더를 옮기지 않는다(허브 세션의 cwd 가 폴더이기 때문).
 */
import { basename } from 'node:path';
import { GROUP_NAME_DUPLICATE_MESSAGE, GROUP_NAME_EMPTY_MESSAGE, validateGroupName } from '../../shared/bots/names.ts';
import type { GroupMoveRequest, GroupUpdateRequest } from '../../shared/contract/bots.ts';
import type { MutationResult } from '../../shared/contract/index.ts';
import type { GroupRecord, GroupStore } from '../state/groups.ts';
import { normalizeRepoPath, repoPathKey } from '../state/projects.ts';
import type { ProjectStore } from '../state/projects.ts';
import { isStrictlyInside } from './delete.ts';

export const GROUP_MISSING_MESSAGE = '그룹을 찾을 수 없습니다.';
export const GROUP_PROJECT_DELETING_MESSAGE = '프로젝트를 삭제하는 중입니다.';
export const GROUP_PROJECT_MISSING_MESSAGE = '프로젝트를 찾을 수 없습니다.';
export const MOVE_ORCA_REQUIRED_MESSAGE = 'Orca 연결이 없어 옮길 수 없습니다';
export const MOVE_WORKTREE_UNKNOWN_MESSAGE = '워크트리 저장소를 확인할 수 없어 옮길 수 없습니다.';

export const moveRepoMissingMessage = (repos: readonly string[], projectName: string): string =>
  `이동할 수 없습니다: 워크트리가 쓰는 저장소(${repos.join(', ')})가 ${projectName} 프로젝트에 없습니다. 프로젝트 편집에서 저장소를 먼저 추가하세요.`;
export const moveNameClashMessage = (projectName: string): string =>
  `이동할 수 없습니다: ${projectName} 프로젝트에 같은 이름의 그룹이 있습니다.`;

/** 이동 저장 자체가 실패했을 때(저장된 것이 없다). 예외로 새지 않고 대화상자에 오류로 보인다(검토 04g F4). */
export const groupMoveFailedMessage = (reason: string): string => `그룹을 옮기지 못했습니다: ${reason}`;

/** 이동은 저장됐는데 이름·메모 저장이 실패했을 때(결정 45): 무엇이 저장됐는지 먼저 알린다. */
export const groupSavePartialMessage = (reason: string): string =>
  `프로젝트 이동은 저장됐지만 이름·메모는 저장하지 못했습니다: ${reason}`;

const fail = (error: string): MutationResult => ({ ok: false, error });

export type GroupEditDeps = {
  groups: GroupStore;
  projects: ProjectStore;
  /** 워크트리 id → 그 워크트리를 만든 저장소 경로(Orca 스냅샷). 모르면 null — 이동은 거부한다(결정 42). */
  repoPathOfWorktree(worktreeId: string): string | null;
  /** Orca 스냅샷을 믿을 수 있는지. 연결이 없으면 이동을 거부한다(결정 42). */
  orcaReachable(): boolean;
  /** 그룹 삭제가 허브·세션 터미널을 닫는다(이미 없으면 무시). */
  closeTerminal(terminalId: string): Promise<unknown>;
  /** 앱이 Orca 에 등록한 그룹 폴더 저장소를 숨긴다(이미 없으면 무시). */
  hideRepo(repoId: string): Promise<unknown>;
  /** 작업 폴더 루트(결정 9). 이 안의 그룹 폴더만 앱이 만든 것으로 보고 걷는다(결정 47). */
  workspacesRoot(): string;
  /** 빈 폴더만 지운다. 앱이 만들지 않은 파일이 있으면 그대로 둔다. */
  removeFolderIfEmpty(path: string): Promise<void>;
};

export type GroupEditor = {
  move(request: GroupMoveRequest): Promise<MutationResult>;
  update(request: GroupUpdateRequest): Promise<MutationResult>;
  /**
   * 그룹 기록을 지운다. 워크트리는 호출한 쪽이 먼저 `worktree:remove` 로 지운다(Orca 가 지우지 못하면 여기까지 오지 않는다).
   * 허브·세션 터미널을 닫고, 앱이 만든 그룹 폴더(작업 폴더 루트 아래의 빈 폴더, 이동한 그룹이면 옛 프로젝트 폴더 안이어도 걷는다, 결정 47)와 폴더 저장소 등록을 걷는다.
   * 세션 기록(JSONL)과 하네스 상태는 히스토리에 남긴다.
   */
  remove(groupId: string): Promise<MutationResult>;
};

export function createGroupEditor(deps: GroupEditDeps): GroupEditor {
  const { groups, projects } = deps;
  const otherNames = (projectId: string | null, exceptGroupId: string): string[] =>
    groups
      .list()
      .filter((group) => group.projectId === projectId && group.id !== exceptGroupId)
      .map((group) => group.name);

  /** 그룹을 `projectId` 로 옮길 수 있는지 본다(저장하지 않는다). 옮길 수 있으면 null. */
  const moveRefusal = (group: GroupRecord, projectId: string | null): string | null => {
    if (group.projectId === projectId) return null;
    if (group.projectId !== null && projects.get(group.projectId)?.deleting != null) return GROUP_PROJECT_DELETING_MESSAGE;
    // 저장소 검사의 근거(워크트리 → 저장소)가 Orca 스냅샷이라 연결이 없으면 검사할 수 없다(결정 42, 결정 17 보호 우선).
    if (!deps.orcaReachable()) return MOVE_ORCA_REQUIRED_MESSAGE;
    if (projectId === null) return null;

    const target = projects.get(projectId);
    if (target === null) return GROUP_PROJECT_MISSING_MESSAGE;
    if (target.deleting !== null) return GROUP_PROJECT_DELETING_MESSAGE;

    // 그룹의 워크트리가 쓰는 저장소가 대상 프로젝트 저장소 목록에 모두 있어야 한다.
    const inTarget = new Set(target.repos.map((repo) => repoPathKey(repo.path)));
    const missing = new Map<string, string>();
    for (const worktreeId of group.worktreeIds) {
      const path = deps.repoPathOfWorktree(worktreeId);
      if (path === null) return MOVE_WORKTREE_UNKNOWN_MESSAGE;
      if (!inTarget.has(repoPathKey(path))) missing.set(repoPathKey(path), basename(normalizeRepoPath(path)));
    }
    if (missing.size > 0) return moveRepoMissingMessage([...missing.values()], target.name);

    // 같은 이름의 그룹이 있으면 폴더·@ 이름이 겹친다. 그 밖의 이름 규칙 위반(옛 이름)은 이동을 막지 않는다.
    if (validateGroupName(group.name, otherNames(target.id, group.id)) === GROUP_NAME_DUPLICATE_MESSAGE) return moveNameClashMessage(target.name);
    return null;
  };

  return {
    async move(request) {
      const group = groups.get(request.groupId);
      if (group === null) return fail(GROUP_MISSING_MESSAGE);
      const refusal = moveRefusal(group, request.projectId);
      if (refusal !== null) return fail(refusal);
      if (request.dryRun !== true && group.projectId !== request.projectId) {
        try {
          await groups.setProject(group.id, request.projectId);
        } catch (error) {
          return fail(groupMoveFailedMessage(error instanceof Error ? error.message : String(error)));
        }
      }
      return { ok: true, error: null };
    },

    /**
     * 이동(`projectId` 가 있을 때)·이름·메모를 한 번에 저장한다(결정 45). 저장 전에 모두 검사하므로 검사에 걸리면 아무것도 저장하지 않는다.
     * 이름은 옮겨 갈 프로젝트의 그룹들과 비교한다.
     */
    async update(request) {
      const group = groups.get(request.groupId);
      if (group === null) return fail(GROUP_MISSING_MESSAGE);
      if (group.projectId !== null && projects.get(group.projectId)?.deleting != null) return fail(GROUP_PROJECT_DELETING_MESSAGE);

      const target = request.projectId === undefined ? group.projectId : request.projectId;
      const moving = target !== group.projectId;
      const name = request.name.trim();
      if (name === '') return fail(GROUP_NAME_EMPTY_MESSAGE);
      if (moving) {
        const refusal = moveRefusal(group, target);
        if (refusal !== null) return fail(refusal);
      }
      // 이름을 바꾼 경우에만 규칙을 적용한다(옛 이름은 그대로 저장할 수 있어야 메모만 고칠 수 있다).
      if (name !== group.name) {
        const problem = validateGroupName(name, otherNames(target, group.id));
        if (problem !== null) return fail(problem);
      }
      // 부모 저장소는 `프로젝트 없음` 에 속하게 되는 그룹만 고친다(프로젝트 그룹은 프로젝트 편집에서 저장소를 관리한다, 결정 24).
      const parentRepo = target === null ? request.parentRepo : undefined;

      if (moving) {
        try {
          await groups.setProject(group.id, target);
        } catch (error) {
          return fail(groupMoveFailedMessage(error instanceof Error ? error.message : String(error)));
        }
      }
      try {
        await groups.update(group.id, { name, note: request.note, ...(parentRepo === undefined ? {} : { parentRepo }) });
      } catch (error) {
        if (!moving) throw error;
        return fail(groupSavePartialMessage(error instanceof Error ? error.message : String(error)));
      }
      return { ok: true, error: null };
    },

    async remove(groupId) {
      const group = groups.get(groupId);
      if (group === null) return fail(GROUP_MISSING_MESSAGE);
      const project = group.projectId === null ? null : projects.get(group.projectId);
      if (project !== null && project.deleting !== null) return fail(GROUP_PROJECT_DELETING_MESSAGE);
      // 터미널·폴더 정리는 부수 작업이다. 실패해도 그룹 기록 삭제를 막지 않는다(다시 지울 그룹이 남지 않게).
      const terminals = [group.hubTerminalId, ...Object.values(group.sessionTerminals), ...Object.values(group.worktreeTerminals)];
      for (const terminalId of new Set(terminals)) {
        if (terminalId !== null) await deps.closeTerminal(terminalId).catch(() => undefined);
      }
      await groups.remove(groupId);
      if (group.hubRepoId !== null) await deps.hideRepo(group.hubRepoId).catch(() => undefined);
      // 앱이 만든 그룹 폴더만 걷는다(결정 47): 위치는 묻지 않고 작업 폴더 루트 아래인지만 본다 — 이동한 그룹의 폴더는 옛 프로젝트 폴더 안에 있다.
      // 앱이 만든 그룹 = 프로젝트 그룹이거나 폴더 저장소 등록(`hubRepoId`)이 있는 그룹. 옛 `프로젝트 없음` 그룹의 폴더나 사용자 폴더는 건드리지 않는다.
      const appCreated = group.projectId !== null || group.hubRepoId !== null;
      if (appCreated && group.hubCwd !== '' && isStrictlyInside(deps.workspacesRoot(), group.hubCwd)) {
        await deps.removeFolderIfEmpty(group.hubCwd).catch(() => undefined);
      }
      return { ok: true, error: null };
    },
  };
}
