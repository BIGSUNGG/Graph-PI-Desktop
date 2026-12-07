import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_SETTINGS } from '../../../shared/contract/app.ts'
import type { ViewId } from '../../../shared/contract/index.ts'
import { settingsAfterLoad, viewAtStartup } from './start-view.ts'

const VIEWS: ViewId[] = ['bots', 'board', 'chat', 'orchestration', 'history']

test('프로젝트도 그룹도 없으면 저장된 화면이 무엇이든 Bots 로 옮긴다', () => {
  for (const saved of VIEWS.filter((view) => view !== 'bots')) assert.equal(viewAtStartup(0, 0, saved, null), 'bots', saved)
})

test('이미 Bots 면 그대로 둔다', () => {
  assert.equal(viewAtStartup(0, 0, 'bots', null), undefined)
})

test('프로젝트만 있거나 그룹만 있으면 저장된 화면을 그대로 쓴다', () => {
  for (const saved of VIEWS) {
    assert.equal(viewAtStartup(1, 0, saved, null), undefined, `프로젝트만 ${saved}`)
    assert.equal(viewAtStartup(0, 1, saved, null), undefined, `그룹만 ${saved}`)
    assert.equal(viewAtStartup(2, 3, saved, null), undefined, `둘 다 ${saved}`)
  }
})

test('적재 중 사용자가 화면을 골랐으면 아무것도 없어도 시작 규칙을 적용하지 않는다', () => {
  for (const picked of VIEWS) {
    for (const saved of VIEWS) assert.equal(viewAtStartup(0, 0, saved, picked), undefined, `${saved} 위에 ${picked}`)
  }
})

test('설정을 읽어 온 뒤에도 적재 중 사용자가 고른 화면은 읽어 온 화면에 덮이지 않는다', () => {
  const loaded = { ...DEFAULT_SETTINGS, view: 'board' as const, inspectorHeight: 300 }
  assert.deepEqual(settingsAfterLoad(loaded, 'chat'), { ...loaded, view: 'chat' })
  assert.equal(settingsAfterLoad(loaded, null), loaded, '고른 화면이 없으면 읽어 온 설정 그대로')
})
