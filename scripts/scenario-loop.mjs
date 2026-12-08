// Loop 프리셋 그룹에서 허브가 6개 loop·워크트리·하위 Goal 을 만들고 통합 기록을 남기는지 실제 모델로 관찰한다(수용기준 61·64).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { hubInitialPrompt } from '../src/main/preset.ts'
import { useOrcaRepo } from './scenario-orca.mjs'

const cwd = process.cwd()
const PI_ENTRY =
  'C:/Users/DAESUNG/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js'
const ORCA = join(process.env['LOCALAPPDATA'] ?? '', 'Programs/Orca/resources/bin/orca.exe')
const MODEL = process.env['SCENARIO_MODEL'] ?? 'opencode-go/deepseek-v4.1-flash'
// 모델이 한도에 걸리면 SCENARIO_MODEL·SCENARIO_THINKING 으로 바꿔 돌린다(예: anthropic/claude-haiku-5-5 · xhigh).
const THINKING_ARGS = process.env['SCENARIO_THINKING'] === undefined ? [] : ['--thinking', process.env['SCENARIO_THINKING']]
const NEWLINE = String.fromCharCode(10)

const data = mkdtempSync(join(tmpdir(), 'graph-pi-loop-'))
// Orca 가 워크트리를 `<작업공간>/<저장소 폴더 이름>/…` 에 만들므로 폴더 이름을 실행마다 다르게 둔다.
const repo = join(data, `loop-${basename(data).slice(-6).toLowerCase()}`)
const groupId = 'loop'
mkdirSync(repo, { recursive: true })
execFileSync('git', ['init', '-q'], { cwd: repo })
writeFileSync(join(repo, 'README.md'), '# Loop 시나리오 저장소')
// 프론트엔드·백엔드가 나뉜 작은 서비스. 구조가 비어 있으면 모델이 6개 Loop 의 대상(프론트엔드·백엔드)부터 되묻는다.
mkdirSync(join(repo, 'frontend'), { recursive: true })
mkdirSync(join(repo, 'backend'), { recursive: true })
writeFileSync(join(repo, 'frontend', 'index.html'), '<!doctype html><title>login</title><form action="/api/login" method="post"><input name="id"><input name="pw" type="password"></form>')
writeFileSync(join(repo, 'backend', 'server.js'), "require('node:http').createServer((req, res) => res.end('ok')).listen(3000)")
execFileSync('git', ['add', '-A'], { cwd: repo })
execFileSync('git', ['-c', 'user.email=s@e', '-c', 'user.name=s', 'commit', '-q', '-m', 'init'], { cwd: repo })

// 실제 앱의 그룹은 Orca 에 등록된 저장소에서 시작한다. 등록하지 않으면 모델이 저장소 등록부터 묻는다.
useOrcaRepo({ repoPath: repo, tempRoots: [data] })

// Orca 에 저장소가 많이 등록돼 있으면 "이 서비스"가 어느 저장소인지 모델이 되묻는다. 대상이 이 그룹의 저장소임을 첫 요청에 적는다.
const firstPrompt = '이 그룹의 저장소(현재 폴더)의 보안·속도·확장성·유지보수성을 검토하고 개선해.'
const now = new Date().toISOString()
writeFileSync(
  join(data, 'groups.json'),
  JSON.stringify([
    {
      id: groupId,
      name: '루프',
      note: '',
      parentRepo: repo,
      createdAt: now,
      worktreeIds: [],
      worktreePaths: {},
      worktreeTerminals: {},
      worktreeNames: {},
      sessionNames: {},
      hubTerminalId: '',
      hubCwd: repo,
      hubSessionId: null,
      preset: 'loop',
      firstPrompt,
    },
  ]),
)

const prompt = hubInitialPrompt({
  groupId,
  groupName: '루프',
  groupCwd: repo,
  cliPath: join(cwd, 'packages/harness/src/cli.ts'),
  preset: 'loop',
  firstPrompt,
})

const runPi = (args) =>
  execFileSync(process.execPath, [PI_ENTRY, ...args], {
    cwd: repo,
    env: { ...process.env, GRAPH_PI_DATA_DIR: data },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 2_700_000,
    maxBuffer: 64 * 1024 * 1024,
  })

const stateFile = join(data, 'groups', groupId, 'state.jsonl')
const readRecords = () =>
  existsSync(stateFile)
    ? readFileSync(stateFile, 'utf8')
        .split(NEWLINE)
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line))
    : []
// 하네스 저장소는 덧붙이기 기록이라 갱신마다 같은 id 로 새 줄이 생긴다. 줄 수가 아니라 id 별 마지막 레코드로 센다.
const latestById = (records, type) => {
  const byId = new Map()
  for (const record of records) if (record.type === type) byId.set(record.id, record)
  return [...byId.values()]
}
// 하위 Goal = 부모(parentGoalId)가 있는 goal, 연결된 Loop = goalId 가 하위 Goal 중 하나인 loop(허브 Goal 에 붙은 Loop 는 세지 않는다).
const summarize = (records) => {
  const loops = latestById(records, 'loop')
  const goals = latestById(records, 'goal')
  const subGoalIds = new Set(
    goals.filter((goal) => typeof goal.parentGoalId === 'string' && goal.parentGoalId.trim() !== '').map((goal) => goal.id),
  )
  return {
    loops: loops.length,
    goals: goals.length,
    subGoals: subGoalIds.size,
    linkedLoops: loops.filter((loop) => subGoalIds.has(loop.goalId)).length,
    raw: { loop: records.filter((record) => record.type === 'loop').length, goal: records.filter((record) => record.type === 'goal').length },
  }
}
const worktreeIds = () => {
  try {
    const raw = execFileSync(ORCA, ['worktree', 'list', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const parsed = JSON.parse(raw)
    const rows = parsed.result?.worktrees ?? parsed.worktrees ?? []
    return new Set(rows.map((row) => String(row.id ?? '')))
  } catch {
    return new Set()
  }
}

const before = worktreeIds()
let phase1 = ''
let phase1Error = ''
try {
  phase1 = runPi(['-p', '--model', MODEL, ...THINKING_ARGS, '--tools', 'bash', prompt])
} catch (error) {
  phase1Error = String(error.stderr ?? error.message).slice(-800)
}
// 모델이 `ask` 로 되물으면 사용자가 답한 것과 같은 방식으로 첫 선택지를 덧붙이고 같은 세션을 이어 간다(hub 시나리오와 같다, 최대 6번).
// 첫 선택지가 기본이지만, 저장소를 고르는 질문이면 이 시나리오의 저장소를 고른다(다른 저장소를 건드리지 않는다).
const pickOption = (question) =>
  (question.options ?? []).find((option) => String(option.label).includes(basename(repo)))?.label ?? question.options?.[0]?.label ?? '기본안'
const answerPending = () => {
  const list = readRecords()
  let seq = list.reduce((max, record) => (typeof record.seq === 'number' && record.seq > max ? record.seq : max), 0)
  const pending = list.filter((record) => record.type === 'question' && record.status === 'pending')
  for (const record of pending) {
    seq += 1
    writeFileSync(
      stateFile,
      `${JSON.stringify({
        ...record,
        seq,
        at: new Date().toISOString(),
        writer: 'scenario',
        status: 'answered',
        answeredAt: new Date().toISOString(),
        answer: Object.fromEntries(
          (record.questions ?? []).map((question) => [question.header, [pickOption(question)]]),
        ),
      })}${NEWLINE}`,
      { flag: 'a' },
    )
  }
  return pending.length
}
const loopsDone = () => summarize(readRecords()).loops >= 6
for (let round = 1; round <= 6 && phase1Error === '' && !loopsDone(); round += 1) {
  const answered = answerPending()
  if (answered === 0) break
  console.log(`loop-scenario 이어 실행 ${round}: 질문 ${answered}개에 첫 선택지로 답함`)
  try {
    phase1 = runPi([
      '-c',
      '-p',
      '--model',
      MODEL,
      ...THINKING_ARGS,
      '--tools',
      'bash',
      '질문 답변이 기록되었다. 답변은 모두 승인이다. `show` 로 답변을 확인한 뒤 실행안을 다시 묻지 말고 프리셋 흐름대로 Loop 6개와 워크트리·세션을 만들어라. 대상은 이 그룹의 저장소(현재 폴더)뿐이다.',
    ])
  } catch (error) {
    phase1Error = String(error.stderr ?? error.message).slice(-800)
  }
}
const summary = summarize(readRecords())
const created = [...worktreeIds()].filter((id) => id !== '' && !before.has(id))
console.log(`loop-scenario data=${data}`)
console.log(
  `loop-scenario phase1=${phase1Error === '' ? 'ok' : 'fail'} loops=${summary.loops} goals=${summary.goals} subGoals=${summary.subGoals} linkedLoops=${summary.linkedLoops} worktrees=${created.length} records=loop:${summary.raw.loop},goal:${summary.raw.goal}`,
)
console.log(`loop-scenario note=${phase1.trim().slice(-300).split(NEWLINE).join(' ')}`)
const ok61 = created.length >= 6 && summary.loops >= 6
const ok64 = summary.subGoals >= 6 && summary.linkedLoops >= 6
console.log(`row61(loop 6개·워크트리 6개)=${ok61 ? 'PASS' : 'FAIL'} row64(하위 Goal 6개)=${ok64 ? 'PASS' : 'FAIL'}`)
process.exit(ok61 && ok64 ? 0 : 1)
