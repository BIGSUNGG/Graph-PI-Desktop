import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextRefIndex, refMenuKeyAction } from './refMenuKeys.ts'

/**
 * `@` 참조 메뉴 키보드 판정 회귀 테스트(AI-05).
 *
 * 확정 설계(WAI-ARIA APG Combobox): 메뉴가 열려 있고 옮길 항목이 1개 이상일 때만 키를 가로챈다.
 * ↓/↑ 순환, Enter·Tab 선택, Escape 닫기, 조합 중에는 아무 키도 가로채지 않는다.
 * '워크트리 생성' 행은 기본 활성 후보가 아니고 Tab 으로 실행하지 않는다(Enter 만).
 * DOM 배선은 `e2e/refs.spec.ts` 가 확인한다 — 여기서는 순수 판정만 고정한다.
 */

test('ArrowDown 은 다음, ArrowUp 은 이전으로 가고 양 끝에서 순환한다', () => {
  assert.equal(nextRefIndex('ArrowDown', 0, 3), 1)
  assert.equal(nextRefIndex('ArrowDown', 1, 3), 2)
  assert.equal(nextRefIndex('ArrowDown', 2, 3), 0)
  assert.equal(nextRefIndex('ArrowUp', 2, 3), 1)
  assert.equal(nextRefIndex('ArrowUp', 1, 3), 0)
  assert.equal(nextRefIndex('ArrowUp', 0, 3), 2)
})

test('후보가 0개면 이동하지 않고, 화살표가 아니면 null 이다', () => {
  assert.equal(nextRefIndex('ArrowDown', 0, 0), null)
  assert.equal(nextRefIndex('ArrowUp', 0, 0), null)
  assert.equal(nextRefIndex('Enter', 0, 3), null)
  assert.equal(nextRefIndex('Tab', 0, 3), null)
  assert.equal(nextRefIndex('a', 0, 3), null)
})

test('활성 항목이 없거나(-1) 범위 밖이면 ↓ 는 첫 항목, ↑ 는 끝 항목으로 간다', () => {
  assert.equal(nextRefIndex('ArrowDown', -1, 3), 0)
  assert.equal(nextRefIndex('ArrowUp', -1, 3), 2)
  assert.equal(nextRefIndex('ArrowDown', 7, 3), 0)
  assert.equal(nextRefIndex('ArrowUp', 7, 3), 2)
})

const base = {
  key: 'Enter',
  shiftKey: false,
  composing: false,
  open: true,
  activeIndex: 0,
  activeIsCreate: false,
  count: 3,
} as const

test('메뉴가 열려 있고 후보가 있으면 ↓/↑ 는 move, Enter/Tab 은 select 다', () => {
  assert.deepEqual(refMenuKeyAction({ ...base, key: 'ArrowDown', activeIndex: 1 }), {
    type: 'move',
    index: 2,
  })
  assert.deepEqual(refMenuKeyAction({ ...base, key: 'ArrowUp', activeIndex: 0 }), {
    type: 'move',
    index: 2,
  })
  assert.deepEqual(refMenuKeyAction({ ...base, key: 'Enter', activeIndex: 2 }), {
    type: 'select',
    index: 2,
  })
  assert.deepEqual(refMenuKeyAction({ ...base, key: 'Tab', activeIndex: 1 }), {
    type: 'select',
    index: 1,
  })
})

test('Shift+Enter 는 줄바꿈이라 선택하지 않는다', () => {
  assert.deepEqual(refMenuKeyAction({ ...base, key: 'Enter', shiftKey: true }), { type: 'none' })
})

test('메뉴가 닫혀 있으면 Enter·Tab·화살표를 가로채지 않는다', () => {
  for (const key of ['Enter', 'Tab', 'ArrowDown', 'ArrowUp', 'Escape']) {
    assert.deepEqual(refMenuKeyAction({ ...base, key, open: false }), { type: 'none' })
  }
})

test('후보가 0개(안내 행만)면 Enter·Tab 을 가로채지 않는다', () => {
  for (const key of ['Enter', 'Tab', 'ArrowDown', 'ArrowUp']) {
    assert.deepEqual(refMenuKeyAction({ ...base, key, activeIndex: -1, count: 0 }), {
      type: 'none',
    })
  }
  // Escape 는 메뉴만 닫는다 — 후보가 없어도 열려 있으면 닫는다.
  assert.deepEqual(refMenuKeyAction({ ...base, key: 'Escape', activeIndex: -1, count: 0 }), {
    type: 'close',
  })
})

test('Escape 는 열려 있을 때만 close 다', () => {
  assert.deepEqual(refMenuKeyAction({ ...base, key: 'Escape' }), { type: 'close' })
  assert.deepEqual(refMenuKeyAction({ ...base, key: 'Escape', open: false }), { type: 'none' })
})

test('한글 조합 중에는 어떤 키도 가로채지 않는다(Escape 포함)', () => {
  for (const key of ['Enter', 'Tab', 'ArrowDown', 'ArrowUp', 'Escape']) {
    assert.deepEqual(refMenuKeyAction({ ...base, key, composing: true }), { type: 'none' })
  }
})

test('조합 중에는 만들기 행 Enter·Escape 닫기도 일어나지 않는다(생산 경로가 넘기는 값)', () => {
  // Composer 는 `isComposing || keyCode 229` 를 `composing` 으로 넘긴다 — 이 값이면 어떤 분기도 타지 않는다.
  const onCreate = { ...base, activeIndex: 2, activeIsCreate: true } as const
  assert.deepEqual(refMenuKeyAction({ ...onCreate, key: 'Enter', composing: true }), { type: 'none' })
  assert.deepEqual(refMenuKeyAction({ ...onCreate, key: 'Escape', composing: true }), { type: 'none' })
  // 대조: 같은 입력이라도 조합 중이 아니면 만들기 Enter 는 select, Escape 는 close 다.
  assert.deepEqual(refMenuKeyAction({ ...onCreate, key: 'Enter', composing: false }), {
    type: 'select',
    index: 2,
  })
  assert.deepEqual(refMenuKeyAction({ ...onCreate, key: 'Escape', composing: false }), {
    type: 'close',
  })
})

test('Enter·Tab 이 아닌 키는 select 하지 않는다', () => {
  for (const key of ['a', ' ', 'Home', 'End', 'PageDown']) {
    assert.deepEqual(refMenuKeyAction({ ...base, key }), { type: 'none' })
  }
})

test('활성 항목이 없으면(만들기 행만 있는 목록) Enter·Tab 을 가로채지 않는다', () => {
  const createOnly = { ...base, activeIndex: -1, activeIsCreate: true, count: 1 } as const
  // Enter 는 기존 전송 경로(해석 못 한 참조 안내)로 가고, Tab 은 기본 포커스 이동이다.
  assert.deepEqual(refMenuKeyAction({ ...createOnly, key: 'Enter' }), { type: 'none' })
  assert.deepEqual(refMenuKeyAction({ ...createOnly, key: 'Tab' }), { type: 'none' })
  // ↑/↓ 로는 만들기 행에 직접 갈 수 있다.
  assert.deepEqual(refMenuKeyAction({ ...createOnly, key: 'ArrowDown' }), {
    type: 'move',
    index: 0,
  })
  assert.deepEqual(refMenuKeyAction({ ...createOnly, key: 'ArrowUp' }), {
    type: 'move',
    index: 0,
  })
})

test("활성 항목이 '만들기' 행이면 Enter 만 실행하고 Tab 은 가로채지 않는다", () => {
  const onCreate = { ...base, activeIndex: 2, activeIsCreate: true } as const
  assert.deepEqual(refMenuKeyAction({ ...onCreate, key: 'Enter' }), { type: 'select', index: 2 })
  assert.deepEqual(refMenuKeyAction({ ...onCreate, key: 'Tab' }), { type: 'none' })
  // Shift+Tab 도 Tab 과 같다 — 뒤로 가는 포커스 이동을 가로채지 않는다.
  assert.deepEqual(refMenuKeyAction({ ...onCreate, key: 'Tab', shiftKey: true }), { type: 'none' })
  // 활성 항목이 실제 후보면 Tab 이 그 후보를 고른다(만들기 행은 목록 끝에만 있다).
  assert.deepEqual(
    refMenuKeyAction({ ...onCreate, key: 'Tab', activeIndex: 0, activeIsCreate: false }),
    { type: 'select', index: 0 },
  )
})
