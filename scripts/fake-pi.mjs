// 시나리오 기계 검증용 가짜 pi(`SCENARIO_PI_CLI=scripts/fake-pi.mjs`). 모델 없이 하네스 CLI 로 프리셋별 최소 기록만 남기고 끝난다.
// `scripts/check-scenario-project.mjs --live` 가 쓴다. 판정 대상은 이 가짜가 아니라 시나리오 도우미(프로젝트·그룹 생성, 허브 인자, 미니 펌프, 이어 실행)다.
//
// 앱이 만든 허브 인자(`-p --exclude-tools … --append-system-prompt <파일> [@첫프롬프트] <메시지>`)를 그대로 받아,
// 시스템 지시 파일에서 CLI 경로·그룹 id·허브 세션 id·허용 저장소를 읽는다. 단계는 하네스 기록으로 정한다(실제 허브와 같다).
//   FAKE_PI_PRESET    feature | loop | manual
//   FAKE_PI_SESSIONS  만들 세션 수(기본 feature 2, loop 6)
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const argv = process.argv.slice(2)
const text = argv[argv.length - 1] ?? ''
const flag = (name) => {
  const at = argv.indexOf(name)
  return at >= 0 ? argv[at + 1] : null
}
const fail = (message) => {
  console.error(`fake-pi: ${message}`)
  process.exit(2)
}

const systemFile = flag('--append-system-prompt')
if (systemFile === null) fail('--append-system-prompt 가 없습니다')
const system = readFileSync(systemFile, 'utf8')
const cliPath = /node "([^"]+cli\.ts)"/u.exec(system)?.[1]
const [, group, writer] = /--group (\S+) --writer (\S+)/u.exec(system) ?? []
const repo = /저장소 중 하나다: "([^"]+)"/u.exec(system)?.[1]
if (cliPath === undefined || group === undefined || writer === undefined || repo === undefined) fail('시스템 지시에서 CLI 경로·그룹·허브·저장소를 못 읽었습니다')

const preset = process.env['FAKE_PI_PRESET']
const sessionCount = Number(process.env['FAKE_PI_SESSIONS'] ?? (preset === 'loop' ? 6 : 2))
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const cli = (...args) => execFileSync(process.execPath, [cliPath, ...args], { encoding: 'utf8', env: process.env, windowsHide: true })
const scoped = (command, ...args) => cli(command, '--group', group, '--writer', writer, ...args)
const show = (type) => JSON.parse(cli('show', '--group', group, '--writer', writer, '--type', type))
/** `ok <종류> <id> seq=…` 출력에서 id 를 읽는다. */
const idOf = (output) => /^ok \S+ (\S+)/u.exec(output.trim())?.[1] ?? fail(`id 를 못 읽었습니다: ${output}`)

const ask = () => scoped('ask', '--header', '범위', '--question', '범위를 어디까지로 할까요?', '--option', '전체', '--option', '일부')

/** create-session 을 `count` 번 요청하고 앱이 처리할 때까지 기다린 뒤 만들어진 세션 id 를 돌려준다. */
async function createSessions(count) {
  const ids = Array.from({ length: count }, (_, index) =>
    idOf(scoped('command', '--action', 'create-session', '--role', 'implementer', '--value', `가짜세션${index + 1}`, '--repo', repo, '--prompt', '가짜 지시')),
  )
  const until = Date.now() + 5 * 60_000
  for (;;) {
    const mine = show('command').filter((record) => ids.includes(record.id))
    if (mine.length === ids.length && mine.every((record) => record.status !== 'pending')) {
      const failed = mine.filter((record) => record.status !== 'done')
      if (failed.length > 0) fail(`create-session 이 실패했습니다: ${failed[0].result}`)
      return mine.map((record) => /^session=(\S+)/u.exec(record.result ?? '')?.[1] ?? fail(`세션 id 를 못 읽었습니다: ${record.result}`))
    }
    if (Date.now() > until) fail('create-session 처리를 기다리다 시간이 지났습니다')
    await sleep(2000)
  }
}

const questions = show('question')
const created = show('command').filter((record) => record.action === 'create-session')
let stage = 'idle'
if (preset === 'manual') {
  if (questions.length === 0) {
    ask()
    stage = 'asked'
  }
} else if (preset === 'feature') {
  if (questions.length === 0) {
    ask()
    stage = 'asked'
  } else if (questions.some((record) => record.status === 'pending')) {
    stage = 'waiting'
  } else if (created.length === 0) {
    await createSessions(sessionCount)
    stage = 'created'
  } else if (text.includes('API 정보')) {
    for (const record of created) {
      const sessionId = /^session=(\S+)/u.exec(record.result ?? '')?.[1]
      if (sessionId !== undefined) scoped('say', '--to', sessionId, '--text', 'API 계약: POST /api/login')
    }
    stage = 'relayed'
  }
} else if (preset === 'loop') {
  if (created.length === 0) {
    const hubGoal = idOf(scoped('goal', '--objective', '가짜 허브 목표', '--check', '가짜 완료 조건'))
    for (const sessionId of await createSessions(sessionCount)) {
      const subGoal = idOf(scoped('goal', '--session', sessionId, '--parent-goal', hubGoal, '--objective', '가짜 조합 목표', '--check', '가짜 완료 조건'))
      scoped('loop', '--session', sessionId, '--goal', subGoal, '--target', '가짜 목표', '--measure', 'node -e 0')
    }
    stage = 'created'
  }
} else {
  fail(`FAKE_PI_PRESET 은 feature|loop|manual 이어야 합니다: ${preset}`)
}
console.log(`fake-pi ${preset} stage=${stage}`)
