import assert from 'node:assert/strict'
import test from 'node:test'
import { EMPTY_DOCK_LAYOUT, type DockLayout, type DockNode, type LeafNode } from './layout-tree.ts'
import {
  activateTab,
  allTabs,
  closeOtherTabs,
  closeTab,
  findLeaf,
  firstLeaf,
  moveTab,
  openSession,
  pruneSessions,
  setRatio,
  splitTab,
} from './layout-tree.ts'

const leaves = (node: DockNode | null): LeafNode[] => {
  if (node === null) return []
  return node.kind === 'leaf' ? [node] : [...leaves(node.a), ...leaves(node.b)]
}
const ids = (layout: DockLayout): (string | null)[] => allTabs(layout.root).map((tab) => tab.sessionId)

test('빈 도크에 세션을 열면 탭 하나짜리 leaf 이고, 같은 세션은 중복 탭을 만들지 않는다', () => {
  const one = openSession(EMPTY_DOCK_LAYOUT, 'a')
  assert.deepEqual(ids(one), ['a'])
  const leaf = firstLeaf(one.root)!
  assert.equal(leaf.active, 'a')
  assert.equal(one.focusedLeaf, leaf.id)

  const again = openSession(one, 'a')
  assert.deepEqual(ids(again), ['a'])
  assert.equal(again.root, one.root)
  assert.equal(again.focusedLeaf, leaf.id)
})

test('다른 세션은 포커스 leaf 끝에 붙고 활성화된다', () => {
  const one = openSession(EMPTY_DOCK_LAYOUT, 'a')
  const two = openSession(one, 'b')
  const leaf = firstLeaf(two.root)!
  assert.deepEqual(leaf.tabs.map((tab) => tab.sessionId), ['a', 'b'])
  assert.equal(leaf.active, 'b')
  assert.equal(two.focusedLeaf, leaf.id)
})

test('탭을 활성화하면 leaf 이 포커스되고 없는 탭은 무시한다', () => {
  const layout = openSession(openSession(EMPTY_DOCK_LAYOUT, 'a'), 'b')
  const leaf = firstLeaf(layout.root)!
  const first = activateTab(layout, leaf.id, 'a')
  assert.equal(first.root && first.root.kind === 'leaf' ? first.root.active : null, 'a')
  assert.equal(activateTab(layout, leaf.id, 'zz'), layout)
  assert.equal(activateTab(layout, 'missing', 'a'), layout)
})

test('마지막 탭을 닫으면 leaf 이 사라지고 포커스가 남은 leaf 으로 옮겨진다', () => {
  const layout = openSession(openSession(EMPTY_DOCK_LAYOUT, 'a'), 'b')
  const leaf = firstLeaf(layout.root)!
  const closed = closeTab(layout, leaf.id, 'b')
  assert.deepEqual(ids(closed), ['a'])
  assert.equal(closed.root && closed.root.kind === 'leaf' ? closed.root.active : null, 'a')
  const empty = closeTab(closed, leaf.id, 'a')
  assert.equal(empty.root, null)
  assert.equal(empty.focusedLeaf, null)
})

test('활성 탭을 닫으면 이웃 탭이 활성화되고 비활성 탭을 닫으면 활성 탭이 유지된다', () => {
  let layout = openSession(openSession(openSession(EMPTY_DOCK_LAYOUT, 'a'), 'b'), 'c')
  const leaf = firstLeaf(layout.root)!
  layout = activateTab(layout, leaf.id, 'b') // 탭 [a,b,c] 가운데 활성
  const noC = closeTab(layout, leaf.id, 'c')
  const leafAfter = firstLeaf(noC.root)!
  assert.equal(leafAfter.active, 'b')
  const noB = closeTab(layout, leaf.id, 'b')
  const leafMiddle = firstLeaf(noB.root)!
  assert.equal(leafMiddle.active, 'c')
  assert.deepEqual(leafMiddle.tabs.map((tab) => tab.sessionId), ['a', 'c'])
})

test('다른 탭 닫기는 그 탭만 남기고, 없는 탭이면 그대로 둔다', () => {
  const layout = openSession(openSession(openSession(EMPTY_DOCK_LAYOUT, 'a'), 'b'), 'c')
  const leaf = firstLeaf(layout.root)!
  const only = closeOtherTabs(layout, leaf.id, 'b')
  const result = findLeaf(only.root, leaf.id)!
  assert.deepEqual(result.tabs.map((tab) => tab.sessionId), ['b'])
  assert.equal(result.active, 'b')
  assert.equal(closeOtherTabs(layout, leaf.id, 'zz'), layout)
})

test('분할은 탭이 둘 이상인 leaf 에서 고른 탭을 옆 leaf 로 옮긴다', () => {
  const one = openSession(EMPTY_DOCK_LAYOUT, 'a')
  assert.equal(splitTab(one, firstLeaf(one.root)!.id, 'a', 'row'), one)

  const layout = openSession(openSession(openSession(EMPTY_DOCK_LAYOUT, 'a'), 'b'), 'c')
  const leaf = firstLeaf(layout.root)!
  const split = splitTab(layout, leaf.id, 'b', 'row')
  assert.equal(split.root?.kind, 'split')
  assert.equal(split.root?.kind === 'split' ? split.root.dir : null, 'row')
  assert.deepEqual(ids(split), ['a', 'c', 'b'])
  const moved = leaves(split.root).find((item) => item.tabs.some((tab) => tab.sessionId === 'b'))!
  assert.equal(moved.tabs.length, 1)
  assert.equal(split.focusedLeaf, moved.id)
  const rest = leaves(split.root).find((item) => item.id === leaf.id)!
  assert.equal(rest.tabs.length, 2)
  assert.ok(rest.tabs.every((tab) => tab.sessionId !== 'b'))
  assert.ok(rest.active !== 'b')
})

test('분할 아래로도 이동하고 컬럼 방향을 기록한다', () => {
  const layout = openSession(openSession(EMPTY_DOCK_LAYOUT, 'a'), 'b')
  const leaf = firstLeaf(layout.root)!
  const split = splitTab(layout, leaf.id, 'a', 'col')
  assert.equal(split.root?.kind === 'split' ? split.root.dir : null, 'col')
  assert.deepEqual(ids(split), ['b', 'a'])
})

test('탭을 다른 leaf 가운데로 끌어다 놓으면 활성 탭으로 합쳐진다', () => {
  let layout = openSession(openSession(openSession(EMPTY_DOCK_LAYOUT, 'a'), 'b'), 'c')
  const leaf = firstLeaf(layout.root)!
  layout = splitTab(layout, leaf.id, 'b', 'row')
  const source = leaves(layout.root).find((item) => item.tabs.some((tab) => tab.sessionId === 'b'))!
  const target = leaves(layout.root).find((item) => item.id !== source.id)!
  const moved = moveTab(layout, source.id, 'b', target.id, 'center')
  const targetAfter = findLeaf(moved.root, target.id)!
  assert.equal(moved.root?.kind, 'leaf')
  assert.deepEqual(targetAfter.tabs.map((tab) => tab.sessionId), ['a', 'c', 'b'])
  assert.equal(targetAfter.active, 'b')
  assert.equal(moved.focusedLeaf, target.id)
  assert.deepEqual(ids(moved).sort(), ['a', 'b', 'c'])
})

test('탭을 leaf 가장자리로 끌면 그 방향으로 새 split 을 만들고 원래 leaf 가 비면 접힌다', () => {
  let layout = openSession(openSession(EMPTY_DOCK_LAYOUT, 'a'), 'b')
  const leaf = firstLeaf(layout.root)!
  layout = splitTab(layout, leaf.id, 'b', 'row')
  const source = leaves(layout.root).find((item) => item.tabs.some((tab) => tab.sessionId === 'b'))!
  const target = leaves(layout.root).find((item) => item.id !== source.id)!

  const moved = moveTab(layout, source.id, 'b', target.id, 'left')
  assert.equal(findLeaf(moved.root, source.id), null)
  assert.deepEqual(leaves(moved.root).map((item) => item.tabs.map((tab) => tab.sessionId)), [['b'], ['a']])
  assert.equal(moved.root?.kind === 'split' ? moved.root.dir : null, 'row')
  assert.equal(moved.root?.kind === 'split' ? moved.root.a.kind === 'leaf' && moved.root.a.tabs[0]?.sessionId : null, 'b')
})

test('위·아래 가장자리 이동은 컬럼 split 이고, 자신의 가운데로의 이동은 무시한다', () => {
  const layout = openSession(openSession(EMPTY_DOCK_LAYOUT, 'a'), 'b')
  const leaf = firstLeaf(layout.root)!
  assert.equal(moveTab(layout, leaf.id, 'a', leaf.id, 'center'), layout)
  const moved = moveTab(layout, leaf.id, 'a', leaf.id, 'bottom')
  assert.equal(moved.root?.kind === 'split' ? moved.root.dir : null, 'col')
  const split = moved.root as Extract<DockNode, { kind: 'split' }>
  assert.equal(split.a.kind === 'leaf' && split.b.kind === 'leaf' ? (split.a.tabs[0]?.sessionId ?? '') + (split.b.tabs[0]?.sessionId ?? '') : '', 'ba')
})

test('비율 조절은 0.15~0.85 로 제한되고 모르는 split 은 그대로다', () => {
  const layout = splitTab(openSession(openSession(EMPTY_DOCK_LAYOUT, 'a'), 'b'), firstLeaf(openSession(openSession(EMPTY_DOCK_LAYOUT, 'a'), 'b').root)!.id, 'b', 'row')
  // splitTab 은 leaf id 가 필요하므로 위에서 만든 layout 기준으로 다시 분할한다.
  const leaf = firstLeaf(layout.root)!
  assert.equal(layout.root, leaf)
  const split = splitTab(layout, leaf.id, 'b', 'row')
  const splitId = (split.root as Extract<DockNode, { kind: 'split' }>).id
  const high = setRatio(split, splitId, 2)
  assert.equal((high.root as Extract<DockNode, { kind: 'split' }>).ratio, 0.85)
  const low = setRatio(high, splitId, -1)
  assert.equal((low.root as Extract<DockNode, { kind: 'split' }>).ratio, 0.15)
  assert.equal(setRatio(split, 'nope', 0.4), split)
})

test('삭제된 세션 탭을 정리하면 빈 leaf 은 접히고 살아 있는 탭과 활성 탭은 유지된다', () => {
  const layout = openSession(openSession(openSession(EMPTY_DOCK_LAYOUT, 'a'), 'b'), 'c')
  const leaf = firstLeaf(layout.root)!
  const active = activateTab(layout, leaf.id, 'b')
  const pruned = pruneSessions(active, (id) => id !== 'a')
  const result = firstLeaf(pruned.root)!
  assert.deepEqual(result.tabs.map((tab) => tab.sessionId), ['b', 'c'])
  assert.equal(result.active, 'b')
  assert.equal(pruneSessions(active, () => true), active)
  const none = pruneSessions(active, () => false)
  assert.equal(none.root, null)
  assert.equal(none.focusedLeaf, null)
})

test('모든 세션이 사라진 분할 트리는 통째로 비고, 일부 leaf 만 비면 남은 leaf 로 접힌다', () => {
  const one = openSession(EMPTY_DOCK_LAYOUT, 'a')
  const split = splitTab(one, firstLeaf(one.root)!.id, 'a', 'row')
  assert.equal(split.root, one.root)
  const two = openSession(openSession(EMPTY_DOCK_LAYOUT, 'a'), 'b')
  const leaf = firstLeaf(two.root)!
  const branched = splitTab(two, leaf.id, 'b', 'row')
  const partial = pruneSessions(branched, (id) => id === 'a')
  assert.equal(partial.root?.kind, 'leaf')
  assert.deepEqual(ids(partial), ['a'])
  assert.equal(findLeaf(partial.root, partial.focusedLeaf!) !== null, true)
})
