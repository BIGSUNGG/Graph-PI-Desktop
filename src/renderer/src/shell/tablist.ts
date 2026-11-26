/**
 * tablist 공통 키보드 이동(WAI-ARIA APG Tabs 패턴, 자동 활성화).
 *
 * 앱의 tablist 는 세 곳이다 — 화면 전환(`ViewSwitch`), 인스펙터 4탭(`InspectorView`),
 * 히스토리 기간(`HistoryView`). 세 곳이 같은 규칙을 쓰도록 이동 계산을 여기 한 곳에 둔다:
 * 화살표로 이전·다음(끝에서 반대쪽으로 순환), Home·End 로 처음·마지막.
 *
 * 세 목록의 각 탭 요소는 `data-tab-id={id}`(= `ids` 원소)를 달아야 한다 — 포커스 대상
 * 해석이 그 속성으로 이뤄진다(`onTablistKeyDown` 참고).
 *
 * React 타입은 **type-only import** 만 쓴다. `src/renderer/src/shell/tablist.test.ts` 가
 * `node --test`(타입 스트리핑)로 이 모듈을 직접 로드하기 때문이다(JSX·react 런타임 미변환).
 */
import type { KeyboardEvent } from 'react';

/**
 * 키 하나가 만들 이동 목적지 인덱스. 이동이 없으면 `null`.
 *
 * - horizontal: ArrowRight 다음 · ArrowLeft 이전
 * - vertical: ArrowDown 다음 · ArrowUp 이전
 * - Home → 0 · End → count-1 (방향과 무관)
 * - 그 밖의 키와 **다른 방향** 화살표는 `null`(탭 안에서 스크롤 등 기본 동작을 막지 않는다).
 */
export function nextTabIndex(
  key: string,
  index: number,
  count: number,
  orientation: 'horizontal' | 'vertical',
): number | null {
  if (count <= 0) return null;
  // ids 에 없는 current(=-1 등)가 와도 계산이 깨지지 않게 첫 탭 기준으로 본다.
  const current = index >= 0 && index < count ? index : 0;
  switch (key) {
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    case 'ArrowRight':
      return orientation === 'horizontal' ? (current + 1) % count : null;
    case 'ArrowLeft':
      return orientation === 'horizontal' ? (current - 1 + count) % count : null;
    case 'ArrowDown':
      return orientation === 'vertical' ? (current + 1) % count : null;
    case 'ArrowUp':
      return orientation === 'vertical' ? (current - 1 + count) % count : null;
    default:
      return null;
  }
}

/**
 * tablist 요소의 `onKeyDown` 에 그대로 단다.
 *
 * 이동이 있으면 기본 동작(스크롤)을 막고, 선택(자동 활성화)과 포커스를 **같이** 옮긴다.
 * 포커스 대상은 `currentTarget` 안의 `[role="tab"]` 중 `data-tab-id` 가 이동 목적지 id 와
 * 같은 요소다 — `ids` 인덱스가 DOM 의 `[role="tab"]` 인덱스와 같다는 가정을 두지 않는다.
 * (`tabindex` 로 찾지 않는 이유: 선택은 상태 갱신이라 다시 그려지기 전에는 DOM 의
 * `tabIndex` 가 아직 옛 값이다.) 탭 노드는 같은 위치에 남으므로 렌더 후에도 포커스가
 * 유지된다(roving tabindex).
 *
 * 목적지에 해당하는 탭 요소를 찾지 못하면 **포커스만** 건너뛴다 — 선택은 위에서 이미 옮긴
 * 그대로 둔다(선택을 되돌리지 않는다).
 */
export function onTablistKeyDown<T>(
  event: KeyboardEvent<HTMLElement>,
  ids: readonly T[],
  current: T,
  orientation: 'horizontal' | 'vertical',
  select: (id: T) => void,
): void {
  const next = nextTabIndex(event.key, ids.indexOf(current), ids.length, orientation);
  if (next === null) return;
  const id = ids[next];
  if (id === undefined) return;
  event.preventDefault();
  select(id);
  // 각 탭이 스스로 밝힌 `data-tab-id` 로 찾는다(ids 인덱스 == DOM 순서 계약 없음).
  // dataset 비교라 id 를 CSS 선택자에 넣지 않으므로 이스케이프 걱정도 없다.
  const tabId = String(id);
  for (const tab of event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')) {
    if (tab.dataset.tabId === tabId) {
      tab.focus();
      return;
    }
  }
  // 대응하는 탭 요소가 없으면 포커스만 건너뛴다(선택은 위에서 이미 옮겼다).
}
