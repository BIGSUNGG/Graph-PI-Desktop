import assert from 'node:assert/strict'
import test from 'node:test'
import type { OrcaProject } from '../../shared/contract/orca.ts'
import { combineProjectsWithHidden, firstVisibleRepoId, type HiddenRepoMemory, pickHiddenRepoIds, pickRepoId, pickTerminalHandle, withHiddenRepoIds } from './types.ts'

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
      { id: 'r-zero', hiddenAt: 0 },
      { hiddenAt: 1 },
      'junk',
    ],
  }
  assert.deepEqual([...pickHiddenRepoIds(raw)], ['r-hidden'])
  assert.deepEqual([...pickHiddenRepoIds([{ id: 'r', hiddenAt: 5 }])], ['r'])
  for (const bad of [undefined, null, 'x', {}, { repos: 'x' }]) assert.equal(pickHiddenRepoIds(bad).size, 0)
})

const PROJECT_LIST = {
  projects: [
    { id: 'p-hidden', displayName: 'hidden-only', sourceRepoIds: ['r-hidden'] },
    { id: 'p-mixed', displayName: 'mixed', sourceRepoIds: ['r-hidden', 'r-shown'] },
  ],
}
const REPO_LIST = { repos: [{ id: 'r-hidden', hiddenAt: 1786884325101 }, { id: 'r-shown' }] }
const ok = <T>(result: T): { ok: true; result: T } => ({ ok: true, result })
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
const hiddenOf = (res: ReturnType<typeof combineProjectsWithHidden>): (string[] | undefined)[] =>
  res.ok ? res.result.map((project) => project.hiddenRepoIds) : []

test('combineProjectsWithHidden: repo list 가 성공하면 숨긴 저장소 표시를 붙이고 직전 값을 갱신한다', () => {
  const memory: HiddenRepoMemory = { last: null }
  const res = combineProjectsWithHidden(ok(PROJECT_LIST), ok(REPO_LIST), memory)
  assert.deepEqual(hiddenOf(res), [['r-hidden'], ['r-hidden']])
  assert.deepEqual([...(memory.last ?? [])], ['r-hidden'])
  // 숨김을 푼 뒤의 성공은 집합을 새로 바꾼다(옛 숨김이 남지 않는다).
  const after = combineProjectsWithHidden(ok(PROJECT_LIST), ok({ repos: [{ id: 'r-hidden' }, { id: 'r-shown' }] }), memory)
  assert.deepEqual(hiddenOf(after), [undefined, undefined])
  assert.deepEqual([...(memory.last ?? [])], [])
})

test('combineProjectsWithHidden: repo list 가 실패하면 직전 성공 집합을 쓰고, 한 번도 성공하지 못했으면 표시 없이 돌려준다', () => {
  const never: HiddenRepoMemory = { last: null }
  const first = combineProjectsWithHidden(ok(PROJECT_LIST), fail('repo list down'), never)
  assert.equal(first.ok, true)
  assert.deepEqual(hiddenOf(first), [undefined, undefined])
  assert.equal(never.last, null, '실패는 직전 값을 만들지 않는다')

  const memory: HiddenRepoMemory = { last: null }
  combineProjectsWithHidden(ok(PROJECT_LIST), ok(REPO_LIST), memory)
  const kept = combineProjectsWithHidden(ok(PROJECT_LIST), fail('repo list down'), memory)
  assert.deepEqual(hiddenOf(kept), [['r-hidden'], ['r-hidden']])
  assert.deepEqual([...(memory.last ?? [])], ['r-hidden'], '실패가 직전 값을 지우지 않는다')
})

test('combineProjectsWithHidden: project list 가 실패하면 그 실패를 돌려주고, repo list 가 성공했으면 직전 값과 달라도 갱신한다', () => {
  const memory: HiddenRepoMemory = { last: new Set(['r-old']) }
  assert.deepEqual(combineProjectsWithHidden(fail('project list down'), ok(REPO_LIST), memory), fail('project list down'))
  assert.deepEqual([...(memory.last ?? [])], ['r-hidden'], '직전 집합(r-old)과 다른 repo list 로 갱신된다')
  assert.deepEqual(combineProjectsWithHidden(fail('project list down'), fail('repo list down'), memory), fail('project list down'))
  assert.deepEqual([...(memory.last ?? [])], ['r-hidden'], 'repo list 도 실패하면 직전 값이 남는다')
})

test('combineProjectsWithHidden: repos 배열이 없는 성공 응답은 실패처럼 직전 값을 쓰고 기억을 지우지 않는다', () => {
  for (const shapeless of [{}, { repos: 'x' }, { repos: null }, null, 'x']) {
    const memory: HiddenRepoMemory = { last: null }
    combineProjectsWithHidden(ok(PROJECT_LIST), ok(REPO_LIST), memory)
    const res = combineProjectsWithHidden(ok(PROJECT_LIST), ok(shapeless), memory)
    assert.deepEqual(hiddenOf(res), [['r-hidden'], ['r-hidden']], JSON.stringify(shapeless))
    assert.deepEqual([...(memory.last ?? [])], ['r-hidden'])
    const fresh: HiddenRepoMemory = { last: null }
    assert.deepEqual(hiddenOf(combineProjectsWithHidden(ok(PROJECT_LIST), ok(shapeless), fresh)), [undefined, undefined])
    assert.equal(fresh.last, null, '한 번도 읽지 못했으면 모양 없는 응답이 빈 집합을 만들지 않는다')
  }
  // 빈 repos 배열은 올바른 응답이다: 숨긴 저장소가 없다는 뜻으로 기억을 바꾼다.
  const memory: HiddenRepoMemory = { last: new Set(['r-hidden']) }
  combineProjectsWithHidden(ok(PROJECT_LIST), ok({ repos: [] }), memory)
  assert.deepEqual([...(memory.last ?? [])], [])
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
