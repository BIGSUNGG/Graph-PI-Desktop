// scenario-hub 가 역할 세션(백엔드·프론트엔드)까지 띄우고, 세션 사이 `say` 메시지를 앱 전달 경로로 처리할 때 쓰는 도우미. 실행 파일이 아니다.
// 앱의 `deliverMessages`(src/main/ipc.ts)는 electron 모듈이라 못 부르므로, 같은 판정·문장·상태 전이 함수(`planDelivery`·`deliveryText`·`settled`)와
// 같은 재개 경로(`createRoleResumer`)를 시나리오에서 이어 붙인다. 판정 규칙을 새로 만들지 않는다.
//
// 모드
//   real  Orca 터미널에 실제 pi 를 띄운다(앱과 같은 `launchRoleSession`). 세션 목록은 pi 세션 파일에서 읽는다.
//   fake  가짜 pi(`scripts/fake-pi.mjs`)를 자식 프로세스로 띄운다. `check:scenario-project --live` 가 쓴다. 세션 파일이 없어 세션 목록을 시나리오가 만든다.
import { spawn } from 'node:child_process'
import { join } from 'node:path'

/** 앱이 만든 명령줄(`$env:…; pi '<인자>' …`)에서 pi 인자 목록을 되살린다. */
export const parseArgs = (command) =>
  [...command.slice(command.indexOf('; pi ') + 5).matchAll(/'((?:[^']|'')*)'/gu)].map((match) => match[1].replaceAll("''", "'"))
/** 이어 실행: 첫 프롬프트 파일(`@…`)만 빼고 나머지(--session-id·--append-system-prompt·모델)는 그대로 둔다. */
export const withoutFirstPrompt = (args) => args.filter((arg) => !arg.startsWith('@'))

const FAKE_PI = join(process.cwd(), 'scripts/fake-pi.mjs')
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
 * @param {{ mode: 'real' | 'fake', orca: any, pi: any, projects: any, groups: any, settings: any, sessionsDir: string, cliPath: string, log: (line: string) => void }} ctx
 */
export async function createRoleRunner(ctx) {
  const { mode, orca, pi, projects, groups, settings, sessionsDir, cliPath, log } = ctx
  const { launchRoleSession } = await import('../src/main/pi/launch.ts')
  const { createRoleResumer } = await import('../src/main/bots/resume.ts')
  const { deliveryInputFor, deliveryText, planDelivery } = await import('../src/main/pi/messages.ts')
  const { nextSeq, settled } = await import('../src/main/harness/message-records.ts')
  const { readSnapshot, appendAnswer } = await import('../src/main/harness/bridge.ts')
  const { sessionTerminalOf } = await import('../src/main/state/groups.ts')
  const { resumePrompt } = await import('../src/main/harness/resume.ts')
  const { dataDir } = await import('../src/main/paths.ts')
  const { ROOM_USER } = await import('../src/shared/bots/names.ts')

  /** 이 실행기가 띄운 역할 세션(재개 포함). 터미널 정리와 판정 근거로 쓴다. */
  const launched = []
  /** 이 실행기가 연 터미널 id 전부(real 은 Orca 터미널, fake 는 가짜 id). */
  const terminals = new Set()
  const fakeTerminals = new Map()
  const children = new Set()
  const fakeFailures = []
  let fakeCounter = 0

  const runFake = (terminal, extra) => {
    const child = spawn(process.execPath, [FAKE_PI, ...terminal.args, ...extra], { cwd: terminal.cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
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
      // 터미널은 앱 환경 변수를 물려받지 않아 pi 세션 폴더를 명령 앞에 붙인다(앱 데이터 폴더는 `toShellCommand` 가 이미 붙인다).
      return orca.createTerminal({ ...terminal, command: `$env:PI_CODING_AGENT_SESSION_DIR='${sessionsDir}'; ${terminal.command}` })
    }
    fakeCounter += 1
    const terminalId = `fake-role-${fakeCounter}`
    const args = parseArgs(terminal.command)
    fakeTerminals.set(terminalId, { cwd: terminal.cwd, args: withoutFirstPrompt(args) })
    runFake({ cwd: terminal.cwd, args }, [])
    return { ok: true, result: { terminalId } }
  }

  const launch = async (req) => {
    const result = await launchRoleSession({ dataDir: dataDir(), roleModels: settings.get().roleModels, createTerminal }, req)
    if (result.ok) {
      terminals.add(result.result.terminalId)
      launched.push({ role: req.role, sessionId: result.result.sessionId, cwd: req.cwd, terminalId: result.result.terminalId, title: req.title, resume: req.resume !== undefined })
    }
    return result
  }

  const sendPrompt = async (terminalId, text) => {
    if (mode === 'real') return orca.sendPrompt(terminalId, text)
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
   * 앱 `deliverMessages` 와 같은 순서로 대기 메시지를 전달한다. 허브가 받는 메시지는 건너뛴다 —
   * 시나리오의 허브는 `pi -p` 로 도는 프로세스라 터미널이 없고, 재개하면 허브가 두 개가 된다(대기로 남는다).
   * 돌려주는 값: 이번 틱에 상태를 바꾼 메시지 수.
   */
  const deliverPending = async (groupId) => {
    const group = groups.get(groupId)
    if (group === null || group.projectId === null) return 0
    const snapshot = await readSnapshot(groupId)
    const pending = snapshot.messages.filter((message) => message.status === 'pending' && message.toSessionId !== group.hubSessionId)
    if (pending.length === 0) return 0
    let known = await sessionsOf(group)
    let seq = nextSeq(snapshot)
    const append = async (message, failure, resumeAttempted, at) => {
      const appended = await appendAnswer(groupId, settled(message, seq++, failure, resumeAttempted, at))
      if (!appended.ok) log(`메시지 전달 결과를 못 적었습니다 ${message.id}: ${appended.error}`)
    }
    for (const message of pending) {
      const at = new Date().toISOString()
      if (typeof message.body !== 'string') {
        await append(message, '메시지 본문(body)이 문자열이 아닙니다', false, at)
        continue
      }
      if (message.toSessionId === ROOM_USER) {
        await append(message, null, false, at)
        continue
      }
      const recipient = known.find((session) => session.id === message.toSessionId) ?? null
      const plan = planDelivery({ message, sessions: known, terminalId: recipient === null ? null : sessionTerminalOf(group, recipient), now: Date.now() })
      if (plan.action === 'fail') {
        await append(message, plan.reason, false, at)
        continue
      }
      const text = deliveryText(deliveryInputFor({ message, groupId, cliPath, sessions: known, hubSessionId: group.hubSessionId }))
      if (plan.action === 'deliver') {
        const sent = await sendPrompt(plan.terminalId, text)
        await append(message, sent.ok ? null : sent.error, false, at)
        continue
      }
      const resumed = await resumer.resume({ projectId: group.projectId, sessionId: message.toSessionId, cwd: plan.cwd, prompt: text })
      if (resumed.ok) known = known.map((entry) => (entry.id === message.toSessionId ? { ...entry, state: 'running' } : entry))
      await append(message, resumed.ok ? null : resumed.error, true, at)
    }
    return pending.length
  }

  /** 답이 기록된 질문이 역할 세션 것이면 앱처럼 그 세션에 답변 재개 문장을 보낸다(`resumeAfterAnswer`). 허브 질문은 보내지 않는다(`-p` 가 직접 읽는다). */
  const tellAnswer = async (groupId, record) => {
    const group = groups.get(groupId)
    const terminalId = group?.sessionTerminals?.[record.sessionId]
    if (group === null || terminalId === undefined || record.sessionId === group.hubSessionId) return
    const sent = await sendPrompt(terminalId, resumePrompt(record))
    if (!sent.ok) log(`답변을 세션 ${record.sessionId} 에 못 보냈습니다: ${sent.error}`)
  }

  /** 이 실행기가 띄운 터미널(프로세스)을 모두 닫는다. 닫은 수를 돌려준다. */
  const closeAll = async () => {
    let closed = 0
    if (mode === 'real') {
      for (const terminalId of terminals) {
        const result = await orca.closeTerminal(terminalId)
        if (result.ok) closed += 1
        else log(`터미널을 못 닫았습니다 ${terminalId}: ${result.error}`)
      }
    } else {
      for (const child of children) {
        await killTree(child.pid)
        closed += 1
      }
    }
    terminals.clear()
    return closed
  }

  /** 세션의 터미널: 앱이 그룹에 기록한 것을 먼저, 없으면 이 실행기가 마지막으로 띄운 것(재개 포함). */
  const terminalOf = (groupId, sessionId) =>
    groups.get(groupId)?.sessionTerminals?.[sessionId] ?? [...launched].reverse().find((entry) => entry.sessionId === sessionId)?.terminalId ?? null

  return { mode, launch, sendPrompt, deliverPending, tellAnswer, closeAll, launched, fakeFailures, terminalOf }
}
