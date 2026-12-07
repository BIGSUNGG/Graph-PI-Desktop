import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_SETTINGS } from '../../../shared/contract/app.ts'
import { EMPTY_HARNESS_SNAPSHOT } from '../../../shared/contract/harness.ts'
import { groupAfterStatus, withoutSelectedGroup, type SelectionSlice } from './selected-group.ts'

test('선택한 그룹이 이전 상태에 있다가 빠지면 첫 그룹으로 옮긴다', () => {
  assert.equal(groupAfterStatus(['g1', 'g2', 'g3'], ['g2', 'g3'], 'g1', true), 'g2')
  assert.equal(groupAfterStatus(['g1', 'g2'], ['g2'], 'g1', true), 'g2')
})

test('남은 그룹이 없으면 선택을 비운다(null)', () => {
  assert.equal(groupAfterStatus(['g1'], [], 'g1', true), null)
})

test('선택한 그룹이 아직 있으면 그대로 둔다(다른 그룹이 빠져도)', () => {
  assert.equal(groupAfterStatus(['g1', 'g2'], ['g1'], 'g1', true), undefined)
  assert.equal(groupAfterStatus(['g1', 'g2'], ['g1', 'g2'], 'g2', true), undefined)
})

test('이전 상태가 없으면(시작) 선택한 그룹이 상태에 없어도 건드리지 않는다', () => {
  assert.equal(groupAfterStatus(null, ['g2'], 'g1', true), undefined)
})

test('설정을 적재하기 전에는 선택이 비어 있고 그룹이 있어도 건드리지 않는다(상태가 설정보다 먼저 온 때)', () => {
  assert.equal(groupAfterStatus(null, ['g1', 'g2'], null, false), undefined)
  assert.equal(groupAfterStatus(['g1'], ['g1', 'g2'], null, false), undefined)
})

test('설정을 적재한 뒤 선택이 비어 있고 그룹이 있으면 첫 그룹을 고른다(마지막 그룹을 지운 뒤 새 그룹)', () => {
  assert.equal(groupAfterStatus([], ['g9'], null, true), 'g9')
  assert.equal(groupAfterStatus(null, ['g1', 'g2'], null, true), 'g1')
})

test('설정을 적재한 뒤 선택이 비어 있고 그룹도 없으면 그대로 둔다', () => {
  assert.equal(groupAfterStatus(['g1'], [], null, true), undefined)
  assert.equal(groupAfterStatus(null, [], null, true), undefined)
})

test('선택한 id 가 이전 상태에도 없었으면(저장된 id 가 낡음) 여기서 덮지 않는다', () => {
  assert.equal(groupAfterStatus(['g2'], ['g2', 'g3'], 'gone', true), undefined)
})

test('새 그룹이 생겨도 선택한 그룹이 있으면 그대로 둔다', () => {
  assert.equal(groupAfterStatus(['g1'], ['g1', 'g9'], 'g1', true), undefined)
})

const GONE_SLICE: SelectionSlice & { status: string } = {
  settings: { ...DEFAULT_SETTINGS, lastGroupId: 'g1', lastProjectId: 'p1', view: 'board' },
  selection: { kind: 'group', groupId: 'g1' },
  harness: { ...EMPTY_HARNESS_SNAPSHOT, groupId: 'g1' },
  status: '그대로',
}

test('마지막 그룹이 사라지면 선택·저장된 그룹 id·하네스 스냅샷을 비우고 나머지는 둔다', () => {
  const next = withoutSelectedGroup(GONE_SLICE)
  assert.equal(next.harness, null)
  assert.deepEqual(next.selection, { kind: 'none' })
  assert.equal(next.settings.lastGroupId, null)
  assert.equal(next.settings.lastProjectId, 'p1')
  assert.equal(next.settings.view, 'board')
  assert.equal(next.status, '그대로')
  assert.equal(GONE_SLICE.settings.lastGroupId, 'g1') // 원본은 바꾸지 않는다.
})
