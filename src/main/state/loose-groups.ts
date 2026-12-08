/**
 * 프로젝트에 속하지 않은 그룹(`프로젝트 없음` 그룹)을 고르는 순수 규칙. 규칙의 유일한 자리는 [[30-specs/SPEC-bots]] `시작 시 자동 삭제` 다.
 * 대상은 `projectId` 가 null 이거나 지금 없는 프로젝트를 가리키는 그룹이다. `groups.json` 에 정의가 없는 파생 그룹은 이 목록에 나오지 않는다.
 */
import type { GroupRecord } from './groups.ts';

export type LooseGroupInput = Pick<GroupRecord, 'id' | 'projectId'>;

/** 자동 삭제 대상 그룹 id. 입력 순서를 지킨다. */
export function looseGroupIds(groups: readonly LooseGroupInput[], projectIds: readonly string[]): string[] {
  const known = new Set(projectIds);
  return groups.filter((group) => group.projectId === null || !known.has(group.projectId)).map((group) => group.id);
}

/** 이 그룹을 지우려면 Orca 가 필요한가: 워크트리·터미널(허브·세션·워크트리)·폴더 저장소 등록 중 하나라도 있으면 그렇다. */
export function needsOrca(
  group: Pick<GroupRecord, 'worktreeIds' | 'hubTerminalId' | 'worktreeTerminals' | 'sessionTerminals' | 'hubRepoId'>,
): boolean {
  return (
    group.worktreeIds.length > 0 ||
    group.hubTerminalId !== null ||
    Object.keys(group.worktreeTerminals).length > 0 ||
    Object.keys(group.sessionTerminals).length > 0 ||
    group.hubRepoId !== null
  );
}
