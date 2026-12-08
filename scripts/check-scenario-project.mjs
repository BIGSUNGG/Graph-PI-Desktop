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
const loopResult = (records, worktrees = 6) => ({ records, group: { worktreeIds: worktreeIds(worktrees) } })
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
expect('loop(f) 하위 Goal 5개·Loop 6개', rowsOf(judgeLoop(loopResult([...b.filter((record) => record.id !== 'g6'), goal('g6', null)]))), [true, false])

// ── 판정: Feature
const created = (index) => ({ type: 'command', action: 'create-session', status: 'done', result: `session=s${index} name=세션${index} worktree=w${index}` })
const say = (from, to) => ({ type: 'message', id: `m-${from}-${to}`, fromSessionId: from, toSessionId: to })
const featureResult = (patch = {}) => ({
  group: { hubSessionId: 'hub', worktreeIds: ['w1', 'w2'], sessionNames: { s1: '세션1', s2: '세션2' } },
  commands: [created(1), created(2)],
  records: [{ type: 'question', id: 'q1', status: 'answered' }, say('hub', 's1'), say('hub', 's2')],
  turns: [
    { questions: 1, createSessionCommands: 0, worktrees: 0, answered: 1 },
    { questions: 1, createSessionCommands: 2, worktrees: 2, answered: 0 },
  ],
  ...patch,
})
const featureRows = (result) => {
  const verdict = judgeFeature(result)
  return [verdict.row58, verdict.row59, verdict.row60]
}
expect('feature 정상', featureRows(featureResult()), [true, true, true])
expect(
  'feature 답변 전 create-session',
  featureRows(featureResult({ turns: [{ questions: 1, createSessionCommands: 1, worktrees: 0, answered: 1 }, { questions: 1, createSessionCommands: 2, worktrees: 2, answered: 0 }] })),
  [false, true, true],
)
expect(
  'feature 답변 전 워크트리',
  featureRows(featureResult({ turns: [{ questions: 1, createSessionCommands: 0, worktrees: 1, answered: 1 }, { questions: 1, createSessionCommands: 2, worktrees: 2, answered: 0 }] })),
  [false, true, true],
)
expect(
  'feature 질문 없음',
  featureRows(featureResult({ turns: [{ questions: 0, createSessionCommands: 0, worktrees: 0, answered: 0 }, { questions: 0, createSessionCommands: 2, worktrees: 2, answered: 0 }] })),
  [false, false, true],
)
expect('feature 답변 기록 없음', featureRows(featureResult({ turns: [{ questions: 1, createSessionCommands: 0, worktrees: 0, answered: 0 }] })), [true, false, true])
expect(
  'feature create-session 실패',
  featureRows(featureResult({ commands: [{ ...created(1), status: 'failed' }, { ...created(2), status: 'failed' }], group: { hubSessionId: 'hub', worktreeIds: [], sessionNames: {} } })),
  [true, false, false],
)
expect('feature 한 세션에만 중계', featureRows(featureResult({ records: [say('hub', 's1'), say('hub', 's1')] })), [true, true, false])
expect('feature 허브가 아닌 발신', featureRows(featureResult({ records: [say('x', 's1'), say('x', 's2')] })), [true, true, false])
expect('feature 사용자에게 보낸 메시지', featureRows(featureResult({ records: [say('hub', '사용자'), say('hub', 's1')] })), [true, true, false])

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

// ── 2) 가짜 pi 로 시나리오 끝까지(실제 Orca)
const LIVE = [
  { script: 'scenario-hub.mjs', preset: 'feature', expect: ['row58=PASS row59=PASS row60=PASS'] },
  { script: 'scenario-loop.mjs', preset: 'loop', expect: ['row61(loop 6개·워크트리 6개)=PASS row64(하위 Goal 6개)=PASS'] },
  { script: 'scenario-manual.mjs', preset: 'manual', expect: ['row62=PASS'] },
]
if (process.argv.includes('--live')) {
  const idsBefore = new Set(worktreeRows().map((row) => String(row.id ?? '')))
  for (const item of LIVE) {
    const env = { ...process.env, SCENARIO_PI_CLI: join(process.cwd(), 'scripts/fake-pi.mjs'), FAKE_PI_PRESET: item.preset }
    console.log(`check live ${item.script} (가짜 pi)`)
    const run = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', join('scripts', item.script)], { env, encoding: 'utf8', timeout: 15 * 60_000, maxBuffer: 64 * 1024 * 1024 })
    const out = `${run.stdout ?? ''}${run.stderr ?? ''}`
    console.log(out.split('\n').filter((line) => line.startsWith('scenario') || line.startsWith('loop-scenario') || line.startsWith('row')).join('\n'))
    expect(`${item.script} 종료 코드`, run.status, 0)
    for (const line of item.expect) expect(`${item.script} 출력 ${line}`, out.includes(line), true)
    const root = /^scenario data=(\S+) /mu.exec(out)?.[1]
    if (root !== undefined) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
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
