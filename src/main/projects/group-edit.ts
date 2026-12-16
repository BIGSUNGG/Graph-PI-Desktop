/**
 * 그룹 편집(결정 24)과 그룹 삭제.
 * 편집은 이름과 메모만 바꾼다. 그룹 폴더(`<프로젝트 폴더>/<그룹 슬러그>`)·허브 세션·워크트리·소속 프로젝트는 그대로다(그룹은 프로젝트를 옮기지 않는다, ADR-0014).
 * 이름 변경도 폴더를 옮기지 않는다(허브 세션의 cwd 가 폴더이기 때문).
 */
import { GROUP_NAME_EMPTY_MESSAGE, validateGroupName } from '../../shared/bots/names.ts';
import type { GroupUpdateRequest } from '../../shared/contract/bots.ts';
import type { MutationResult } from '../../shared/contract/index.ts';
import type { GroupStore } from '../state/groups.ts';
import type { ProjectStore } from '../state/projects.ts';
import { isStrictlyInside } from './delete.ts';
import type { GroupEventInput } from '../../../packages/harness/src/wiki/store.ts';

export const GROUP_MISSING_MESSAGE = '그룹을 찾을 수 없습니다.';
export const GROUP_PROJECT_DELETING_MESSAGE = '프로젝트를 삭제하는 중입니다.';

const fail = (error: string): MutationResult => ({ ok: false, error });

export type GroupEditDeps = {
  groups: GroupStore;
  projects: ProjectStore;
  /** 그룹 삭제가 허브·세션 터미널을 닫는다(이미 없으면 무시). */
  closeTerminal(terminalId: string): Promise<unknown>;
  /** 앱이 Orca 에 등록한 그룹 폴더 저장소를 숨긴다(이미 없으면 무시). */
  hideRepo(repoId: string): Promise<unknown>;
  /** 그룹 폴더를 통째로 지운다. */
  removeFolder(path: string): Promise<void>;
  /** 그룹 삭제 직후 Root 위키에 deleted 사건을 남긴다. 실패는 삭제를 막지 않는다. */
  appendGroupEvent(projectId: string, input: GroupEventInput): Promise<void>;
};

export type GroupEditor = {
  update(request: GroupUpdateRequest): Promise<MutationResult>;
  /**
   * 그룹 기록을 지운다. 워크트리는 호출한 쪽이 먼저 `worktree:remove` 로 지운다(Orca 가 지우지 못하면 여기까지 오지 않는다).
   * 허브·세션 터미널을 닫고, 앱이 만든 그룹 폴더(작업 폴더 루트 아래의 빈 폴더, 결정 47)와 폴더 저장소 등록을 걷는다.
   * 세션 기록(JSONL)과 하네스 상태는 로컬에 남긴다.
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

  return {
    /** 이름·메모를 저장한다. 저장 전에 모두 검사하므로 검사에 걸리면 아무것도 저장하지 않는다. 이름은 같은 프로젝트의 다른 그룹들과 비교한다. */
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
      await groups.update(group.id, { name, note: request.note });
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
      // 앱이 만든 그룹 폴더만 걷는다: 소속 프로젝트 폴더 안(`group_*`)인지 확인한 뒤 통째로 지운다.
      const appCreated = group.projectId !== null || group.hubRepoId !== null;
      if (appCreated && group.hubCwd !== '' && project !== null && isStrictlyInside(project.folder, group.hubCwd)) {
        await deps.removeFolder(group.hubCwd).catch(() => undefined);
      }
      if (group.projectId !== null && group.preset !== 'merge') {
        await deps.appendGroupEvent(group.projectId, { groupId: group.id, name: group.name, state: 'deleted' }).catch((error: unknown) => {
          console.error(`위키 그룹 사건 기록 실패: ${error instanceof Error ? error.message : String(error)}`);
        });
      }
      return { ok: true, error: null };
    },
  };
}
