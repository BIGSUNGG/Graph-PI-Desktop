import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PiSession, TokenUsage, WorktreeView } from '../../../shared/contract/index.ts'
import {
  BOARD_METRICS,
  belongsToWorktree,
  clipText,
  clockOf,
  layoutBoard,
  sessionRows,
  shortModel,
  tokenK,
  type BoardChipNode,
  type BoardHubNode,
  type BoardLayout,
  type BoardSessionNode,
  type BoardWorktreeNode,
  type GroupView,
  type LayoutInput,
} from './layout.ts'

/**
 * 보드 좌표·계보 계산 회귀 테스트. `layout.ts` 는 DOM·store 의존이 없어 node 에서 그대로 돈다.
 * 계약: `PiSession.worktreeId` 는 세션 JSONL 헤더의 cwd 경로이고, 보드는 id 가 아니라 경로로 세션을 붙인다.
 */

function usage(input: number, output: number): TokenUsage {
  return { input, output, cacheRead: 0, cacheWrite: 0 }
}

function session(id: string, overrides: Partial<PiSession> = {}): PiSession {
  return {
    id,
    groupId: 'g1',
    title: id,
    worktreeId: null,
    model: null,
    state: 'done',
    startedAt: '2026-11-24T10:00:00.000Z',
    lastActivityAt: '2026-11-24T10:00:00.000Z',
    usage: usage(0, 0),
    parentSessionId: null,
    isAudit: false,
    isHub: false,
    filePath: null,
    pendingLaunch: false,
    ...overrides,
  }
}

function worktree(
  id: string,
  path: string | null,
  overrides: Partial<WorktreeView> = {},
): WorktreeView {
  return {
    id,
    groupId: 'g1',
    repo: 'repo',
    name: id,
    branch: 'main',
    parentWorktreeId: null,
    dirty: false,
    missing: false,
    path,
    ...overrides,
  }
}

const GROUP: GroupView = {
  id: 'g1',
  name: '알파',
  note: '',
  hubSessionId: 'hub',
}

function hubNodeOf(layout: BoardLayout): BoardHubNode {
  const found = layout.nodes.find((node): node is BoardHubNode => node.kind === 'hub')
  assert.ok(found !== undefined, '허브 카드가 없다')
  return found
}

function worktreeNodesOf(layout: BoardLayout): BoardWorktreeNode[] {
  return layout.nodes.filter((node): node is BoardWorktreeNode => node.kind === 'worktree')
}

test('belongsToWorktree: 같거나 하위 경로만 속하고 접미사만 겹치는 형제 폴더는 속하지 않는다', () => {
  // 구분자·대소문자·끝 구분자가 달라도 같은 경로다.
  assert.equal(belongsToWorktree('C:\\Repo\\Alpha', 'c:/repo/alpha/'), true)
  assert.equal(belongsToWorktree('C:/repo/alpha/packages/app', 'C:/repo/alpha'), true)
  // `alpha-x` 는 `alpha` 의 하위가 아니다(접두 비교는 구분자까지 포함해야 한다).
  assert.equal(belongsToWorktree('C:/repo/alpha-x', 'C:/repo/alpha'), false)
  assert.equal(belongsToWorktree('C:/repo/alpha-x/pkg', 'C:/repo/alpha'), false)
  assert.equal(belongsToWorktree(null, 'C:/repo/alpha'), false)
  assert.equal(belongsToWorktree('C:/repo/alpha', ''), false)
})

test('sessionRows: 부모-자식 계보를 depth·가이드로 펴고 허브·다른 워크트리 세션은 뺀다', () => {
  const sessions = [
    session('hub', { isHub: true, worktreeId: 'C:/repo/alpha' }),
    session('a', { worktreeId: 'C:\\repo\\alpha\\' }),
    session('b', {
      worktreeId: 'C:/repo/alpha/pkg',
      parentSessionId: 'a',
      startedAt: '2026-11-24T10:05:00.000Z',
    }),
    session('c', {
      worktreeId: 'C:/repo/alpha',
      parentSessionId: 'a',
      startedAt: '2026-11-24T10:06:00.000Z',
    }),
    session('d', { worktreeId: 'C:/repo/beta' }),
  ]

  const rows = sessionRows(sessions, 'C:/repo/alpha')
  assert.deepEqual(
    rows.map((row) => [row.session.id, row.depth, row.guide]),
    [
      ['a', 0, ''],
      ['b', 1, '├─ '],
      ['c', 1, '└─ '],
    ],
  )
})

test('layoutBoard: 허브 카드가 맨 위에 오고 워크트리 열 순서가 입력 순서를 따른다', () => {
  const wtA = worktree('wt-a', 'C:/repo/alpha')
  const wtB = worktree('wt-b', 'C:/repo/beta')
  const sessions = [
    session('hub', { isHub: true, title: '알파 관리', worktreeId: 'C:/groups/g1' }),
    session('a', { worktreeId: 'C:/repo/alpha' }),
    session('b', { worktreeId: 'C:/repo/beta', startedAt: '2026-11-24T10:05:00.000Z' }),
  ]
  const input: LayoutInput = { groups: [GROUP], worktrees: [wtA, wtB], sessions, collapsed: {} }

  const layout = layoutBoard(input)
  const hub = hubNodeOf(layout)
  assert.equal(hub.y, BOARD_METRICS.pad)
  assert.equal(hub.x, BOARD_METRICS.pad)
  assert.equal(hub.repoCount, 2)
  assert.ok(hub.y < Math.min(...worktreeNodesOf(layout).map((node) => node.y)))

  assert.deepEqual(
    worktreeNodesOf(layout).map((node) => node.worktree.id),
    ['wt-a', 'wt-b'],
  )
  const [first, second] = worktreeNodesOf(layout)
  assert.ok(first !== undefined && second !== undefined && first.x < second.x)

  // 같은 입력은 같은 좌표를 낸다(순수 함수).
  assert.deepEqual(layout, layoutBoard(input))

  // 열 순서는 입력 순서를 그대로 따른다(정렬로 흔들리지 않는다).
  const flipped = layoutBoard({ ...input, worktrees: [wtB, wtA] })
  assert.deepEqual(
    worktreeNodesOf(flipped).map((node) => node.worktree.id),
    ['wt-b', 'wt-a'],
  )
})

test('layoutBoard: 워크트리가 없으면 허브 카드 하나만 두고, 접힌 그룹은 빈 보드를 준다', () => {
  const sessions = [session('hub', { isHub: true, title: '알파 관리', worktreeId: 'C:/groups/g1' })]

  const onlyHub = layoutBoard({ groups: [GROUP], worktrees: [], sessions, collapsed: {} })
  assert.equal(onlyHub.nodes.length, 1)
  const hub = hubNodeOf(onlyHub)
  assert.equal(hub.x, BOARD_METRICS.pad)
  assert.equal(hub.width, 900 - BOARD_METRICS.pad * 2)
  assert.equal(hub.height, BOARD_METRICS.hubH)
  assert.equal(hub.repoCount, 0)
  assert.deepEqual([onlyHub.edges.length, onlyHub.markers.length], [0, 0])
  assert.deepEqual([onlyHub.width, onlyHub.height], [900, 480])

  // 그룹이 접히면 그릴 것이 없다(목업의 빈 보드 viewBox).
  assert.deepEqual(
    layoutBoard({ groups: [GROUP], worktrees: [], sessions, collapsed: { g1: true } }),
    { nodes: [], edges: [], markers: [], width: 900, height: 480 },
  )
})

test('layoutBoard: 감사 세션에는 AUDIT 마커와 감사 계보선이 붙고 실행 중이면 흐른다', () => {
  const sessions = [
    session('hub', { isHub: true, title: '알파 관리', worktreeId: 'C:/groups/g1' }),
    session('p', { worktreeId: 'C:/repo/alpha', state: 'running' }),
    session('au', {
      worktreeId: 'C:/repo/alpha',
      parentSessionId: 'p',
      isAudit: true,
      state: 'running',
      startedAt: '2026-11-24T10:05:00.000Z',
    }),
  ]
  const layout = layoutBoard({
    groups: [GROUP],
    worktrees: [worktree('wt-a', 'C:/repo/alpha')],
    sessions,
    collapsed: {},
  })

  assert.deepEqual(
    layout.markers.map((marker) => [marker.kind, marker.sessionId, marker.label]),
    [['audit', 'au', 'AUDIT']],
  )
  const auditEdges = layout.edges.filter((edge) => edge.kind === 'audit')
  assert.equal(auditEdges.length, 1)
  assert.equal(auditEdges[0]?.active, true)
})

test('clipText·shortModel·tokenK·clockOf 는 화면 표기 규칙을 지킨다', () => {
  assert.equal(clipText('abcdefg', 4), 'abc…')
  assert.equal(clipText('abc', 3), 'abc')
  assert.equal(shortModel('anthropic/claude-sonnet-4'), 'claude-sonnet-4')
  assert.equal(shortModel(null), '모델 미확인')
  assert.equal(tokenK(usage(1200, 800)), '2k')
  // 시각은 로컬 타임존에 따라 값이 달라지므로 형식만 고정한다.
  assert.match(clockOf('2026-11-24T10:00:00.000Z'), /^\d{2}:\d{2}$/)
  assert.equal(clockOf('날짜 아님'), '')
})

test('layoutBoard: 질의자는 허브 옆 질의 열로 서고 허브 폭이 그만큼 줄어든다', () => {
  const wtA = worktree('wt-a', 'C:/repo/alpha')
  const sessions = [
    session('hub', { isHub: true, title: '알파 관리', worktreeId: 'C:/groups/g1' }),
    session('a', { worktreeId: 'C:/repo/alpha' }),
    session('q1', { title: '로그인 조사', role: 'querier' }),
    session('q2', { title: '결제 조사', role: 'querier', startedAt: '2026-11-24T10:05:00.000Z' }),
  ]
  const layout = layoutBoard({ groups: [GROUP], worktrees: [wtA], sessions, collapsed: {} })
  const hub = hubNodeOf(layout)
  // 같은 입력에서 질의자만 빼면 허브가 질의 열 폭만큼 넓다.
  const withoutQueriers = layoutBoard({
    groups: [GROUP],
    worktrees: [wtA],
    sessions: sessions.filter((one) => one.role !== 'querier'),
    collapsed: {},
  })
  const querierSpace = BOARD_METRICS.querierW + BOARD_METRICS.querierGap
  assert.equal(hubNodeOf(withoutQueriers).width - hub.width, querierSpace)

  const column = layout.nodes.find((node) => node.kind === 'querier')
  assert.ok(column !== undefined && column.kind === 'querier')
  assert.equal(column.count, 2)
  assert.equal(column.x, hub.x + hub.width + BOARD_METRICS.querierGap)
  assert.equal(column.y, BOARD_METRICS.pad)
  assert.equal(
    column.height,
    BOARD_METRICS.querierHead + 2 * (BOARD_METRICS.querierCardH + BOARD_METRICS.querierRowGap),
  )

  // 질의자 카드는 워크트리 행이 아니라 질의 열 안에 선다.
  const cards = layout.nodes.filter(
    (node): node is BoardSessionNode => node.kind === 'session' && node.querier === true,
  )
  assert.deepEqual(cards.map((node) => node.session.id), ['q1', 'q2'])
  for (const card of cards) {
    assert.equal(card.columnX, column.x)
    assert.equal(card.columnWidth, column.width)
  }
  // 워크트리 열의 세션 수에는 질의자가 들어가지 않는다(질의 열에만 있다).
  const worktreeNodes = layout.nodes.filter((node): node is BoardWorktreeNode => node.kind === 'worktree')
  assert.deepEqual(worktreeNodes.map((node) => node.sessionCount), [1])
})

test('layoutBoard: 워크트리 없는 기획자·설계자는 허브 카드 아래 칩으로 서고 역할 라벨을 단다', () => {
  const wtA = worktree('wt-a', 'C:/repo/alpha')
  const sessions = [
    session('hub', { isHub: true, title: '알파 관리', worktreeId: 'C:/groups/g1' }),
    session('a', { worktreeId: 'C:/repo/alpha' }),
    session('wimpl', { role: 'implementer', title: '구현 세션', worktreeId: 'C:/repo/alpha' }),
    session('arch', {
      role: 'architect',
      title: '온보딩 설계',
      worktreeId: 'C:/groups/g1',
      startedAt: '2026-11-24T10:05:00.000Z',
    }),
    session('plan', { role: 'planner', title: '온보딩 명세', worktreeId: 'C:/groups/g1' }),
  ]
  const layout = layoutBoard({ groups: [GROUP], worktrees: [wtA], sessions, collapsed: {} })
  const hub = hubNodeOf(layout)
  const chips = layout.nodes.filter((node): node is BoardChipNode => node.kind === 'chip')
  assert.deepEqual(
    chips.map((chip) => [chip.session.id, chip.text]),
    [
      ['plan', '기획자 · 온보딩 명세'],
      ['arch', '설계자 · 온보딩 설계'],
    ],
  )
  for (const chip of chips) {
    assert.ok(chip.y >= hub.y + hub.height)
    assert.ok(chip.x >= hub.x && chip.x + chip.width <= hub.x + hub.width)
  }
  // 칩이 있는 만큼 컬럼이 아래로 내려가 칩과 겹치지 않는다.
  const wt = worktreeNodesOf(layout)[0]
  assert.ok(wt !== undefined && wt.y > Math.max(...chips.map((chip) => chip.y + chip.height)))
  // 워크트리에 속한 역할 세션은 칩이 아니라 워크트리 열에 선다.
  assert.deepEqual(
    layout.nodes.filter((node) => node.kind === 'session').map((node) => node.session.id),
    ['a', 'wimpl'],
  )
  // 워크트리 없는 구현자·역할 없는 세션은 칩이 아니다.
  const withOther = layoutBoard({
    groups: [GROUP],
    worktrees: [wtA],
    sessions: [
      ...sessions,
      session('lost', { title: '역할 없음', worktreeId: 'C:/groups/g1' }),
      session('orphan', { role: 'implementer', title: '떠도는 구현자', worktreeId: 'C:/groups/g1' }),
    ],
    collapsed: {},
  })
  assert.deepEqual(
    withOther.nodes.filter((node): node is BoardChipNode => node.kind === 'chip').map((node) => node.session.id),
    ['plan', 'arch'],
  )
})

test('layoutBoard: 워크트리가 없어도 기획자·설계자 칩이 허브 아래 줄에 줄바꿈되어 보인다', () => {
  const sessions = [
    session('hub', { isHub: true, title: '알파 관리', worktreeId: 'C:/groups/g1' }),
    ...Array.from({ length: 5 }, (_, index) =>
      session(`plan-${index}`, {
        role: index % 2 === 0 ? 'planner' : 'architect',
        title: `아주 긴 질문 해결을 위한 계획 문서 ${index}`,
        worktreeId: 'C:/groups/g1',
        startedAt: `2026-11-24T10:0${index}:00.000Z`,
      }),
    ),
  ]
  const layout = layoutBoard({ groups: [GROUP], worktrees: [], sessions, collapsed: {} })
  const hub = hubNodeOf(layout)
  const chips = layout.nodes.filter((node): node is BoardChipNode => node.kind === 'chip')
  assert.equal(chips.length, 5)
  for (const chip of chips) {
    assert.ok(chip.x >= hub.x && chip.x + chip.width <= hub.x + hub.width)
    assert.ok(chip.y >= hub.y + hub.height)
  }
  // 폭을 넘는 칩은 다음 줄로 내려간다.
  assert.ok(new Set(chips.map((chip) => chip.y)).size > 1)
  // 허브·질의 열과 달리 칩은 기본 보드 크기를 늘리지 않는다.
  assert.deepEqual([layout.width, layout.height], [900, 480])
})

test('layoutBoard: 워크트리가 없어도 질의자만 있으면 허브와 질의 열을 함께 그린다', () => {
  const sessions = [
    session('hub', { isHub: true, title: '알파 관리' }),
    session('q1', { title: '로그인 조사', role: 'querier' }),
  ]
  const layout = layoutBoard({ groups: [GROUP], worktrees: [], sessions, collapsed: {} })
  const hub = hubNodeOf(layout)
  const withoutQueriers = layoutBoard({
    groups: [GROUP],
    worktrees: [],
    sessions: [session('hub', { isHub: true, title: '알파 관리' })],
    collapsed: {},
  })
  assert.equal(
    hubNodeOf(withoutQueriers).width - hub.width,
    BOARD_METRICS.querierW + BOARD_METRICS.querierGap,
  )
  const column = layout.nodes.find((node) => node.kind === 'querier')
  assert.ok(column !== undefined && column.kind === 'querier')
  assert.equal(column.count, 1)
  assert.equal(layout.nodes.filter((node) => node.kind === 'session').length, 1)
})
