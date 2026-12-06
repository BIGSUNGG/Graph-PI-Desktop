import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isSearchShortcut } from './shortcuts.ts'

/**
 * 히스토리 검색 단축키 판정 회귀 테스트(UX-07).
 * `shortcuts.ts` 는 import 가 없어 `node --test`(타입 스트리핑)로 직접 로드된다. 창 keydown 연결은 `e2e/search-shortcut.spec.ts` 담당.
 */

type Keys = Parameters<typeof isSearchShortcut>[0]

/** 수식키가 없는 `k` 를 기본으로 두고 필요한 것만 덮어쓴다. */
function press(overrides: Partial<Keys>): Keys {
  return { key: 'k', code: 'KeyK', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...overrides }
}

test('Ctrl+k 와 Meta+k(macOS ⌘K)를 받는다', () => {
  assert.equal(isSearchShortcut(press({ ctrlKey: true })), true)
  assert.equal(isSearchShortcut(press({ metaKey: true })), true)
})

test('Caps Lock 으로 대문자 K 가 와도 받는다', () => {
  assert.equal(isSearchShortcut(press({ ctrlKey: true, key: 'K' })), true)
})

test('한글 입력 상태(key 가 ㅏ, code 는 KeyK)에서도 받는다', () => {
  assert.equal(isSearchShortcut(press({ ctrlKey: true, key: 'ㅏ' })), true)
  assert.equal(isSearchShortcut(press({ metaKey: true, key: 'ㅏ' })), true)
})

test('Ctrl+Shift+K 는 거부한다', () => {
  assert.equal(isSearchShortcut(press({ ctrlKey: true, shiftKey: true, key: 'K' })), false)
})

test('Alt 가 같이 눌리면 거부한다', () => {
  assert.equal(isSearchShortcut(press({ ctrlKey: true, altKey: true })), false)
  assert.equal(isSearchShortcut(press({ metaKey: true, altKey: true })), false)
})

test('수식키 없이 k 만 누르면 거부한다', () => {
  assert.equal(isSearchShortcut(press({})), false)
  assert.equal(isSearchShortcut(press({ key: 'ㅏ' })), false)
})

test('Ctrl+다른 키는 거부한다', () => {
  assert.equal(isSearchShortcut(press({ ctrlKey: true, key: 'j', code: 'KeyJ' })), false)
  assert.equal(isSearchShortcut(press({ ctrlKey: true, key: 'Enter', code: 'Enter' })), false)
  // 한글 `ㅓ` 는 물리 키 J 다.
  assert.equal(isSearchShortcut(press({ ctrlKey: true, key: 'ㅓ', code: 'KeyJ' })), false)
})
