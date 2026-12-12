/**
 * 다이얼로그 닫힘 포커스 복귀(UX-06 · WAI-ARIA APG Dialog(Modal)).
 *
 * 다이얼로그를 연 요소(opener)는 닫히는 시점에 이미 DOM 에서 사라져 있을 수 있다
 * (예: 삭제 확인을 마친 뒤 사라진 사이드바 `.wt-item` 행). 그때 포커스를 body 에 두면
 * 키보드 사용자가 문서 처음부터 다시 찾아야 한다. 그래서 **열 때** opener 의 조상 사슬을
 * 기록해 두고, 닫힐 때 아직 연결된 가장 가까운 조상 안의 첫 포커스 가능 요소로 보낸다.
 *
 * 고르는 로직만 순수 함수로 떼어 두었다. 이 저장소에는 jsdom 이 없고 새 의존성을 넣지 않으므로
 * 테스트는 필요한 표면(isConnected·parentElement·matches·querySelectorAll·focus)만 흉내 낸
 * 가짜 객체를 쓴다 — `focus.test.ts`.
 *
 * 닫힌 **뒤에** 대상이 사라지는 경우(삭제 성공 → 목록 갱신이 늦게 행을 지운다)까지 잇기 위해,
 * 다시 고르는 판단과 관찰 수명은 `returnFocusWatch.ts` 가 맡는다(`pickReclaimFocus`).
 */

/**
 * Tab 순서에 드는 요소만 고른다(disabled·aria-disabled·tabindex=-1 제외).
 * `DialogHost` 의 Tab 순환도 같은 목록을 쓴다(한 곳에서 정의해야 두 규칙이 갈라지지 않는다).
 */
export const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]):not([aria-disabled="true"]), input:not([disabled]):not([aria-disabled="true"]):not([type="hidden"]), select:not([disabled]):not([aria-disabled="true"]), textarea:not([disabled]):not([aria-disabled="true"]), [tabindex]:not([tabindex="-1"])';

/**
 * 포커스 복귀 판단에 필요한 요소 표면만 담는다.
 * 실제 DOM(`Element`)이 이 계약을 만족하므로 호출부는 캐스팅 없이 그대로 넘긴다.
 */
export interface FocusNode {
  readonly isConnected: boolean;
  readonly parentElement: FocusNode | null;
  matches(selector: string): boolean;
  querySelectorAll(selector: string): ArrayLike<FocusNode>;
  focus(): void;
  /** 실제 DOM 요소만 갖는다. 가짜 테스트 객체에는 없을 수 있고, 없으면 '그려진 것'으로 본다. */
  getClientRects?(): ArrayLike<unknown>;
  /**
   * 최신 Chromium 의 가시성 판정. `visibility:hidden` 은 레이아웃 상자를 남기므로(getClientRects 가 비지 않다)
   * 상자 유무만으로는 걸러지지 않는다 — 이 메서드가 있으면 그쪽을 먼저 쓴다.
   * 실제 DOM 요소만 갖고, 가짜 테스트 객체에는 없을 수 있다.
   */
  checkVisibility?(options?: { visibilityProperty?: boolean }): boolean;
}

/**
 * 실제로 그려진 요소만 포커스 대상으로 친다(숨은 요소·닫힌 pop 걸러내기).
 * `Element.checkVisibility({ visibilityProperty: true })` 가 있으면 display 와 visibility 를 함께 보고,
 * 없으면 예전처럼 레이아웃 상자 유무(getClientRects)로 판정한다.
 */
export function isRendered(node: FocusNode): boolean {
  if (node.checkVisibility !== undefined) return node.checkVisibility({ visibilityProperty: true });
  return node.getClientRects === undefined || node.getClientRects().length > 0;
}

/** 포커스 가능한 요소인가: 아직 연결됐고 · Tab 순서에 들고 · 화면에 그려졌다. */
function isFocusable(node: FocusNode, rendered: (node: FocusNode) => boolean): boolean {
  return node.isConnected && node.matches(FOCUSABLE_SELECTOR) && rendered(node);
}

/** 한 조상 안의 첫 포커스 가능 요소(문서 순서). 없으면 undefined. */
function firstFocusableIn(
  ancestor: FocusNode,
  rendered: (node: FocusNode) => boolean,
): FocusNode | undefined {
  return Array.from(ancestor.querySelectorAll(FOCUSABLE_SELECTOR)).find((node) =>
    isFocusable(node, rendered),
  );
}

/**
 * 열 때 기록하는 조상 사슬(가까운 쪽 먼저: opener, 그 부모, …).
 * 연결되지 않았거나 없는 요소면 빈 사슬 — 닫힐 때 아무것도 하지 않는다는 뜻이다.
 */
export function openerChain(opener: FocusNode | null): FocusNode[] {
  if (opener === null || !opener.isConnected) return [];
  const chain: FocusNode[] = [];
  let node: FocusNode | null = opener;
  while (node !== null) {
    chain.push(node);
    node = node.parentElement;
  }
  return chain;
}

/**
 * 닫힐 때 포커스를 되돌릴 대상. null 이면 호출부는 아무것도 하지 않는다.
 *   1) opener 가 아직 연결돼 있고 포커스 가능하면 opener 그대로.
 *   2) 아니면 사슬에서 아직 연결된 **가장 가까운 조상** 안의 첫 포커스 가능 요소.
 *      그 조상에 포커스 가능 요소가 없으면 더 바깥으로 넘어가지 않고 포기한다(임의 대상 없음).
 */
export function pickReturnFocus(
  chain: readonly FocusNode[],
  rendered: (node: FocusNode) => boolean = isRendered,
): FocusNode | null {
  const opener = chain[0];
  if (opener !== undefined && isFocusable(opener, rendered)) return opener;
  const ancestor = chain.slice(1).find((node) => node.isConnected);
  if (ancestor === undefined) return null;
  return firstFocusableIn(ancestor, rendered) ?? null;
}

/**
 * 닫힌 **뒤에** 복귀 대상이 사라졌을 때(예: 삭제 성공 → 목록 갱신이 한 박자 늦게 행을 지운다) 다시 고른다.
 *   - 대상이 아직 연결돼 있으면 null: 아무것도 하지 않는다.
 *   - 포커스가 이미 다른 곳으로 옮겨갔으면(`focusLost` 가 false) null: 사용자가 옮긴 포커스를 뺏지 않는다.
 *   - 포커스가 body 로 떨어졌으면 기록해 둔 사슬을 **가까운 조상부터 바깥으로** 넓혀 가며 첫 포커스
 *     가능 요소를 찾는다. 닫힘 시점의 `pickReturnFocus` 와 달리 여기서는 넓힌다 — 이미 고른 대상이
 *     사라진 뒤라, 사용자가 보던 영역(사이드바)으로 되돌리는 편이 body 로 떨어지는 것보다 낫다.
 */
export function pickReclaimFocus(
  chain: readonly FocusNode[],
  target: FocusNode | null,
  focusLost: boolean,
  rendered: (node: FocusNode) => boolean = isRendered,
): FocusNode | null {
  if (target === null || target.isConnected) return null;
  if (!focusLost) return null;
  for (const ancestor of chain.slice(1)) {
    if (!ancestor.isConnected) continue;
    const found = firstFocusableIn(ancestor, rendered);
    if (found !== undefined) return found;
  }
  return null;
}
