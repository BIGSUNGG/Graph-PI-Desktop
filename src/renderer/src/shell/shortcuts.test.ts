import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boardZoomCommand, isSearchShortcut, shouldOpenHistorySearch, type ShortcutTarget } from './shortcuts.ts'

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

test('글자 키가 영문이면 key 만 본다: Dvorak 에서 물리 K 자리(key t)의 Ctrl+T 는 거부한다', () => {
  assert.equal(isSearchShortcut(press({ ctrlKey: true, key: 't', code: 'KeyK' })), false)
  assert.equal(isSearchShortcut(press({ metaKey: true, key: 'T', code: 'KeyK' })), false)
  // Dvorak 에서 글자 k 는 물리 KeyV 자리에 있다.
  assert.equal(isSearchShortcut(press({ ctrlKey: true, key: 'k', code: 'KeyV' })), true)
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

type Pressed = Parameters<typeof shouldOpenHistorySearch>[0]

/** 수식키 없이 `Ctrl K` 만 누른 기본 keydown. 필요한 것만 덮어쓴다. */
function ctrlK(overrides: Partial<Pressed> = {}): Pressed {
  return {
    key: 'k',
    code: 'KeyK',
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    isComposing: false,
    keyCode: 75,
    repeat: false,
    ...overrides,
  }
}

function target(overrides: Partial<ShortcutTarget> = {}): ShortcutTarget {
  return { tag: 'body', isContentEditable: false, id: '', inputType: '', ...overrides }
}

test('글을 쓰지 않는 대상에서 Ctrl+K 와 Meta+K 는 연다', () => {
  assert.equal(shouldOpenHistorySearch(ctrlK(), target()), true)
  assert.equal(shouldOpenHistorySearch(ctrlK({ ctrlKey: false, metaKey: true }), target({ tag: 'div' })), true)
})

test('이미 처리된 키(defaultPrevented)는 무시한다', () => {
  assert.equal(shouldOpenHistorySearch(ctrlK({ defaultPrevented: true }), target()), false)
})

test('조합 중(isComposing, keyCode 229)은 무시한다', () => {
  assert.equal(shouldOpenHistorySearch(ctrlK({ isComposing: true }), target()), false)
  assert.equal(shouldOpenHistorySearch(ctrlK({ keyCode: 229 }), target()), false)
})

test('키를 누르고 있어 반복(repeat)되는 이벤트는 무시한다', () => {
  assert.equal(shouldOpenHistorySearch(ctrlK({ repeat: true }), target()), false)
})

test('단축키가 아닌 키는 연다고 판정하지 않는다', () => {
  assert.equal(shouldOpenHistorySearch(ctrlK({ ctrlKey: false }), target()), false)
  assert.equal(shouldOpenHistorySearch(ctrlK({ key: 'j', code: 'KeyJ' }), target()), false)
})

test('글을 쓰는 요소(textarea·contenteditable·텍스트류 input)에서는 무시한다', () => {
  assert.equal(shouldOpenHistorySearch(ctrlK(), target({ tag: 'textarea' })), false)
  assert.equal(shouldOpenHistorySearch(ctrlK(), target({ tag: 'div', isContentEditable: true })), false)
  for (const inputType of ['text', 'search', 'url', 'tel', 'email', 'password', 'number']) {
    assert.equal(shouldOpenHistorySearch(ctrlK(), target({ tag: 'input', inputType })), false, inputType)
  }
})

test('체크박스·버튼 같은 글을 쓰지 않는 input 은 연다', () => {
  for (const inputType of ['checkbox', 'radio', 'button', 'range']) {
    assert.equal(shouldOpenHistorySearch(ctrlK(), target({ tag: 'input', inputType })), true, inputType)
  }
  assert.equal(shouldOpenHistorySearch(ctrlK(), target({ tag: 'button' })), true)
})

test('히스토리 검색 입력(#history-search)은 예외로 받는다', () => {
  assert.equal(shouldOpenHistorySearch(ctrlK(), target({ tag: 'input', inputType: 'search', id: 'history-search' })), true)
  // 같은 입력이라도 조합 중이면 무시한다.
  assert.equal(
    shouldOpenHistorySearch(ctrlK({ isComposing: true }), target({ tag: 'input', inputType: 'search', id: 'history-search' })),
    false,
  )
})

/* ---------- 보드 배율 단축키(UX-04) ---------- */

test('Ctrl/⌘ + =, +, -, _, 0 을 배율 명령으로 받는다', () => {
  for (const ctrl of [true, false]) {
    const mods = { ctrlKey: ctrl, metaKey: !ctrl };
    assert.equal(boardZoomCommand(ctrlK({ ...mods, key: '=', code: 'Equal' }), target()), 'in')
    assert.equal(boardZoomCommand(ctrlK({ ...mods, key: '+', code: 'Equal', shiftKey: true }), target()), 'in')
    assert.equal(boardZoomCommand(ctrlK({ ...mods, key: '-', code: 'Minus' }), target()), 'out')
    assert.equal(boardZoomCommand(ctrlK({ ...mods, key: '_', code: 'Minus', shiftKey: true }), target()), 'out')
    assert.equal(boardZoomCommand(ctrlK({ ...mods, key: '0', code: 'Digit0' }), target()), 'reset')
  }
})

test('넘패드 +, -, 0 도 받는다', () => {
  assert.equal(boardZoomCommand(ctrlK({ key: '+', code: 'NumpadAdd' }), target()), 'in')
  assert.equal(boardZoomCommand(ctrlK({ key: '-', code: 'NumpadSubtract' }), target()), 'out')
  assert.equal(boardZoomCommand(ctrlK({ key: '0', code: 'Numpad0' }), target()), 'reset')
})

test('수식키가 없거나 Alt 가 섞이면 배율 명령이 아니다', () => {
  assert.equal(boardZoomCommand(ctrlK({ ctrlKey: false, metaKey: false, key: '=', code: 'Equal' }), target()), null)
  assert.equal(boardZoomCommand(ctrlK({ altKey: true, key: '=', code: 'Equal' }), target()), null)
  assert.equal(boardZoomCommand(ctrlK({ key: 'j', code: 'KeyJ' }), target()), null)
})

test('이미 처리된 키, 조합 중, 글을 쓰는 요소에서는 무시한다', () => {
  assert.equal(boardZoomCommand(ctrlK({ defaultPrevented: true, key: '=', code: 'Equal' }), target()), null)
  assert.equal(boardZoomCommand(ctrlK({ isComposing: true, key: '=', code: 'Equal' }), target()), null)
  assert.equal(boardZoomCommand(ctrlK({ keyCode: 229, key: '=', code: 'Equal' }), target()), null)
  assert.equal(boardZoomCommand(ctrlK({ key: '=', code: 'Equal' }), target({ tag: 'textarea' })), null)
  assert.equal(boardZoomCommand(ctrlK({ key: '=', code: 'Equal' }), target({ tag: 'input', inputType: 'text' })), null)
  assert.equal(boardZoomCommand(ctrlK({ key: '=', code: 'Equal' }), target({ tag: 'input', inputType: 'checkbox' })), 'in')
})
