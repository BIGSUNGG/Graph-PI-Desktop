import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_SETTINGS } from '../../../shared/contract/app.ts'
import type { ViewId } from '../../../shared/contract/index.ts'
import { settingsAfterLoad, viewAtStartup } from './start-view.ts'

const VIEWS: ViewId[] = ['board', 'chat']

test('저장된 화면·프로젝트·그룹 수와 관계없이 시작 화면은 대화다', () => {
  for (const saved of VIEWS) {
    for (const [projects, groups] of [[0, 0], [1, 0], [0, 1], [2, 3]] as const) {
      assert.equal(viewAtStartup(projects, groups, saved, null), 'chat', `${projects}/${groups}/${saved}`)
    }
  }
})

test('적재 중 사용자가 화면을 골랐으면 시작 규칙을 적용하지 않는다', () => {
  for (const picked of VIEWS) {
    for (const saved of VIEWS) assert.equal(viewAtStartup(0, 0, saved, picked), undefined, `${saved} 위에 ${picked}`)
  }
})

test('설정을 읽어 온 뒤에도 적재 중 사용자가 고른 화면은 읽어 온 화면에 덮이지 않는다', () => {
  const loaded = { ...DEFAULT_SETTINGS, view: 'board' as const, inspectorHeight: 300 }
  assert.deepEqual(settingsAfterLoad(loaded, 'chat'), { ...loaded, view: 'chat' })
  assert.equal(settingsAfterLoad(loaded, null), loaded, '고른 화면이 없으면 읽어 온 설정 그대로')
})
