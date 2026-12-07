import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_SETTINGS } from '../../../shared/contract/app.ts'
import { EMPTY_HARNESS_SNAPSHOT } from '../../../shared/contract/harness.ts'
import { groupAfterStatus, groupAtStartup, withAutoSelectedGroup, withoutSelectedGroup, type SelectionSlice } from './selected-group.ts'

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

test('시작할 때: 저장된 그룹이 상태에 있으면 그대로 둔다', () => {
  assert.equal(groupAtStartup(['g1', 'g2'], 'g2'), undefined)
})

test('시작할 때: 저장된 그룹이 없거나 낡았고 그룹이 있으면 첫 그룹을 고른다', () => {
  assert.equal(groupAtStartup(['g1', 'g2'], null), 'g1')
  assert.equal(groupAtStartup(['g1', 'g2'], 'gone'), 'g1')
})

test('시작할 때: 그룹이 하나도 없으면 낡은 id 를 비우고(null), 이미 비어 있으면 그대로 둔다', () => {
  assert.equal(groupAtStartup([], 'gone'), null)
  assert.equal(groupAtStartup([], null), undefined)
})

test('시작할 때 낡은 id 를 비우면 나중에 생긴 그룹이 선택된다(L1)', () => {
  // 낡은 id 를 남기면 이전 상태에 없던 id 라 선택되지 않는다. 비우면 N1 규칙이 새 그룹을 고른다.
  assert.equal(groupAfterStatus([], ['g9'], 'gone', true), undefined)
  const saved = groupAtStartup([], 'gone')
  assert.equal(saved, null)
  assert.equal(groupAfterStatus([], ['g9'], saved ?? null, true), 'g9')
})

test('자동으로 고른 그룹은 선택·lastGroupId 만 옮기고 사용자가 보던 프로젝트(lastProjectId)는 그대로 둔다(L2)', () => {
  const next = withAutoSelectedGroup({ ...GONE_SLICE, settings: { ...GONE_SLICE.settings, lastGroupId: null } }, 'g9')
  assert.deepEqual(next.selection, { kind: 'group', groupId: 'g9' })
  assert.equal(next.settings.lastGroupId, 'g9')
  assert.equal(next.settings.lastProjectId, 'p1')
  assert.equal(next.settings.view, 'board')
  assert.equal(next.status, '그대로')
  assert.equal(GONE_SLICE.selection.kind, 'group') // 원본은 바꾸지 않는다.
})
