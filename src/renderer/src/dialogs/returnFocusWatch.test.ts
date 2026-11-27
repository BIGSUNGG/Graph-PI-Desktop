import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RECLAIM_WINDOW_MS, watchDetachedTarget, type ObserverLike } from './returnFocusWatch.ts'
import { openerChain, type FocusNode } from './focus.ts'

/**
 * 늦게 사라지는 복귀 대상의 재선택(UX-06 MINOR) 회귀 테스트.
 *
 * 삭제 성공 경로(대화상자가 먼저 닫히고 목록 갱신이 나중에 행을 지운다)는 `GP_ORCA_FIXTURE` 로
 * 재현할 수 없다 — 픽스처는 스냅샷만 고정하고 `worktree:remove` 는 실제 Orca CLI 를 부르기 때문에
 * 픽스처 워크트리 id 는 항상 실패 경로로 끝난다. 그래서 여기서 옵저버·타이머를 가짜로 넣어
 * 관찰 수명(정리 누수 없음)과 재선택 조건을 직접 증명한다.
 */

/** 판단에 필요한 표면만 흉내 낸 가짜 요소(`focus.test.ts` 와 같은 방식). */
class FakeEl implements FocusNode {
  readonly children: FakeEl[] = []
  parentElement: FakeEl | null = null
  tabbable: boolean
  attached: boolean
  focused = false

  constructor(options: { tabbable?: boolean; attached?: boolean } = {}) {
    this.tabbable = options.tabbable ?? false
    this.attached = options.attached ?? true
  }

  get isConnected(): boolean {
    return this.attached
  }

  matches(selector: string): boolean {
    return selector.includes('button') && this.tabbable
  }

  querySelectorAll(selector: string): FocusNode[] {
    const found: FocusNode[] = []
    const walk = (node: FakeEl): void => {
      for (const child of node.children) {
        if (child.tabbable && child.matches(selector)) found.push(child)
        walk(child)
      }
    }
    walk(this)
    return found
  }

  getClientRects(): ArrayLike<unknown> {
    return { length: 1 }
  }

  focus(): void {
    this.focused = true
  }
}

function attach(parent: FakeEl, ...kids: FakeEl[]): void {
  for (const kid of kids) {
    kid.parentElement = parent
    parent.children.push(kid)
  }
}

/** DOM 에서 떼어낸다(자손까지 함께 연결이 끊긴다). */
function detach(node: FakeEl): void {
  node.attached = false
  for (const child of node.children) detach(child)
}

/** 목록 > 삭제된 행(삭제 버튼) + 남은 행(행 버튼) — 삭제 성공 뒤 사이드바 모양. */
function sidebar(): { list: FakeEl; row: FakeEl; del: FakeEl; next: FakeEl } {
  const list = new FakeEl()
  const row = new FakeEl()
  const del = new FakeEl({ tabbable: true })
  const next = new FakeEl({ tabbable: true })
  attach(list, row, next)
  attach(row, del)
  return { list, row, del, next }
}

/** 가짜 MutationObserver·타이머. 관찰/정리 횟수를 세어 누수를 판정한다. */
function deps(options: { focusLost?: boolean } = {}): {
  deps: Parameters<typeof watchDetachedTarget>[2]
  fire(): void
  timeout(): void
  focusCalls: FocusNode[]
  counters: { observe: number; disconnect: number; cleared: number; timers: number }
} {
  let onChange: (() => void) | null = null
  let onTimeout: (() => void) | null = null
  const counters = { observe: 0, disconnect: 0, cleared: 0, timers: 0 }
  const focusCalls: FocusNode[] = []
  const observer: ObserverLike = {
    observe: () => {
      counters.observe += 1
    },
    disconnect: () => {
      counters.disconnect += 1
    },
  }
  return {
    deps: {
      createObserver: (callback) => {
        onChange = callback
        return observer
      },
      setTimer: (callback) => {
        onTimeout = callback
        counters.timers += 1
        return counters.timers
      },
      clearTimer: () => {
        counters.cleared += 1
      },
      focusLost: () => options.focusLost ?? true,
      focus: (node) => {
        focusCalls.push(node)
        node.focus()
      },
    },
    fire: () => onChange?.(),
    timeout: () => onTimeout?.(),
    focusCalls,
    counters,
  }
}

test('닫힌 뒤 행이 사라지고 포커스가 body 로 떨어지면 사슬에서 다시 고른다', () => {
  const { row, del, next } = sidebar()
  const chain = openerChain(del)
  const fake = deps({ focusLost: true })
  watchDetachedTarget(chain, del, fake.deps)

  // 행이 아직 살아 있는 동안의 DOM 변경은 무시한다(관찰은 계속).
  fake.fire()
  assert.equal(fake.counters.disconnect, 0)
  assert.equal(fake.focusCalls.length, 0)

  detach(row)
  fake.fire()
  assert.deepEqual(fake.focusCalls, [next])
  assert.equal(next.focused, true)
  // 재선택이 일어나면 관찰을 바로 끊는다(뒤이은 DOM 변경에 또 반응하지 않는다).
  assert.equal(fake.counters.disconnect, 1)
  fake.fire()
  assert.equal(fake.focusCalls.length, 1)
})

test('대상이 아직 연결돼 있으면(정상 Esc 닫힘) 아무것도 하지 않는다', () => {
  const { del } = sidebar()
  const fake = deps({ focusLost: true })
  watchDetachedTarget(openerChain(del), del, fake.deps)
  fake.fire()
  fake.fire()
  assert.equal(fake.focusCalls.length, 0)
  assert.equal(fake.counters.disconnect, 0)
  assert.equal(del.focused, false)
})

test('포커스가 이미 다른 요소로 옮겨 갔으면 뺏지 않는다', () => {
  const { row, del } = sidebar()
  const chain = openerChain(del)
  const fake = deps({ focusLost: false })
  watchDetachedTarget(chain, del, fake.deps)
  detach(row)
  fake.fire()
  assert.equal(fake.focusCalls.length, 0)
  // 판단이 끝났으므로 관찰은 정리된다(계속 돌지 않는다).
  assert.equal(fake.counters.disconnect, 1)
})

test('관찰 창이 지나면 관찰을 끊고 아무것도 고르지 않는다(누수 없음)', () => {
  const { row, del } = sidebar()
  const fake = deps({ focusLost: true })
  watchDetachedTarget(openerChain(del), del, fake.deps)
  assert.equal(fake.counters.timers, 1)
  fake.timeout()
  assert.equal(fake.counters.disconnect, 1)
  assert.equal(fake.counters.cleared, 0)
  // 타임아웃 뒤에 행이 사라져도 반응하지 않는다.
  detach(row)
  fake.fire()
  assert.equal(fake.focusCalls.length, 0)
})

test('취소 함수는 관찰·타이머를 모두 정리하고 이후 변경을 무시한다', () => {
  const { row, del } = sidebar()
  const fake = deps({ focusLost: true })
  const stop = watchDetachedTarget(openerChain(del), del, fake.deps)
  stop()
  assert.equal(fake.counters.disconnect, 1)
  assert.equal(fake.counters.cleared, 1)
  detach(row)
  fake.fire()
  assert.equal(fake.focusCalls.length, 0)
  // 두 번 불러도 두 번 정리하지 않는다(idempotent).
  stop()
  assert.equal(fake.counters.disconnect, 1)
  assert.equal(fake.counters.cleared, 1)
})

test('관찰 창은 2초 안팎이다(목록 갱신을 기다릴 만큼만)', () => {
  assert.equal(RECLAIM_WINDOW_MS, 2000)
})
