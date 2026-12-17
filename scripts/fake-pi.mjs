// 시나리오 기계 검증용 가짜 pi(`SCENARIO_PI_CLI=scripts/fake-pi.mjs`). 모델 없이 하네스 CLI 로 프리셋별 최소 기록만 남기고 끝난다.
// `scripts/check-scenario-project.mjs --live` 가 쓴다. 판정 대상은 이 가짜가 아니라 시나리오 도우미(프로젝트·그룹 생성, 허브 인자, 미니 펌프, 이어 실행)다.
//
// 앱이 만든 pi 인자(`--append-system-prompt <파일> [@첫프롬프트] <메시지>`)를 그대로 받는다.
// 그룹·세션·역할은 시나리오가 `FAKE_PI_LAUNCH_CONFIG` 로 넘긴 launch.json(systemPromptPath·role·sessionId)에서 읽는다.
// 런처가 도구로 넘기는 것과 같은 하네스 CLI(`packages/harness/src/cli.ts`)를 자식 프로세스로 불러 기록만 남긴다.
//   FAKE_PI_PRESET    feature | loop | manual (허브일 때)
//   FAKE_PI_SESSIONS  loop 에서 만들 세션 수(기본 6)
//
// 허브(manual): 첫 프롬프트에 대기 문구(첫 요청 없음)가 있으면 아무것도 하지 않고, 아니면 질문 하나만 올리고 끝난다.
// 허브(feature): 질문을 올리고 **실행 중에** 답이 기록될 때까지 기다린다(미니 펌프의 실행 중 답변 검증) → 저장소마다 세션을 만든다
//   → 프론트엔드 세션에 목업 질문(`ask --session`)을 올리고 답을 기다린다.
// 역할 세션: `[에이전트 메시지]` 로 온 본문이 'API 정보 요청' 이면 보낸 세션에 'API 계약' 으로 답한다. 'API 정보' 와 `세션 id: <id>` 가 든 지시를 받으면
//   그 세션(허브)에 'API 정보 요청' 을 `say` 로 보낸다. 그 밖에는 아무것도 하지 않는다(답장에 답장하는 무한 대화를 막는다).
// 허브(feature·터미널 모드): 세션이 보낸 보고(`[에이전트 메시지]`)를 받으면 만들어진 세션마다 'API 계약' 을 `say` 로 돌려보낸다(행 60 근거).
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const argv = process.argv.slice(2)
const last = argv[argv.length - 1] ?? ''
const flag = (name) => {
  const at = argv.indexOf(name)
  return at >= 0 ? argv[at + 1] : null
}
const fail = (message) => {
  console.error(`fake-pi: ${message}`)
  process.exit(2)
}

const configPath = process.env['FAKE_PI_LAUNCH_CONFIG'] ?? null
const config = configPath !== null && existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : null
const systemFile = flag('--append-system-prompt') ?? config?.systemPromptPath ?? null
if (systemFile === null || !existsSync(systemFile)) fail('--append-system-prompt 가 없습니다')
const system = readFileSync(systemFile, 'utf8')
// 첫 프롬프트는 `@파일` 로 온다. 이어 실행·메시지 전달은 본문이 그대로 온다.
const text = last.startsWith('@') && existsSync(last.slice(1)) ? readFileSync(last.slice(1), 'utf8') : last
// 허브의 첫 프롬프트 파일(`@파일` 인자, 이어 실행에는 없다). 허브는 이것으로 첫 요청이 있는지 안다.
const firstPromptFile = argv.find((arg) => arg.startsWith('@') && existsSync(arg.slice(1)))
const firstPrompt = firstPromptFile === undefined ? '' : readFileSync(firstPromptFile.slice(1), 'utf8')
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const cliPath = resolve(repoRoot, 'packages/harness/src/cli.ts').replaceAll('\\', '/')
const [, group] = /그룹 .*?\(id: ([^,)]+)/u.exec(system) ?? []
const role = config?.role ?? (system.includes('## 세션 생성') ? 'hub' : 'role')
const writer = config?.sessionId ?? null
if (group === undefined || writer === null) fail(`launch.json 에서 그룹·세션을 못 읽었습니다 configPath=${configPath} role=${role} group=${group} writer=${writer}`)

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const cli = (...args) => execFileSync(process.execPath, [cliPath, ...args], { encoding: 'utf8', env: process.env, windowsHide: true })
const scoped = (command, ...args) => cli(command, '--group', group, '--writer', writer, ...args)
const show = (type) => JSON.parse(cli('show', '--group', group, '--writer', writer, '--type', type))
/** `ok <종류> <id> seq=…` 출력에서 id 를 읽는다. */
const idOf = (output) => /^ok \S+ (\S+)/u.exec(output.trim())?.[1] ?? fail(`id 를 못 읽었습니다: ${output}`)

if (role !== 'hub' && role !== 'bot') {
  // ── 역할 세션
  let stage = 'idle'
  const received = /^\[에이전트 메시지\] 보낸 세션: .*?\((\S+?)\) — 답장/u.exec(text.trim())
  const target = /세션 id: (\S+)/u.exec(text)?.[1]
  if (role === 'planner' && firstPromptFile !== undefined && received === null) {
    // 기획자는 워크트리 없이 시작해 첫 입력에서 직접 ask 로 명세 질문을 낸다.
    idOf(scoped('ask', '--header', '범위', '--question', '범위를 어디까지로 할까요?', '--option', '전체', '--option', '일부'))
    stage = 'asked'
  } else if (received !== null && text.includes('API 정보 요청')) {
    scoped('say', '--from', writer, '--to', received[1], '--text', 'API 계약: POST /api/login')
    stage = 'replied'
  } else if (received === null && text.includes('API 정보') && target !== undefined) {
    scoped('say', '--from', writer, '--to', target, '--text', 'API 정보 요청')
    stage = 'requested'
  }
  console.log(`fake-pi role=${role} stage=${stage}`)
  process.exit(0)
}

// ── 허브
const repos = [...(/저장소 중 하나다: (.+)/u.exec(system)?.[1] ?? '').matchAll(/"([^"]+)"/gu)].map((match) => match[1])
if (repos.length === 0) fail('시스템 지시에서 저장소를 못 읽었습니다')
const preset = process.env['FAKE_PI_PRESET']
const sessionCount = Number(process.env['FAKE_PI_SESSIONS'] ?? 6)

const ask = () => idOf(scoped('ask', '--header', '범위', '--question', '범위를 어디까지로 할까요?', '--option', '전체', '--option', '일부'))

/** 질문이 답변 상태가 될 때까지 기다린다(허브가 도는 동안 미니 펌프가 답한다). 시간이 지나면 false. */
async function waitAnswered(id, ms) {
  const until = Date.now() + ms
  for (;;) {
    if (show('question').find((record) => record.id === id)?.status === 'answered') return true
    if (Date.now() > until) return false
    await sleep(2000)
  }
}

/** 세션 id 가 남긴 질문이 답변 상태가 될 때까지 기다린다. */
async function waitSessionAnswered(sessionId, ms) {
  const until = Date.now() + ms
  for (;;) {
    if (show('question').find((record) => record.sessionId === sessionId)?.status === 'answered') return true
    if (Date.now() > until) return false
    await sleep(2000)
  }
}

/** create-session 명령들을 요청하고 앱이 처리할 때까지 기다린 뒤 만들어진 세션 id 를 요청 순서대로 돌려준다. */
async function createSessions(requests) {
  const ids = requests.map(({ name, repo, prompt, item, role = 'implementer' }) =>
    idOf(
      scoped(
        'command',
        '--action',
        'create-session',
        '--role',
        role,
        '--value',
        name,
        ...(repo === undefined ? [] : ['--repo', repo]),
        ...(item === undefined ? [] : ['--item', item]),
        '--prompt',
        prompt,
      ),
    ),
  )
  const until = Date.now() + 5 * 60_000
  for (;;) {
    const mine = show('command').filter((record) => ids.includes(record.id))
    if (mine.length === ids.length && mine.every((record) => record.status !== 'pending')) {
      const failed = mine.filter((record) => record.status !== 'done')
      if (failed.length > 0) fail(`create-session 이 실패했습니다: ${failed[0].result}`)
      return ids.map((id) => /^session=(\S+)/u.exec(mine.find((record) => record.id === id)?.result ?? '')?.[1] ?? fail(`세션 id 를 못 읽었습니다: ${id}`))
    }
    if (Date.now() > until) fail('create-session 처리를 기다리다 시간이 지났습니다')
    await sleep(2000)
  }
}

/** 질문에 답이 기록된 뒤: 저장소마다 세션을 만들고, 프론트엔드 세션에 목업 질문을 올려 답을 기다린다. */
async function afterAnswer() {
  // 경로 검사(create-session --item)가 스냅샷의 route 를 읽는지 확인한다: 항목과 경로를 먼저 기록하고 한 세션을 그 항목에 묶는다.
  const item = idOf(scoped('list', '--title', '가짜 항목'))
  scoped('route', '--item', item, '--path', 'normal', '--reason', '가짜 경로')
  const requests = repos.map((repo, index) => {
    const front = /frontend/iu.test(repo) || (!/backend/iu.test(repo) && index === 1)
    return front
      ? { name: '가짜프론트', repo, prompt: '프론트엔드 세션: 로그인 화면 목업을 만든다', front }
      : { name: '가짜백엔드', repo, prompt: '백엔드 세션: 로그인 API 를 만든다', front, item }
  })
  const sessions = await createSessions(requests)
  const frontAt = requests.findIndex((request) => request.front)
  if (frontAt >= 0) {
    const mock = idOf(scoped('ask', '--session', sessions[frontAt], '--header', '목업', '--question', '목업 중 어느 안을 적용할까요?', '--option', '1안', '--option', '2안', '--option', '3안'))
    await waitAnswered(mock, 2 * 60_000)
  }
}

const questions = show('question')
const created = show('command').filter((record) => record.action === 'create-session')
// 세션(프론트엔드)이 허브에게 보낸 보고가 허브 터미널로 전달되면 가짜 허브가 다시 돈다. 그때는 새 세션을 만들지 않고 계약만 돌려보낸다.
const received = /^\[에이전트 메시지\]/u.test(text.trim())
let stage = 'idle'
if (preset === 'manual') {
  // 첫 요청이 없는 Manual 그룹(첫 프롬프트에 대기 문구): 입력을 기다린다 — 질문도 세션도 만들지 않는다.
  if (firstPrompt.includes('사용자가 요청을 보낼 때까지 기다려라')) {
    stage = 'waiting'
  } else if (questions.length === 0) {
    ask()
    stage = 'asked'
  }
} else if (preset === 'feature') {
  if (received) {
    // 행 60 근거: 허브가 쓴 message 가 만들어 둔 세션(프론트엔드·백엔드)에 모두 delivered 가 되도록 세션마다 보낸다.
    for (const record of created) {
      const sessionId = /^session=(\S+)/u.exec(record.result ?? '')?.[1]
      if (sessionId !== undefined) scoped('say', '--from', writer, '--to', sessionId, '--text', 'API 계약: POST /api/login')
    }
    stage = 'relayed'
  } else if (questions.length === 0) {
    // 새 흐름: 허브가 기획자(워크트리 없음)를 만들고 기획자가 ask 로 명세 질문을 묻는다. 답 뒤 설계자를 거쳐 구현 세션을 만든다.
    const [planner] = await createSessions([{ role: 'planner', name: '가짜기획자', prompt: '로그인 API 와 화면 명세를 정리하고 명세 질문은 ask 로 직접 물어라' }])
    const answered = await waitSessionAnswered(planner, 5 * 60_000)
    if (!answered) fail('기획자 질문 답을 기다리다 시간이 지났습니다')
    await createSessions([{ role: 'architect', name: '가짜설계자', prompt: '설계 계약을 정리해 허브에 say 로 보고해라' }])
    await afterAnswer()
    stage = 'created'
  } else if (questions.some((record) => record.status === 'pending')) {
    stage = 'waiting'
  } else if (created.length === 0) {
    await afterAnswer()
    stage = 'created'
  }
} else if (preset === 'loop') {
  if (created.length === 0) {
    const hubGoal = idOf(scoped('goal', '--objective', '가짜 허브 목표', '--check', '가짜 완료 조건'))
    const requests = Array.from({ length: sessionCount }, (_, index) => ({ name: `가짜세션${index + 1}`, repo: repos[index % repos.length], prompt: '가짜 지시' }))
    for (const sessionId of await createSessions(requests)) {
      const subGoal = idOf(scoped('goal', '--session', sessionId, '--parent-goal', hubGoal, '--objective', '가짜 조합 목표', '--check', '가짜 완료 조건'))
      scoped('loop', '--session', sessionId, '--goal', subGoal, '--target', '가짜 목표', '--measure', 'node -e 0')
    }
    stage = 'created'
  }
} else {
  fail(`FAKE_PI_PRESET 은 feature|loop|manual 이어야 합니다: ${preset}`)
}
console.log(`fake-pi ${preset} stage=${stage}`)
