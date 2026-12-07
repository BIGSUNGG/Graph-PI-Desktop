/**
 * 선택한 그룹이 상태(`status.groups`)에서 사라졌을 때 옮길 곳(UX-10 리뷰 M1). 그룹을 지우면 main 은 `settings.lastGroupId` 를 그대로 둔다 —
 * 화면은 `useSelectedGroup` 이 첫 그룹으로 보여 주지만 저장된 선택·하네스 푸시 필터(`acceptsHarnessPush`)는 지운 id 를 가리켜 둘이 갈린다.
 * 반환: `undefined` = 그대로 둔다, 그 밖(그룹 id 또는 그룹이 없으면 null) = 그곳으로 옮긴다.
 * 이전 상태에 있다가 빠진 경우만 옮긴다. 상태가 설정보다 먼저 와 선택이 아직 비어 있거나(시작), 선택한 id 가 상태에 한 번도 없던 경우(저장된 id 가 낡은 경우)는
 * 시작할 때 한 번 첫 그룹을 고르는 기존 규칙(`app-store.tsx` load)이 맡고, 여기서 덮지 않는다.
 */
export function groupAfterStatus(
  previousIds: readonly string[] | null,
  ids: readonly string[],
  selected: string | null,
): string | null | undefined {
  if (selected === null || previousIds === null) return undefined;
  if (ids.includes(selected) || !previousIds.includes(selected)) return undefined;
  return ids[0] ?? null;
}
