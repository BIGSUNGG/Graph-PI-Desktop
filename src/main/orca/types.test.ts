import assert from 'node:assert/strict'
import test from 'node:test'
import type { OrcaProject } from '../../shared/contract/orca.ts'
import { firstVisibleRepoId, pickHiddenRepoIds, pickRepoId, pickTerminalHandle, withHiddenRepoIds } from './types.ts'

test('terminal create 응답에서 terminal.handle 을 꺼낸다(실측 모양)', () => {
  const raw = { terminal: { handle: 'term_abc', processId: 1, tabId: 't', title: 'x' } }
  assert.equal(pickTerminalHandle(raw), 'term_abc')
})

test('terminal create 응답: 실측 키가 아니면 null 이다(추측 키를 받지 않는다)', () => {
  assert.equal(pickTerminalHandle({ terminal: { terminalId: 'term_1' } }), null)
  assert.equal(pickTerminalHandle({ handle: 'term_2' }), null)
  assert.equal(pickTerminalHandle({ terminal: {} }), null)
  assert.equal(pickTerminalHandle('term_3'), null)
  assert.equal(pickTerminalHandle(null), null)
})

test('repo add 응답에서 repo.id 를 꺼낸다(실측 모양)', () => {
  const raw = { repo: { id: '48732884-7836-4de1-ba63-801870d5155f', path: 'C:/x', kind: 'folder' } }
  assert.equal(pickRepoId(raw), '48732884-7836-4de1-ba63-801870d5155f')
})

test('repo add 응답: 실측 키가 아니면 null 이다(추측 키를 받지 않는다)', () => {
  assert.equal(pickRepoId({ id: 'r1' }), null)
  assert.equal(pickRepoId({ repoId: 'r2' }), null)
  assert.equal(pickRepoId({ repo: {} }), null)
  assert.equal(pickRepoId(undefined), null)
})

test('repo list 응답에서 hiddenAt 이 있는 저장소 id 만 숨긴 저장소로 모은다(실측 모양, UX-14)', () => {
  const raw = {
    repos: [
      { id: 'r-shown', path: 'C:/a', kind: 'git' },
      { id: 'r-hidden', path: 'C:/b', kind: 'git', hiddenAt: 1786884325101 },
      { id: 'r-null', hiddenAt: null },
      { hiddenAt: 1 },
      'junk',
    ],
  }
  assert.deepEqual([...pickHiddenRepoIds(raw)], ['r-hidden'])
  assert.deepEqual([...pickHiddenRepoIds([{ id: 'r', hiddenAt: 5 }])], ['r'])
  for (const bad of [undefined, null, 'x', {}, { repos: 'x' }]) assert.equal(pickHiddenRepoIds(bad).size, 0)
})

test('withHiddenRepoIds: 숨긴 저장소가 있는 프로젝트에만 hiddenRepoIds 를 붙인다', () => {
  const projects: OrcaProject[] = [
    { id: 'p1', displayName: 'a', path: '', repoIds: ['r-hidden', 'r-shown'] },
    { id: 'p2', displayName: 'b', path: '', repoIds: ['r-shown'] },
    { id: 'p3', displayName: 'c', path: '' },
  ]
  const out = withHiddenRepoIds(projects, new Set(['r-hidden', 'r-other']))
  assert.deepEqual(out[0]?.hiddenRepoIds, ['r-hidden'])
  assert.equal(out[1]?.hiddenRepoIds, undefined)
  assert.equal(out[2]?.hiddenRepoIds, undefined)
  assert.equal(projects[0]?.hiddenRepoIds, undefined, '입력은 바꾸지 않는다')
})

test('firstVisibleRepoId: 워크트리 생성의 --repo 는 숨기지 않은 첫 저장소이고, 모두 숨겼거나 모르면 첫 저장소다', () => {
  assert.equal(firstVisibleRepoId({ repoIds: ['r-hidden', 'r-shown'], hiddenRepoIds: ['r-hidden'] }), 'r-shown')
  assert.equal(firstVisibleRepoId({ repoIds: ['r-a', 'r-b'] }), 'r-a')
  assert.equal(firstVisibleRepoId({ repoIds: ['r-h1', 'r-h2'], hiddenRepoIds: ['r-h1', 'r-h2'] }), 'r-h1')
  assert.equal(firstVisibleRepoId({ repoIds: [] }), undefined)
  assert.equal(firstVisibleRepoId({}), undefined)
})
