import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupAfterStatus } from './selected-group.ts'

test('선택한 그룹이 이전 상태에 있다가 빠지면 첫 그룹으로 옮긴다', () => {
  assert.equal(groupAfterStatus(['g1', 'g2', 'g3'], ['g2', 'g3'], 'g1'), 'g2')
  assert.equal(groupAfterStatus(['g1', 'g2'], ['g2'], 'g1'), 'g2')
})

test('남은 그룹이 없으면 선택을 비운다(null)', () => {
  assert.equal(groupAfterStatus(['g1'], [], 'g1'), null)
})

test('선택한 그룹이 아직 있으면 그대로 둔다(다른 그룹이 빠져도)', () => {
  assert.equal(groupAfterStatus(['g1', 'g2'], ['g1'], 'g1'), undefined)
  assert.equal(groupAfterStatus(['g1', 'g2'], ['g1', 'g2'], 'g2'), undefined)
})

test('선택이 비어 있거나 이전 상태가 없으면(시작·설정보다 먼저 온 상태) 건드리지 않는다', () => {
  assert.equal(groupAfterStatus(null, ['g2'], 'g1'), undefined)
  assert.equal(groupAfterStatus(['g1'], ['g2'], null), undefined)
})

test('선택한 id 가 이전 상태에도 없었으면(저장된 id 가 낡음) 여기서 덮지 않는다', () => {
  assert.equal(groupAfterStatus(['g2'], ['g2', 'g3'], 'gone'), undefined)
})

test('새 그룹이 생겨도 선택한 그룹이 있으면 그대로 둔다', () => {
  assert.equal(groupAfterStatus(['g1'], ['g1', 'g9'], 'g1'), undefined)
})
