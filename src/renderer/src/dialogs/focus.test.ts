import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FOCUSABLE_SELECTOR, isRendered, openerChain, pickReclaimFocus, pickReturnFocus } from './focus.ts'
import type { FocusNode } from './focus.ts'

/**
 * 다이얼로그 닫힘 포커스 복귀(UX-06) 회귀 테스트.
 *
 * `focus.ts` 는 type-only import 만 쓰므로 `node --test`(타입 스트리핑)로 직접 로드된다.
 * jsdom 이 없고 새 의존성도 넣지 않으므로, 판단에 필요한 표면(isConnected·parentElement·
 * matches·querySelectorAll·focus·getClientRects)만 흉내 낸 가짜 요소를 쓴다.
 * 실제 DOM·Electron 동작은 `e2e/dialog-focus.spec.ts` 담당이다.
 */

/**
 * 가짜 요소. `tabbable` 은 FOCUSABLE_SELECTOR 에 걸리는지(= Tab 순서에 드는지),
 * `rects` 는 getClientRects().length(0 이면 숨은 요소), `attached` 는 DOM 연결 여부다.
 */
class FakeEl implements FocusNode {
  readonly children: FakeEl[] = []
  parentElement: FakeEl | null = null
  tabbable: boolean
  rects: number
  attached: boolean
  focused = false

  constructor(options: { tabbable?: boolean; rects?: number; attached?: boolean } = {}) {
    this.tabbable = options.tabbable ?? false
    this.rects = options.rects ?? 1
    this.attached = options.attached ?? true
  }

  get isConnected(): boolean {
    return this.attached
  }

  matches(selector: string): boolean {
    // 계약: 이 모듈은 공유 선택자 하나만 쓴다(DialogHost.Tab 순환과 같은 목록).
    assert.equal(selector, FOCUSABLE_SELECTOR)
    return this.tabbable
  }

  /** 실제 DOM 처럼 '걸리는 자손만' 문서 순서로 돌려준다. */
  querySelectorAll(selector: string): FocusNode[] {
    assert.equal(selector, FOCUSABLE_SELECTOR)
    const found: FocusNode[] = []
    const walk = (node: FakeEl): void => {
      for (const child of node.children) {
        if (child.tabbable) found.push(child)
        walk(child)
      }
    }
    walk(this)
    return found
  }

  getClientRects(): ArrayLike<unknown> {
    return { length: this.rects }
  }

  focus(): void {
    this.focused = true
  }
}

/** 부모-자식으로 잇는다(인자 순서 = 문서 순서). */
function attach(parent: FakeEl, ...kids: FakeEl[]): void {
  for (const kid of kids) {
    kid.parentElement = parent
    parent.children.push(kid)
  }
}

/** DOM 에서 떼어낸다(자손까지 함께 연결이 끊긴다 — 실제 DOM 과 같다). */
function detach(node: FakeEl): void {
  node.attached = false
  for (const child of node.children) detach(child)
}

/**
 * 실제 실패 상황의 골격: 사이드바 목록 > 워크트리 행(삭제 버튼 = opener, 이름 버튼) + 다음 행.
 * 삭제 확인이 끝나면 첫 행 전체가 DOM 에서 사라진다.
 */
function sidebar(): { list: FakeEl; row: FakeEl; del: FakeEl; name: FakeEl; next: FakeEl } {
  const list = new FakeEl()
  const row = new FakeEl()
  const del = new FakeEl({ tabbable: true })
  const name = new FakeEl({ tabbable: true })
  const next = new FakeEl({ tabbable: true })
  attach(list, row, next)
  attach(row, del, name)
  return { list, row, del, name, next }
}

/**
 * Astryx `isDisabled`/`isLoading` 은 네이티브 disabled 대신 aria-disabled 를 쓴다.
 * Tab 순환·포커스 복귀 목록에서 그런 요소를 건너뛰려면 선택자가 두 표시를 모두 걸러야 한다
 * (실제 DOM 판정은 `e2e/dialog-focus.spec.ts` 가 본다).
 */
test('FOCUSABLE_SELECTOR 는 aria-disabled 요소를 Tab 순서에서 뺀다', () => {
  const clause = FOCUSABLE_SELECTOR.split(', ')
  for (const tag of ['button', 'input', 'select', 'textarea']) {
    const rules = clause.filter((rule) => rule.startsWith(`${tag}:`))
    assert.equal(rules.length, 1, `${tag} 규칙은 하나여야 한다`)
    const rule = rules[0]
    assert.ok(rule !== undefined && rule.includes(':not([aria-disabled="true"])'), `${tag} 규칙이 aria-disabled 를 걸러야 한다`)
    assert.ok(rule !== undefined && rule.includes(':not([disabled])'), `${tag} 규칙이 disabled 를 걸러야 한다`)
  }
})

test('opener 가 아직 연결돼 있으면 opener 로 복귀한다', () => {
  const { del } = sidebar()
  assert.equal(pickReturnFocus(openerChain(del)), del)
})

test('opener 가 사라지면 연결된 가장 가까운 조상의 첫 포커스 가능 요소로 간다', () => {
  const { list, row, del, next } = sidebar()
  const chain = openerChain(del)
  detach(row)
  // 행 전체가 없어졌으므로 남은 후보는 다음 행의 버튼이다.
  assert.equal(row.isConnected, false)
  assert.equal(pickReturnFocus(chain), next)
  // 목록 자체는 여전히 연결돼 있다(가장 가까운 연결 조상).
  assert.equal(list.isConnected, true)
})

test('사라진 행 안의 남은 요소는 후보가 아니다', () => {
  const { del, name } = sidebar()
  const chain = openerChain(del)
  // 삭제 버튼만 떨어지고 행·이름 버튼은 남은 경우: 가장 가까운 조상(행) 안의 첫 요소 = 이름 버튼.
  detach(del)
  assert.equal(pickReturnFocus(chain), name)
  // 고르는 함수는 focus() 를 부르지 않는다(호출부 몫).
  assert.equal(name.focused, false)
})

test('행이 통째로 사라지면 그 안의 요소는 건너뛰고 다음 행으로 간다', () => {
  const { row, del, name, next } = sidebar()
  const chain = openerChain(del)
  detach(row)
  // 행 안의 이름 버튼은 연결이 끊겼으므로 후보가 아니다 → 목록의 다음 행 버튼.
  assert.equal(pickReturnFocus(chain), next)
  assert.equal(name.focused, false)
})

test('가장 가까운 조상에 포커스 가능 요소가 없으면 더 바깥으로 넘어가지 않는다', () => {
  const outer = new FakeEl()
  const middle = new FakeEl()
  const opener = new FakeEl({ tabbable: true })
  const elsewhere = new FakeEl({ tabbable: true })
  attach(outer, middle, elsewhere)
  attach(middle, opener)
  const chain = openerChain(opener)
  detach(opener)
  // middle 은 연결돼 있지만 안에 포커스 가능 요소가 없다 → outer 로 건너뛰지 않고 포기한다.
  assert.equal(pickReturnFocus(chain), null)
  assert.equal(elsewhere.focused, false)
})

test('연결된 조상이 하나도 없으면 아무것도 고르지 않는다(null)', () => {
  const root = new FakeEl()
  const row = new FakeEl()
  const opener = new FakeEl({ tabbable: true })
  attach(root, row)
  attach(row, opener)
  const chain = openerChain(opener)
  detach(root)
  assert.equal(pickReturnFocus(chain), null)
})

test('opener 가 연결돼 있어도 포커스할 수 없으면 조상의 첫 포커스 가능 요소로 간다', () => {
  const { row, del, name } = sidebar()
  const chain = openerChain(del)
  // disabled 로 바뀐 버튼은 Tab 순서에서 빠진다(= 포커스 대상이 아니다).
  del.tabbable = false
  assert.equal(pickReturnFocus(chain), name)
  assert.equal(row.isConnected, true)
})

test('그려지지 않은 요소는 후보가 아니다', () => {
  const list = new FakeEl()
  const opener = new FakeEl({ tabbable: true })
  const hidden = new FakeEl({ tabbable: true, rects: 0 })
  const visible = new FakeEl({ tabbable: true })
  attach(list, opener, hidden, visible)
  const chain = openerChain(opener)
  detach(opener)
  // 첫 후보(hidden)는 getClientRects 가 비어 있으므로 건너뛰고 visible 을 고른다.
  assert.equal(pickReturnFocus(chain), visible)
  assert.equal(hidden.focused, false)
})

test('opener 가 숨겨져 있으면(연결됐지만 그려지지 않음) 조상으로 넘어간다', () => {
  const list = new FakeEl()
  const opener = new FakeEl({ tabbable: true, rects: 0 })
  const sibling = new FakeEl({ tabbable: true })
  attach(list, opener, sibling)
  assert.equal(pickReturnFocus(openerChain(opener)), sibling)
  assert.equal(opener.focused, false)
})

test('openerChain 은 opener 부터 부모 사슬을 가까운 순서로 기록한다', () => {
  const root = new FakeEl()
  const row = new FakeEl()
  const opener = new FakeEl({ tabbable: true })
  attach(root, row)
  attach(row, opener)
  const chain = openerChain(opener)
  assert.deepEqual(
    chain.map((node) => node),
    [opener, row, root],
  )
  assert.equal(openerChain(null).length, 0)
  assert.equal(openerChain(new FakeEl({ attached: false })).length, 0)
})

test('기록된 사슬이 없으면(프로그램적으로 연 경우) 아무것도 고르지 않는다', () => {
  assert.equal(pickReturnFocus([]), null)
})

/** 최신 Chromium 처럼 checkVisibility 를 갖는 가짜(visibility:hidden 은 상자가 남는다). */
class VisibilityFakeEl extends FakeEl {
  readonly visible: boolean

  constructor(options: { tabbable?: boolean; rects?: number; visible: boolean }) {
    super(options)
    this.visible = options.visible
  }

  checkVisibility(options?: { visibilityProperty?: boolean }): boolean {
    // 호출부는 visibility 까지 보는 모드를 써야 한다(기본값은 visibility:hidden 을 통과시킨다).
    assert.equal(options?.visibilityProperty, true)
    return this.visible
  }
}

test('isRendered 는 checkVisibility 가 있으면 visibility:hidden 까지 걸러낸다', () => {
  // 상자(getClientRects)는 남아 있지만 visibility:hidden 인 요소.
  const hidden = new VisibilityFakeEl({ tabbable: true, rects: 1, visible: false })
  const shown = new VisibilityFakeEl({ tabbable: true, rects: 1, visible: true })
  assert.equal(isRendered(hidden), false)
  assert.equal(isRendered(shown), true)
})

test('checkVisibility 가 없는 요소는 예전처럼 상자 유무로 판정한다', () => {
  assert.equal(isRendered(new FakeEl({ rects: 0 })), false)
  assert.equal(isRendered(new FakeEl({ rects: 1 })), true)
})

test('visibility:hidden 인 opener 는 복귀 대상에서 빠진다', () => {
  const list = new FakeEl()
  const opener = new VisibilityFakeEl({ tabbable: true, visible: false })
  const sibling = new VisibilityFakeEl({ tabbable: true, visible: true })
  attach(list, opener, sibling)
  // opener 가 연결돼 있어도 그려지지 않았으므로(visibility:hidden) 조상의 첫 요소로 간다.
  assert.equal(pickReturnFocus(openerChain(opener)), sibling)
  assert.equal(opener.focused, false)
})

test('pickReclaimFocus: 대상이 사라지고 포커스가 body 면 사슬에서 다시 고른다', () => {
  const { row, del, next } = sidebar()
  const chain = openerChain(del)
  // 대상이 아직 붙어 있으면 아무것도 하지 않는다(이미 포커스가 그곳에 있다).
  assert.equal(pickReclaimFocus(chain, del, true), null)
  detach(row)
  assert.equal(pickReclaimFocus(chain, del, true), next)
  assert.equal(next.focused, false)
})

test('pickReclaimFocus: 대상이 아직 붙어 있으면 아무것도 고르지 않는다', () => {
  const { del } = sidebar()
  assert.equal(pickReclaimFocus(openerChain(del), del, true), null)
})

test('pickReclaimFocus: 포커스가 이미 다른 곳에 있으면 고르지 않는다', () => {
  const { row, del } = sidebar()
  const chain = openerChain(del)
  detach(row)
  assert.equal(pickReclaimFocus(chain, del, false), null)
})

test('pickReclaimFocus: 가장 가까운 조상이 비었으면 바깥 조상으로 넓힌다(body 로 떨어뜨리지 않는다)', () => {
  const sidebarEl = new FakeEl()
  const groupBody = new FakeEl()
  const row = new FakeEl()
  const del = new FakeEl({ tabbable: true })
  const navSearch = new FakeEl({ tabbable: true })
  attach(sidebarEl, navSearch, groupBody)
  attach(groupBody, row)
  attach(row, del)
  const chain = openerChain(del)
  detach(row)
  // 행이 사라진 뒤 그룹 본문에는 포커스 가능 요소가 없다 → 사이드바의 첫 요소로 넓힌다.
  assert.equal(pickReclaimFocus(chain, del, true), navSearch)
})
