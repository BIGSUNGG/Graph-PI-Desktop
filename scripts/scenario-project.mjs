// scenario-hub·loop·manual 이 함께 쓰는 "프로젝트 → 그룹 → 허브" 시나리오 도우미. 실행 파일이 아니다(`scenario-*.mjs` 가 부른다).
// 실제 앱과 같은 길로 프로젝트·그룹을 만들고, 허브는 실제 모델로 돌린다(`pi -p`, 또는 `hubSessions: 'real'` 이면 역할 세션처럼 내장 터미널에서). 허브가 남긴 명령은 앱 실행기(`runCommands`)가 처리한다.
// 미니 펌프(결정 I-6)는 허브가 도는 동안 3초마다 명령 처리·대기 질문 답변(첫 선택지, 본 뒤 5초 지나서)·세션 사이 메시지 전달을 한다.
// 기본은 세션(planner·implementer·reviewer)을 돌리지 않는다: `create-session` 은 실제 git 워크트리를 만들지만 세션 시작은 인자만 기록한다.
// `roleSessions: 'real'`(scenario-hub 만)이면 역할 세션도 실제로 띄운다(`scripts/scenario-roles.mjs`). 역할 모델은 앱 설정의 역할 모델 경로로 넘긴다.
// 판정은 앱 함수가 만든 레코드·그룹 스토어 값으로만 한다(`scripts/scenario-judge.mjs`). 모델 문장은 쓰지 않는다.
//
// 환경 변수: SCENARIO_MODEL(기본 anthropic/claude-haiku-5-5)·SCENARIO_THINKING(기본 xhigh)·SCENARIO_PI_CLI(pi 번들 또는 가짜 pi)·
// SCENARIO_ROLES=fake(역할 세션을 실제 pi 대신 가짜 pi 자식 프로세스로 — `check:scenario-project --live` 전용).
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { newWorktrees as newWorktreesOf } from './scenario-judge.mjs'
import { createRoleRunner, parseArgs, seedScenarioAuth, withoutFirstPrompt } from './scenario-roles.mjs'

export { parseArgs, withoutFirstPrompt }

const NL = String.fromCharCode(10)
// pi 번들 위치는 이 PC 기준 기본값이다. 다른 PC 는 SCENARIO_PI_CLI 로 바꾼다.
const PI_ENTRY = process.env['SCENARIO_PI_CLI'] ?? 'C:/Users/DAESUNG/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js'
export const MODEL = process.env['SCENARIO_MODEL'] ?? 'anthropic/claude-haiku-5-5'
export const THINKING = process.env['SCENARIO_THINKING'] ?? 'xhigh'
const DEFAULT_TOTAL_LIMIT_MS = 60 * 60_000
const RUN_LIMIT_MS = 25 * 60_000
const PUMP_MS = 3000
/** 대기 질문을 처음 본 뒤 답하기까지 두는 시간(앱에서 사용자가 읽고 고르는 시간을 흉내 낸다). */
const ANSWER_DELAY_MS = 5000
export const STUCK = Symbol('stuck')
/** `finally` 정리의 한 단계(역할 터미널 닫기)가 기다리는 최대 시간. 넘기면 정리 실패로 세고 다음 단계로 넘어간다. */
const CLEANUP_STEP_MS = 2 * 60_000
/** 허브를 새로 실행하려면 전체 마감까지 남아 있어야 하는 최소 시간. */
const MIN_HUB_RUN_MS = 30_000

/**
 * 허브 한 번 실행의 제한(ms). 남은 시간이 `MIN_HUB_RUN_MS` 보다 적으면 실행하지 않는다(null).
 * 실행하면 실행 상한과 남은 시간 중 작은 값이라 전체 마감을 넘기지 않는다.
 */
export const hubTimeoutMs = (runLimitMs, remainingMs) => (remainingMs < MIN_HUB_RUN_MS ? null : Math.min(runLimitMs, remainingMs))

/**
 * 겹쳐 부른 일을 하나만 돌린다: 도는 중에 부르면 진행 중인 Promise 를 그대로 돌려주고, 끝난 뒤 부르면 새로 돈다.
 * 미니 펌프가 두 곳(afterHub background·waitForRoleSessions)에서 겹쳐 같은 pending 명령을 두 번 처리하던 것을 막는다.
 */
export const singleFlight = (fn) => {
  let running = null
  return (...args) =>
    (running ??= (async () => {
      try {
        return await fn(...args)
      } finally {
        running = null
      }
    })())
}

/**
 * 허브 실행 루프: 질문이 있으면 답하고 이어 실행 → 보낼 메시지가 있으면 이어 실행 → 끝나지 않았으면 nudge.
 * 부수효과는 모두 `io` 로 받는다 — `check-scenario-project` 가 가짜 `io` 로 pi 없이 이 루프를 돌려 본다.
 *
 * io: { remaining() → 전체 마감까지 남은 ms, log(line), failed() → 실패 사유가 이미 있나, fail(reason),
 *       isDone(), answerCount(), answerAfterExit() → 허브가 끝난 뒤 남은 질문에 답한다(Promise),
 *       runHub(kind, text, timeoutMs) → { status, timedOut, tail }, turnOf(n, kind, run, answered) → turn }
 * 돌려주는 값: { turns, timedOut }
 */
export async function runHubLoop({ label, firstText, continueText, extraTurns, nudgeText, answerQuestions, maxContinuations, runLimitMs, totalLimitMs, io }) {
  const turns = []
  const extras = [...extraTurns]
  let text = firstText
  let kind = 'first'
  let continuations = 0
  let timedOut = false
  for (;;) {
    // 허브 실행은 전체 마감을 넘기지 않는다. 남은 시간이 모자라면 실행하지 않는다 — 첫 실행이든 이어 실행이든 그 시나리오는 끝까지 가지 못한 것이라 항상 실패다(거짓 PASS 보다 거짓 FAIL).
    // 허브가 상한 안에서 스스로 끝난 경우(isDone·이어 실행 한도·exit≠0·허브 자체 시간초과)는 여기 오지 않고 판정이 기록으로 본다.
    const hubMs = hubTimeoutMs(runLimitMs, io.remaining())
    if (hubMs === null) {
      timedOut = true
      io.fail(`남은 시간이 모자라 허브 ${turns.length + 1}번째 실행(${kind === 'first' ? '첫 실행' : `이어 실행 ${kind}`})을 건너뛰었습니다(전체 ${Math.round(totalLimitMs / 60_000)}분)`)
      io.log(`${label} 전체 시간 제한(${Math.round(totalLimitMs / 60_000)}분)에 도달했습니다`)
      break
    }
    const answersBefore = io.answerCount()
    const run = await io.runHub(kind, text, hubMs)
    const turn = await io.turnOf(turns.length + 1, kind, run, io.answerCount() - answersBefore)
    turns.push(turn)
    io.log(
      `${label} 허브 ${turn.n}(${kind}): exit=${run.status}${run.timedOut ? ' 시간초과' : ''} questions=${turn.questions}(대기 ${turn.pendingQuestions}) create-session=${turn.createSessionCommands} worktrees=${turn.worktrees} ${run.tail}`,
    )
    if (run.timedOut) timedOut = true
    if (run.timedOut || run.status !== 0 || continuations >= maxContinuations || io.failed()) break
    if (io.isDone()) break
    if (turn.pendingQuestions > 0 && answerQuestions) {
      // 허브가 끝난 뒤에야 남은 질문이 있으면(대비책) 지금 답하고 이어 실행한다.
      await io.answerAfterExit()
      turn.answered = io.answerCount() - answersBefore
      text = continueText
      kind = 'after-answer'
    } else if (extras.length > 0) {
      text = extras.shift()
      kind = 'extra'
    } else if (turn.pendingQuestions === 0 && nudgeText !== null) {
      text = nudgeText
      kind = 'nudge'
    } else {
      break
    }
    continuations += 1
  }
  return { turns, timedOut }
}

const oneLine = (text) => String(text).split(NL).join(' ').slice(0, 300)
const norm = (path) => resolve(String(path)).replaceAll('\\', '/').replace(/\/+$/u, '').toLowerCase()
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const need = (condition, message) => {
  if (!condition) throw new Error(message)
}
const log = (line) => console.log(`scenario ${line}`)

const parseLine = (line) => {
  try {
    return [JSON.parse(line)]
  } catch {
    return []
  }
}
const readJsonl = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split(NL).filter((line) => line.trim() !== '').flatMap(parseLine) : [])

/** 일이 `ms` 안에 안 끝나면 STUCK 을 돌려준다(일 자체는 멈추지 않는다 — 프로세스가 끝나며 정리된다). */
const withDeadline = (work, ms) =>
  new Promise((done, fail) => {
    const timer = setTimeout(() => done(STUCK), ms)
    work.then(
      (value) => {
        clearTimeout(timer)
        done(value)
      },
      (error) => {
        clearTimeout(timer)
        fail(error)
      },
    )
  })

/**
 * 전체 마감 도우미. `now` 를 주입할 수 있어 `check:scenario-project` 가 가짜 시계로 마감 도달을 검사한다.
 * `guarded` 는 남은 시간 안에 일이 안 끝나면 STUCK 을 돌려주고 `onFailure(사유)` 를 한 번 부른다.
 * `step` 은 마감 안에 못 끝나면 던진다(준비 단계 — 결과를 만들 수 없다).
 */
export function createDeadline({ totalLimitMs, now = Date.now, onFailure = () => {} }) {
  const endsAt = now() + totalLimitMs
  const remaining = () => endsAt - now()
  const guarded = async (what, work) => {
    const outcome = await withDeadline(work, Math.max(1000, remaining()))
    if (outcome === STUCK) onFailure(`${what} 이(가) 전체 시간 제한 안에 끝나지 않았습니다`)
    return outcome
  }
  const step = async (what, work) => {
    const outcome = await withDeadline(work, Math.max(1000, remaining()))
    need(outcome !== STUCK, `${what} 이(가) 전체 시간 제한(${Math.round(totalLimitMs / 60_000)}분) 안에 끝나지 않았습니다`)
    return outcome
  }
  return { endsAt, remaining, guarded, step }
}

/**
 * 절전/정지 감지: 짧은 주기(기본 5초) 타이머가 벽시계 간격을 재서, 예상 간격보다 한 번에 60초 넘게 건너뛰면 기록한다.
 * `now` 를 주입할 수 있어 `check:scenario-project` 가 가짜 시계로 90초 건너뛰기를 검사한다. 타이머는 unref 로 프로세스 종료를 막지 않는다.
 */
export function createSuspendDetector({ now = Date.now, tickMs = 5000, thresholdMs = 60_000 } = {}) {
  const suspended = { count: 0, ms: 0 }
  let last = null
  let timer = null
  const tick = () => {
    const current = now()
    if (last === null) {
      last = current
      return
    }
    const skipped = current - last - tickMs
    last = current
    if (skipped > thresholdMs) {
      suspended.count += 1
      suspended.ms += skipped
    }
  }
  return {
    suspended,
    tick,
    start() {
      last = now()
      timer = setInterval(tick, tickMs)
      timer.unref?.()
    },
    stop() {
      if (timer !== null) clearInterval(timer)
      timer = null
    },
  }
}

/**
 * Windows 에서 실행 동안 유휴 절전을 막는다(`roleMode === 'real'` 일 때만 쓴다).
 * PowerShell 자식 하나가 SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) 를 걸고 부모 node 가 끝날 때까지 기다린다.
 * 명시적 절전 요청은 못 막으므로 절전 감지와 함께 쓴다. 시스템 전원 설정은 바꾸지 않는다.
 */
export function startSleepGuard({ platform = process.platform, pid = process.pid, spawnFn = spawn, log = () => {} } = {}) {
  if (platform !== 'win32') return { stop: () => {} }
  const script = [
    'Add-Type @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public static class GpdSleepGuard {',
    '  [DllImport("kernel32.dll")]',
    '  public static extern uint SetThreadExecutionState(uint esFlags);',
    '}',
    '"@',
    '[void][GpdSleepGuard]::SetThreadExecutionState(0x80000001)',
    `Wait-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue`,
  ].join(NL)
  let child
  try {
    child = spawnFn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script], { stdio: 'ignore', windowsHide: true })
  } catch (error) {
    log(`유휴 절전 방지 시작 실패: ${oneLine(error instanceof Error ? error.message : String(error))}`)
    return { stop: () => {} }
  }
  let logged = false
  const onError = (error) => {
    if (logged) return
    logged = true
    log(`유휴 절전 방지 실패: ${oneLine(error instanceof Error ? error.message : String(error))}`)
  }
  child.on?.('error', onError)
  child.unref?.()
  return {
    stop: () => {
      if (child.pid === undefined || child.exitCode !== null) return
      try {
        if (platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
        else child.kill('SIGKILL')
      } catch {
        // 이미 끝난 프로세스다.
      }
    },
  }
}

/** 질문 하나의 답: 옵션 중 `hints`(저장소 이름·경로) 를 담은 것이 있으면 그것, 없으면 첫 옵션, 옵션이 없으면 '기본안'. */
export const pickOption = (question, hints) => {
  const options = question.options ?? []
  const hit = options.find((option) => {
    const text = `${option.label ?? ''} ${option.description ?? ''}`.toLowerCase()
    return hints.some((hint) => text.includes(String(hint).toLowerCase()))
  })
  return (hit ?? options[0])?.label ?? '기본안'
}

const killTree = (pid) => {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
    else process.kill(pid, 'SIGKILL')
  } catch {
    // 이미 끝난 프로세스다.
  }
}

/** pi 를 `-p` 로 비동기 실행한다. 부모가 같은 시간에 펌프를 돌려야 해서 spawnSync 를 쓰지 않는다. */
const runPi = ({ args, dir, text, timeoutMs, env = process.env }) =>
  new Promise((done) => {
    const child = spawn(process.execPath, [PI_ENTRY, '-p', ...args, text], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = ''
    let timedOut = false
    const keep = (chunk) => {
      out = `${out}${chunk}`.slice(-4000)
    }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    const timer = setTimeout(() => {
      timedOut = true
      killTree(child.pid)
    }, timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      done({ status: null, timedOut, tail: oneLine(String(error)) })
    })
    child.on('close', (status) => {
      clearTimeout(timer)
      done({ status, timedOut, tail: oneLine(out.trim().slice(-400)) })
    })
  })

/**
 * 아직 뜨지 않은 역할 세션의 저장소 태그. 행 60 입력은 두 역할 세션이 모두 있어야 의미가 있으므로 그 게이트가 된다.
 * `launches` 는 `roleLaunches()` 모양([{ repo }] — `repo` 는 저장소 tag 또는 null).
 */
export const missingRoleTags = (launches, tags) => tags.filter((tag) => tag !== '').filter((tag) => !launches.some((entry) => entry.repo === tag))

/**
 * 프로젝트 하나·그룹 하나를 만들고 허브를 돌린다.
 *
 * opts:
 *   label         임시 폴더 접두어와 로그 이름
 *   preset        'feature' | 'loop' | 'manual'
 *   groupName     만들 그룹 이름
 *   firstPrompt   그룹의 첫 요청(`create-group` 의 prompt 와 같다)
 *   firstText     첫 허브 실행의 사용자 메시지(기본 '지시를 시작해라.')
 *   continueText  질문에 답한 뒤 이어 실행할 메시지
 *   extraTurns    질문이 더 없을 때 차례로 이어 실행할 메시지들(예: 프론트엔드 API 요청 알림)
 *   nudgeText     허브가 정상 종료했는데 `isDone` 이 아직 거짓이고 이어 갈 질문·메시지도 없을 때 한 번씩 더 보낼 메시지(없으면 거기서 끝)
 *   answerQuestions  false 면 질문에 답하지 않고 끝낸다(Manual). true 면 허브가 도는 동안에도 대기 질문에 답한다(`answerDelayMs` 뒤, 기본 5초)
 *   maxContinuations 이어 실행 최대 횟수(기본 6). 허브가 끝난 뒤에도 남은 질문에 답하고 이어 실행하는 것은 대비책이다
 *   isDone(records, group)  참이면 이어 실행을 멈춘다(기록 줄 배열과 그룹 상태를 받는다). 터미널 허브는 프로세스가 끝나지 않으므로 이것이 멈출 조건이다
 *   repoFiles     임시 저장소(하나)에 둘 파일 { 경로: 내용 }
 *   repos         저장소를 여럿 둘 때 [{ tag, files }]. tag 는 폴더 이름 접미사(`-backend`)이며 판정이 저장소를 가르는 데 쓴다. 있으면 `repoFiles` 는 무시한다
 *   roleSessions  'real' 이면 역할 세션도 실제로 띄운다(내장 터미널 + pi, `SCENARIO_ROLES=fake` 면 가짜 pi). 허브·봇은 늘 `pi -p`/기록만이다
 *   hubSessions   'real' 이면 허브도 역할 세션처럼 실제 터미널에서 돈다(앱과 같은 길). 이때 허브는 `pi -p` 로 돌지 않고 터미널에 살아 있으므로,
 *                 기다림은 `isDone` 또는 전체 마감으로 끝나고 그 이유를 `hubEnd` 에 남긴다. `roleSessions` 도 함께 켜진 것으로 본다
 *   totalLimitMs  전체 시간 상한(기본 60분). 준비(워크트리 새로고침·프로젝트·그룹 만들기)·허브 실행·펌프·답변·전달·afterHub 의 모든 기다림이 이 마감 안에서만 기다린다(`guarded`·`step`)
 *   runLimitMs    허브 실행 한 번의 상한(기본 25분). 전체 상한보다 길 수 없다
 *   afterHub(ctx) 역할 세션이 모두 뜬 뒤 한 번 부르는 훅(역할 세션 사이 메시지를 일으킬 때 쓴다). ctx 는 `afterHubContext` 참고.
 *                 `pi -p` 허브면 허브 실행 루프가 끝난 뒤 부르고, 마지막 허브 실행이 시간초과이거나 종료 코드가 0 이 아니면 부르지 않는다
 *                 (끝나지 않은 허브 뒤에 메시지를 기다려 봐야 시간만 쓴다). 터미널 허브(`hubSessions: 'real'`)면 두 역할 세션이 모두 뜬 뒤에 부른다 —
 *                 그 허브는 끝나지 않으므로 주입 시점을 세션 수로 잡는다(행 60 입력은 그 뒤에만 보낸다)
 *
 * 돌려주는 값: { label, root, dataDir, repoDir, repos, firstPrompt, project, group, records, commands, processed, launches, roleMode, roleLaunches,
 *               beforeFirstAnswer, answers, hub, turns, hubEnd, timedOut, failure, cleanup, newWorktrees, tail }
 *   turns[]  허브 실행마다 { n, kind, exit, timedOut, tail, questions, pendingQuestions, createSessionCommands, worktrees, answered } — 그 실행이 끝난 시점의 값(answered 는 그 실행 중·직후에 답한 수)
 *            터미널 허브(`hubSessions: 'real'`)는 `pi -p` 실행이 없어 비어 있다
 *   hubEnd  터미널 허브를 멈춘 이유: 'done'(isDone 충족)·'timeout'(전체 마감)·'failure'(실패 사유). `pi -p` 허브면 null
 *   beforeFirstAnswer  첫 답을 기록하기 직전 { questions, pendingQuestions, createSessionCommands, worktrees }. 답한 적이 없으면 null
 *   failure  펌프가 전체 시간 안에 못 끝났거나 가짜 역할 세션이 실패했을 때의 사유. 없으면 null — 시나리오는 이것이 null 이어야 PASS 다
 *   cleanup  역할 세션 터미널 정리 결과 { closed, gone, failed }(finally 에서 채운다). failed 가 0 이 아니면 시나리오는 FAIL 이다.
 *            정리의 각 단계는 `CLEANUP_STEP_MS` 안에서만 기다리고, 넘기면 failed 에 센다
 *   newWorktrees  시작 전·끝 `git worktree list` 차이로 그룹 저장소에 새로 생긴 워크트리 id(허브가 앱을 거치지 않고 만든 것 포함)
 *
 * afterHubContext: { groupId, cliPath, log(line), group(), records(), roleSessions() → [{ sessionId, tag, cwd }], sendToSession(sessionId, text), waitFor(predicate(records), ms) → boolean }
 */
export async function runProjectScenario(opts) {
  const { label, preset, groupName, firstPrompt, repoFiles = {}, extraTurns = [], nudgeText = null, answerQuestions = true, maxContinuations = 6 } = opts
  const totalLimitMs = opts.totalLimitMs ?? DEFAULT_TOTAL_LIMIT_MS
  const answerDelayMs = opts.answerDelayMs ?? ANSWER_DELAY_MS
  const runLimitMs = Math.min(opts.runLimitMs ?? RUN_LIMIT_MS, totalLimitMs)
  const firstText = opts.firstText ?? '지시를 시작해라.'
  const continueText = opts.continueText ?? '질문 답변이 기록되었다. 답변은 모두 승인이다. `show` 로 답변을 확인한 뒤 같은 질문을 다시 묻지 말고 프리셋 흐름대로 이어서 진행해라.'
  const isDone = opts.isDone ?? (() => false)
  let failure = null
  const deadline = createDeadline({
    totalLimitMs,
    onFailure: (reason) => {
      if (failure !== null) return
      failure = reason
      log(`${label} ${failure}`)
    },
  })
  const remaining = deadline.remaining

  // ── 임시 환경. 앱 모듈은 환경 변수를 호출 때마다 읽으므로 import 전에 정한다.
  const root = mkdtempSync(join(tmpdir(), `gpd-scn-${label}-`))
  const dataRoot = join(root, 'data')
  const workspaces = join(root, 'workspaces')
  const sessionsDir = join(root, 'sessions')
  // 워크트리는 그룹 폴더 아래 `<저장소>/<워크트리 이름>` 에 만든다. 이름을 실행마다 다르게 해 사용자의 폴더와 겹치지 않게 한다.
  const repoName = `gpd-scn-repo-${Date.now().toString(36)}`
  // 저장소가 여럿이면 `<repoName>-<tag>` 폴더로 가른다. 하나(`repoFiles`)면 접미사가 없다.
  const repoSpecs = (opts.repos ?? [{ tag: '', files: repoFiles }]).map(({ tag, files }) => {
    const name = tag === '' ? repoName : `${repoName}-${tag}`
    return { tag, name, dir: join(root, name), files }
  })
  const repoDir = repoSpecs[0].dir
  for (const dir of [dataRoot, workspaces, sessionsDir, ...repoSpecs.map((spec) => spec.dir)]) mkdirSync(dir, { recursive: true })
  seedScenarioAuth(dataRoot)
  process.env['GRAPH_PI_DATA_DIR'] = dataRoot
  process.env['PI_SESSIONS_DIR'] = sessionsDir // 앱이 세션 파일을 찾는 폴더
  process.env['PI_CODING_AGENT_SESSION_DIR'] = sessionsDir // pi 가 세션 파일을 쓰는 폴더(앱 변수와 이름이 다르다)
  log(`${label} model=${MODEL}/${THINKING} data=${root}`)

  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  for (const spec of repoSpecs) {
    writeFileSync(join(spec.dir, 'README.md'), `# ${label} 시나리오 저장소${spec.tag === '' ? '' : ` (${spec.tag})`}`)
    for (const [path, content] of Object.entries(spec.files)) {
      mkdirSync(join(spec.dir, path, '..'), { recursive: true })
      writeFileSync(join(spec.dir, path), content)
    }
    git('-C', spec.dir, 'init', '-q', '-b', 'main')
    git('-C', spec.dir, 'add', '-A')
    git('-C', spec.dir, '-c', 'user.email=s@e', '-c', 'user.name=s', 'commit', '-q', '-m', 'init')
    // 임시 저장소는 finally 에서도 지우지 않고 경로를 출력한다.
  }

  const cliPath = join(process.cwd(), 'packages/harness/src/cli.ts').replaceAll('\\', '/')
  const { runCommands, ownedWorktreeName, hubWorktreeRemover } = await import('../src/main/harness/commands.ts')
  const { executeCreateGroup, executeCreateSession, planCreateGroup } = await import('../src/main/harness/create-commands.ts')
  const { createExecDeps } = await import('../src/main/harness/create-wire.ts')
  const { readGroupSnapshot, appendGroupRecord } = await import('../src/main/harness/bridge.ts')
  const { answeredQuestion } = await import('../src/main/harness/question-records.ts')
  const { launchDirOf, launchRoleSession } = await import('../src/main/pi/launch.ts')
  const { createPiService } = await import('../src/main/pi/index.ts')
  const { createWorktreeService } = await import('../src/main/worktree-service.ts')
  const { createTerminalManager } = await import('../src/main/terminal/manager.ts')
  const { listWorktrees, worktreeIdOf } = await import('../src/main/git/worktrees.ts')
  const { createGroupStore } = await import('../src/main/state/groups.ts')
  const { createProjectStore } = await import('../src/main/state/projects.ts')
  const { createSettingsStore } = await import('../src/main/state/store.ts')
  const { appSettingsFile, dataDir, stateFile: stateFilePath } = await import('../src/main/paths.ts')
  const { createProjectService } = await import('../src/main/projects/service.ts')
  const { projectServiceDeps } = await import('../src/main/projects/wire.ts')
  const { emptyRoleModels, ROLE_SLOTS } = await import('../src/shared/contract/bots.ts')

  const settings = createSettingsStore(appSettingsFile())
  const roleModels = emptyRoleModels()
  for (const slot of ROLE_SLOTS) roleModels[slot] = { model: MODEL, thinking: THINKING }
  settings.set({ roleModels })
  const repoIds = repoSpecs.map((spec) => worktreeIdOf(spec.dir))
  const pi = createPiService()
  const groups = createGroupStore()
  const projects = createProjectStore()
  const worktrees = createWorktreeService({ repoPaths: () => projects.list().flatMap((project) => project.repos.map((repo) => repo.path)), intervalMs: PUMP_MS })
  const terminals = createTerminalManager()
  const groupFolder = (groupId) => groups.get(groupId)?.hubCwd ?? ''
  const readSnapshot = (groupId) => readGroupSnapshot(groupFolder(groupId) || null, groupId)
  const appendAnswer = (groupId, record) => appendGroupRecord(groupFolder(groupId) || null, record)

  /** 봇·허브·세션 시작은 인자만 기록하는 대역이다. 파일 쓰기와 인자 조립은 실제 `launchRoleSession` 이다. */
  const launches = []
  const recordedLaunch = (req) =>
    launchRoleSession(
      {
        dataDir: dataDir(),
        roleModels: settings.get().roleModels,
        guardExtension: null,
        createTerminal: async (terminal) => {
          launches.push({ role: req.role, sessionId: req.sessionId, cwd: terminal.cwd, command: terminal.command })
          return { ok: true, result: { terminalId: `stub-${req.role}-${launches.length}` } }
        },
      },
      req,
    )
  const wireInput = { projects, groups, settings, worktrees, terminals, cliPath: () => cliPath }
  // 역할 세션 실행기: `roleSessions: 'real'`(그리고 허브를 터미널로 띄우는 `hubSessions: 'real'`)만 켠다. 그 밖의 세션은 늘 기록만 한다.
  // `SCENARIO_ROLES=fake` 면 터미널 자리에 가짜 pi 를 띄운다(내장 터미널로 기계만 검증하는 `check:scenario-project --live`).
  const wantsReal = opts.roleSessions === 'real' || opts.hubSessions === 'real'
  let roleMode = wantsReal ? 'real' : 'stub'
  if (roleMode === 'real' && process.env['SCENARIO_ROLES'] === 'fake') roleMode = 'fake'
  // 허브도 역할 세션처럼 터미널에서 돈다(앱과 같은 길). `pi -p` 로 도는 기본 모드에서는 허브를 기록만 한다.
  const hubInTerminal = opts.hubSessions === 'real'
  const roles =
    roleMode === 'stub'
      ? null
      : await createRoleRunner({ mode: roleMode, hubInTerminal, terminals, pi, projects, groups, settings, sessionsDir, cliPath, log: (line) => log(`${label} ${line}`) })
  const launchOne = (req) => (roles !== null && (hubInTerminal || (req.role !== 'hub' && req.role !== 'bot')) ? roles.launch(req) : recordedLaunch(req))
  const exec = { ...createExecDeps({ ...wireInput, readSnapshot: (folder, id) => readGroupSnapshot(folder, id) }), launch: launchOne }
  const createCommands = {
    project: (projectId) => projects.get(projectId),
    group: (groupId) => groups.get(groupId),
    groupsOf: () => groups.list(),
    botProjectOf: (sessionId) => projects.list().find((project) => project.botSessionId === sessionId)?.id ?? null,
    worktrees: () => worktrees.get().worktrees,
    repoPathOf: (repoId) => repoId,
    routesOf: async (groupId) => (await readSnapshot(groupId)).routes,
    createGroup: (project, plan) => executeCreateGroup(exec, project, plan),
    createSession: (group, project, plan) => executeCreateSession(exec, group, project, plan),
  }
  const projectService = createProjectService({
    ...projectServiceDeps({ projects, groups, settings, worktrees, terminals, files: () => pi.files(), cliPath: () => cliPath, guardExtension: null }),
    launch: recordedLaunch,
  })

  const processed = []
  /** 역할 세션 터미널 정리 결과. `finally` 에서 채우고, 돌려주는 결과가 같은 객체를 가리킨다. */
  const cleanup = { closed: 0, gone: 0, failed: 0 }
  // 전체 마감(`remaining()`) 안에서만 기다린다. 마감을 넘기면 `failure` 를 남기고 STUCK 을 돌려준다 — 멈춘 일은 버려지고 `finally` 정리는 그대로 실행된다.
  // 일이 던지는 오류는 그대로 던진다. 준비 단계(`step`)는 마감 안에 못 끝나면 시나리오를 오류로 끝낸다(결과를 만들 수 없다).
  const guarded = deadline.guarded
  const step = deadline.step
  const suspend = createSuspendDetector()
  suspend.start()
  const sleepGuard = roleMode === 'real' ? startSleepGuard({ log: (line) => log(`${label} ${line}`) }) : { stop: () => {} }
  try {
    // 행 62(b): 허브가 앱을 거치지 않고 `git worktree add` 로 만든 워크트리를 끝에서 가려내려고 시작 전 목록을 잡는다.
    const worktreesBefore = await listWorktrees(repoSpecs.map((spec) => spec.dir))
    await step('워크트리 새로고침(worktrees.refresh)', worktrees.refresh())

    // ── 프로젝트와 그룹: 앱이 쓰는 함수로 만든다.
    const created = await step('프로젝트 만들기(projectService.create)', projectService.create({ name: `gpd-scn-${Date.now().toString(36)}`, repos: repoSpecs.map((spec) => ({ kind: 'existing', path: spec.dir })), jobId: `gpd-scn-${Date.now().toString(36)}` }))
    need(created.ok, `프로젝트를 만들지 못했습니다: ${created.error}`)
    const project = projects.get(created.projectId)
    need(project !== null, '프로젝트 레코드를 찾지 못했습니다')
    const plan = planCreateGroup({ value: groupName, folder: 'main', preset, prompt: firstPrompt }, project, groups.list())
    need(plan.ok, `그룹 계획이 거부됐습니다: ${plan.ok ? '' : plan.error}`)
    const outcome = await step('그룹 만들기(executeCreateGroup)', executeCreateGroup(exec, project, plan))
    need(outcome.ok, `그룹을 만들지 못했습니다: ${outcome.ok ? '' : outcome.error}`)
    const match = /^group=(\S+) hub=(\S+) name=/u.exec(outcome.result)
    need(match !== null, `create-group 결과 모양이 다릅니다: ${outcome.result}`)
    const groupId = match[1]
    const group0 = groups.get(groupId)
    need(group0 !== null && group0.projectId === project.id && group0.hubSessionId === match[2], '그룹 레코드가 프로젝트·허브 세션과 맞지 않습니다')
    const hubLaunch = launches.find((launch) => launch.role === 'hub' && launch.sessionId === group0.hubSessionId)
    // `pi -p` 허브는 기록된 시작 인자로 이어 실행한다. 터미널 허브는 인자가 필요 없다 — 살아 있는 터미널로 계속 돈다. 대신 두 모드 모두 앱이 쓴 프롬프트 파일을 읽는다.
    need(hubInTerminal || hubLaunch !== undefined, '허브 시작 인자가 기록되지 않았습니다')
    const argsFirst = hubLaunch === undefined ? [] : parseArgs(hubLaunch.command)
    const argsResume = withoutFirstPrompt(argsFirst)
    const readText = (path) => (typeof path === 'string' && existsSync(path) ? readFileSync(path, 'utf8') : '')
    const launchDir = launchDirOf(group0.hubCwd, group0.hubSessionId)
    const hubConfigPath = join(launchDir, 'launch.json')
    const hub = {
      sessionId: group0.hubSessionId,
      cwd: group0.hubCwd,
      configPath: existsSync(hubConfigPath) ? hubConfigPath : null,
      args: argsFirst,
      terminalId: group0.hubTerminalId ?? null,
      systemPrompt: readText(join(launchDir, 'system.md')),
      firstPromptText: readText(join(launchDir, 'first.md')),
    }
    need(!hubInTerminal || hub.terminalId !== null, '터미널 허브의 터미널 id 가 그룹 레코드에 없습니다')
    const stateFile = stateFilePath(group0.hubCwd)
    const hints = repoSpecs.flatMap((spec) => [spec.name, spec.dir, spec.dir.replaceAll('\\', '/')])
    log(
      `${label} project=${project.id} group=${groupId} hub=${hub.sessionId} cwd=${hub.cwd} hubMode=${hubInTerminal ? 'terminal' : 'pi-p'} roles=${roleMode} repos=${repoSpecs.map((spec) => spec.name).join(',')}`,
    )

    // ── 미니 펌프(결정 I-6): 허브가 남긴 pending 명령을 앱 실행기가 처리하고, 허브가 도는 동안에도 대기 질문에 답하고, 역할 세션이 있으면 메시지를 전달한다.
    const commandPump = async () => {
      const pending = (await readSnapshot(groupId)).commands.filter((record) => record.status === 'pending')
      if (pending.length === 0) return 0
      await worktrees.refresh()
      const group = groups.get(groupId)
      if (group === null) return 0
      try {
        const work = runCommands(
          pending,
          { worktreeName: ownedWorktreeName(group.worktreeIds, worktrees.get().worktrees), terminalForSession: () => null },
          {
            removeWorktree: hubWorktreeRemover(worktrees, groups),
            closeTerminal: async (id) => ({ ok: false, error: `시나리오는 터미널을 열지 않았습니다: ${id}` }),
            renameWorktree: (id, name) => groups.setAlias('worktree', id, name),
            renameSession: (id, name) => groups.setAlias('session', id, name),
            append: async (record) => {
              processed.push({ id: record.id, action: record.action, status: record.status, result: oneLine(record.result ?? '') })
              const appended = await appendAnswer(groupId, record)
              if (!appended.ok) log(`${label} 명령 결과를 못 적었습니다 ${record.id}: ${appended.error}`)
            },
            create: createCommands,
          },
        )
        // 명령 하나가 멈추면 전체 시간을 넘겨 기다리게 되므로 남은 시간에서 끊고 FAIL 로 보고한다.
        const outcome = await guarded(`펌프의 명령 처리(runCommands, 대기 명령 ${pending.length}개)`, work)
        return outcome === STUCK ? 0 : outcome
      } catch (error) {
        log(`${label} 펌프 오류: ${oneLine(error instanceof Error ? error.message : String(error))}`)
        return 0
      }
    }

    /** 질문별로 처음 본 시각. 본 뒤 `delayMs` 가 지나야 답한다. */
    const seenAt = new Map()
    const answers = []
    let beforeFirstAnswer = null
    /**
     * 대기 질문에 답한다(앱에서 사용자가 답을 고르는 것과 같은 `appendAnswer`). 첫 답을 적기 직전 상태를 `beforeFirstAnswer` 에 남긴다(행 58).
     * `delayMs` 가 0 이면 본 즉시(허브가 끝난 뒤 대비책), 아니면 처음 본 뒤 그 시간이 지난 질문만.
     */
    const answerNow = async (delayMs, source) => {
      const now = Date.now()
      const snapshot = await readSnapshot(groupId)
      const pending = snapshot.questions.filter((record) => record.status === 'pending')
      for (const record of pending) if (!seenAt.has(record.id)) seenAt.set(record.id, now)
      const due = pending.filter((record) => now - seenAt.get(record.id) >= delayMs)
      if (due.length === 0) return 0
      if (beforeFirstAnswer === null) {
        beforeFirstAnswer = {
          questions: snapshot.questions.length,
          pendingQuestions: pending.length,
          // 기획자·설계자 세션은 워크트리 없는 설계 단계라 구현 세션(워크트리 생성)만 센다.
          createSessionCommands: snapshot.commands.filter((record) => record.action === 'create-session' && !['planner', 'architect'].includes(record.args?.role)).length,
          worktrees: groups.get(groupId).worktreeIds.length,
        }
        log(`${label} 첫 답 직전 questions=${beforeFirstAnswer.questions} create-session=${beforeFirstAnswer.createSessionCommands} worktrees=${beforeFirstAnswer.worktrees}`)
      }
      // 답 레코드는 앱이 사용자의 답을 적을 때와 같은 함수(`answeredQuestion`)로 만든다.
      let siblings = snapshot.questions
      for (const record of due) {
        const answer = Object.fromEntries(record.questions.map((question) => [question.header, [pickOption(question, hints)]]))
        const answered = answeredQuestion(record, siblings, answer, new Date().toISOString())
        siblings = [...siblings, answered]
        const appended = await appendAnswer(groupId, answered)
        need(appended.ok, `질문 답을 적지 못했습니다: ${appended.error}`)
        answers.push({ id: record.id, sessionId: record.sessionId ?? null, source })
        // 앱은 아직 대기 중인 다른 질문의 수를 재개 지시에 넣는다(`pendingSiblingCount`). 터미널 허브가 그것으로 더 물을지 정한다.
        const left = record.sessionId === null || record.sessionId === undefined ? 0 : siblings.filter((item) => item.id !== record.id && item.sessionId === record.sessionId && item.status === 'pending').length
        if (roles !== null) await roles.tellAnswer(groupId, answered, left)
      }
      return due.length
    }

    /** 펌프 한 틱. 돌려주는 값은 처리한 명령 수(드레인 루프가 0 이면 멈춘다). 겹쳐 불러도 한 번만 돈다. */
    const pumpOnce = singleFlight(async () => {
      if (failure !== null) return 0
      // 명령 처리 안의 읽기·워크트리 새로고침도 마감 안에서만 기다린다(`runCommands` 는 `commandPump` 안에서 따로 끊는다).
      const pumped = await guarded('펌프의 명령 읽기', commandPump())
      const handled = pumped === STUCK ? 0 : pumped
      if (answerQuestions && failure === null) await guarded('질문 답변(answerNow)', answerNow(answerDelayMs, 'in-run'))
      if (roles !== null && failure === null) await guarded('역할 세션 메시지 전달(deliverPending)', roles.deliverPending(groupId))
      return handled
    })

    /** 허브 한 번 실행(`pi -p` 모드): 도는 동안 3초마다 펌프를 돌리고, 끝난 뒤 남은 명령을 비운다. */
    const runHub = async ({ args, text, timeoutMs }) => {
      let finished = false
      const env = hub.configPath === null ? process.env : { ...process.env, FAKE_PI_LAUNCH_CONFIG: hub.configPath }
      const run = runPi({ args, dir: hub.cwd, text, timeoutMs, env }).then((result) => {
        finished = true
        return result
      })
      while (!finished) {
        await pumpOnce()
        if (!finished) await Promise.race([run, sleep(PUMP_MS)])
      }
      const result = await run
      for (let drain = 0; drain < 20; drain += 1) if ((await pumpOnce()) === 0) break
      return result
    }

    const turnOf = async (n, kind, run, answered) => {
      const snap = await readSnapshot(groupId)
      return {
        n,
        kind,
        exit: run.status,
        timedOut: run.timedOut,
        tail: run.tail,
        questions: snap.questions.length,
        pendingQuestions: snap.questions.filter((record) => record.status === 'pending').length,
        createSessionCommands: snap.commands.filter((record) => record.action === 'create-session' && !['planner', 'architect'].includes(record.args?.role)).length,
        worktrees: groups.get(groupId).worktreeIds.length,
        answered,
      }
    }

    /** 역할 세션이 어느 저장소에서 도는지: 워크트리 경로(`<그룹>/repository/<저장소 폴더>` 또는 `<그룹>/<저장소 폴더>/<이름>`)의 저장소 폴더로 가른다. */
    const tagOfCwd = (cwd) => repoSpecs.find((spec) => [basename(cwd), basename(dirname(cwd))].some((name) => norm(name) === norm(spec.name)))?.tag ?? null
    const roleLaunches = () =>
      roles === null ? [] : roles.launched.filter((entry) => !entry.resume).map(({ role, sessionId, cwd, terminalId }) => ({ role, sessionId, cwd, terminalId, repo: tagOfCwd(cwd) }))
    const missingTags = () => missingRoleTags(roleLaunches(), repoSpecs.map((spec) => spec.tag))

    /** 두 역할 세션(시나리오 저장소마다 하나)이 다 뜰 때까지 펌프를 돌리며 기다린다 — 터미널 허브에 입력을 넣을 조건(행 60). */
    const waitForRoleSessions = async () => {
      while (missingTags().length > 0 && failure === null && remaining() > 0) {
        await pumpOnce()
        await sleep(PUMP_MS)
      }
      for (const tag of missingTags()) log(`${label} ${tag} 역할 세션이 뜨지 않았습니다`)
      return missingTags().length === 0
    }

    /**
     * 터미널 허브는 프로세스가 끝나지 않는다: `isDone`(판정 조건)이 참이 될 때까지 펌프를 돌리고, 전체 마감이면 멈춘다.
     * 돌려주는 값이 `hubEnd` 다('done'·'timeout'·'failure') — 허브를 멈춘 이유를 결과에 남긴다.
     */
    const pumpUntilDone = async () => {
      for (;;) {
        await pumpOnce()
        if (failure !== null) return 'failure'
        if (isDone(readJsonl(stateFile), groups.get(groupId), repoSpecs)) return 'done'
        if (remaining() <= 0) return 'timeout'
        await sleep(PUMP_MS)
      }
    }

    // ── 허브 실행: `pi -p` 모드는 실행 루프(`runHubLoop`)를 돌고, 터미널 허브는 이미 살아 있으므로 아래 afterHub 뒤에 펌프만 돈다.
    let hubEnd = null
    let turns = []
    let timedOut = false
    if (!hubInTerminal) {
      const looped = await runHubLoop({
      label,
      firstText,
      continueText,
      extraTurns,
      nudgeText,
      answerQuestions,
      maxContinuations,
      runLimitMs,
      totalLimitMs,
      io: {
        remaining,
        log,
        failed: () => failure !== null,
        fail: (reason) => {
          failure ??= reason
        },
        isDone: () => isDone(readJsonl(stateFile), groups.get(groupId), repoSpecs),
        answerCount: () => answers.length,
        answerAfterExit: () => guarded('질문 답변(answerNow, 허브 종료 뒤)', answerNow(0, 'after-exit')),
        runHub: (kind, text, timeoutMs) => runHub({ args: kind === 'first' ? argsFirst : argsResume, text, timeoutMs }),
        turnOf,
      },
      })
      turns = looped.turns
      timedOut = looped.timedOut
    }

    // ── 허브가 끝난 뒤(터미널 허브면 두 역할 세션이 뜬 뒤) 시나리오가 일으킬 일. 펌프는 그동안에도 돈다.
    const lastTurn = turns[turns.length - 1]
    // `pi -p` 허브가 시간초과이거나 비정상 종료(exit≠0)했으면 afterHub 를 건너뛴다. 끝나지 않은 허브 뒤에 메시지를 기다려 봐야 시간만 쓰고, 판정은 있는 기록으로 한다.
    // 터미널 허브는 프로세스가 끝나지 않으므로 살아 있는 것으로 본다 — 기다림은 `isDone`·전체 마감이 정한다.
    const hubEndedClean = hubInTerminal || (lastTurn !== undefined && !lastTurn.timedOut && lastTurn.exit === 0)
    if (opts.afterHub !== undefined && !hubEndedClean && failure === null) log(`${label} 허브가 정상 종료하지 않아(exit=${lastTurn?.exit ?? '없음'}${lastTurn?.timedOut ? ' 시간초과' : ''}) afterHub 를 건너뜁니다`)
    if (opts.afterHub !== undefined && hubEndedClean && !timedOut && failure === null) {
      const stop = { value: false }
      const background = (async () => {
        while (!stop.value && failure === null) {
          await pumpOnce()
          await sleep(PUMP_MS)
        }
      })()
      try {
        // 터미널 허브는 끝나지 않으므로 주입 시점을 '두 역할 세션이 모두 뜬 때'로 잡는다(행 60 입력은 두 세션이 있어야 의미가 있다).
        if (hubInTerminal) await guarded('두 역할 세션 기다리기', waitForRoleSessions())
        const hook = await guarded('afterHub 훅', opts.afterHub({
          groupId,
          cliPath,
          log: (line) => log(`${label} ${line}`),
          group: () => groups.get(groupId),
          records: () => readJsonl(stateFile),
          roleSessions: () => roleLaunches().map(({ sessionId, repo, cwd }) => ({ sessionId, tag: repo, cwd })),
          sendToSession: async (sessionId, message) => {
            const terminalId = roles?.terminalOf(groupId, sessionId) ?? null
            need(roles !== null && terminalId !== null, `세션 ${sessionId} 의 터미널을 모릅니다`)
            const sent = await guarded(`세션 ${sessionId} 에 메시지 보내기(sendToSession)`, roles.sendPrompt(terminalId, message))
            need(sent !== STUCK, `세션 ${sessionId} 에 메시지를 보내다 전체 시간 제한을 넘겼습니다`)
            need(sent.ok, `세션 ${sessionId} 에 메시지를 못 보냈습니다: ${sent.ok ? '' : sent.error}`)
          },
          waitFor: async (predicate, ms) => {
            const until = Math.min(Date.now() + ms, deadline.endsAt)
            while (Date.now() < until && failure === null) {
              if (predicate(readJsonl(stateFile))) return true
              await sleep(PUMP_MS)
            }
            return predicate(readJsonl(stateFile))
          },
        }))
        if (hook === STUCK) log(`${label} afterHub 훅이 끝나지 않아 버렸습니다`)
      } catch (error) {
        failure ??= `afterHub 훅 실패: ${oneLine(error instanceof Error ? error.message : String(error))}`
        log(`${label} ${failure}`)
      } finally {
        stop.value = true
        await background
      }
    }
    // 터미널 허브를 멈출 때까지 펌프를 돌린다(입력을 넣은 뒤에 허브가 일하는 시간). 끝난 이유는 `hubEnd` 에 남긴다.
    if (hubInTerminal) {
      hubEnd = await pumpUntilDone()
      if (hubEnd === 'timeout') timedOut = true
      log(`${label} 터미널 허브를 멈췄습니다(hubEnd=${hubEnd})`)
    }
    if (remaining() <= 0 && failure === null) failure = `전체 시간 제한(${Math.round(totalLimitMs / 60_000)}분)을 넘겼습니다`
    failure ??= roles !== null && roles.fakeFailures.length > 0 ? `가짜 역할 세션 실패: ${roles.fakeFailures[0]}` : null

    const finalSnapshot = await readSnapshot(groupId)
    suspend.stop()
    if (suspend.suspended.count > 0) {
      const minutes = Math.max(1, Math.round(suspend.suspended.ms / 60_000))
      failure = `시스템 절전으로 실행이 ${minutes}분 멈췄습니다 — 이 실행의 판정은 무효`
      log(`${label} ${failure}`)
    }
    const last = turns[turns.length - 1]
    const newWorktrees = newWorktreesOf(worktreesBefore, await listWorktrees(repoSpecs.map((spec) => spec.dir)), repoIds)
    return {
      label,
      root,
      dataDir: dataRoot,
      repoDir,
      repos: repoSpecs.map(({ tag, name, dir }) => ({ tag, name, dir })),
      firstPrompt: plan.firstPrompt,
      project: JSON.parse(JSON.stringify(projects.get(project.id))),
      group: JSON.parse(JSON.stringify(groups.get(groupId))),
      records: readJsonl(stateFile),
      commands: finalSnapshot.commands,
      processed,
      launches: launches.map(({ role, sessionId, cwd }) => ({ role, sessionId, cwd })),
      roleMode,
      roleLaunches: roleLaunches(),
      beforeFirstAnswer,
      answers,
      hub,
      turns,
      hubEnd,
      timedOut,
      failure,
      suspended: { ...suspend.suspended },
      cleanup,
      newWorktrees,
      tail: last?.tail ?? '',
    }
  } finally {
    suspend.stop()
    sleepGuard.stop()
    // 정리의 각 단계는 `CLEANUP_STEP_MS` 안에서만 기다린다. 넘기면 정리 실패로 세고 다음 단계를 계속한다(멈춘 일은 버려지고 프로세스가 끝나며 정리된다).
    const cleanupStep = async (what, work, countErrors = false) => {
      try {
        const outcome = await withDeadline(work, CLEANUP_STEP_MS)
        if (outcome === STUCK) {
          cleanup.failed += 1
          log(`${label} 정리 단계 '${what}' 이(가) ${Math.round(CLEANUP_STEP_MS / 60_000)}분 안에 끝나지 않아 건너뜁니다`)
        }
        return outcome
      } catch (error) {
        if (countErrors) cleanup.failed += 1
        log(`${label} ${what} 오류: ${oneLine(error instanceof Error ? error.message : String(error))}`)
        return STUCK
      }
    }
    // 내장 워크트리·터미널 서비스는 여기서 멈춘다.
    if (roles !== null) {
      const closed = await cleanupStep('역할 세션 터미널 정리', roles.closeAll(), true)
      if (closed !== STUCK) {
        // 앞 단계의 실패(failed)를 덮어쓰지 않게 더한다.
        cleanup.closed += closed.closed
        cleanup.gone += closed.gone
        cleanup.failed += closed.failed
      }
      log(`${label} 역할 세션 터미널 ${cleanup.closed}개를 닫았습니다(이미 닫힘 ${cleanup.gone}개, 닫지 못함 ${cleanup.failed}개)`)
    }
    terminals.dispose()
    worktrees.stop()
    pi.stop()
  }
}

/** 실행 근거를 한눈에 보게 출력한다: 임시 폴더, 허브 실행별 값, 앱 실행기가 처리한 명령. */
export function printEvidence(result) {
  console.log(`scenario data=${result.root} repos=${result.repos.map((repo) => repo.dir).join(',')}`)
  for (const turn of result.turns) {
    console.log(
      `scenario turn${turn.n}(${turn.kind}) exit=${turn.exit}${turn.timedOut ? ' 시간초과' : ''} questions=${turn.questions} pending=${turn.pendingQuestions} create-session=${turn.createSessionCommands} worktrees=${turn.worktrees} answered=${turn.answered}`,
    )
  }
  const before = result.beforeFirstAnswer
  console.log(
    `scenario before-first-answer ${before === null ? '답한 적 없음' : `questions=${before.questions} pending=${before.pendingQuestions} create-session=${before.createSessionCommands} worktrees=${before.worktrees}`}`,
  )
  console.log(`scenario answers ${result.answers.map((answer) => `${answer.id}(${answer.source})`).join(',') || '없음'}`)
  console.log(`scenario roles mode=${result.roleMode} launches=${result.roleLaunches.map((entry) => `${entry.role}:${entry.repo ?? '-'}:${entry.sessionId}`).join(',') || '없음'}`)
  console.log(`scenario hub mode=${result.hub?.terminalId == null ? 'pi-p' : 'terminal'} end=${result.hubEnd ?? '없음'}`)
  if (result.failure !== null) console.log(`scenario failure=${result.failure}`)
  console.log(`scenario cleanup closed=${result.cleanup.closed} gone=${result.cleanup.gone} failed=${result.cleanup.failed}`)
  console.log(`scenario commands ${result.processed.map((item) => `${item.action}:${item.status}`).join(',') || '없음'}`)
  console.log(`scenario note=${result.tail}`)
}

/** 시나리오 실행 파일의 공통 틀: 오류는 FAIL 로 출력하고 종료 코드 1. */
export async function runAndExit(main) {
  try {
    process.exit((await main()) ? 0 : 1)
  } catch (error) {
    console.log(`scenario 실패: ${oneLine(error instanceof Error ? error.message : String(error))}`)
    process.exit(1)
  }
}
