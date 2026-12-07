import type { HarnessSnapshot, Selection, Settings } from '../../../shared/contract/index.ts';

/**
 * 선택한 그룹을 상태(`status.groups`)에 맞출 곳(UX-10 리뷰 M1·N1). 그룹을 지우면 main 은 `settings.lastGroupId` 를 그대로 둔다 —
 * 화면은 `useSelectedGroup` 이 첫 그룹으로 보여 주지만 저장된 선택·하네스 푸시 필터(`acceptsHarnessPush`)는 지운 id 를 가리켜 둘이 갈린다.
 * 반환: `undefined` = 그대로 둔다, 그 밖(그룹 id 또는 그룹이 없으면 null) = 그곳으로 옮긴다.
 * - 선택이 비어 있으면(마지막 그룹을 지운 뒤 봇이 새 그룹을 만든 때) 설정이 적재된 뒤에만 첫 그룹을 고른다. 상태가 설정보다 먼저 오면 선택이
 *   기본값(null)이라 저장된 선택을 덮어쓸 수 있으므로, 적재 전에는 아무것도 하지 않는다(시작할 때는 `app-store.tsx` load 가 맡는다).
 * - 선택한 그룹이 이전 상태에 있다가 빠진 경우만 옮긴다. 상태가 설정보다 먼저 왔거나, 선택한 id 가 상태에 한 번도 없던 경우(저장된 id 가 낡은 경우)는
 *   시작할 때 한 번 첫 그룹을 고르는 기존 규칙(load)이 맡고, 여기서 덮지 않는다.
 */
export function groupAfterStatus(
  previousIds: readonly string[] | null,
  ids: readonly string[],
  selected: string | null,
  settingsLoaded: boolean,
): string | null | undefined {
  if (selected === null) return settingsLoaded ? ids[0] : undefined;
  if (previousIds === null) return undefined;
  if (ids.includes(selected) || !previousIds.includes(selected)) return undefined;
  return ids[0] ?? null;
}

/** 선택과 하네스를 비우는 데 필요한 상태 조각. */
export type SelectionSlice = {
  settings: Settings;
  selection: Selection;
  harness: HarnessSnapshot | null;
};

/**
 * 선택한 그룹이 사라졌고 남은 그룹도 없을 때의 상태: 선택·저장된 그룹 id 를 비우고, 지운 그룹의 하네스 스냅샷도 버린다.
 * 하네스를 남기면 나중에 생긴 그룹을 화면이 보여 줄 때 인스펙터가 지운 그룹의 목표·감사 데이터를 그 그룹 것처럼 보인다(UX-10 재리뷰 N1).
 */
export function withoutSelectedGroup<S extends SelectionSlice>(state: S): S {
  return { ...state, selection: { kind: 'none' }, settings: { ...state.settings, lastGroupId: null }, harness: null };
}
