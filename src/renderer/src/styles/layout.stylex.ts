import * as stylex from '@stylexjs/stylex';

/**
 * Astryx 토큰에 없는 고정 치수. 값은 여기에만 두고 컴포넌트는 이 상수를 쓴다.
 * `window-chrome.test.ts` 가 `titlebarHeight` 를 읽어 OS 오버레이 높이와 비교한다.
 */
export const layout = stylex.defineConsts({
  titlebarHeight: '36px',
  sidebarWidth: '280px',
  floatingInset: '10px',
  markSize: '14px',
  /** 사이드바 머리 오른쪽의 ⋯ 편집 버튼 자리. */
  sidebarEditInset: '36px',
  sidebarRowHeight: '28px',
  sidebarSessionRowHeight: '24px',
  monoFont: "'SF Mono', SFMono-Regular, ui-monospace, 'Cascadia Code', Menlo, Consolas, monospace",
});
