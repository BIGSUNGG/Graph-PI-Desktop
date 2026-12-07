import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentCommandRecord } from '../../shared/contract/harness.ts'
import {
  failPendingCommands,
  hubWorktreeRemover,
  ownedWorktreeName,
  planCommand,
  PROJECT_DELETING_FAILURE,
  runCommands,
  worktreeChangesFor,
  worktreeRemoveRefusal,
  WORKTREE_NOT_OWNED,
  WORKTREE_UNKNOWN,
  type CommandContext,
} from './commands.ts'

const CONTEXT: CommandContext = {
  worktreeName: (worktreeId) => (worktreeId === 'wt-1' ? '기능 A' : null),
  terminalForSession: (sessionId) => (sessionId === 'sess-1' ? 'term-1' : null),
}

function record(overrides: Partial<AgentCommandRecord>): AgentCommandRecord {
  return {
    type: 'command',
    id: 'cmd-1',
    groupId: 'g1',
    seq: 1,
    at: '2026-11-24T12:00:00.000Z',
    schemaVersion: 1,
    writer: 'hub',
    fromSessionId: 'hub',
    action: 'remove-worktree',
    target: 'wt-1',
    value: null,
    status: 'pending',
    result: null,
    createdAt: '2026-11-24T12:00:00.000Z',
    executedAt: null,
    ...overrides,
  }
}

test('보드에 있는 워크트리 삭제는 그대로 실행 계획이 된다', () => {
  assert.deepEqual(planCommand(record({}), CONTEXT), { action: 'remove-worktree', worktreeId: 'wt-1' })
})

test('없는 워크트리 삭제는 거부한다', () => {
  const plan = planCommand(record({ target: 'wt-9' }), CONTEXT)
  assert.equal(plan.action, 'refuse')
})

test('워크트리 이름 변경은 새 이름을 계획에 담는다', () => {
  assert.deepEqual(planCommand(record({ action: 'rename-worktree', value: ' 결제 ' }), CONTEXT), {
    action: 'rename-worktree',
    worktreeId: 'wt-1',
    name: '결제',
  })
})

test('빈 이름으로 바꾸려 하면 거부한다', () => {
  const plan = planCommand(record({ action: 'rename-worktree', value: '   ' }), CONTEXT)
  assert.equal(plan.action, 'refuse')
  assert.match(plan.action === 'refuse' ? plan.reason : '', /비어/)
})

test('세션 삭제는 알고 있는 터미널 id 를 함께 넘긴다', () => {
  assert.deepEqual(planCommand(record({ action: 'remove-session', target: 'sess-1' }), CONTEXT), {
    action: 'remove-session',
    sessionId: 'sess-1',
    terminalId: 'term-1',
  })
})

test('터미널을 모르는 세션 삭제는 terminalId null 로 남겨 실행기가 실패 처리한다', () => {
  const plan = planCommand(record({ action: 'remove-session', target: 'sess-2' }), CONTEXT)
  assert.deepEqual(plan, { action: 'remove-session', sessionId: 'sess-2', terminalId: null })
})

test('세션 이름 변경은 값이 있어야 한다', () => {
  assert.deepEqual(planCommand(record({ action: 'rename-session', target: 'sess-1', value: '리뷰' }), CONTEXT), {
    action: 'rename-session',
    sessionId: 'sess-1',
    name: '리뷰',
  })
  assert.equal(planCommand(record({ action: 'rename-session', target: 'sess-1', value: null }), CONTEXT).action, 'refuse')
})

test('허브는 자기 그룹이 소유한 워크트리만 지우고 이름을 바꾼다(검토 H-1)', async () => {
  const worktrees = [
    { id: 'wt-own', displayName: '내 것' },
    { id: 'wt-other', displayName: '다른 그룹 것' },
    { id: 'wt-main', displayName: '본 체크아웃', isMainWorktree: true },
  ]
  // wt-main 은 소유 목록에 잘못 들어 있어도 거부한다.
  const lookup = ownedWorktreeName(['wt-own', 'wt-main'], worktrees)
  assert.equal(lookup('wt-own'), '내 것')
  assert.equal(lookup('wt-other'), null)
  assert.equal(lookup('wt-main'), null)
  assert.equal(lookup('wt-none'), null)

  const context: CommandContext = { worktreeName: lookup, terminalForSession: () => null }
  const removed: string[] = []
  const renamed: string[] = []
  const appended: AgentCommandRecord[] = []
  const executed = await runCommands(
    [
      record({ id: 'c1', target: 'wt-own' }),
      record({ id: 'c2', target: 'wt-other' }),
      record({ id: 'c3', target: 'wt-main' }),
      record({ id: 'c4', action: 'rename-worktree', target: 'wt-other', value: '새 이름' }),
      record({ id: 'c5', action: 'rename-worktree', target: 'wt-own', value: '새 이름' }),
    ],
    context,
    {
      removeWorktree: async (id) => {
        removed.push(id)
        return { ok: true, result: undefined }
      },
      closeTerminal: async () => ({ ok: true, result: undefined }),
      renameWorktree: async (id) => {
        renamed.push(id)
      },
      renameSession: async () => undefined,
      append: async (item) => {
        appended.push(item)
      },
    },
  )
  assert.equal(executed, 5)
  assert.deepEqual(removed, ['wt-own'])
  assert.deepEqual(renamed, ['wt-own'])
  assert.deepEqual(
    appended.map((item) => [item.id, item.status]),
    [['c1', 'done'], ['c2', 'failed'], ['c3', 'failed'], ['c4', 'failed'], ['c5', 'done']],
  )
  assert.equal(appended[1]?.result, '이 그룹의 워크트리를 찾을 수 없습니다: wt-other')
})

test('새 그룹·새 세션 요청은 create 연결이 없으면 성공 처리하지 않고 거부한다', () => {
  for (const action of ['create-group', 'create-session'] as const) {
    const plan = planCommand(record({ action, target: '', value: '로그인' }), CONTEXT)
    assert.equal(plan.action, 'refuse')
    assert.match(plan.action === 'refuse' ? plan.reason : '', new RegExp(`${action} 요청을 실행하는 기능이 연결되지 않았습니다`))
  }
})

test('삭제 시작 시 pending 명령만 실패 처리한다(이미 처리된 것은 그대로)', () => {
  const at = '2026-12-06T12:00:00.000Z'
  const failed = failPendingCommands(
    [
      record({ id: 'a', status: 'pending' }),
      record({ id: 'b', status: 'done', result: '완료' }),
      record({ id: 'c', status: 'failed', result: '앞서 실패' }),
      record({ id: 'd', status: 'pending', action: 'create-session' }),
    ],
    PROJECT_DELETING_FAILURE,
    at,
  )
  assert.deepEqual(failed.map((item) => item.id), ['a', 'd'])
  assert.ok(failed.every((item) => item.status === 'failed' && item.result === '프로젝트를 삭제하는 중입니다.' && item.executedAt === at))
})

test('허브의 remove-worktree 는 강제로 지우고 성공했을 때만 그룹에서 연결을 끊는다(결정 36)', async () => {
  const calls: string[] = []
  const orca = {
    async removeWorktree(id: string, options?: { force?: boolean }) {
      calls.push(`rm ${id} force=${options?.force === true}`)
      return id === 'bad' ? { ok: false as const, error: 'busy' } : { ok: true as const, result: undefined }
    },
  }
  const groups = {
    async unlinkWorktree(id: string) {
      calls.push(`unlink ${id}`)
    },
  }
  const remove = hubWorktreeRemover(orca, groups)
  assert.deepEqual(await remove('wt1'), { ok: true, result: undefined })
  assert.deepEqual(await remove('bad'), { ok: false, error: 'busy' })
  assert.deepEqual(calls, ['rm wt1 force=true', 'unlink wt1', 'rm bad force=true'])
})

test('worktree:remove 소속 확인(결정 44): 프로젝트 그룹은 자기 워크트리만, 본 체크아웃·없는 그룹은 거부한다', () => {
  const groups = [
    { id: 'gp', projectId: 'p1', worktreeIds: ['wt-a', 'wt-main'] },
    { id: 'gq', projectId: 'p2', worktreeIds: ['wt-b'] },
    { id: 'g0', projectId: null, worktreeIds: ['wt-legacy'] },
  ];
  const worktrees = [
    { id: 'wt-a', displayName: 'a' },
    { id: 'wt-b', displayName: 'b' },
    { id: 'wt-main', displayName: 'main', isMainWorktree: true },
    { id: 'wt-free', displayName: 'free' },
  ];
  const ask = (groupId: string, worktreeId: string): string | null => worktreeRemoveRefusal({ groupId, worktreeId, groups, worktrees });
  assert.equal(ask('gp', 'wt-a'), null);
  assert.equal(ask('gp', 'wt-b'), `${WORKTREE_NOT_OWNED}: wt-b`); // 다른 프로젝트 그룹의 워크트리
  assert.equal(ask('gp', 'wt-main'), `${WORKTREE_NOT_OWNED}: wt-main`); // 소유 목록에 있어도 본 체크아웃은 거부
  assert.equal(ask('nope', 'wt-a'), `${WORKTREE_NOT_OWNED}: wt-a`);
});

test('worktree:remove 소속 확인(결정 50): Orca 스냅샷에 행이 없으면 본 체크아웃인지 알 수 없어 거부한다', () => {
  const groups = [
    { id: 'gp', projectId: 'p1', worktreeIds: ['wt-ghost'] },
    { id: 'g0', projectId: null, worktreeIds: [] as string[] },
  ];
  const worktrees = [{ id: 'wt-other', displayName: 'o' }];
  const ask = (groupId: string, worktreeId: string): string | null => worktreeRemoveRefusal({ groupId, worktreeId, groups, worktrees });
  assert.equal(ask('gp', 'wt-ghost'), WORKTREE_UNKNOWN); // 소유하지만 스냅샷에 없음
  assert.equal(ask('g0', 'wt-ghost2'), WORKTREE_UNKNOWN); // 프로젝트 없음 그룹, 소유 확인은 통과하지만 스냅샷에 없음
  assert.equal(ask('gp', 'wt-other'), `${WORKTREE_NOT_OWNED}: wt-other`); // 소유 확인이 먼저다
  assert.equal(ask('g0', 'wt-other'), null);
});

test('허브 remove-worktree 는 모든 그룹에서 소유한 워크트리만 허용한다(결정 50)', () => {
  const worktrees = [{ id: 'wt-a', displayName: 'a' }, { id: 'wt-b', displayName: 'b' }];
  const name = ownedWorktreeName(['wt-a', 'wt-ghost'], worktrees);
  assert.equal(name('wt-a'), 'a');
  assert.equal(name('wt-b'), null); // 소유하지 않은 워크트리
  assert.equal(name('wt-ghost'), null); // 스냅샷에 없음
});

test('worktree:remove 소속 확인(결정 44): 프로젝트 없음 그룹은 프로젝트 그룹이 쓰지 않는 워크트리만 다룬다', () => {
  const groups = [
    { id: 'gp', projectId: 'p1', worktreeIds: ['wt-a'] },
    { id: 'g0', projectId: null, worktreeIds: [] as string[] },
  ];
  const worktrees = [{ id: 'wt-a', displayName: 'a' }, { id: 'wt-free', displayName: 'free' }, { id: 'wt-main', displayName: 'm', isMainWorktree: true }];
  const ask = (worktreeId: string): string | null => worktreeRemoveRefusal({ groupId: 'g0', worktreeId, groups, worktrees });
  assert.equal(ask('wt-free'), null);
  assert.equal(ask('wt-a'), `${WORKTREE_NOT_OWNED}: wt-a`);
  assert.equal(ask('wt-main'), `${WORKTREE_NOT_OWNED}: wt-main`);
});

test('worktree:changes(UX-12): 소속 규칙을 어기면 거부하고 git 조회(read)를 부르지 않는다', async () => {
  const groups = [
    { id: 'gp', projectId: 'p1', worktreeIds: ['wt-a', 'wt-main', 'wt-ghost'] },
    { id: 'gq', projectId: 'p2', worktreeIds: ['wt-b'] },
  ]
  const worktrees = [
    { id: 'wt-a', displayName: 'a', path: 'C:/ws/a' },
    { id: 'wt-b', displayName: 'b', path: 'C:/ws/b' },
    { id: 'wt-main', displayName: 'main', path: 'C:/repo', isMainWorktree: true },
  ]
  const reads: string[] = []
  const read = async (path: string) => (reads.push(path), { kind: 'clean' } as const)
  const ask = (groupId: string, worktreeId: string) => worktreeChangesFor({ groupId, worktreeId, groups, worktrees, read })
  assert.deepEqual(await ask('gp', 'wt-b'), { ok: false, error: `${WORKTREE_NOT_OWNED}: wt-b` }) // 다른 프로젝트 그룹의 워크트리
  assert.deepEqual(await ask('gp', 'wt-main'), { ok: false, error: `${WORKTREE_NOT_OWNED}: wt-main` }) // 본 체크아웃
  assert.deepEqual(await ask('nope', 'wt-a'), { ok: false, error: `${WORKTREE_NOT_OWNED}: wt-a` }) // 없는 그룹
  assert.deepEqual(await ask('gp', 'wt-ghost'), { ok: false, error: WORKTREE_UNKNOWN }) // 소유하지만 Orca 목록에 행이 없음
  assert.deepEqual(reads, [])
})

test('worktree:changes(UX-12): 조회 경로는 요청이 아니라 Orca 목록의 그 행에서 읽고 결과를 그대로 돌려준다', async () => {
  const groups = [{ id: 'gp', projectId: 'p1', worktreeIds: ['wt-a', 'wt-b'] }]
  const worktrees = [
    { id: 'wt-a', displayName: 'a', path: 'C:/ws/a' },
    { id: 'wt-b', displayName: 'b', path: 'C:/ws/b' },
  ]
  const reads: string[] = []
  const read = async (path: string) => (reads.push(path), path === 'C:/ws/b' ? ({ kind: 'dirty' } as const) : ({ kind: 'clean' } as const))
  assert.deepEqual(await worktreeChangesFor({ groupId: 'gp', worktreeId: 'wt-b', groups, worktrees, read }), { ok: true, changes: { kind: 'dirty' } })
  assert.deepEqual(await worktreeChangesFor({ groupId: 'gp', worktreeId: 'wt-a', groups, worktrees, read }), { ok: true, changes: { kind: 'clean' } })
  assert.deepEqual(reads, ['C:/ws/b', 'C:/ws/a'])
})
