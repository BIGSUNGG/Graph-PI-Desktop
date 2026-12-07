/**
 * 사이드바·보드가 그릴 그룹 id. 상태(`status.groups`)를 받은 뒤에는 그 목록이 그룹의 기준이다.
 * 선택(`lastGroupId`)·하네스 스냅샷·세션 푸시가 알고 있는 id 는 상태를 아직 받지 못했을 때(null)만 더한다 —
 * 그렇지 않으면 그룹을 지운 뒤에도 그 id 가 사이드바에 그룹 이름 대신 id 로 남는다
 * (3초 동기화가 이미 `sessionsByGroup` 에 키를 만들어 뒀거나 지운 그룹이 선택돼 있던 경우).
 */
export function groupIdsToShow(statusIds: readonly string[] | null, known: readonly (string | null)[]): string[] {
  const ids: string[] = [];
  const add = (id: string | null): void => {
    if (id === null || id === '' || ids.includes(id)) return;
    ids.push(id);
  };
  for (const id of statusIds ?? []) add(id);
  if (statusIds === null) for (const id of known) add(id);
  return ids;
}
