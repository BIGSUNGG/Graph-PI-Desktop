/**
 * 그룹 이동(결정 17)과 그룹 편집(결정 24).
 * 이동은 상태 기록만 바꾼다: 그룹 폴더(`<프로젝트 폴더>/<그룹 슬러그>`)·허브 세션·워크트리는 그대로다.
 * 이름 변경도 폴더를 옮기지 않는다(허브 세션의 cwd 가 폴더이기 때문).
 */
import { basename } from 'node:path';
import { GROUP_NAME_DUPLICATE_MESSAGE, GROUP_NAME_EMPTY_MESSAGE, validateGroupName } from '../../shared/bots/names.ts';
import type { GroupMoveRequest, GroupUpdateRequest } from '../../shared/contract/bots.ts';
import type { MutationResult } from '../../shared/contract/index.ts';
import type { GroupStore } from '../state/groups.ts';
import { normalizeRepoPath, repoPathKey } from '../state/projects.ts';
import type { ProjectStore } from '../state/projects.ts';

export const GROUP_MISSING_MESSAGE = '그룹을 찾을 수 없습니다.';
export const GROUP_PROJECT_DELETING_MESSAGE = '프로젝트를 삭제하는 중입니다.';
export const GROUP_PROJECT_MISSING_MESSAGE = '프로젝트를 찾을 수 없습니다.';

export const moveRepoMissingMessage = (repos: readonly string[], projectName: string): string =>
  `이동할 수 없습니다: 워크트리가 쓰는 저장소(${repos.join(', ')})가 ${projectName} 프로젝트에 없습니다. 프로젝트 편집에서 저장소를 먼저 추가하세요.`;
export const moveNameClashMessage = (projectName: string): string =>
  `이동할 수 없습니다: ${projectName} 프로젝트에 같은 이름의 그룹이 있습니다.`;

const fail = (error: string): MutationResult => ({ ok: false, error });

export type GroupEditDeps = {
  groups: GroupStore;
  projects: ProjectStore;
  /** 워크트리 id → 그 워크트리를 만든 저장소 경로. 모르면 null(그 워크트리는 저장소 검사에서 빠진다). */
  repoPathOfWorktree(worktreeId: string): string | null;
};

export type GroupEditor = {
  move(request: GroupMoveRequest): Promise<MutationResult>;
  update(request: GroupUpdateRequest): Promise<MutationResult>;
};

export function createGroupEditor(deps: GroupEditDeps): GroupEditor {
  const { groups, projects } = deps;
  const otherNames = (projectId: string | null, exceptGroupId: string): string[] =>
    groups
      .list()
      .filter((group) => group.projectId === projectId && group.id !== exceptGroupId)
      .map((group) => group.name);

  return {
    async move(request) {
      const group = groups.get(request.groupId);
      if (group === null) return fail(GROUP_MISSING_MESSAGE);
      if (group.projectId === request.projectId) return { ok: true, error: null };
      if (group.projectId !== null && projects.get(group.projectId)?.deleting != null) return fail(GROUP_PROJECT_DELETING_MESSAGE);

      if (request.projectId !== null) {
        const target = projects.get(request.projectId);
        if (target === null) return fail(GROUP_PROJECT_MISSING_MESSAGE);
        if (target.deleting !== null) return fail(GROUP_PROJECT_DELETING_MESSAGE);

        // 그룹의 워크트리가 쓰는 저장소가 대상 프로젝트 저장소 목록에 모두 있어야 한다.
        const inTarget = new Set(target.repos.map((repo) => repoPathKey(repo.path)));
        const missing = new Map<string, string>();
        for (const worktreeId of group.worktreeIds) {
          const path = deps.repoPathOfWorktree(worktreeId);
          if (path === null) continue;
          if (!inTarget.has(repoPathKey(path))) missing.set(repoPathKey(path), basename(normalizeRepoPath(path)));
        }
        if (missing.size > 0) return fail(moveRepoMissingMessage([...missing.values()], target.name));

        // 같은 이름의 그룹이 있으면 폴더·@ 이름이 겹친다. 그 밖의 이름 규칙 위반(옛 이름)은 이동을 막지 않는다.
        if (validateGroupName(group.name, otherNames(target.id, group.id)) === GROUP_NAME_DUPLICATE_MESSAGE) {
          return fail(moveNameClashMessage(target.name));
        }
      }
      await groups.setProject(group.id, request.projectId);
      return { ok: true, error: null };
    },

    async update(request) {
      const group = groups.get(request.groupId);
      if (group === null) return fail(GROUP_MISSING_MESSAGE);
      if (group.projectId !== null && projects.get(group.projectId)?.deleting != null) return fail(GROUP_PROJECT_DELETING_MESSAGE);

      const name = request.name.trim();
      if (name === '') return fail(GROUP_NAME_EMPTY_MESSAGE);
      // 이름을 바꾼 경우에만 규칙을 적용한다(옛 이름은 그대로 저장할 수 있어야 메모만 고칠 수 있다).
      if (name !== group.name) {
        const problem = validateGroupName(name, otherNames(group.projectId, group.id));
        if (problem !== null) return fail(problem);
      }
      // 부모 저장소는 `프로젝트 없음` 그룹만 고친다(프로젝트 그룹은 프로젝트 편집에서 저장소를 관리한다, 결정 24).
      const parentRepo = group.projectId === null ? request.parentRepo : undefined;
      await groups.update(group.id, { name, note: request.note, ...(parentRepo === undefined ? {} : { parentRepo }) });
      return { ok: true, error: null };
    },
  };
}
