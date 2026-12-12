/**
 * 타이틀바 크롬 상수(window-chrome.ts) 검증. `node --test` 로 그대로 실행된다.
 * 오버레이 색·높이는 BrowserWindow 옵션에 hex/px 로 하드코딩될 수밖에 없어서,
 * Astryx 다크 테마 토큰과 layout.stylex.ts 의 타이틀바 높이에서 온 값과 갈라지는 드리프트를 여기서 잡는다.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { TITLEBAR, overlayHeight } from './window-chrome.ts';

const theme = readFileSync(
  new URL('../../node_modules/@astryxdesign/theme-neutral/dist/theme.css', import.meta.url),
  'utf8',
);
const layout = readFileSync(new URL('../renderer/src/styles/layout.stylex.ts', import.meta.url), 'utf8');

/** Astryx 테마의 `light-dark(<light>, <dark>)` 에서 다크 값(앱은 다크 고정)을 돌려준다. */
function darkColor(name: string): string {
  const match = new RegExp(`--${name}:\\s*light-dark\\([^,]+,\\s*([^)]+)\\)`).exec(theme);
  const raw = match?.[1];
  assert.ok(raw, `theme.css 에서 --${name} 다크 값을 찾지 못했다`);
  return raw.trim().toLowerCase();
}

test('오버레이 색은 Astryx 다크 테마의 surface·text 토큰과 같다', () => {
  assert.equal(TITLEBAR.color, darkColor('color-background-surface'));
  assert.equal(TITLEBAR.symbolColor, darkColor('color-text-primary'));
});

test('오버레이 높이는 layout 의 타이틀바 높이와 같다', () => {
  const match = /titlebarHeight:\s*'(\d+)px'/.exec(layout);
  assert.ok(match, 'layout.stylex.ts 에서 titlebarHeight 를 찾지 못했다');
  assert.equal(`${TITLEBAR.height}px`, `${match[1]}px`);
});

test('오버레이 높이는 타이틀바 높이에 확대율을 곱해 반올림한다', () => {
  assert.equal(overlayHeight(1), TITLEBAR.height);
  assert.equal(overlayHeight(0.8), 29);
  assert.equal(overlayHeight(1.25), 45);
  assert.equal(overlayHeight(0.5), 18);
});

test('확대율이 0.25~5 밖이거나 유한수가 아니면 null 을 준다', () => {
  for (const factor of [0, 0.24, 5.01, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(overlayHeight(factor), null, `factor=${String(factor)}`);
  }
  assert.equal(overlayHeight(0.25), 9);
  assert.equal(overlayHeight(5), 180);
});
