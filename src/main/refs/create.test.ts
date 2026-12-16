import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRef, refTarget } from './create.ts'
import { EMPTY_WORKTREE_SNAPSHOT } from '../../shared/contract/worktrees.ts'
import type { WorktreeSnapshot, WorktreeRow } from '../../shared/contract/worktrees.ts'
import type { RunResult } from '../run-result.ts'


type CreateInput = { repoPath: string; name: string; branch: string; base: string; groupFolder: string; repoFolderName: string }

function tree(partial: Partial<WorktreeRow> & { id: string }): WorktreeRow {
  return {
    id: partial.id,
    displayName: partial.displayName ?? partial.id,
    branch: partial.branch ?? 'main',
    path: partial.path ?? `C:/wt/${partial.id}`,
    repoId: partial.repoId ?? 'C:/repo',
    parentWorktreeId: partial.parentWorktreeId ?? null,
    isMainWorktree: partial.isMainWorktree ?? false,
  }
}

function snapshot(worktrees: WorktreeRow[]): WorktreeSnapshot {
  return { ...EMPTY_WORKTREE_SNAPSHOT, worktrees }
}

test('refTarget 는 그룹 워크트리의 repoId 와 branch 를 고른다', () => {
  const snap = snapshot([tree({ id: 'a', repoId: 'C:/repo', branch: 'refs/heads/feature/web' })])
  assert.deepEqual(refTarget(snap, ['a']), { repo: 'C:/repo', base: 'refs/heads/feature/web' })
})

test('refTarget 는 그룹에 워크트리가 없으면 저장소를 모르므로 repo 를 null 로 두고 main 을 쓴다', () => {
  assert.deepEqual(refTarget(snapshot([]), []), { repo: null, base: 'main' })
})

test('createRef 는 워크트리 외 종류를 거부한다(없는 파일·폴더를 만들지 않는다)', async () => {
  const calls: CreateInput[] = []
  const worktrees = {
    createWorktree: async (input: CreateInput): Promise<RunResult<WorktreeRow>> => {
      calls.push(input)
      return { ok: true, result: tree({ id: 'new', displayName: input.name, path: 'C:/wt/new' }) }
    },
  }
  for (const kind of ['branch', 'path', 'project'] as const) {
    const result = await createRef(worktrees as never, { kind, handle: 'web', repo: 'C:/repo', base: 'main', groupFolder: 'C:/group' })
    assert.equal(result.candidate, null)
    assert.equal(result.error, '워크트리 참조만 만들 수 있습니다')
  }
  assert.equal(calls.length, 0)
})

test('createRef 는 저장소를 모르면 만들지 않는다', async () => {
  const result = await createRef({} as never, { kind: 'worktree', handle: 'web', repo: null, base: 'main', groupFolder: 'C:/group' })
  assert.equal(result.candidate, null)
  assert.equal(result.error, '저장소를 알 수 없어 워크트리를 만들 수 없습니다')
})

test('createRef 는 워크트리가 만들어지면 후보를 돌려준다', async () => {
  let seen: CreateInput | null = null
  const worktrees = {
    createWorktree: async (input: CreateInput): Promise<RunResult<WorktreeRow>> => {
      seen = input
      return { ok: true, result: tree({ id: 'new', displayName: input.name, path: 'C:/wt/new' }) }
    },
  }
  const result = await createRef(worktrees as never, { kind: 'worktree', handle: 'web', repo: 'C:/repo', base: 'main', groupFolder: 'C:/group' })
  assert.deepEqual(seen, { repoPath: 'C:/repo', name: 'web', branch: 'web', base: 'main', groupFolder: 'C:/group', repoFolderName: 'repo' })
  assert.deepEqual(result, {
    candidate: { kind: 'worktree', handle: 'web', label: 'web', detail: 'C:/wt/new' },
    worktreeId: 'new',
    error: null,
  })
})

test('createRef 는 워크트리 실패를 그대로 전한다', async () => {
  const worktrees = {
    createWorktree: async (): Promise<RunResult<WorktreeRow>> => ({ ok: false, error: '실패' }),
  }
  const result = await createRef(worktrees as never, { kind: 'worktree', handle: 'web', repo: 'C:/repo', base: 'main', groupFolder: 'C:/group' })
  assert.equal(result.candidate, null)
  assert.equal(result.error, '실패')
})
