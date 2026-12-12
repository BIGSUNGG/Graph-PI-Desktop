/**
 * 타이틀바 크롬 상수 — 메인(BrowserWindow 의 titleBarOverlay)과 preload(확대율 보고)가 함께 쓴다.
 * electron 을 import 하지 않는다: 창 없이 `node --test` 로 검증하고, 어느 번들에도 안전하게 들어간다.
 */

/** preload → 메인: 페이지 확대율이 바뀌었다. 렌더러 `window.api` 에는 노출하지 않는다. */
export const OVERLAY_ZOOM_CHANNEL = 'win:titlebar-overlay-zoom';

/**
 * `.titlebar` 띠와 맞춘 OS 창 버튼 오버레이 값. BrowserWindow 옵션은 CSS 변수를 읽지 못해
 * hex/px 로 고정되므로, Astryx 다크 테마의 surface/text 토큰과 layout.stylex.ts 의 타이틀바 높이와 같아야 한다.
 * 갈라지면 `window-chrome.test.ts` 가 실패한다.
 */
export const TITLEBAR = { color: '#262626', symbolColor: '#ffffff', height: 36 } as const;

/**
 * 오버레이 높이(DIP) = 타이틀바 높이(CSS px) × 확대율. `.titlebar` 는 확대되지만 오버레이는 DIP 고정이라
 * 곱하지 않으면 확대 100% 가 아닐 때 띠가 어긋난다.
 * 0.25~5 밖이거나 유한수가 아니면 null — 호출부는 그대로 무시한다.
 */
export function overlayHeight(zoomFactor: number): number | null {
  if (!Number.isFinite(zoomFactor)) return null;
  if (zoomFactor < 0.25 || zoomFactor > 5) return null;
  return Math.round(TITLEBAR.height * zoomFactor);
}
