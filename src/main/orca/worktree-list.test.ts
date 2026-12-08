import assert from 'node:assert/strict'
import test from 'node:test'
import type { OrcaRunResult } from './cli.ts'
import { createWorktreeLister, WORKTREE_LIST_LIMIT } from './worktree-list.ts'

function lister(results: OrcaRunResult<unknown>[]): { list: () => Promise<OrcaRunResult<unknown>>; calls: string[][]; logs: string[] } {
  const calls: string[][] = []
  const logs: string[] = []
  const queue = [...results]
  const list = createWorktreeLister({
    run: async (args) => {
      calls.push(args)
      return queue.shift() ?? { ok: false, error: 'no more results' }
    },
    warn: (message) => logs.push(message),
  })
  return { list, calls, logs }
}

test('인자에 --limit 을 넣고 결과는 그대로 돌려준다', async () => {
  const result = { worktrees: [{ id: 'w1' }], totalCount: 1, truncated: false }
  const { list, calls, logs } = lister([{ ok: true, result }])
  assert.deepEqual(await list(), { ok: true, result })
  assert.deepEqual(calls, [['worktree', 'list', '--limit', String(WORKTREE_LIST_LIMIT)]])
  assert.deepEqual(logs, [])
})

test('truncated 응답이면 로그를 남기고 잘린 상태가 이어지는 동안은 한 번만 남긴다', async () => {
  const cut = { ok: true as const, result: { worktrees: [], totalCount: 6000, truncated: true } }
  const whole = { ok: true as const, result: { worktrees: [], totalCount: 3, truncated: false } }
  const { list, logs } = lister([cut, cut, whole, cut])
  await list()
  await list()
  assert.equal(logs.length, 1)
  assert.match(logs[0] ?? '', /totalCount=6000/u)
  await list()
  await list()
  assert.equal(logs.length, 2)
})

test('실패 응답은 그대로 돌려주고 로그를 남기지 않는다', async () => {
  const { list, logs } = lister([{ ok: false, error: 'orca: down' }])
  assert.deepEqual(await list(), { ok: false, error: 'orca: down' })
  assert.deepEqual(logs, [])
})
