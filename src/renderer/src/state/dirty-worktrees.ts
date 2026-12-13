/**
 * 그룹별 미커밋 표시 맵의 순수 연산(React 없음, `node --test` 가 직접 읽는다).
 * main 이 그룹 단위 전체 맵을 보내므로 렌더러도 그룹 맵을 통째로 갈아 끼운다(결정 D5).
 */
import type { WorktreeChangesMap } from '../../../shared/contract/index.ts';

export type DirtyMaps = Readonly<Record<string, WorktreeChangesMap>>;

/** 한 그룹의 맵을 통째로 바꾼다. 지워진 워크트리의 옛 표시가 남지 않는다. */
export function withDirtyMap(maps: DirtyMaps, groupId: string, changes: WorktreeChangesMap): Record<string, WorktreeChangesMap> {
  return { ...maps, [groupId]: changes };
}

/** 그룹에서 미커밋인 워크트리 id. `clean`·`unchecked`·`absent` 는 표시하지 않는다(결정 D4). */
export function dirtyIds(maps: DirtyMaps, groupId: string): ReadonlySet<string> {
  const changes = maps[groupId] ?? {};
  return new Set(Object.keys(changes).filter((id) => changes[id] === 'dirty'));
}
