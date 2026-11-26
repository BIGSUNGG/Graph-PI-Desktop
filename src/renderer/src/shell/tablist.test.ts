import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextTabIndex } from './tablist.ts'

/**
 * tablist 키보드 이동 회귀 테스트(UX-05).
 *
 * `tablist.ts` 는 type-only import 만 쓰므로 `node --test`(타입 스트리핑)로 직접 로드된다.
 * 여기서는 순수 함수 `nextTabIndex` 의 계약만 고정한다 — DOM·React 는 `e2e/keyboard-tabs.spec.ts` 담당.
 */

test('horizontal: ArrowRight 다음 · ArrowLeft 이전, 끝에서 순환한다', () => {
  assert.equal(nextTabIndex('ArrowRight', 0, 4, 'horizontal'), 1)
  assert.equal(nextTabIndex('ArrowRight', 2, 4, 'horizontal'), 3)
  assert.equal(nextTabIndex('ArrowRight', 3, 4, 'horizontal'), 0)
  assert.equal(nextTabIndex('ArrowLeft', 3, 4, 'horizontal'), 2)
  assert.equal(nextTabIndex('ArrowLeft', 1, 4, 'horizontal'), 0)
  assert.equal(nextTabIndex('ArrowLeft', 0, 4, 'horizontal'), 3)
})

test('vertical: ArrowDown 다음 · ArrowUp 이전, 끝에서 순환한다', () => {
  assert.equal(nextTabIndex('ArrowDown', 0, 4, 'vertical'), 1)
  assert.equal(nextTabIndex('ArrowDown', 3, 4, 'vertical'), 0)
  assert.equal(nextTabIndex('ArrowUp', 0, 4, 'vertical'), 3)
  assert.equal(nextTabIndex('ArrowUp', 2, 4, 'vertical'), 1)
})

test('Home 은 첫 탭, End 는 마지막 탭이다(방향 무관)', () => {
  assert.equal(nextTabIndex('Home', 2, 4, 'horizontal'), 0)
  assert.equal(nextTabIndex('End', 0, 4, 'horizontal'), 3)
  assert.equal(nextTabIndex('Home', 2, 4, 'vertical'), 0)
  assert.equal(nextTabIndex('End', 1, 4, 'vertical'), 3)
})

test('방향이 다른 화살표는 이동하지 않는다(null)', () => {
  assert.equal(nextTabIndex('ArrowDown', 0, 4, 'horizontal'), null)
  assert.equal(nextTabIndex('ArrowUp', 2, 4, 'horizontal'), null)
  assert.equal(nextTabIndex('ArrowRight', 0, 4, 'vertical'), null)
  assert.equal(nextTabIndex('ArrowLeft', 2, 4, 'vertical'), null)
})

test('무관한 키는 이동하지 않는다(null)', () => {
  for (const key of ['Tab', 'Enter', ' ', 'Escape', 'a', 'PageDown', '']) {
    assert.equal(nextTabIndex(key, 1, 4, 'horizontal'), null, `${key} 는 이동하지 않아야 한다`)
    assert.equal(nextTabIndex(key, 1, 4, 'vertical'), null, `${key} 는 이동하지 않아야 한다`)
  }
})

test('탭이 없으면(count 0) 이동하지 않는다', () => {
  assert.equal(nextTabIndex('ArrowRight', 0, 0, 'horizontal'), null)
  assert.equal(nextTabIndex('Home', 0, 0, 'vertical'), null)
  assert.equal(nextTabIndex('End', 0, 0, 'vertical'), null)
})

// 인덱스 클램프 분기: `index` 가 음수(-1: ids 에 없는 current) 또는 count 이상일 때.
// 기대값은 코드·주석이 문서화한 대로 "첫 탭(index 0) 기준" 계산이다.
test('현재 인덱스가 -1 이면 첫 탭 기준으로 계산한다', () => {
  assert.equal(nextTabIndex('ArrowRight', -1, 4, 'horizontal'), 1)
  assert.equal(nextTabIndex('ArrowLeft', -1, 4, 'horizontal'), 3)
  assert.equal(nextTabIndex('ArrowDown', -1, 4, 'vertical'), 1)
  assert.equal(nextTabIndex('ArrowUp', -1, 4, 'vertical'), 3)
  assert.equal(nextTabIndex('Home', -1, 4, 'horizontal'), 0)
  assert.equal(nextTabIndex('End', -1, 4, 'horizontal'), 3)
})

test('현재 인덱스가 count 이상이면 첫 탭 기준으로 계산한다', () => {
  assert.equal(nextTabIndex('ArrowRight', 4, 4, 'horizontal'), 1)
  assert.equal(nextTabIndex('ArrowLeft', 4, 4, 'horizontal'), 3)
  assert.equal(nextTabIndex('ArrowDown', 7, 4, 'vertical'), 1)
  assert.equal(nextTabIndex('ArrowUp', 7, 4, 'vertical'), 3)
  assert.equal(nextTabIndex('End', 9, 4, 'vertical'), 3)
})

test('두 탭에서 화살표는 서로를 오간다', () => {
  assert.equal(nextTabIndex('ArrowRight', 0, 2, 'horizontal'), 1)
  assert.equal(nextTabIndex('ArrowRight', 1, 2, 'horizontal'), 0)
  assert.equal(nextTabIndex('ArrowLeft', 0, 2, 'horizontal'), 1)
})
