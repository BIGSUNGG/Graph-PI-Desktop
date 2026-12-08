// 시나리오 기계 검증. 실제 모델 없이 두 가지를 확인한다.
//   1) 판정(`scripts/scenario-judge.mjs`)이 가짜 레코드로 PASS/FAIL 을 제대로 가르는지(Orca·모델 불필요).
//   2) `--live`: 가짜 pi(`scripts/fake-pi.mjs`)로 시나리오 3개를 끝까지 돌려, 프로젝트·그룹 생성·허브 인자·미니 펌프·이어 실행·Orca 워크트리 생성과 정리가
//      이어지는지 본다(실제 Orca 필요). 가짜 pi 는 프리셋별 최소 기록만 남기므로 row 판정이 모두 PASS 여야 한다.
// 실행: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-scenario-project.mjs [--live]
import { spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { judgeFeature, judgeLoop, judgeManual, summarizeLoop } from './scenario-judge.mjs'
import { worktreeRows } from './scenario-orca.mjs'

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

// ── 판정: Feature (수용기준 문장 그대로: 58 첫 답 직전 / 59 워크트리 2·역할 세션·프론트 목업 질문 / 60 역할 세션 사이 message)
const say = (from, to, writer = from) => ({ type: 'message', id: `m-${from}-${to}-${writer}`, fromSessionId: from, toSessionId: to, writer, status: 'delivered' })
const repos = [
  { tag: 'backend', name: 'r-backend', dir: 'C:/x/r-backend' },
  { tag: 'frontend', name: 'r-frontend', dir: 'C:/x/r-frontend' },
]
const launch = (sessionId, repo) => ({ role: 'implementer', sessionId, cwd: `C:/ws/r-${repo}/wt-${repo}`, repo })
const mockQuestion = (patch = {}) => ({ type: 'question', id: 'q2', status: 'answered', writer: 'hub', sessionId: 'sf', questions: [{ header: '목업' }], ...patch })
const featureResult = (patch = {}) => ({
  repos,
  group: { hubSessionId: 'hub', worktreeIds: ['w1', 'w2'], worktreePaths: { w1: 'C:/ws/r-backend/wt-backend', w2: 'C:\\ws\\r-frontend\\wt-frontend' } },
  beforeFirstAnswer: { questions: 1, pendingQuestions: 1, createSessionCommands: 0, worktrees: 0 },
  answers: [{ id: 'q1', sessionId: null, source: 'in-run' }],
  roleLaunches: [launch('sb', 'backend'), launch('sf', 'frontend')],
  records: [{ type: 'question', id: 'q1', status: 'answered', writer: 'hub' }, mockQuestion(), say('sf', 'sb')],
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
expect('feature 59 목업 질문 없음', featureRows(withRecords(say('sf', 'sb'))), [true, false, true])
expect('feature 59 목업 질문이 백엔드 세션 것', featureRows(withRecords(mockQuestion({ sessionId: 'sb' }), say('sf', 'sb'))), [true, false, true])
expect('feature 59 목업 질문을 프론트 세션이 직접 씀', featureRows(withRecords(mockQuestion({ sessionId: undefined, writer: 'sf' }), say('sf', 'sb'))), [true, true, true])
expect('feature 59 답변 기록 없음', featureRows(featureResult({ answers: [] })), [true, false, true])
// 행 60: 한 역할 세션 → 다른 역할 세션 message (writer·from 이 보낸 세션)
expect('feature 60 백엔드→프론트도 인정', featureRows(withRecords(mockQuestion(), say('sb', 'sf'))), [true, true, true])
expect('feature 60 허브→세션 메시지만(이전 완화 판정)', featureRows(withRecords(mockQuestion(), say('hub', 'sb'), say('hub', 'sf'))), [true, true, false])
expect('feature 60 자기 자신에게', featureRows(withRecords(mockQuestion(), say('sf', 'sf'))), [true, true, false])
expect('feature 60 역할 세션→사용자', featureRows(withRecords(mockQuestion(), say('sf', '사용자'))), [true, true, false])
expect('feature 60 허브가 대신 적은 메시지(writer 다름)', featureRows(withRecords(mockQuestion(), say('sf', 'sb', 'hub'))), [true, true, false])
expect('feature 60 메시지 없음', featureRows(withRecords(mockQuestion())), [true, true, false])
expect('feature 실패 사유가 있으면 모두 FAIL', featureRows(featureResult({ failure: '펌프가 끝나지 않았습니다' })), [false, false, false])

// ── 판정: Manual
const manualResult = (patch = {}) => ({
  firstPrompt: 'CLI 를 만들어줘',
  hub: { firstPromptText: '프리셋 Manual: …\n\n첫 요청: CLI 를 만들어줘' },
  turns: [{ questions: 1, createSessionCommands: 0, worktrees: 0 }],
  ...patch,
})
expect('manual 정상', judgeManual(manualResult()).row62, true)
expect('manual 질문 없음', judgeManual(manualResult({ turns: [{ questions: 0, createSessionCommands: 0, worktrees: 0 }] })).row62, false)
expect('manual 승인 없이 create-session', judgeManual(manualResult({ turns: [{ questions: 1, createSessionCommands: 1, worktrees: 1 }] })).row62, false)
expect('manual 첫 요청 누락', judgeManual(manualResult({ hub: { firstPromptText: '프리셋 Manual: …' } })).row62, false)
expect('manual Feature 단계 지시 섞임', judgeManual(manualResult({ hub: { firstPromptText: '1) 명세 질문: …\n\n첫 요청: CLI 를 만들어줘' } })).row62, false)
expect('manual 허브 실행 없음', judgeManual(manualResult({ turns: [] })).row62, false)
expect('manual 실패 사유가 있으면 FAIL', judgeManual(manualResult({ failure: '펌프가 끝나지 않았습니다' })).row62, false)

// ── 2) 가짜 pi 로 시나리오 끝까지(실제 Orca)
const LIVE = [
  // 허브는 역할 세션(가짜 pi 자식 프로세스)과 세션 사이 메시지·실행 중 답변까지 본다. 허브가 도는 동안 답했다는 것은 답변 출처가 in-run 이라는 뜻이다.
  { script: 'scenario-hub.mjs', preset: 'feature', expect: ['row58=PASS row59=PASS row60=PASS', 'scenario roles mode=fake', '(in-run)'], reject: ['(after-exit)'] },
  { script: 'scenario-loop.mjs', preset: 'loop', expect: ['row61(loop·워크트리·세션 6개)=PASS row64(하위 Goal 6개)=PASS'], reject: [] },
  { script: 'scenario-manual.mjs', preset: 'manual', expect: ['row62=PASS', 'scenario answers 없음'], reject: [] },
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
    const root = / data=(\S+)/u.exec(out)?.[1]
    // 통과했을 때만 임시 폴더를 지운다. 실패하면 원인을 볼 수 있게 남기고 경로를 알린다.
    if (root !== undefined && failures.length === failuresBefore) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
    else if (root !== undefined) console.log(`check live ${item.script} 실패: 임시 폴더를 남겼습니다 ${root}`)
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
