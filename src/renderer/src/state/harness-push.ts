/**
 * `harness` 푸시를 적용할지 정한다(검토 H4). 앱 펌프가 모든 그룹의 상태 파일을 읽어 푸시하므로,
 * 선택된 그룹이 아닌 그룹의 스냅샷이 인스펙터·질문 카드를 덮어쓰지 않도록 선택된 그룹의 것만 받는다.
 */
export function acceptsHarnessPush(selectedGroupId: string | null, pushedGroupId: string): boolean {
  return selectedGroupId !== null && selectedGroupId === pushedGroupId;
}
