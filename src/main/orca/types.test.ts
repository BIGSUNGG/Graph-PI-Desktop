import assert from 'node:assert/strict'
import test from 'node:test'
import { pickRepoId, pickTerminalHandle } from './types.ts'

test('terminal create 응답에서 terminal.handle 을 꺼낸다(실측 모양)', () => {
  const raw = { terminal: { handle: 'term_abc', processId: 1, tabId: 't', title: 'x' } }
  assert.equal(pickTerminalHandle(raw), 'term_abc')
})

test('terminal create 응답: 다른 키 이름도 받고 없으면 null', () => {
  assert.equal(pickTerminalHandle({ terminal: { terminalId: 'term_1' } }), 'term_1')
  assert.equal(pickTerminalHandle({ handle: 'term_2' }), 'term_2')
  assert.equal(pickTerminalHandle({ terminal: {} }), null)
  assert.equal(pickTerminalHandle('term_3'), null)
  assert.equal(pickTerminalHandle(null), null)
})

test('repo add 응답에서 repo.id 를 꺼낸다(실측 모양)', () => {
  const raw = { repo: { id: '48732884-7836-4de1-ba63-801870d5155f', path: 'C:/x', kind: 'folder' } }
  assert.equal(pickRepoId(raw), '48732884-7836-4de1-ba63-801870d5155f')
})

test('repo add 응답: 최상위 id 도 받고 없으면 null', () => {
  assert.equal(pickRepoId({ id: 'r1' }), 'r1')
  assert.equal(pickRepoId({ repoId: 'r2' }), 'r2')
  assert.equal(pickRepoId({ repo: {} }), null)
  assert.equal(pickRepoId(undefined), null)
})
