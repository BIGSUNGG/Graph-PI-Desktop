import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  SESSIONS_UNCHECKED_FALLBACK,
  UNREFLECTED_WIKI_WARNING,
  unreflectedWikiWarning,
  deleteRowsOf,
  dirtyWarning,
  groupDeleteStopMessage,
  groupOnlyStopMessage,
  mutationOf,
  rowMarks,
  runGroupDelete,
  runningSessionsWarning,
  sessionsStateOf,
  summarizeChanges,
  uncheckedWarning,
  type DeleteRow,
  type GroupDeleteDeps,
  type Mutation,
} from './group-delete.ts'
import { REQUEST_FAILED_MESSAGE } from './invoke.ts'

/**
 * 그룹 삭제 확인 대화상자의 규칙(UX-10). 화면은 이 결과를 그리기만 하므로 문구·순서·세기를 여기서 고정한다.
 * 실제 화면·Electron 동작은 `e2e/group-delete.spec.ts` 담당이다.
 */

const rows: DeleteRow[] = [
  { id: 'wt1', name: 'alpha', branch: 'feat/alpha', missing: false },
  { id: 'wt2', name: 'beta', branch: 'feat/beta', missing: false },
  { id: 'wt3', name: 'gamma', branch: 'feat/gamma', missing: false },
]

/* ── 행 목록 ───────────────────────────────────────────────────── */

test('행 이름은 그룹이 기록한 이름 → Orca 표시 이름 → id 순이고, Orca 에 없으면 없음이다', () => {
  const result = deleteRowsOf(
    { worktreeIds: ['a', 'b', 'c'], worktreeNames: { a: '그룹 이름' } },
    [
      { id: 'a', displayName: 'orca-a', branch: 'feat/a' },
      { id: 'b', displayName: 'orca-b', branch: 'feat/b' },
    ],
  )
  assert.deepEqual(result, [
    { id: 'a', name: '그룹 이름', branch: 'feat/a', missing: false },
    { id: 'b', name: 'orca-b', branch: 'feat/b', missing: false },
    { id: 'c', name: 'c', branch: '', missing: true },
  ])
})

/* ── 미커밋 변경 요약 ──────────────────────────────────────────── */

test('하나라도 답이 없으면 확인 중이고, 없는 행은 기다리지 않는다', () => {
  const ghost: DeleteRow = { id: 'wt9', name: 'ghost', branch: '', missing: true }
  const summary = summarizeChanges([...rows, ghost], { wt1: { kind: 'clean' }, wt2: { kind: 'dirty' } }, {})
  assert.equal(summary.checking, true) // wt3 는 답이 없다. 없는 행(wt9)은 기다리지 않는다.
  assert.deepEqual(summary.dirty, ['beta'])
  const done = summarizeChanges([...rows, ghost], { wt1: { kind: 'clean' }, wt2: { kind: 'dirty' }, wt3: { kind: 'absent' } }, {})
  assert.equal(done.checking, false)
})

test('모두 답했으면 변경이 있는 것과 읽지 못한 것을 목록 순서로 모은다', () => {
  const summary = summarizeChanges(
    rows,
    { wt1: { kind: 'unchecked', reason: 'git 없음' }, wt2: { kind: 'dirty' }, wt3: { kind: 'absent' } },
    {},
  )
  assert.deepEqual(summary, { checking: false, dirty: ['beta'], unchecked: [{ name: 'alpha', reason: 'git 없음' }] })
})

test('이미 지운 행은 경고에서 뺀다', () => {
  const summary = summarizeChanges(rows, { wt1: { kind: 'dirty' }, wt2: { kind: 'dirty' }, wt3: { kind: 'clean' } }, { wt1: 'removed' })
  assert.deepEqual(summary.dirty, ['beta'])
})

test('경고 문구: 개수·이름·사유를 보이고, 없으면 null 이다', () => {
  assert.equal(dirtyWarning([]), null)
  assert.equal(
    dirtyWarning(['alpha', 'beta']),
    '미커밋 변경이 있는 워크트리 2개(alpha, beta). 이 상태에서는 삭제가 거부될 수 있으니 먼저 커밋하거나 정리하세요.',
  )
  assert.equal(uncheckedWarning([]), null)
  assert.equal(
    uncheckedWarning([{ name: 'alpha', reason: 'git 없음' }]),
    '미커밋 변경을 확인하지 못한 워크트리 1개(alpha: git 없음). 변경이 있으면 삭제가 거부될 수 있습니다.',
  )
})

test('행 표시: 확인 중·미커밋·확인 못 함·지움·실패·없음', () => {
  const alpha: DeleteRow = { id: 'wt1', name: 'alpha', branch: 'feat/alpha', missing: false }
  const labels = (marks: ReturnType<typeof rowMarks>): string[] => marks.map((mark) => mark.label)
  assert.deepEqual(labels(rowMarks(alpha, undefined, undefined)), ['확인 중'])
  assert.deepEqual(rowMarks(alpha, { kind: 'clean' }, undefined), [])
  assert.deepEqual(labels(rowMarks(alpha, { kind: 'dirty' }, undefined)), ['미커밋'])
  const unchecked = rowMarks(alpha, { kind: 'unchecked', reason: '사유' }, undefined)
  assert.deepEqual(labels(unchecked), ['확인 못 함'])
  assert.equal(unchecked[0]?.title, '사유')
  assert.deepEqual(labels(rowMarks(alpha, { kind: 'dirty' }, 'failed')), ['미커밋', '실패'])
  assert.deepEqual(labels(rowMarks(alpha, { kind: 'dirty' }, 'removed')), ['지움'])
  assert.deepEqual(labels(rowMarks({ ...alpha, missing: true }, undefined, undefined)), ['없음'])
})

/* ── 실행 중 세션 ──────────────────────────────────────────────── */

test('세션 수 조회 답을 세션 상태로 바꾼다(0 도 읽은 값이다)', () => {
  assert.deepEqual(sessionsStateOf({ ok: true, runningSessions: 2, totalSessions: 4, unreflectedWiki: false }), { kind: 'ok', total: 4, running: 2, unreflectedWiki: false })
  assert.deepEqual(sessionsStateOf({ ok: true, runningSessions: 0, totalSessions: 0, unreflectedWiki: false }), { kind: 'ok', total: 0, running: 0, unreflectedWiki: false })
})

test('세션 수를 못 읽으면 0 이 아니라 확인 못 함이다(IPC 실패·거부 사유·빈 사유)', () => {
  assert.deepEqual(sessionsStateOf(null), { kind: 'unchecked', reason: REQUEST_FAILED_MESSAGE })
  assert.deepEqual(sessionsStateOf({ ok: false, error: '그룹을 찾을 수 없습니다.' }), { kind: 'unchecked', reason: '그룹을 찾을 수 없습니다.' })
  assert.deepEqual(sessionsStateOf({ ok: false, error: '' }), { kind: 'unchecked', reason: SESSIONS_UNCHECKED_FALLBACK })
})

test('실행 중 세션 경고: 있으면 개수, 못 읽으면 사유, 없거나 기다리는 중이면 null', () => {
  assert.equal(runningSessionsWarning('checking'), null)
  assert.equal(runningSessionsWarning({ kind: 'ok', total: 3, running: 0, unreflectedWiki: false }), null)
  assert.equal(
    runningSessionsWarning({ kind: 'ok', total: 3, running: 2, unreflectedWiki: false }),
    '실행 중인 세션이 2개 있습니다. 그룹을 지우면 이 그룹의 터미널이 닫혀 응답이 끊깁니다.',
  )
  assert.equal(
    runningSessionsWarning({ kind: 'unchecked', reason: REQUEST_FAILED_MESSAGE }),
    '실행 중 세션을 확인하지 못했습니다(요청을 보내지 못했습니다. 앱 연결을 확인하세요.)',
  )
})

test('Root 에 반영되지 않은 위키 경고: 확인된 참일 때만 보인다', () => {
  assert.equal(unreflectedWikiWarning({ kind: 'ok', total: 0, running: 0, unreflectedWiki: false }), null)
  assert.equal(unreflectedWikiWarning({ kind: 'ok', total: 0, running: 0, unreflectedWiki: true }), UNREFLECTED_WIKI_WARNING)
  assert.equal(unreflectedWikiWarning('checking'), null)
  assert.equal(unreflectedWikiWarning({ kind: 'unchecked', reason: 'x' }), null)
})

/* ── 중단 문구 ─────────────────────────────────────────────────── */

test('첫 워크트리에서 실패: 지운 것은 없음, 남은 것은 전부', () => {
  assert.equal(
    groupDeleteStopMessage({ failedName: 'alpha', reason: 'fake_refused: 거부', removed: [], remaining: ['alpha', 'beta', 'gamma'] }),
    '워크트리 alpha 삭제에 실패해 멈췄습니다: fake_refused: 거부. 지운 워크트리: 없음. 남은 워크트리: alpha, beta, gamma. ' +
      '그룹은 남아 있습니다. 다시 삭제를 누르면 남은 워크트리부터 이어서 지웁니다.',
  )
})

test('중간에서 실패: 지운 것과 남은 것(실패한 것 + 시도하지 않은 것)을 모두 적고, 사유 끝 마침표는 겹치지 않는다', () => {
  const message = groupDeleteStopMessage({ failedName: 'beta', reason: '잠겨 있습니다.', removed: ['alpha'], remaining: ['beta', 'gamma', 'delta'] })
  assert.match(message, /워크트리 beta 삭제에 실패해 멈췄습니다: 잠겨 있습니다\. 지운 워크트리: alpha\./u)
  assert.match(message, /남은 워크트리: beta, gamma, delta\./u)
  assert.doesNotMatch(message, /\.\./u)
})

test('워크트리는 모두 지웠는데 그룹이 실패: 지운 개수와 그룹만 다시 지운다는 안내', () => {
  assert.equal(
    groupOnlyStopMessage(3, '그룹을 찾을 수 없습니다'),
    '워크트리 3개는 모두 지웠지만 그룹을 지우지 못했습니다: 그룹을 찾을 수 없습니다. 다시 삭제를 누르면 그룹만 지웁니다.',
  )
  assert.equal(groupOnlyStopMessage(0, '실패'), '그룹을 지우지 못했습니다: 실패.')
})

/* ── 삭제 실행 ─────────────────────────────────────────────────── */

function recorder(options: { failWorktree?: string; failGroup?: boolean } = {}): { calls: string[]; deps: GroupDeleteDeps } {
  const calls: string[] = []
  const ok: Mutation = { ok: true }
  const deps: GroupDeleteDeps = {
    removeWorktree: async (id) => {
      calls.push(`rm ${id}`)
      return id === options.failWorktree ? { ok: false, reason: `${id} 거부` } : ok
    },
    deleteGroup: async () => {
      calls.push('group')
      return options.failGroup === true ? { ok: false, reason: '그룹 거부' } : ok
    },
    onRemoved: (id) => calls.push(`removed ${id}`),
    onFailed: (id) => calls.push(`failed ${id}`),
  }
  return { calls, deps }
}

function messageOf(result: Awaited<ReturnType<typeof runGroupDelete>>): string {
  assert.equal(result.kind, 'stopped')
  return result.kind === 'stopped' ? result.message : ''
}

test('목록 순서로 하나씩 지우고 마지막에 그룹을 지운다', async () => {
  const { calls, deps } = recorder()
  assert.deepEqual(await runGroupDelete(rows, new Set(), deps), { kind: 'deleted' })
  assert.deepEqual(calls, ['rm wt1', 'removed wt1', 'rm wt2', 'removed wt2', 'rm wt3', 'removed wt3', 'group'])
})

test('첫 실패에서 멈춘다: 다음 워크트리도 그룹도 건드리지 않고, 지운 것·남은 것을 알린다', async () => {
  const { calls, deps } = recorder({ failWorktree: 'wt2' })
  const result = await runGroupDelete(rows, new Set(), deps)
  assert.deepEqual(calls, ['rm wt1', 'removed wt1', 'rm wt2', 'failed wt2'])
  assert.match(messageOf(result), /wt2 거부\. 지운 워크트리: alpha\. 남은 워크트리: beta, gamma\./u)
})

test('이어서 삭제: 이미 지운 행은 건너뛰고 남은 것부터 지운다', async () => {
  const { calls, deps } = recorder()
  assert.deepEqual(await runGroupDelete(rows, new Set(['wt1']), deps), { kind: 'deleted' })
  assert.deepEqual(calls, ['rm wt2', 'removed wt2', 'rm wt3', 'removed wt3', 'group'])
})

test('이어서 삭제가 또 실패하면 앞서 지운 것과 이번에 지운 것이 모두 지운 목록에 들어간다', async () => {
  const { deps } = recorder({ failWorktree: 'wt3' })
  const result = await runGroupDelete(rows, new Set(['wt1']), deps)
  assert.match(messageOf(result), /지운 워크트리: alpha, beta\. 남은 워크트리: gamma\./u)
})

test('워크트리를 모두 지웠다면 그룹만 지운다. 그룹이 실패하면 그 사실을 알린다', async () => {
  const { calls, deps } = recorder({ failGroup: true })
  const result = await runGroupDelete(rows, new Set(['wt1', 'wt2', 'wt3']), deps)
  assert.deepEqual(calls, ['group'])
  assert.equal(messageOf(result), '워크트리 3개는 모두 지웠지만 그룹을 지우지 못했습니다: 그룹 거부. 다시 삭제를 누르면 그룹만 지웁니다.')
})

test('Orca 에 없는 행은 부르지 않는다. 워크트리가 없는 그룹은 그룹만 지운다', async () => {
  const { calls, deps } = recorder()
  const ghost: DeleteRow = { id: 'wt9', name: 'ghost', branch: '', missing: true }
  await runGroupDelete([ghost, ...rows.slice(0, 1)], new Set(), deps)
  assert.deepEqual(calls, ['rm wt1', 'removed wt1', 'group'])
  const empty = recorder()
  await runGroupDelete([], new Set(), empty.deps)
  assert.deepEqual(empty.calls, ['group'])
})

test('IPC 결과를 사유가 있는 결과로 바꾼다(null = 요청 실패, 사유 없는 거부는 대체 문구)', () => {
  assert.deepEqual(mutationOf(null, '대체'), { ok: false, reason: REQUEST_FAILED_MESSAGE })
  assert.deepEqual(mutationOf({ ok: false, error: '사유' }, '대체'), { ok: false, reason: '사유' })
  assert.deepEqual(mutationOf({ ok: false, error: null }, '대체'), { ok: false, reason: '대체' })
  // 빈 사유는 `멈췄습니다: .` 로 새지 않도록 대체 문구를 쓴다(UX-10 리뷰 L1).
  assert.deepEqual(mutationOf({ ok: false, error: '' }, '대체'), { ok: false, reason: '대체' })
  assert.deepEqual(mutationOf({ ok: true, error: null }, '대체'), { ok: true })
})
