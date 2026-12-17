// scenario-hub 가 역할 세션(백엔드·프론트엔드)까지 띄우고, 세션 사이 `say` 메시지를 앱 전달 경로로 처리할 때 쓰는 도우미. 실행 파일이 아니다.
// 앱의 `deliverMessages`(src/main/ipc.ts)는 electron 모듈이라 못 부르므로, 앱과 같은 전달 순서 함수(`deliverBatch`, src/main/pi/deliver.ts)와
// 같은 재개 경로(`createRoleResumer`)를 시나리오에서 이어 붙인다. 전달 순서 규칙을 이 파일에 복사해 두지 않는다.
//
// 모드
//   real  내장 터미널에 실제 pi 를 띄운다(앱과 같은 `launchRoleSession`). 세션 목록은 pi 세션 파일에서 읽는다.
//   fake  가짜 pi(`scripts/fake-pi.mjs`)를 자식 프로세스로 띄운다. `check:scenario-project --live` 가 쓴다. 세션 파일이 없어 세션 목록을 시나리오가 만든다.
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** 겹따옴표로 감싼 명령줄 인자를 꺼낸다(PowerShell 호출 연산자 `&` 형식). */
const quotedArgs = (command) => [...command.matchAll(/'((?:[^']|'')*)'/gu)].map((match) => match[1].replaceAll("''", "'"))
/** 앱이 만든 명령줄(`& 'node' 'launcher' '--config' '<launch.json>'`)에서 launch.json 경로를 찾는다. */
export const launchConfigOf = (command) => {
  const args = quotedArgs(command)
  const at = args.indexOf('--config')
  const path = at >= 0 ? args[at + 1] : null
  return typeof path === 'string' && existsSync(path) ? path : null
}
/**
 * 앱의 런처 명령줄에서 pi 인자 목록을 되살린다. 런처는 launch.json 으로 실행하므로
 * 시나리오의 `pi -p` 와 가짜 pi 가 읽는 모양(`--append-system-prompt`·`@첫프롬프트`·`--model`·`--thinking`)으로 옮긴다.
 */
export const parseArgs = (command) => {
  const configPath = launchConfigOf(command)
  if (configPath === null) return []
  const config = JSON.parse(readFileSync(configPath, 'utf8'))
  const args = ['--session-id', config.sessionId]
  if (typeof config.model === 'string' && config.model !== '') args.push('--model', config.model)
  if (typeof config.thinking === 'string' && config.thinking !== '') args.push('--thinking', config.thinking)
  if (typeof config.systemPromptPath === 'string' && existsSync(config.systemPromptPath)) args.push('--append-system-prompt', config.systemPromptPath)
  if (typeof config.firstPromptPath === 'string' && existsSync(config.firstPromptPath)) args.push(`@${config.firstPromptPath}`)
  return args
}
/** 이어 실행: 첫 프롬프트 파일(`@…`)만 빼고 나머지(--session-id·--append-system-prompt·모델)는 그대로 둔다. */
export const withoutFirstPrompt = (args) => args.filter((arg) => !arg.startsWith('@'))

/**
 * 임시 데이터 폴더의 런처가 실제 모델을 부를 수 있게, 사용자의 pi 로그인(`~/.pi/agent/auth.json`)을 복사한다.
 * 예전 시나리오의 pi CLI 가 쓰던 자격 증명과 같고, 복사본은 프로세스가 끝날 때 지운다.
 */
export function seedScenarioAuth(dataDir) {
  const source = process.env['SCENARIO_AUTH_FILE']?.trim() || join(homedir(), '.pi', 'agent', 'auth.json')
  if (!existsSync(source)) return false
  const dest = join(dataDir, 'pi', 'auth.json')
  if (existsSync(dest)) return true
  mkdirSync(dirname(dest), { recursive: true })
  copyFileSync(source, dest)
  process.once('exit', () => {
    try {
      rmSync(dest, { force: true })
    } catch {
      // 이미 없다.
    }
  })
  return true
}

/**
 * 앱 런처를 `--print`(한 번 돌고 종료)로 실행한다. 하네스 도구·가드·역할 도구 제한은 앱과 같은 런처가 건다.
 * `timeoutMs` 가 없으면 `timeoutSec` 을 쓴다.
 */
export async function runLauncherPrint({ configPath, cwd, timeoutSec, timeoutMs, env = process.env }) {
  const { launcherEntryPath } = await import('../src/main/pi/launch.ts')
  const entry = launcherEntryPath()
  const limitMs = timeoutMs ?? timeoutSec * 1000
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [entry, '--config', configPath, '--print'], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const keep = (field) => (chunk) => {
      if (field === 'stdout') stdout = `${stdout}${chunk}`.slice(-200_000)
      else stderr = `${stderr}${chunk}`.slice(-200_000)
    }
    child.stdout.on('data', keep('stdout'))
    child.stderr.on('data', keep('stderr'))
    const timer = setTimeout(() => {
      timedOut = true
      try {
        if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
        else process.kill(child.pid, 'SIGKILL')
      } catch {
        // 이미 끝난 프로세스다.
      }
    }, limitMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ status: null, stdout, stderr: `${stderr}${String(error)}`, timedOut })
    })
    child.on('close', (status) => {
      clearTimeout(timer)
      resolve({ status, stdout, stderr, timedOut })
    })
  })
}

/**
 * 내장 터미널이 '이미 없는 터미널'에 돌려주는 오류 코드(`terminal_not_found`). 닫으려던 터미널이 이미 없는 것이라 정리 실패가 아니다.
 */
const TERMINAL_GONE = /\bterminal_not_found\b/u

/**
 * 터미널을 하나씩 닫는다. 닫았으면 closed, 이미 없다는 오류(`terminal_not_found`)면 gone, 그 밖의 실패만 failed 로 센다.
 * `close(id)` 는 `{ ok, error? }` 를 돌려주는 함수(앱의 `terminals.close`), 던지는 오류는 실패로 센다.
 */
export async function closeTerminals(ids, close, log) {
  let closed = 0
  let gone = 0
  let failed = 0
  for (const terminalId of ids) {
    const result = await Promise.resolve()
      .then(() => close(terminalId))
      .catch((error) => ({ ok: false, error: String(error) }))
    if (result.ok) closed += 1
    else if (TERMINAL_GONE.test(String(result.error ?? ''))) gone += 1
    else {
      failed += 1
      log(`터미널을 못 닫았습니다 ${terminalId}: ${result.error}`)
    }
  }
  return { closed, gone, failed }
}

const FAKE_PI = join(process.cwd(), 'scripts/fake-pi.mjs')
/**
 * 이번 틱에 전달할 대기 메시지. 허브가 터미널에서 도는 모드(`hubInTerminal`)면 허브가 받는 메시지도 넘긴다 —
 * 그 허브는 살아 있는 터미널이 있어 앱과 같은 경로로 받는다. `pi -p` 허브는 터미널이 없어 건너뛴다(재개하면 허브가 둘이 된다).
 */
export const pendingForDelivery = (messages, hubSessionId, hubInTerminal) =>
  messages.filter((message) => message.status === 'pending' && (hubInTerminal || message.toSessionId !== hubSessionId))
const oneLine = (text) => String(text).split('\n').join(' ').slice(0, 300)
const rootsOf = (group) => {
  const worktrees = group.worktreeIds.map((id) => group.worktreePaths[id] ?? '').filter((path) => path !== '')
  return group.hubCwd === '' ? worktrees : [...worktrees, group.hubCwd]
}
const killTree = async (pid) => {
  const { execFileSync } = await import('node:child_process')
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
    else process.kill(pid, 'SIGKILL')
  } catch {
    // 이미 끝난 프로세스다.
  }
}

/**
 * 역할 세션 실행기. `launch` 는 `exec.launch` 의 역할 세션 자리(허브·봇이 아닌 것)에 넣고, `deliverPending` 은 펌프가 틱마다 부른다.
 * @param {{ mode: 'real' | 'fake', hubInTerminal?: boolean, terminals: any, pi: any, projects: any, groups: any, settings: any, sessionsDir: string, cliPath: string, log: (line: string) => void }} ctx
 */
export async function createRoleRunner(ctx) {
  const { mode, hubInTerminal = false, terminals: terminalManager, pi, projects, groups, settings, cliPath, log } = ctx
  const { launchRoleSession } = await import('../src/main/pi/launch.ts')
  const { createRoleResumer } = await import('../src/main/bots/resume.ts')
  const { deliverBatch } = await import('../src/main/pi/deliver.ts')
  const { readGroupSnapshot, appendGroupRecord } = await import('../src/main/harness/bridge.ts')
  const readSnapshot = (groupId) => readGroupSnapshot(groups.get(groupId)?.hubCwd ?? null, groupId)
  const appendAnswer = (groupId, record) => appendGroupRecord(groups.get(groupId)?.hubCwd ?? null, record)
  const { sessionTerminalOf } = await import('../src/main/state/groups.ts')
  const { resumePrompt } = await import('../src/main/harness/resume.ts')
  const { dataDir } = await import('../src/main/paths.ts')

  /** 이 실행기가 띄운 역할 세션(재개 포함). 터미널 정리와 판정 근거로 쓴다. */
  const launched = []
  /** 이 실행기가 연 터미널 id 전부(real 은 내장 터미널, fake 는 가짜 id). */
  const terminals = new Set()
  const fakeTerminals = new Map()
  const children = new Set()
  const fakeFailures = []
  let fakeCounter = 0

  const runFake = (terminal, extra) => {
    const env = { ...process.env, GRAPH_PI_DATA_DIR: dataDir(), ...(terminal.configPath === null ? {} : { FAKE_PI_LAUNCH_CONFIG: terminal.configPath }) }
    const child = spawn(process.execPath, [FAKE_PI, ...terminal.args, ...extra], { cwd: terminal.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    children.add(child)
    let out = ''
    const keep = (chunk) => {
      out = `${out}${chunk}`.slice(-1500)
    }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    child.on('close', (status) => {
      children.delete(child)
      if (status !== 0) {
        fakeFailures.push(oneLine(out))
        log(`가짜 역할 세션이 실패했습니다(exit=${status}): ${oneLine(out)}`)
      }
    })
  }

  const createTerminal = async (terminal) => {
    if (mode === 'real') {
      const created = await terminalManager.create(terminal)
      // 터미널이 만들어진 순간에 닫기 목록에 넣는다. 그 뒤 `launch` 가 실패해도 이 터미널은 닫는다.
      if (created.ok) terminals.add(created.result.terminalId)
      return created
    }
    fakeCounter += 1
    const terminalId = `fake-role-${fakeCounter}`
    const args = parseArgs(terminal.command)
    const fake = { cwd: terminal.cwd, args: withoutFirstPrompt(args), configPath: launchConfigOf(terminal.command) }
    fakeTerminals.set(terminalId, fake)
    terminals.add(terminalId)
    runFake({ ...fake, args }, [])
    return { ok: true, result: { terminalId } }
  }

  const launch = async (req) => {
    // 가드 확장은 넣지 않는다: 시나리오는 앱이 아니고, `undefined` 를 넘기면 인자 검사에서 터진다(`string | null`).
    const result = await launchRoleSession({ dataDir: dataDir(), roleModels: settings.get().roleModels, guardExtension: null, createTerminal }, req)
    if (result.ok) {
      launched.push({ role: req.role, sessionId: result.result.sessionId, cwd: req.cwd, terminalId: result.result.terminalId, title: req.title, resume: req.resume !== undefined })
    }
    return result
  }

  const sendPrompt = async (terminalId, text) => {
    if (mode === 'real') return terminalManager.sendPrompt(terminalId, text)
    const terminal = fakeTerminals.get(terminalId)
    if (terminal === undefined) return { ok: false, error: `가짜 터미널이 없습니다: ${terminalId}` }
    runFake(terminal, [text])
    return { ok: true, result: undefined }
  }

  const resumer = createRoleResumer({ projects, groups, launch, sendPrompt })

  /** 그룹의 세션 목록. real 은 pi 세션 파일에서, fake 는 이 실행기가 띄운 세션으로 만든다(가짜 pi 는 세션 파일을 안 쓴다). */
  const sessionsOf = async (group) => {
    if (mode === 'fake') {
      const now = new Date().toISOString()
      return launched
        .filter((entry) => !entry.resume)
        .map((entry) => ({
          id: entry.sessionId,
          groupId: group.id,
          title: entry.title,
          worktreeId: entry.cwd,
          model: null,
          state: 'running',
          startedAt: now,
          lastActivityAt: now,
          usage: null,
          parentSessionId: null,
          isAudit: false,
          isHub: false,
          filePath: null,
          pendingLaunch: false,
        }))
    }
    const excluded = projects.get(group.projectId ?? '')?.botSessionId
    const found = await pi.sessions(group.id, rootsOf(group), group.hubSessionId, excluded === undefined || excluded === null ? [] : [excluded], { hubByIdOnly: true, reuseScan: false })
    return found.sessions
  }

  /**
   * 앱 `deliverMessages` 와 같은 `deliverBatch`(src/main/pi/deliver.ts)로 대기 메시지를 전달한다. 허브가 받는 메시지는
   * `pi -p` 허브(터미널 없음)에만 건너뛴다 — 재개하면 허브가 두 개가 된다. 터미널 허브는 받는다.
   * 돌려주는 값: 이번 틱에 상태를 바꾼 메시지 수.
   */
  const deliverPending = async (groupId) => {
    const group = groups.get(groupId)
    if (group === null || group.projectId === null) return 0
    const snapshot = await readSnapshot(groupId)
    const pending = pendingForDelivery(snapshot.messages, group.hubSessionId, hubInTerminal)
    if (pending.length === 0) return 0
    await deliverBatch({
      groupId,
      hubSessionId: group.hubSessionId,
      cliPath,
      snapshot,
      pending,
      sessions: await sessionsOf(group),
      terminalIdFor: (session) => sessionTerminalOf(group, session),
      sendPrompt,
      resume: (request) => resumer.resume({ projectId: group.projectId, ...request }),
      append: async (record) => {
        const appended = await appendAnswer(groupId, record)
        if (!appended.ok) log(`메시지 전달 결과를 못 적었습니다 ${record.id}: ${appended.error}`)
      },
    })
    return pending.length
  }

  /** 답이 기록된 질문이 역할 세션 것이면 앱처럼 그 세션에 답변 재개 문장을 보낸다(`resumeAfterAnswer`). 허브 질문은 보내지 않는다(`-p` 가 직접 읽는다). */
  /**
   * 질문 답을 받는 세션에 보낸다. `remaining` 은 그 세션에 아직 답을 기다리는 질문 수다 — 앱(`ipc.ts` answerQuestion)이 같은 값을 `resumePrompt` 에 넣는다(AX-11).
   * `pi -p` 허브는 스스로 기록을 읽으므로 보내지 않는다. 터미널에서 도는 허브(`hubInTerminal`)는 살아 있는 터미널이 있어 그 터미널로 보낸다.
   */
  const tellAnswer = async (groupId, record, remaining = 0) => {
    const group = groups.get(groupId)
    if (group === null) return
    if (record.sessionId === group.hubSessionId && (!hubInTerminal || mode === 'fake')) return
    const terminalId = terminalOf(groupId, record.sessionId)
    if (terminalId === null) return
    const sent = await sendPrompt(terminalId, resumePrompt(record, remaining))
    if (!sent.ok) log(`답변을 세션 ${record.sessionId} 에 못 보냈습니다: ${sent.error}`)
  }

  /**
   * 이 실행기가 띄운 터미널(프로세스)을 모두 닫는다. 닫은 수(closed)·이미 없던 수(gone)·닫지 못한 수(failed)를 돌려준다.
   * 닫지 못한 터미널(failed)이 있으면 시나리오는 FAIL 이다. 이미 없는 터미널(gone)은 정리할 것이 없는 것이라 FAIL 이 아니다.
   */
  const closeAll = async () => {
    let counts
    if (mode === 'real') counts = await closeTerminals(terminals, (terminalId) => terminalManager.close(terminalId), log)
    else {
      let closed = 0
      for (const child of children) {
        await killTree(child.pid)
        closed += 1
      }
      counts = { closed, gone: 0, failed: 0 }
    }
    terminals.clear()
    return counts
  }

  /** 세션의 터미널: 앱이 그룹에 기록한 것을 먼저, 없으면 이 실행기가 마지막으로 띄운 것(재개 포함). */
  const terminalOf = (groupId, sessionId) =>
    groups.get(groupId)?.sessionTerminals?.[sessionId] ?? [...launched].reverse().find((entry) => entry.sessionId === sessionId)?.terminalId ?? null

  return { mode, launch, sendPrompt, deliverPending, tellAnswer, closeAll, launched, fakeFailures, terminalOf }
}
