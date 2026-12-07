import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { IpcChannel, WorktreeChanges } from '../../../shared/contract/index.ts'
import { CHANGES_REQUEST_FAILED, changesOf, readWorktreeChanges } from './worktree-changes.ts'

/**
 * 삭제 확인 대화상자가 읽는 미커밋 변경 답의 해석(워크트리 삭제·그룹 삭제 공용).
 * IPC 가 실패하거나 main 이 거부하면 깨끗하다고 읽지 않고 `unchecked` 로 남겨 같은 경고 경로를 탄다.
 */

function installApi(invoke: (channel: IpcChannel, request: unknown) => Promise<unknown>): void {
  Object.defineProperty(globalThis, 'window', { value: { api: { invoke } }, configurable: true })
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window')
})

test('답이 없으면(null) 확인하지 못한 것이다', () => {
  assert.deepEqual(changesOf(null), { kind: 'unchecked', reason: CHANGES_REQUEST_FAILED })
})

test('main 이 거부하면 그 사유로 확인하지 못한 것이다', () => {
  assert.deepEqual(changesOf({ ok: false, error: '워크트리를 찾을 수 없습니다' }), { kind: 'unchecked', reason: '워크트리를 찾을 수 없습니다' })
})

test('main 의 답은 그대로 쓴다', () => {
  const dirty: WorktreeChanges = { kind: 'dirty' }
  assert.deepEqual(changesOf({ ok: true, changes: dirty }), dirty)
})

test('readWorktreeChanges 는 그룹과 워크트리를 worktree:changes 로 묻는다', async () => {
  const seen: { channel: IpcChannel; request: unknown }[] = []
  installApi(async (channel, request) => {
    seen.push({ channel, request })
    return { ok: true, changes: { kind: 'clean' } }
  })
  assert.deepEqual(await readWorktreeChanges('g1', 'wt1'), { kind: 'clean' })
  assert.deepEqual(seen, [{ channel: 'worktree:changes', request: { groupId: 'g1', worktreeId: 'wt1' } }])
})

test('readWorktreeChanges: 앱 API 가 없거나 IPC 가 던지면 확인하지 못한 것이다', async () => {
  assert.deepEqual(await readWorktreeChanges('g1', 'wt1'), { kind: 'unchecked', reason: CHANGES_REQUEST_FAILED })
  installApi(async () => {
    throw new Error('ipc down')
  })
  assert.deepEqual(await readWorktreeChanges('g1', 'wt1'), { kind: 'unchecked', reason: CHANGES_REQUEST_FAILED })
})
