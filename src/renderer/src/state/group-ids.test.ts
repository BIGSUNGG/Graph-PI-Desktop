import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupIdsToShow } from './group-ids.ts'

test('상태를 받은 뒤에는 상태의 그룹만 보인다: 지운 그룹의 선택·세션 키·하네스 id 는 더하지 않는다', () => {
  // g1 을 지웠다: 상태에는 g2 만 남았지만 선택(g1)·세션 푸시(g1)·하네스 스냅샷(g1)이 아직 그 id 를 안다.
  assert.deepEqual(groupIdsToShow(['g2'], ['g1', 'g1', 'g1', 'g2']), ['g2'])
})

test('상태의 순서를 지키고 중복을 없앤다', () => {
  assert.deepEqual(groupIdsToShow(['b', 'a', 'b'], ['a']), ['b', 'a'])
})

test('그룹이 하나도 없는 상태에서는 아무것도 보이지 않는다', () => {
  assert.deepEqual(groupIdsToShow([], ['g1']), [])
})

test('상태를 아직 받지 못했으면 알고 있는 id 를 순서대로 보인다(빈 id·null 은 뺀다)', () => {
  assert.deepEqual(groupIdsToShow(null, ['g1', null, '', 'g2', 'g1']), ['g1', 'g2'])
})
