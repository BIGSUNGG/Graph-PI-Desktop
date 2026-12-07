import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ViewId } from '../../../shared/contract/index.ts'
import { viewAtStartup } from './start-view.ts'

const VIEWS: ViewId[] = ['bots', 'board', 'chat', 'orchestration', 'history']

test('프로젝트도 그룹도 없으면 저장된 화면이 무엇이든 Bots 로 옮긴다', () => {
  for (const saved of VIEWS.filter((view) => view !== 'bots')) assert.equal(viewAtStartup(0, 0, saved), 'bots', saved)
})

test('이미 Bots 면 그대로 둔다', () => {
  assert.equal(viewAtStartup(0, 0, 'bots'), undefined)
})

test('프로젝트만 있거나 그룹만 있으면 저장된 화면을 그대로 쓴다', () => {
  for (const saved of VIEWS) {
    assert.equal(viewAtStartup(1, 0, saved), undefined, `프로젝트만 ${saved}`)
    assert.equal(viewAtStartup(0, 1, saved), undefined, `그룹만 ${saved}`)
    assert.equal(viewAtStartup(2, 3, saved), undefined, `둘 다 ${saved}`)
  }
})
