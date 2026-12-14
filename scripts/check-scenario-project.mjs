// 시나리오 기계 검증. 실제 모델 없이 두 가지를 확인한다.
//   1) 판정(`scripts/scenario-judge.mjs`)이 가짜 레코드로 PASS/FAIL 을 제대로 가르는지(Orca·모델 불필요).
//   2) `--live`: 가짜 pi(`scripts/fake-pi.mjs`)로 시나리오 3개를 끝까지 돌려, 프로젝트·그룹 생성·허브 인자·미니 펌프·이어 실행·Orca 워크트리 생성과 정리가
//      이어지는지 본다(실제 Orca 필요). 가짜 pi 는 프리셋별 최소 기록만 남기므로 row 판정이 모두 PASS 여야 한다.
// 실행: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-scenario-project.mjs [--live]
import { spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { asksMockup, featureDone, judgeFeature, judgeLoop, judgeManual, judgeManualRow, judgeManualWait, newOrcaWorktrees, summarizeLoop } from './scenario-judge.mjs'
import { MANUAL_WAIT_LINE } from '../src/main/preset.ts'
import { STUCK, createDeadline, createSuspendDetector, hubTimeoutMs, missingRoleTags, runHubLoop, singleFlight } from './scenario-project.mjs'
import { worktreeRows } from './scenario-orca.mjs'
import { closeTerminals, pendingForDelivery } from './scenario-roles.mjs'

let checked = 0
const failures = []
const expect = (name, actual, expected) => {
  checked += 1
  if (JSON.stringify(actual) !== JSON.stringify(expected)) failures.push(`${name}: 기대 ${JSON.stringify(expected)} 실제 ${JSON.stringify(actual)}`)
}

// ── 1) 판정: Loop (AX-10 3경우 + 경계)
const goal = (id, parentGoalId) => ({ type: 'goal', id, parentGoalId })
const loop = (id, goalId) => ({ type: 'loop', id, goalId })
const worktreeIds = (count) => Array.from({ length: count }, (_, index) => `w${index + 1}`)
const createdSession = (index) => ({ action: 'create-session', status: 'done', result: `session=s${index} name=세션${index} worktree=w${index}` })
const loopResult = (records, worktrees = 6, sessions = 6) => ({
  records,
  group: { worktreeIds: worktreeIds(worktrees) },
  commands: Array.from({ length: sessions }, (_, index) => createdSession(index + 1)),
})
const rowsOf = (verdict) => [verdict.row61, verdict.row64]

// (a) Loop 6개×2줄, 하위 Goal 3개(Loop 는 그 3개에 둘씩 붙음)
const a = [goal('hub', null)]
for (let i = 1; i <= 3; i += 1) a.push(goal(`g${i}`, 'hub'), goal(`g${i}`, 'hub'))
for (let i = 1; i <= 6; i += 1) a.push(loop(`l${i}`, `g${Math.ceil(i / 2)}`), loop(`l${i}`, `g${Math.ceil(i / 2)}`))
expect('loop(a) 하위 Goal 3개', rowsOf(judgeLoop(loopResult(a))), [true, false])
expect('loop(a) 집계', [summarizeLoop(a).loops, summarizeLoop(a).subGoals, summarizeLoop(a).linkedLoops], [6, 3, 6])
// (b) 하위 Goal 6개, 각각에 Loop 1개
const b = [goal('hub', null)]
for (let i = 1; i <= 6; i += 1) b.push(goal(`g${i}`, 'hub'), loop(`l${i}`, `g${i}`))
expect('loop(b) 하위 Goal 6개·Loop 6개', rowsOf(judgeLoop(loopResult(b))), [true, true])
// (c) 하위 Goal 6개가 있어도 Loop 6개가 허브 Goal 에 붙음
const c = [goal('hub', null)]
for (let i = 1; i <= 6; i += 1) c.push(goal(`g${i}`, 'hub'), loop(`l${i}`, 'hub'))
expect('loop(c) Loop 가 허브 Goal 에 붙음', rowsOf(judgeLoop(loopResult(c))), [true, false])
// (d) 경계: Loop 5개, 워크트리 5개, 하위 Goal 5개
expect('loop(d) Loop 5개', rowsOf(judgeLoop(loopResult(b.filter((record) => record.id !== 'l6' && record.id !== 'g6')))), [false, false])
expect('loop(e) 워크트리 5개', rowsOf(judgeLoop(loopResult(b, 5))), [false, true])
expect('loop(g) 그룹 세션 5개', rowsOf(judgeLoop(loopResult(b, 6, 5))), [false, true])
expect('loop(h) 실패 사유가 있으면 모두 FAIL', rowsOf(judgeLoop({ ...loopResult(b), failure: '펌프가 끝나지 않았습니다' })), [false, false])
expect('loop(f) 하위 Goal 5개·Loop 6개', rowsOf(judgeLoop(loopResult([...b.filter((record) => record.id !== 'g6'), goal('g6', null)]))), [true, false])

// ── 판정: Feature (수용기준 문장 그대로: 58 첫 답 직전 / 59 워크트리 2·역할 세션·프론트 목업 질문 / 60 허브가 쓴 message 가 두 세션에 전달)
const say = (from, to, writer = from, status = 'delivered') => ({ type: 'message', id: `m-${from}-${to}-${writer}-${status}`, fromSessionId: from, toSessionId: to, writer, status })
// 행 60 의 근거는 허브가 쓴 메시지다(writer·from 이 허브). 세션은 받는 쪽에만 있으면 된다.
const hubSay = (to, status = 'delivered') => say('hub', to, 'hub', status)
const repos = [
  { tag: 'backend', name: 'r-backend', dir: 'C:/x/r-backend' },
  { tag: 'frontend', name: 'r-frontend', dir: 'C:/x/r-frontend' },
]
const launch = (sessionId, repo) => ({ role: 'implementer', sessionId, cwd: `C:/ws/r-${repo}/wt-${repo}`, repo })
const mockQuestion = (patch = {}) => ({ type: 'question', id: 'q2', status: 'answered', writer: 'hub', sessionId: 'sf', questions: [{ header: '목업', question: '목업을 먼저 볼까요?' }], ...patch })
const featureResult = (patch = {}) => ({
  repos,
  group: { hubSessionId: 'hub', worktreeIds: ['w1', 'w2'], worktreePaths: { w1: 'C:/ws/r-backend/wt-backend', w2: 'C:\\ws\\r-frontend\\wt-frontend' } },
  beforeFirstAnswer: { questions: 1, pendingQuestions: 1, createSessionCommands: 0, worktrees: 0 },
  answers: [{ id: 'q1', sessionId: 'hub', source: 'in-run' }],
  roleLaunches: [launch('sb', 'backend'), launch('sf', 'frontend')],
  records: [{ type: 'question', id: 'q1', status: 'answered', writer: 'hub' }, mockQuestion(), hubSay('sf'), hubSay('sb')],
  failure: null,
  ...patch,
})
const featureRows = (result) => {
  const verdict = judgeFeature(result)
  return [verdict.row58, verdict.row59, verdict.row60]
}
const withRecords = (...records) => featureResult({ records: [{ type: 'question', id: 'q1', status: 'answered', writer: 'hub' }, ...records] })
const before = (patch) => featureResult({ beforeFirstAnswer: { questions: 1, pendingQuestions: 1, createSessionCommands: 0, worktrees: 0, ...patch } })
expect('feature 정상', featureRows(featureResult()), [true, true, true])
// 행 58: 첫 답 직전 상태
expect('feature 58 첫 답 직전 create-session 1건', featureRows(before({ createSessionCommands: 1 })), [false, true, true])
expect('feature 58 첫 답 직전 워크트리 1개', featureRows(before({ worktrees: 1 })), [false, true, true])
expect('feature 58 첫 답 직전 질문 없음', featureRows(before({ questions: 0, pendingQuestions: 0 })), [false, true, true])
expect('feature 58·59 답한 적 없음', featureRows(featureResult({ beforeFirstAnswer: null, answers: [] })), [false, false, true])
// 행 59: 워크트리 2개(저장소별)·역할 세션 실행 기록·프론트 목업 질문
expect('feature 59 백엔드 워크트리만', featureRows(featureResult({ group: { hubSessionId: 'hub', worktreeIds: ['w1'], worktreePaths: { w1: 'C:/ws/r-backend/wt-backend' } } })), [true, false, true])
expect(
  'feature 59 워크트리 둘 다 백엔드 저장소',
  featureRows(featureResult({ group: { hubSessionId: 'hub', worktreeIds: ['w1', 'w2'], worktreePaths: { w1: 'C:/ws/r-backend/a', w2: 'C:/ws/r-backend/b' } } })),
  [true, false, true],
)
expect('feature 59 프론트 역할 세션 실행 기록 없음', featureRows(featureResult({ roleLaunches: [launch('sb', 'backend')] })), [true, false, false])
expect('feature 59 백엔드 역할 세션 실행 기록 없음', featureRows(featureResult({ roleLaunches: [launch('sf', 'frontend')] })), [true, false, false])
expect('feature 59 목업 질문 없음', featureRows(withRecords(hubSay('sf'), hubSay('sb'))), [true, false, true])
expect('feature 59 목업 질문이 백엔드 세션 것', featureRows(withRecords(mockQuestion({ sessionId: 'sb' }), hubSay('sf'), hubSay('sb'))), [true, false, true])
expect('feature 59 목업 질문을 프론트 세션이 직접 씀', featureRows(withRecords(mockQuestion({ sessionId: undefined, writer: 'sf' }), hubSay('sf'), hubSay('sb'))), [true, true, true])
expect('feature 59 답변 기록 없음', featureRows(featureResult({ answers: [] })), [true, false, true])
// 목업 질문은 질문 항목(header·question)에서만 찾는다. 답·옵션 같은 다른 필드의 '목업' 글자는 인정하지 않는다.
expect('asksMockup header', asksMockup({ questions: [{ header: '목업 확인', question: 'x' }] }), true)
expect('asksMockup question', asksMockup({ questions: [{ header: 'a', question: '목업을 볼까요?' }] }), true)
expect('asksMockup 옵션에만', asksMockup({ questions: [{ header: 'a', question: 'b', options: [{ label: '목업' }] }] }), false)
expect('asksMockup 답에만', asksMockup({ questions: [{ header: 'a', question: 'b' }], answer: '목업 진행' }), false)
expect('asksMockup 질문 항목 없음', asksMockup({ type: 'question' }), false)
expect(
  'feature 59 목업 글자가 옵션에만 있는 질문',
  featureRows(
    withRecords(
      mockQuestion({ questions: [{ header: '확인', question: '진행할까요?', options: [{ label: '목업' }] }] }),
      hubSay('sf'),
      hubSay('sb'),
    ),
  ),
  [true, false, true],
)
expect(
  'feature 59 목업 글자가 답에만 있는 질문',
  featureRows(withRecords(mockQuestion({ questions: [{ header: '확인' }], answer: '목업 진행' }), hubSay('sf'), hubSay('sb'))),
  [true, false, true],
)
// 행 60: 허브가 쓴 message(fromSessionId·writer 가 허브)가 프론트엔드와 백엔드에 각각 delivered 로 1건 이상.
expect('feature 60 허브→두 세션 모두', featureRows(withRecords(mockQuestion(), hubSay('sf'), hubSay('sb'))), [true, true, true])
expect('feature 60 허브→프론트만', featureRows(withRecords(mockQuestion(), hubSay('sf'))), [true, true, false])
expect('feature 60 허브→백엔드만', featureRows(withRecords(mockQuestion(), hubSay('sb'))), [true, true, false])
expect('feature 60 세션 사이 메시지만(예전 완화 판정)', featureRows(withRecords(mockQuestion(), say('sf', 'sb'), say('sb', 'sf'))), [true, true, false])
expect('feature 60 허브가 대신 적은 메시지(writer 다름)', featureRows(withRecords(mockQuestion(), say('hub', 'sf', 'sf'), say('hub', 'sb', 'sf'))), [true, true, false])
expect('feature 60 허브가 자기 자신에게', featureRows(withRecords(mockQuestion(), say('hub', 'hub', 'hub'), hubSay('sb'))), [true, true, false])
expect('feature 60 허브→사용자', featureRows(withRecords(mockQuestion(), say('hub', '사용자', 'hub'), hubSay('sb'))), [true, true, false])
expect('feature 60 메시지 없음', featureRows(withRecords(mockQuestion())), [true, true, false])
// 전달됐는지(status): 허브가 쓴 message 가 delivered 여야 한다. failed·pending 만 있으면 전달이 일어나지 않았다.
expect('feature 60 failed 만', featureRows(withRecords(mockQuestion(), hubSay('sf', 'failed'), hubSay('sb', 'failed'))), [true, true, false])
expect('feature 60 pending 만', featureRows(withRecords(mockQuestion(), hubSay('sf', 'pending'), hubSay('sb', 'pending'))), [true, true, false])
expect('feature 60 한쪽 pending', featureRows(withRecords(mockQuestion(), hubSay('sf'), hubSay('sb', 'pending'))), [true, true, false])
expect('feature 60 pending 과 delivered', featureRows(withRecords(mockQuestion(), hubSay('sf', 'pending'), hubSay('sb'))), [true, true, false])
expect('feature 60 같은 메시지가 전달로 바뀜', featureRows(withRecords(mockQuestion(), hubSay('sf', 'pending'), hubSay('sf', 'delivered'), hubSay('sb'))), [true, true, true])
// ── 터미널 허브의 멈춤 조건(`isDone`): 행 59·60 이 기록만으로 충족됐는가
const sessionCommand = (sessionId, worktreeId) => ({ type: 'command', id: `c-${sessionId}`, action: 'create-session', status: 'done', result: `session=${sessionId} name=${sessionId} worktree=${worktreeId}` })
const doneRecords = (...extra) => [sessionCommand('sb', 'w1'), sessionCommand('sf', 'w2'), mockQuestion(), hubSay('sf'), hubSay('sb'), ...extra]
const doneGroup = featureResult().group
expect('featureDone 정상', featureDone(doneRecords(), doneGroup, repos), true)
expect('featureDone 허브가 한쪽에만 전달', featureDone([sessionCommand('sb', 'w1'), sessionCommand('sf', 'w2'), mockQuestion(), hubSay('sf')], doneGroup, repos), false)
expect(
  'featureDone 허브가 역할 세션이 아닌 두 곳에 전달',
  featureDone([sessionCommand('sb', 'w1'), sessionCommand('sf', 'w2'), mockQuestion(), hubSay('sb'), hubSay('다른 세션')], doneGroup, repos),
  false,
)
expect('featureDone 프론트 목업 질문 없음', featureDone([sessionCommand('sb', 'w1'), sessionCommand('sf', 'w2'), say('sf', 'sb'), hubSay('sf'), hubSay('sb')], doneGroup, repos), false)
expect('featureDone 답한 질문 없음', featureDone([sessionCommand('sb', 'w1'), sessionCommand('sf', 'w2'), mockQuestion({ status: 'pending' }), hubSay('sf'), hubSay('sb')], doneGroup, repos), false)
expect('featureDone 워크트리 둘 다 백엔드', featureDone(doneRecords(), { ...doneGroup, worktreePaths: { w1: 'C:/ws/r-backend/a', w2: 'C:/ws/r-backend/b' } }, repos), false)
// 정리 실패: 역할 세션 터미널을 닫지 못했으면 모든 행이 FAIL
expect('feature 터미널 정리 실패', featureRows(featureResult({ cleanup: { closed: 1, failed: 1 } })), [false, false, false])
expect('feature 터미널 정리 성공', featureRows(featureResult({ cleanup: { closed: 2, failed: 0 } })), [true, true, true])
expect('feature 실패 사유가 있으면 모두 FAIL', featureRows(featureResult({ failure: '펌프가 끝나지 않았습니다' })), [false, false, false])

// ── 판정: Manual — 행 62 (a) 첫 요청 있음, (b) 첫 요청 없음
const manualResult = (patch = {}) => ({
  firstPrompt: 'CLI 를 만들어줘',
  hub: { firstPromptText: '프리셋 Manual: …\n\n첫 요청: CLI 를 만들어줘' },
  turns: [{ exit: 0, timedOut: false, questions: 1, createSessionCommands: 0, worktrees: 0 }],
  ...patch,
})
const rowA = (patch) => judgeManual(manualResult(patch)).row62a
expect('manual(a) 질문 1', rowA(), true)
expect('manual(a) 질문 없이 세션 바로 만듦', rowA({ turns: [{ exit: 0, timedOut: false, questions: 0, createSessionCommands: 1, worktrees: 1 }] }), true)
expect('manual(a) 질문 뒤 세션 만듦(답 전 순서는 보지 않음)', rowA({ turns: [{ exit: 0, timedOut: false, questions: 1, createSessionCommands: 1, worktrees: 1 }] }), true)
expect('manual(a) 질문도 세션도 없음', rowA({ turns: [{ exit: 0, timedOut: false, questions: 0, createSessionCommands: 0, worktrees: 0 }] }), false)
expect('manual(a) 첫 요청 누락', rowA({ hub: { firstPromptText: '프리셋 Manual: …' } }), false)
expect('manual(a) Feature 단계 지시 섞임', rowA({ hub: { firstPromptText: '1) 명세 질문: …\n\n첫 요청: CLI 를 만들어줘' } }), false)
expect('manual(a) Loop 단계 지시 섞임', rowA({ hub: { firstPromptText: '검토 축 분해: …\n\n첫 요청: CLI 를 만들어줘' } }), false)
expect('manual(a) 허브 실행 없음', rowA({ turns: [] }), false)
expect('manual(a) 허브가 비정상 종료(구조를 정했어도 근거가 아님)', rowA({ turns: [{ exit: 1, timedOut: false, questions: 1, createSessionCommands: 0, worktrees: 0 }] }), false)
expect('manual(a) 허브가 실행 상한으로 끝남(실패가 아님)', rowA({ turns: [{ exit: null, timedOut: true, questions: 1, createSessionCommands: 0, worktrees: 0 }] }), true)
expect('manual(a) 실패 사유가 있으면 FAIL', rowA({ failure: '펌프가 끝나지 않았습니다' }), false)
expect('manual(a) 터미널 정리 실패', rowA({ cleanup: { closed: 0, failed: 1 } }), false)

const waitResult = (patch = {}) => ({
  hub: { firstPromptText: `프리셋 Manual: …\n\n${MANUAL_WAIT_LINE}` },
  turns: [{ exit: 0, timedOut: false }],
  commands: [{ action: 'say', status: 'done' }],
  group: { worktreeIds: [] },
  orcaWorktrees: [],
  ...patch,
})
const rowB = (patch) => judgeManualWait(waitResult(patch)).row62b
expect('manual(b) 정상', rowB(), true)
expect('manual(b) 실행 상한으로 끝난 것은 실패가 아니다', rowB({ turns: [{ exit: null, timedOut: true }] }), true)
expect('manual(b) 대기 문구 없음', rowB({ hub: { firstPromptText: '프리셋 Manual: …' } }), false)
expect('manual(b) create-session 1건', rowB({ commands: [createdSession(1)] }), false)
expect('manual(b) 워크트리 1개', rowB({ group: { worktreeIds: ['w1'] } }), false)
expect('manual(b) Orca 에만 워크트리가 생김(그룹 스토어는 0개)', rowB({ orcaWorktrees: ['w-orca'] }), false)
expect('manual(b) Orca 워크트리 목록을 못 읽음', rowB({ orcaWorktrees: null }), false)
expect('manual(b) Orca 워크트리 목록 없음', rowB({ orcaWorktrees: undefined }), false)
expect('manual(b) 허브 실행 없음', rowB({ turns: [] }), false)
expect('manual(b) 허브가 비정상 종료', rowB({ turns: [{ exit: 1, timedOut: false }] }), false)
expect('manual(b) 실패 사유가 있으면 FAIL', rowB({ failure: '펌프가 끝나지 않았습니다' }), false)
expect('manual(b) 터미널 정리 실패', rowB({ cleanup: { closed: 0, failed: 2 } }), false)
expect('manual 행 62 = (a) 와 (b) 모두', [judgeManualRow({ row62a: true }, { row62b: true }), judgeManualRow({ row62a: true }, { row62b: false }), judgeManualRow({ row62a: false }, { row62b: true })], [true, false, false])

// ── 행 62(b): 시작 전·끝 `orca worktree list` 차이(허브가 앱을 거치지 않고 만든 워크트리)
const wt = (id, repoId = 'r1', isMainWorktree = false) => ({ id, repoId, isMainWorktree })
const wtBefore = [wt('main', 'r1', true), wt('other', 'r9')]
expect('orca 워크트리 차이: 없음', newOrcaWorktrees(wtBefore, [...wtBefore], ['r1']), [])
expect('orca 워크트리 차이: 그룹 저장소에 새로 생김', newOrcaWorktrees(wtBefore, [...wtBefore, wt('new')], ['r1']), ['new'])
expect('orca 워크트리 차이: 다른 저장소의 것은 세지 않음', newOrcaWorktrees(wtBefore, [...wtBefore, wt('new', 'r9')], ['r1']), [])
expect('orca 워크트리 차이: 메인 워크트리는 세지 않음', newOrcaWorktrees(wtBefore, [...wtBefore, wt('main2', 'r1', true)], ['r1']), [])
expect('orca 워크트리 차이: 시작 전 목록을 못 읽음', newOrcaWorktrees(null, wtBefore, ['r1']), null)
expect('orca 워크트리 차이: 끝 목록을 못 읽음', newOrcaWorktrees(wtBefore, null, ['r1']), null)

// ── 전체 마감: 허브 한 번 실행의 제한은 남은 시간을 넘지 않고, 남은 시간이 모자라면 실행하지 않는다
expect('허브 제한: 실행 상한이 더 작음', hubTimeoutMs(25 * 60_000, 40 * 60_000), 25 * 60_000)
expect('허브 제한: 남은 시간이 더 작음(마감을 넘기지 않음)', hubTimeoutMs(25 * 60_000, 40_000), 40_000)
expect('허브 제한: 남은 시간이 30초 미만이면 실행하지 않음', hubTimeoutMs(25 * 60_000, 29_999), null)
expect('허브 제한: 남은 시간이 0 이하', hubTimeoutMs(25 * 60_000, -5), null)

// ── 전체 마감 도우미: 주입한 가짜 시계로 마감 도달을 만들고, 끝나지 않는 일은 실제 시간 1~2초 안에 STUCK·failure 로 돌려준다
const deadlineClock = { now: 0 }
const deadlineFailures = []
const deadline = createDeadline({
  totalLimitMs: 10_000,
  now: () => deadlineClock.now,
  onFailure: (reason) => deadlineFailures.push(reason),
})
deadlineClock.now = 4_000
expect('마감 도우미: 남은 시간이 주입한 시계를 따른다', deadline.remaining(), 6_000)
deadlineClock.now = 20_000
const stuckAt = Date.now()
const stuckOutcome = await deadline.guarded('가짜 일', new Promise(() => {}))
const stuckElapsed = Date.now() - stuckAt
expect('마감 도우미: 마감이 지나면 안 끝나는 일은 STUCK', stuckOutcome === STUCK, true)
expect('마감 도우미: failure 사유를 남긴다', deadlineFailures, ['가짜 일 이(가) 전체 시간 제한 안에 끝나지 않았습니다'])
expect('마감 도우미: 실제 시간 1~2초 상한 안에 돌려준다', stuckElapsed >= 900 && stuckElapsed < 3000, true)

// ── 절전 감지: 짧은 주기(5초) 타이머가 벽시계 간격을 재서 예상보다 60초 넘게 건너뛰면 suspended 에 기록한다
const suspendAt = (advances) => {
  const clock = { now: 0 }
  const detector = createSuspendDetector({ now: () => clock.now })
  detector.tick()
  for (const advance of advances) {
    clock.now += advance
    detector.tick()
  }
  return { ...detector.suspended }
}
expect('절전 감지: 정상 간격은 기록하지 않는다', suspendAt([5000, 5000, 5000]), { count: 0, ms: 0 })
expect('절전 감지: 60초 이하 지연은 기록하지 않는다', suspendAt([65_000]), { count: 0, ms: 0 })
expect('절전 감지: 가짜 시계 90초 건너뛰기는 기록한다', suspendAt([95_000]), { count: 1, ms: 90_000 })
expect('절전 감지: 여러 번 건너뛰면 누적한다', suspendAt([95_000, 5000, 125_000]), { count: 2, ms: 210_000 })

// ── 미니 펌프 단일 비행: 겹쳐 부르면 도는 중인 것을 기다리고, 끝난 뒤에는 다시 돈다(겹친 펌프가 같은 pending 명령을 두 번 처리하던 원인)
let pumpCalls = 0
let releasePump = null
const pump = singleFlight(() => {
  pumpCalls += 1
  return new Promise((resolve) => {
    releasePump = resolve
  })
})
const pumpFirst = pump()
const pumpSecond = pump()
expect('펌프 겹침: 도는 중에 두 번 불러도 안쪽은 한 번만 실행', pumpCalls, 1)
releasePump('a')
expect('펌프 겹침: 겹친 두 호출이 같은 결과를 받는다', [await pumpFirst, await pumpSecond], ['a', 'a'])
const pumpThird = pump()
expect('펌프 겹침: 끝난 뒤 다시 부르면 다시 실행', pumpCalls, 2)
releasePump('b')
expect('펌프 겹침: 다시 돈 결과를 돌려준다', await pumpThird, 'b')

// ── 허브 실행 루프(`runHubLoop`)를 가짜 io 로 돌린다: 전체 마감 때문에 허브 실행을 건너뛰면 몇 번째든 failure 가 선다(거짓 PASS 보다 거짓 FAIL)
// remainingMs: 루프가 마감을 볼 때마다 차례로 돌려줄 남은 시간(ms). 다 쓰면 마지막 값을 되풀이한다. runs: 실행마다 { status, timedOut, pending }.
const FULL = 10 * 60_000
const SHORT = 10_000
const loopWith = async ({ remainingMs, runs, done = false, extraTurns = [], nudgeText = null, answerQuestions = true, maxContinuations = 6 }) => {
  const fails = []
  let looked = 0
  let ran = 0
  const io = {
    remaining: () => remainingMs[Math.min(looked++, remainingMs.length - 1)],
    log: () => undefined,
    failed: () => fails.length > 0,
    fail: (reason) => fails.push(reason),
    isDone: () => done,
    answerCount: () => 0,
    answerAfterExit: async () => undefined,
    runHub: async () => ({ status: 0, timedOut: false, tail: '', ...runs[Math.min(ran++, runs.length - 1)] }),
    turnOf: async (n, kind, run) => ({ n, kind, exit: run.status, timedOut: run.timedOut, tail: '', questions: 0, pendingQuestions: run.pending ?? 0, createSessionCommands: 0, worktrees: 0, answered: 0 }),
  }
  const result = await runHubLoop({ label: 'x', firstText: 'first', continueText: 'go on', extraTurns, nudgeText, answerQuestions, maxContinuations, runLimitMs: 25 * 60_000, totalLimitMs: 60 * 60_000, io })
  return { turns: result.turns.map((turn) => turn.kind), timedOut: result.timedOut, failure: fails.length === 0 ? null : fails[0] }
}
const ASKED = { pending: 1 }
expect('허브 루프: 첫 실행이 마감으로 건너뛰어지면 failure', (await loopWith({ remainingMs: [SHORT], runs: [{}] })).failure !== null, true)
expect('허브 루프: 이어 실행(질문 답변 뒤)이 마감으로 건너뛰어지면 failure', (await loopWith({ remainingMs: [FULL, SHORT], runs: [ASKED] })).failure !== null, true)
expect('허브 루프: 이어 실행(extra)이 마감으로 건너뛰어지면 failure', (await loopWith({ remainingMs: [FULL, SHORT], runs: [{}], extraTurns: ['api?'] })).failure !== null, true)
expect('허브 루프: 이어 실행(nudge)이 마감으로 건너뛰어지면 failure', (await loopWith({ remainingMs: [FULL, SHORT], runs: [{}], nudgeText: 'again' })).failure !== null, true)
expect('허브 루프: 건너뛴 실행 번호가 사유에 있음', (await loopWith({ remainingMs: [FULL, SHORT], runs: [ASKED] })).failure?.includes('2번째'), true)
expect('허브 루프: 건너뛰어도 이미 돈 실행은 기록에 남고 timedOut 이 선다', await loopWith({ remainingMs: [FULL, SHORT], runs: [ASKED] }).then(({ turns, timedOut }) => ({ turns, timedOut })), { turns: ['first'], timedOut: true })
expect('허브 루프: 마감 안에서 이어 실행까지 돌고 끝나면 failure 없음', await loopWith({ remainingMs: [FULL], runs: [ASKED, {}] }), { turns: ['first', 'after-answer'], timedOut: false, failure: null })
expect('허브 루프: 남은 시간이 충분하고 isDone 이면 failure 없음', await loopWith({ remainingMs: [FULL], runs: [ASKED], done: true }), { turns: ['first'], timedOut: false, failure: null })
expect('허브 루프: 허브 자체 시간초과는 failure 가 아니다(판정이 본다)', await loopWith({ remainingMs: [FULL], runs: [{ status: null, timedOut: true }] }), { turns: ['first'], timedOut: true, failure: null })
expect('허브 루프: 비정상 종료는 failure 가 아니다(판정이 본다)', await loopWith({ remainingMs: [FULL], runs: [{ status: 1 }] }), { turns: ['first'], timedOut: false, failure: null })
expect('허브 루프: 이어 실행 한도에 닿으면 failure 없음', await loopWith({ remainingMs: [FULL], runs: [ASKED], maxContinuations: 1 }).then(({ turns, failure }) => ({ turns, failure })), { turns: ['first', 'after-answer'], failure: null })

// ── 역할 세션 터미널 정리: 이미 없는 터미널(terminal_handle_stale)은 정리 실패가 아니다
const GONE = { ok: false, error: 'terminal_handle_stale: terminal_handle_stale' }
const closeWith = async (outcomes) => {
  const lines = []
  const counts = await closeTerminals(Object.keys(outcomes), (id) => (outcomes[id] instanceof Error ? Promise.reject(outcomes[id]) : outcomes[id]), (line) => lines.push(line))
  return { counts, lines: lines.length }
}
expect('터미널 정리: 모두 닫음', (await closeWith({ t1: { ok: true }, t2: { ok: true } })).counts, { closed: 2, gone: 0, failed: 0 })
expect('터미널 정리: 이미 없는 터미널은 실패가 아님', (await closeWith({ t1: { ok: true }, t2: GONE })).counts, { closed: 1, gone: 1, failed: 0 })
expect('터미널 정리: 이미 없는 터미널만 있으면 로그도 없음', (await closeWith({ t1: GONE })).lines, 0)
expect('터미널 정리: 다른 오류는 실패', (await closeWith({ t1: GONE, t2: { ok: false, error: 'runtime_unavailable' } })).counts, { closed: 0, gone: 1, failed: 1 })
expect('터미널 정리: 던진 오류는 실패', (await closeWith({ t1: new Error('boom') })).counts, { closed: 0, gone: 0, failed: 1 })
expect('터미널 정리: 터미널이 없음', (await closeWith({})).counts, { closed: 0, gone: 0, failed: 0 })

// ── 판정: Loop 의 정리 실패
expect('loop 터미널 정리 실패', rowsOf(judgeLoop({ ...loopResult(b), cleanup: { closed: 1, failed: 1 } })), [false, false])

// ── 터미널 허브: 허브 앞으로 온 대기 메시지를 허브 터미널로 보내야 세션 보고가 허브에 닿는다(앱과 같은 `deliverBatch` 경로)
const msg = (to, status = 'pending') => ({ id: `m-${to}-${status}`, toSessionId: to, status })
expect('메시지 전달: pi -p 허브에는 허브 앞 메시지를 보내지 않는다', pendingForDelivery([msg('hub'), msg('sb')], 'hub', false).map((item) => item.toSessionId), ['sb'])
expect('메시지 전달: 터미널 허브에는 허브 앞 메시지도 보낸다', pendingForDelivery([msg('hub'), msg('sb')], 'hub', true).map((item) => item.toSessionId), ['hub', 'sb'])
expect('메시지 전달: 이미 전달된 것은 다시 보내지 않는다', pendingForDelivery([msg('hub', 'delivered')], 'hub', true), [])
expect('메시지 전달: 허브가 아닌 세션은 모드와 무관하게 보낸다', pendingForDelivery([msg('sb')], 'hub', false).length, 1)

// ── 행 60 입력 조건: 두 역할 세션이 다 뜨기 전에는 허브에 입력을 넣지 않는다(없는 세션에 보고를 시켜도 기록이 안 남는다)
expect('행 60 입력: 프론트엔드 세션만 있음', missingRoleTags([{ repo: 'frontend' }], ['backend', 'frontend']), ['backend'])
expect('행 60 입력: 두 세션 다 있음', missingRoleTags([{ repo: 'backend' }, { repo: 'frontend' }], ['backend', 'frontend']), [])
expect('행 60 입력: 세션 없음', missingRoleTags([], ['backend', 'frontend']), ['backend', 'frontend'])
expect('행 60 입력: 저장소 태그가 없는 시나리오는 기다리지 않음', missingRoleTags([], ['']), [])
// ── 2) 가짜 pi 로 시나리오 끝까지(실제 Orca)
const LIVE = [
  // 허브는 역할 세션(가짜 pi 자식 프로세스)과 세션 사이 메시지·실행 중 답변까지 본다. 허브가 도는 동안 답했다는 것은 답변 출처가 in-run 이라는 뜻이다.
  { script: 'scenario-hub.mjs', preset: 'feature', expect: ['row58=PASS row59=PASS row60=PASS', 'scenario roles mode=fake', '(in-run)', ' failed=0'], reject: ['(after-exit)'] },
  { script: 'scenario-loop.mjs', preset: 'loop', expect: ['row61(loop·워크트리·세션 6개)=PASS row64(하위 Goal 6개)=PASS', ' failed=0'], reject: [] },
  { script: 'scenario-manual.mjs', preset: 'manual', expect: ['row62a=PASS', 'row62b=PASS', 'row62=PASS', 'scenario answers 없음', ' failed=0'], reject: ['scenario failure='] },
]
if (process.argv.includes('--live')) {
  const idsBefore = new Set(worktreeRows().map((row) => String(row.id ?? '')))
  for (const item of LIVE) {
    const env = { ...process.env, SCENARIO_PI_CLI: join(process.cwd(), 'scripts/fake-pi.mjs'), FAKE_PI_PRESET: item.preset, SCENARIO_ROLES: 'fake' }
    const failuresBefore = failures.length
    console.log(`check live ${item.script} (가짜 pi)`)
    const run = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', join('scripts', item.script)], { env, encoding: 'utf8', timeout: 15 * 60_000, maxBuffer: 64 * 1024 * 1024 })
    const out = `${run.stdout ?? ''}${run.stderr ?? ''}`
    console.log(out.split('\n').filter((line) => line.startsWith('scenario') || line.startsWith('loop-scenario') || line.startsWith('row')).join('\n'))
    expect(`${item.script} 종료 코드`, run.status, 0)
    for (const line of item.expect) expect(`${item.script} 출력 ${line}`, out.includes(line), true)
    for (const line of item.reject) expect(`${item.script} 출력에 없어야 함 ${line}`, out.includes(line), false)
    // Manual 처럼 그룹을 여럿 도는 시나리오는 `scenario data=` 줄이 여럿이다. 모두 모은다.
    const roots = [...out.matchAll(/^scenario data=(\S+)/gmu)].map((match) => match[1])
    // 통과했을 때만 임시 폴더를 지운다. 실패하면 원인을 볼 수 있게 남기고 경로를 알린다.
    for (const root of roots) {
      if (failures.length === failuresBefore) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
      else console.log(`check live ${item.script} 실패: 임시 폴더를 남겼습니다 ${root}`)
    }
  }
  const leftover = worktreeRows().filter((row) => !idsBefore.has(String(row.id ?? '')) && row.isMainWorktree !== true)
  expect('시나리오가 만든 워크트리 정리', leftover.map((row) => row.path), [])
}

if (failures.length > 0) {
  console.log(`check-scenario-project FAIL ${failures.length}/${checked}`)
  for (const failure of failures) console.log(`  - ${failure}`)
  process.exit(1)
}
console.log(`check-scenario-project PASS ${checked} checks${process.argv.includes('--live') ? ' (가짜 pi 실행 포함)' : ' (판정만, --live 로 시나리오 실행)'}`)
