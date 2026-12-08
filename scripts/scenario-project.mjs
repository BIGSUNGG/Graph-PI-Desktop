// scenario-hub·loop·manual 이 함께 쓰는 "프로젝트 → 그룹 → 허브" 시나리오 도우미. 실행 파일이 아니다(`scenario-*.mjs` 가 부른다).
// 실제 앱과 같은 길로 프로젝트·그룹을 만들고, 허브만 실제 모델(`pi -p`)로 돌리고, 허브가 남긴 명령은 앱 실행기(`runCommands`)가 처리한다.
// 세션(planner·implementer·reviewer)은 돌리지 않는다: `create-session` 은 실제 Orca 워크트리를 만들지만 세션 시작은 인자만 기록한다(결정 I-6 미니 펌프).
// 판정은 앱 함수가 만든 레코드·그룹 스토어 값으로만 한다(`scripts/scenario-judge.mjs`). 모델 문장은 쓰지 않는다.
//
// 환경 변수: SCENARIO_MODEL(기본 anthropic/claude-haiku-5-5)·SCENARIO_THINKING(기본 xhigh)·SCENARIO_PI_CLI(pi 번들 또는 가짜 pi)·SCENARIO_ORCA_BIN.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { useOrcaRepo } from './scenario-orca.mjs'

const NL = String.fromCharCode(10)
// pi 번들 위치는 이 PC 기준 기본값이다. 다른 PC 는 SCENARIO_PI_CLI 로 바꾼다.
const PI_ENTRY = process.env['SCENARIO_PI_CLI'] ?? 'C:/Users/DAESUNG/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js'
export const MODEL = process.env['SCENARIO_MODEL'] ?? 'anthropic/claude-haiku-5-5'
export const THINKING = process.env['SCENARIO_THINKING'] ?? 'xhigh'
const TOTAL_LIMIT_MS = 60 * 60_000
const RUN_LIMIT_MS = 25 * 60_000
const PUMP_MS = 3000

const oneLine = (text) => String(text).split(NL).join(' ').slice(0, 300)
const norm = (path) => resolve(String(path)).replaceAll('\\', '/').replace(/\/+$/u, '').toLowerCase()
const inside = (parent, child) => norm(child).startsWith(`${norm(parent)}/`)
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
const maxSeqOf = (records) => records.reduce((max, record) => (typeof record.seq === 'number' && record.seq > max ? record.seq : max), 0)

/** 앱이 만든 명령줄(`$env:…; pi '<인자>' …`)에서 pi 인자 목록을 되살린다. */
export const parseArgs = (command) =>
  [...command.slice(command.indexOf('; pi ') + 5).matchAll(/'((?:[^']|'')*)'/gu)].map((match) => match[1].replaceAll("''", "'"))
/** 이어 실행: 첫 프롬프트 파일(`@…`)만 빼고 나머지(--session-id·--append-system-prompt·모델)는 그대로 둔다. */
export const withoutFirstPrompt = (args) => args.filter((arg) => !arg.startsWith('@'))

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
const runPi = ({ args, dir, text, timeoutMs }) =>
  new Promise((done) => {
    const child = spawn(process.execPath, [PI_ENTRY, '-p', ...args, text], { cwd: dir, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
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
 *   answerQuestions  false 면 질문에 답하지 않고 끝낸다(Manual)
 *   maxContinuations 이어 실행 최대 횟수(기본 6)
 *   isDone(records)  참이면 이어 실행을 멈춘다(기록 줄 배열을 받는다)
 *   repoFiles     임시 저장소에 둘 파일 { 경로: 내용 }
 *
 * 돌려주는 값: { label, root, dataDir, repoDir, firstPrompt, project, group, records, commands, processed, launches, hub, turns, timedOut, tail }
 *   turns[]  허브 실행마다 { n, kind, exit, timedOut, tail, questions, pendingQuestions, createSessionCommands, worktrees, answered } — 답하기 전 값
 */
export async function runProjectScenario(opts) {
  const { label, preset, groupName, firstPrompt, repoFiles = {}, extraTurns = [], nudgeText = null, answerQuestions = true, maxContinuations = 6 } = opts
  const firstText = opts.firstText ?? '지시를 시작해라.'
  const continueText = opts.continueText ?? '질문 답변이 기록되었다. 답변은 모두 승인이다. `show` 로 답변을 확인한 뒤 같은 질문을 다시 묻지 말고 프리셋 흐름대로 이어서 진행해라.'
  const isDone = opts.isDone ?? (() => false)
  const deadline = Date.now() + TOTAL_LIMIT_MS
  const remaining = () => deadline - Date.now()

  // ── 임시 환경. 앱 모듈은 환경 변수를 호출 때마다 읽으므로 import 전에 정한다.
  const root = mkdtempSync(join(tmpdir(), `gpd-scn-${label}-`))
  const dataRoot = join(root, 'data')
  const workspaces = join(root, 'workspaces')
  const sessionsDir = join(root, 'sessions')
  // Orca 는 워크트리를 `<작업공간>/<저장소 폴더 이름>/…` 에 만든다. 이름을 실행마다 다르게 해 사용자의 폴더와 겹치지 않게 한다.
  const repoName = `gpd-scn-repo-${Date.now().toString(36)}`
  const repoDir = join(root, repoName)
  for (const dir of [dataRoot, workspaces, sessionsDir, repoDir]) mkdirSync(dir, { recursive: true })
  process.env['GRAPH_PI_DATA_DIR'] = dataRoot
  process.env['GRAPH_PI_WORKSPACES_DIR'] = workspaces
  process.env['PI_SESSIONS_DIR'] = sessionsDir // 앱이 세션 파일을 찾는 폴더
  process.env['PI_CODING_AGENT_SESSION_DIR'] = sessionsDir // pi 가 세션 파일을 쓰는 폴더(앱 변수와 이름이 다르다)
  log(`${label} model=${MODEL}/${THINKING} data=${root}`)

  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  writeFileSync(join(repoDir, 'README.md'), `# ${label} 시나리오 저장소`)
  for (const [path, content] of Object.entries(repoFiles)) {
    mkdirSync(join(repoDir, path, '..'), { recursive: true })
    writeFileSync(join(repoDir, path), content)
  }
  git('-C', repoDir, 'init', '-q', '-b', 'main')
  git('-C', repoDir, 'add', '-A')
  git('-C', repoDir, '-c', 'user.email=s@e', '-c', 'user.name=s', 'commit', '-q', '-m', 'init')
  // 실제 앱의 프로젝트 저장소는 Orca 에 등록돼 있다. 종료 때 이 저장소의 워크트리·등록만 치운다(임시 폴더는 남기고 경로를 출력한다).
  useOrcaRepo({ repoPath: repoDir, tempRoots: [] })

  const cliPath = join(process.cwd(), 'packages/harness/src/cli.ts').replaceAll('\\', '/')
  const { runCommands, ownedWorktreeName, hubWorktreeRemover } = await import('../src/main/harness/commands.ts')
  const { executeCreateGroup, executeCreateSession, planCreateGroup } = await import('../src/main/harness/create-commands.ts')
  const { createExecDeps } = await import('../src/main/harness/create-wire.ts')
  const { readSnapshot, appendAnswer } = await import('../src/main/harness/bridge.ts')
  const { launchRoleSession } = await import('../src/main/pi/launch.ts')
  const { createPiService } = await import('../src/main/pi/index.ts')
  const { createOrcaService } = await import('../src/main/orca/index.ts')
  const { createGroupStore } = await import('../src/main/state/groups.ts')
  const { createProjectStore } = await import('../src/main/state/projects.ts')
  const { createSettingsStore } = await import('../src/main/state/store.ts')
  const { appSettingsFile, dataDir, groupStateFile } = await import('../src/main/paths.ts')
  const { createProjectService } = await import('../src/main/projects/service.ts')
  const { projectServiceDeps, repoPathOfRepoId } = await import('../src/main/projects/wire.ts')
  const { emptyRoleModels, ROLE_SLOTS } = await import('../src/shared/contract/bots.ts')

  const settings = createSettingsStore(appSettingsFile())
  const roleModels = emptyRoleModels()
  for (const slot of ROLE_SLOTS) roleModels[slot] = { model: MODEL, thinking: THINKING }
  settings.set({ roleModels })
  const orca = createOrcaService({ intervalMs: PUMP_MS })
  const pi = createPiService()
  const groups = createGroupStore()
  const projects = createProjectStore()

  /** 봇·허브·세션 시작은 인자만 기록하는 대역이다. 파일 쓰기와 인자 조립은 실제 `launchRoleSession` 이다. */
  const launches = []
  const recordedLaunch = (req) =>
    launchRoleSession(
      {
        dataDir: dataDir(),
        roleModels: settings.get().roleModels,
        createTerminal: async (terminal) => {
          launches.push({ role: req.role, sessionId: req.sessionId, cwd: terminal.cwd, command: terminal.command })
          return { ok: true, result: { terminalId: `stub-${req.role}-${launches.length}` } }
        },
      },
      req,
    )
  const wireInput = { projects, groups, settings, orca, cliPath: () => cliPath }
  const exec = { ...createExecDeps(wireInput), launch: recordedLaunch }
  const createCommands = {
    project: (projectId) => projects.get(projectId),
    group: (groupId) => groups.get(groupId),
    groupsOf: () => groups.list(),
    botProjectOf: (sessionId) => projects.list().find((project) => project.botSessionId === sessionId)?.id ?? null,
    worktrees: () => orca.get().worktrees,
    repoPathOf: (repoId) => repoPathOfRepoId(orca.get(), repoId),
    createGroup: (project, plan) => executeCreateGroup(exec, project, plan),
    createSession: (group, project, plan) => executeCreateSession(exec, group, project, plan),
  }
  const projectService = createProjectService({
    ...projectServiceDeps({ projects, groups, settings, orca, files: () => pi.files(), cliPath: () => cliPath }),
    launch: recordedLaunch,
  })

  const processed = []
  try {
    const snapshot = await orca.refresh()
    need(snapshot.reachable, 'Orca 에 연결되지 않았습니다. Orca 를 켜고 다시 실행하세요.')

    // ── 프로젝트와 그룹: 앱이 쓰는 함수로 만든다.
    const created = await projectService.create({ name: `gpd-scn-${Date.now().toString(36)}`, repos: [repoDir] })
    need(created.ok, `프로젝트를 만들지 못했습니다: ${created.error}`)
    const project = projects.get(created.projectId)
    need(project !== null, '프로젝트 레코드를 찾지 못했습니다')
    await orca.refresh()
    const plan = planCreateGroup({ value: groupName, preset, prompt: firstPrompt }, project, groups.list())
    need(plan.ok, `그룹 계획이 거부됐습니다: ${plan.ok ? '' : plan.error}`)
    const outcome = await executeCreateGroup(exec, project, plan)
    need(outcome.ok, `그룹을 만들지 못했습니다: ${outcome.ok ? '' : outcome.error}`)
    const match = /^group=(\S+) hub=(\S+) name=/u.exec(outcome.result)
    need(match !== null, `create-group 결과 모양이 다릅니다: ${outcome.result}`)
    const groupId = match[1]
    const group0 = groups.get(groupId)
    need(group0 !== null && group0.projectId === project.id && group0.hubSessionId === match[2], '그룹 레코드가 프로젝트·허브 세션과 맞지 않습니다')
    const hubLaunch = launches.find((launch) => launch.role === 'hub' && launch.sessionId === group0.hubSessionId)
    need(hubLaunch !== undefined, '허브 시작 인자가 기록되지 않았습니다')
    const argsFirst = parseArgs(hubLaunch.command)
    const argsResume = withoutFirstPrompt(argsFirst)
    const fileAfter = (flag) => {
      const at = argsFirst.indexOf(flag)
      return at >= 0 ? argsFirst[at + 1] : null
    }
    const readText = (path) => (typeof path === 'string' && existsSync(path) ? readFileSync(path, 'utf8') : '')
    const hub = {
      sessionId: group0.hubSessionId,
      cwd: group0.hubCwd,
      args: argsFirst,
      systemPrompt: readText(fileAfter('--append-system-prompt')),
      firstPromptText: readText((argsFirst.find((arg) => arg.startsWith('@')) ?? '').slice(1)),
    }
    const stateFile = groupStateFile(groupId)
    const hints = [repoName, repoDir, repoDir.replaceAll('\\', '/')]
    log(`${label} project=${project.id} group=${groupId} hub=${hub.sessionId} cwd=${hub.cwd}`)

    // ── 미니 펌프(결정 I-6): 허브가 남긴 pending 명령을 앱 실행기가 처리한다. 세션은 돌리지 않는다.
    const pumpOnce = async () => {
      const pending = (await readSnapshot(groupId)).commands.filter((record) => record.status === 'pending')
      if (pending.length === 0) return 0
      await orca.refresh()
      const group = groups.get(groupId)
      if (group === null) return 0
      try {
        return await runCommands(
          pending,
          { worktreeName: ownedWorktreeName(group.worktreeIds, orca.get().worktrees), terminalForSession: () => null },
          {
            removeWorktree: hubWorktreeRemover(orca, groups),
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
      } catch (error) {
        log(`${label} 펌프 오류: ${oneLine(error instanceof Error ? error.message : String(error))}`)
        return 0
      }
    }

    /** 허브 한 번 실행: 도는 동안 3초마다 펌프를 돌리고, 끝난 뒤 남은 명령을 비운다. */
    const runHub = async ({ args, text }) => {
      let finished = false
      const run = runPi({ args, dir: hub.cwd, text, timeoutMs: Math.max(10_000, Math.min(RUN_LIMIT_MS, remaining())) }).then((result) => {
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

    const answerPending = async () => {
      const pending = (await readSnapshot(groupId)).questions.filter((record) => record.status === 'pending')
      let seq = maxSeqOf(readJsonl(stateFile))
      for (const record of pending) {
        seq += 1
        const at = new Date().toISOString()
        const answer = Object.fromEntries(record.questions.map((question) => [question.header, [pickOption(question, hints)]]))
        const appended = await appendAnswer(groupId, { ...record, seq, at, writer: 'scenario', status: 'answered', answeredAt: at, answer })
        need(appended.ok, `질문 답을 적지 못했습니다: ${appended.error}`)
      }
      return pending.length
    }

    const turnOf = async (n, kind, run) => {
      const snap = await readSnapshot(groupId)
      return {
        n,
        kind,
        exit: run.status,
        timedOut: run.timedOut,
        tail: run.tail,
        questions: snap.questions.length,
        pendingQuestions: snap.questions.filter((record) => record.status === 'pending').length,
        createSessionCommands: snap.commands.filter((record) => record.action === 'create-session').length,
        worktrees: groups.get(groupId).worktreeIds.length,
        answered: 0,
      }
    }

    // ── 허브 실행 루프: 질문이 있으면 답하고 이어 실행 → 보낼 메시지가 있으면 이어 실행 → 끝나지 않았으면 nudge.
    const turns = []
    const extras = [...extraTurns]
    let text = firstText
    let kind = 'first'
    let continuations = 0
    let timedOut = false
    for (;;) {
      if (remaining() < 30_000) {
        timedOut = true
        log(`${label} 전체 시간 제한(60분)에 도달했습니다`)
        break
      }
      const run = await runHub({ args: kind === 'first' ? argsFirst : argsResume, text })
      const turn = await turnOf(turns.length + 1, kind, run)
      turns.push(turn)
      log(
        `${label} 허브 ${turn.n}(${kind}): exit=${run.status}${run.timedOut ? ' 시간초과' : ''} questions=${turn.questions}(대기 ${turn.pendingQuestions}) create-session=${turn.createSessionCommands} worktrees=${turn.worktrees} ${run.tail}`,
      )
      if (run.timedOut) timedOut = true
      if (run.timedOut || run.status !== 0 || continuations >= maxContinuations) break
      if (isDone(readJsonl(stateFile))) break
      if (turn.pendingQuestions > 0 && answerQuestions) {
        turn.answered = await answerPending()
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

    const finalSnapshot = await readSnapshot(groupId)
    const last = turns[turns.length - 1]
    return {
      label,
      root,
      dataDir: dataRoot,
      repoDir,
      firstPrompt: plan.firstPrompt,
      project: JSON.parse(JSON.stringify(projects.get(project.id))),
      group: JSON.parse(JSON.stringify(groups.get(groupId))),
      records: readJsonl(stateFile),
      commands: finalSnapshot.commands,
      processed,
      launches: launches.map(({ role, sessionId, cwd }) => ({ role, sessionId, cwd })),
      hub,
      turns,
      timedOut,
      tail: last?.tail ?? '',
    }
  } finally {
    // 프로젝트·그룹 폴더 작업공간 등록만 해제한다. 임시 저장소의 워크트리·등록 해제는 `useOrcaRepo` 의 종료 훅이 한다.
    try {
      await orca.refresh()
      for (const entry of orca.get().projects) {
        if (inside(root, entry.path) && norm(entry.path) !== norm(repoDir)) for (const repoId of entry.repoIds ?? []) await orca.hideRepo(repoId)
      }
    } catch (error) {
      log(`${label} 폴더 작업공간 등록 해제 오류: ${oneLine(error instanceof Error ? error.message : String(error))}`)
    }
    orca.stop()
    pi.stop()
  }
}

/** 실행 근거를 한눈에 보게 출력한다: 임시 폴더, 허브 실행별 값, 앱 실행기가 처리한 명령. */
export function printEvidence(result) {
  console.log(`scenario data=${result.root} repo=${result.repoDir}`)
  for (const turn of result.turns) {
    console.log(
      `scenario turn${turn.n}(${turn.kind}) exit=${turn.exit}${turn.timedOut ? ' 시간초과' : ''} questions=${turn.questions} pending=${turn.pendingQuestions} create-session=${turn.createSessionCommands} worktrees=${turn.worktrees} answered=${turn.answered}`,
    )
  }
  console.log(`scenario commands ${result.processed.map((item) => `${item.action}:${item.status}`).join(',') || '없음'}`)
  console.log(`scenario note=${result.tail}`)
}

/** 시나리오 실행 파일의 공통 틀: 오류는 FAIL 로 출력하고 종료 코드 1. 종료 훅(`useOrcaRepo`)이 만든 워크트리를 치운다. */
export async function runAndExit(main) {
  try {
    process.exit((await main()) ? 0 : 1)
  } catch (error) {
    console.log(`scenario 실패: ${oneLine(error instanceof Error ? error.message : String(error))}`)
    process.exit(1)
  }
}
