/**
 * 타이틀바 크롬 상수(window-chrome.ts) 검증. `node --test` 로 그대로 실행된다.
 * 오버레이 색·높이는 BrowserWindow 옵션에 hex/px 로 하드코딩될 수밖에 없어서, 목업·앱 CSS
 * 토큰(src/renderer/src/styles/mock.css)과 갈라지는 드리프트를 여기서 잡는다(리뷰 MINOR 3).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { TITLEBAR, overlayHeight } from './window-chrome.ts';

const css = readFileSync(new URL('../renderer/src/styles/mock.css', import.meta.url), 'utf8');

/** mock.css `:root` 의 커스텀 프로퍼티 값을 돌려준다. */
function token(name: string): string {
  const match = new RegExp(`--${name}:\\s*([^;}]+)`).exec(css);
  const raw = match?.[1];
  assert.ok(raw, `mock.css 에서 --${name} 토큰을 찾지 못했다`);
  return raw.trim();
}

test('오버레이 색은 .titlebar 의 --card·--text 토큰과 같다', () => {
  assert.equal(TITLEBAR.color, token('card'));
  assert.equal(TITLEBAR.symbolColor, token('text'));
});

test('오버레이 높이는 .titlebar 의 --tb 토큰과 같다', () => {
  assert.equal(`${TITLEBAR.height}px`, token('tb'));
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
