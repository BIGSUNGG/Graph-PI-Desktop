import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boardZoomCommand, type ShortcutTarget } from './shortcuts.ts'

/**
 * 단축키 판정 회귀 테스트(UX-04). 창 keydown 연결은 e2e 담당.
 */

type Pressed = Parameters<typeof boardZoomCommand>[0]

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
