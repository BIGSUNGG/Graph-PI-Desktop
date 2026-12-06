import assert from 'node:assert/strict'
import { test } from 'node:test'
import { acceptsHarnessPush } from './harness-push.ts'

test('선택된 그룹의 푸시만 적용한다', () => {
  assert.equal(acceptsHarnessPush('g1', 'g1'), true)
})

test('다른 그룹의 푸시는 선택된 그룹의 스냅샷을 덮어쓰지 못한다', () => {
  assert.equal(acceptsHarnessPush('g1', 'g2'), false)
})

test('선택된 그룹이 없으면 아무 푸시도 적용하지 않는다', () => {
  assert.equal(acceptsHarnessPush(null, 'g1'), false)
})
