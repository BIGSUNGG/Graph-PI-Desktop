import assert from 'node:assert/strict';
import test from 'node:test';
import { slugify } from './slug.ts';

// SPEC-graph-pi-ade §6 의 예와 mock/_check.js 의 기준 사례. 기준 구현은 mock/mock-data.js 의 M.slug.
const CASES: ReadonlyArray<readonly [string, string]> = [
  ['고객 온보딩', 'gogaek-onboding'],
  ['구독 결제', 'gudok-gyeolje'],
  ['API 성능 루프', 'api-seongneung-rupeu'],
  ['릴리스 안정화', 'rilliseu-anjeonghwa'],
  ['결제 화면', 'gyeolje-hwamyeon'],
  ['보안 점검', 'boan-jeomgeom'],
  ['v2 스프린트', 'v2-seupeurinteu'],
  ['A  B!', 'a-b'],
];

for (const [name, want] of CASES) {
  test(`슬러그: ${name} → ${want}`, () => {
    assert.equal(slugify(name), want);
  });
}

test('슬러그가 비는 이름은 빈 문자열이다(만들 수 없는 이름)', () => {
  assert.equal(slugify('!!!'), '');
  assert.equal(slugify('🎉'), '');
  assert.equal(slugify(''), '');
});

test('받침 ㄹ 뒤의 ㄹ은 l, 받침 ㅇ은 항상 ng, 모음이 이어지면 받침을 이어 읽는다', () => {
  assert.equal(slugify('달라'), 'dalla');
  assert.equal(slugify('강'), 'gang');
  assert.equal(slugify('한국어'), 'hangugeo');
});

test('연속 구분자는 -하나로 줄고 앞뒤 -는 없앤다', () => {
  assert.equal(slugify('  --a__b--  '), 'a-b');
});

test('같은 이름은 대소문자와 관계없이 같은 슬러그다', () => {
  assert.equal(slugify('Login'), slugify('login'));
});
