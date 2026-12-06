import assert from 'node:assert/strict'
import test from 'node:test'
import { pickRepoId, pickTerminalHandle } from './types.ts'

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
