// Bots 전체 흐름(봇 → 그룹 → 허브 → 세션 → 응답 → 방 → 삭제)을 실제 pi·실제 Orca 로 증명한다(SPEC-bots 완료 조건 [시나리오]).
// 설계: docs/10-architecture/projects-and-bots.md '### 시나리오'. 실행: node scripts/scenario-bots.mjs (저장소 루트에서).
// 판정은 앱 함수(runCommands·launchRoleSession·BotsService·buildRoom·deleteProject)가 만든 레코드·파일·Orca·git 출력으로만 한다. 모델 문장은 쓰지 않는다.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { WORKTREE_LIST_LIMIT } from '../src/main/orca/worktree-list.ts'

const NL = String.fromCharCode(10)
const cwd = process.cwd()
// pi 번들·Orca 실행 파일 위치는 이 PC 기준 기본값이다. 다른 PC 는 SCENARIO_PI_CLI·SCENARIO_ORCA_BIN 으로 바꾼다.
const PI_ENTRY = process.env['SCENARIO_PI_CLI'] ?? 'C:/Users/DAESUNG/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js'
const ORCA = process.env['SCENARIO_ORCA_BIN'] ?? join(process.env['LOCALAPPDATA'] ?? '', 'Programs/Orca/resources/bin/orca.exe')
// 설계는 deepseek 이다. 쿼터·장애로 못 쓸 때만 환경 변수로 바꾼다(실행 로그 첫 줄에 쓴 값이 찍힌다).
const MODEL = process.env['SCENARIO_MODEL'] ?? 'opencode-go/deepseek-v4.1-flash'
const THINKING = process.env['SCENARIO_THINKING'] ?? 'max'
const TOTAL_LIMIT_MS = 60 * 60_000
const startedAt = Date.now()
const deadline = startedAt + TOTAL_LIMIT_MS

// ── 임시 환경. 앱 모듈은 환경 변수를 호출 때마다 읽으므로 import 전에 정한다.
const root = mkdtempSync(join(tmpdir(), 'gpd-bots-scn-'))
const dataRoot = join(root, 'data')
const workspaces = join(root, 'workspaces')
const sessionsDir = join(root, 'sessions')
// Orca 는 워크트리를 `<작업공간>/<저장소 폴더 이름>/…` 에 만든다. 이름을 실행마다 다르게 해 사용자의 폴더와 겹치지 않게 한다(검토 04f R-02).
const REPO_NAME = `gpd-scn-repo-${Date.now().toString(36)}`
const repoDir = join(root, REPO_NAME)
for (const dir of [dataRoot, workspaces, sessionsDir, repoDir]) mkdirSync(dir, { recursive: true })
process.env['GRAPH_PI_DATA_DIR'] = dataRoot
process.env['PI_SESSIONS_DIR'] = sessionsDir // 앱이 세션 파일을 찾는 폴더
process.env['PI_CODING_AGENT_SESSION_DIR'] = sessionsDir // pi 가 세션 파일을 쓰는 폴더(앱 변수와 이름이 다르다)

const cliPath = join(cwd, 'packages/harness/src/cli.ts').replaceAll('\\', '/')

const { runCommands, ownedWorktreeName, hubWorktreeRemover } = await import('../src/main/harness/commands.ts')
const { executeCreateGroup, executeCreateSession } = await import('../src/main/harness/create-commands.ts')
const { createExecDeps } = await import('../src/main/harness/create-wire.ts')
const { readGroupSnapshot, readProjectSnapshot: readProjectSnapshotOf, appendGroupRecord, appendProjectRecord: appendProjectRecordOf } = await import('../src/main/harness/bridge.ts')
const { launchRoleSession } = await import('../src/main/pi/launch.ts')
const { createPiService } = await import('../src/main/pi/index.ts')
const { createOrcaService } = await import('../src/main/orca/index.ts')
const { createGroupStore } = await import('../src/main/state/groups.ts')
const { createProjectStore, normalizeRepoPath, repoPathKey } = await import('../src/main/state/projects.ts')
const { createSettingsStore } = await import('../src/main/state/store.ts')
const { appSettingsFile, dataDir, rootDir, stateFile } = await import('../src/main/paths.ts')
const { createProjectService } = await import('../src/main/projects/service.ts')
const { projectServiceDeps, repoPathOfRepoId } = await import('../src/main/projects/wire.ts')
const { projectDeleteDeps } = await import('../src/main/projects/delete-wire.ts')
const { deleteProject, previewProjectDelete } = await import('../src/main/projects/delete.ts')
const { createBotsService } = await import('../src/main/bots/service.ts')
const { botsServiceDeps } = await import('../src/main/bots/wire.ts')
const { createRoleResumer } = await import('../src/main/bots/resume.ts')
const { emptyRoleModels, ROLE_SLOTS } = await import('../src/shared/contract/bots.ts')
const { hubName, sessionName } = await import('../src/shared/bots/names.ts')

// ── 공통 도구
const log = (line) => console.log(`scenario ${line}`)
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const oneLine = (text) => String(text).split(NL).join(' ').slice(0, 300)
const norm = (path) => resolve(String(path)).replaceAll('\\', '/').replace(/\/+$/u, '').toLowerCase()
const inside = (parent, child) => norm(child).startsWith(`${norm(parent)}/`)
const readLines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split(NL).filter((line) => line.trim() !== '') : [])
const maxSeqOf = (file) =>
  readLines(file).reduce((max, line) => {
    try {
      const seq = JSON.parse(line).seq
      return typeof seq === 'number' && seq > max ? seq : max
    } catch {
      return max
    }
  }, 0)
const remaining = () => deadline - Date.now()
const need = (condition, message) => {
  if (!condition) throw new Error(message)
}

const orcaCli = (args) => {
  const raw = execFileSync(ORCA, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 60_000 })
  return JSON.parse(raw).result
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
/** 폴더 저장소(앱이 만든 프로젝트·그룹 폴더)는 메인 체크아웃 행으로 나온다 — 워크트리 판정에서 뺀다(검토 M8). */
const worktreeRows = () => (orcaCli(['worktree', 'list', '--limit', String(WORKTREE_LIST_LIMIT), '--json']).worktrees ?? []).filter((row) => row.isMainWorktree !== true)
const worktreeIds = () => new Set(worktreeRows().map((row) => String(row.id)))
const terminalRows = () => orcaCli(['terminal', 'list', '--json']).terminals ?? []

/** 앱이 만든 명령줄(`$env:…; pi '<인자>' …`)에서 pi 인자 목록을 되살린다. */
const parseArgs = (command) =>
  [...command.slice(command.indexOf('; pi ') + 5).matchAll(/'((?:[^']|'')*)'/gu)].map((match) => match[1].replaceAll("''", "'"))

const MODEL_SETTING = { model: MODEL, thinking: THINKING }
const settings = createSettingsStore(appSettingsFile())
const roleModels = emptyRoleModels()
for (const slot of ROLE_SLOTS) roleModels[slot] = { ...MODEL_SETTING }
settings.set({ roleModels })

const orca = createOrcaService({ intervalMs: 3000 })
const pi = createPiService()
const groups = createGroupStore()
const projects = createProjectStore()
const projectFolder = (projectId) => projects.get(projectId)?.folder ?? ''
const groupFolder = (groupId) => groups.get(groupId)?.hubCwd ?? ''
const projectStateFile = (projectId) => stateFile(rootDir(projectFolder(projectId)))
const groupStateFile = (groupId) => stateFile(groupFolder(groupId))
const readProjectSnapshot = (projectId) => readProjectSnapshotOf(projectFolder(projectId) || null, projectId)
const appendProjectRecord = (projectId, record) => appendProjectRecordOf(projectFolder(projectId) || null, record)
const readSnapshot = (groupId) => readGroupSnapshot(groupFolder(groupId) || null, groupId)
const appendAnswer = (groupId, record) => appendGroupRecord(groupFolder(groupId) || null, record)

/** 허브·봇 시작은 인자만 기록하는 대역(2단계, 3단계가 허브를 `-p` 로 돌린다). 파일 쓰기와 인자 조립은 실제 `launchRoleSession` 이다. */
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
/** 실제 Orca 터미널에서 pi 를 띄운다. 터미널은 앱 환경 변수를 물려받지 않아 pi 세션 폴더를 명령 앞에 붙인다. */
const realLaunch = (req) =>
  launchRoleSession(
    {
      dataDir: dataDir(),
      roleModels: settings.get().roleModels,
      createTerminal: (terminal) =>
        orca.createTerminal({ ...terminal, command: `$env:PI_CODING_AGENT_SESSION_DIR='${sessionsDir}'; ${terminal.command}` }),
    },
    req,
  )

const wireInput = { projects, groups, settings, orca, cliPath: () => cliPath }
const exec = { ...createExecDeps(wireInput), launch: (req) => (req.role === 'hub' ? recordedLaunch(req) : realLaunch(req)) }
const createCommands = {
  project: (projectId) => projects.get(projectId),
  group: (groupId) => groups.get(groupId),
  groupsOf: () => groups.list(),
  botProjectOf: (sessionId) => projects.list().find((project) => project.botSessionId === sessionId)?.id ?? null,
  worktrees: () => orca.get().worktrees,
  repoPathOf: (repoId) => repoPathOfRepoId(orca.get(), repoId),
  routesOf: async () => [],
  createGroup: (project, plan) => executeCreateGroup(exec, project, plan),
  createSession: (group, project, plan) => executeCreateSession(exec, group, project, plan),
}

const projectService = createProjectService({
  ...projectServiceDeps({ projects, groups, settings, orca, files: () => pi.files(), cliPath: () => cliPath }),
  launch: recordedLaunch,
})

const rootsOf = (group) => {
  const worktrees = group.worktreeIds.map((id) => group.worktreePaths[id] ?? '').filter((path) => path !== '')
  return group.hubCwd === '' ? worktrees : [...worktrees, group.hubCwd]
}
const bots = createBotsService(
  botsServiceDeps({
    projects,
    groups,
    orca,
    resumer: createRoleResumer({ projects, groups, launch: realLaunch, sendPrompt: (terminalId, text) => orca.sendPrompt(terminalId, text) }),
    harness: {
      readSnapshot,
      readProjectSnapshot,
      appendProject: (projectId, record) => appendProjectRecord(projectId, record).then(() => undefined),
    },
    groupSessions: async (groupId, fresh) => {
      const group = groups.get(groupId)
      if (group === null) return []
      const excluded = projects.get(group.projectId ?? '')?.botSessionId
      return (
        await pi.sessions(groupId, rootsOf(group), group.hubSessionId, excluded === undefined || excluded === null ? [] : [excluded], {
          hubByIdOnly: group.projectId !== null,
          reuseScan: !fresh,
        })
      ).sessions
    },
    projectSessions: async (projectId, fresh) => {
      const project = projects.get(projectId)
      return project === null ? [] : (await pi.sessions(projectId, [rootDir(project.folder)], project.botSessionId, [], { reuseScan: !fresh })).sessions
    },
    terminalIdFor: () => null,
    cliPath: () => cliPath,
  }),
)

// ── pi 실행(`-p`): 앱이 만든 인자 그대로 + 사용자 메시지 하나
const runPi = ({ args, dir, text, timeoutMs }) => {
  const limit = Math.max(10_000, Math.min(timeoutMs, remaining()))
  const result = spawnSync(process.execPath, [PI_ENTRY, '-p', ...args, text], {
    cwd: dir,
    env: process.env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: limit,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  })
  const timedOut = result.error?.code === 'ETIMEDOUT'
  return { status: result.status, timedOut, tail: oneLine(`${result.stdout ?? ''} ${result.stderr ?? ''}`.trim().slice(-400)) }
}
const withoutFirstPrompt = (args) => args.filter((arg) => !arg.startsWith('@'))

/** 질문에 사용자가 답한 것과 같은 방식으로 같은 id 레코드를 append 한다. */
const answerPending = async ({ read, append, file, since }) => {
  const pending = (await read()).questions.filter((record) => record.status === 'pending' && record.seq > since)
  let seq = maxSeqOf(file)
  for (const record of pending) {
    seq += 1
    await append({
      ...record,
      seq,
      at: new Date().toISOString(),
      writer: 'scenario',
      status: 'answered',
      answeredAt: new Date().toISOString(),
      answer: Object.fromEntries(record.questions.map((question) => [question.header, [question.options?.[0]?.label ?? '기본안']])),
    })
  }
  return pending.length
}

/**
 * 모델 세션이 부른 하네스 CLI 가 사용법 오류(exit 2, `알 수 없는 …`)를 냈는지 세션 파일에서 찾는다(설계 실패 조건, 검토 04f R-03).
 * `cli.ts` 를 부른 도구 호출의 결과만 본다. 모델이 잘못된 플래그를 쓰면 앱이 준 지시문과 CLI 도움말이 어긋난 것일 수 있어 단계를 실패로 본다.
 */
const cliUsageErrors = (sessionId) => {
  const file = typeof sessionId === 'string' ? sessionFileOf(sessionId) : null
  if (file === null) return []
  const cliCalls = new Set()
  const errors = []
  for (const record of readJsonl(file)) {
    const message = record.message
    if (message?.role === 'assistant' && Array.isArray(message.content)) {
      for (const block of message.content) if (block?.type === 'toolCall' && JSON.stringify(block.arguments ?? {}).includes('cli.ts')) cliCalls.add(block.id)
    } else if (message?.role === 'toolResult' && cliCalls.has(message.toolCallId)) {
      const text = JSON.stringify(message.content ?? '')
      if (text.includes('알 수 없는')) errors.push(oneLine(text.slice(0, 200)))
    }
  }
  return errors
}
const usageErrorNote = (sessionId) => {
  const errors = cliUsageErrors(sessionId)
  return errors.length === 0 ? '' : ` [하네스 CLI 사용법 오류(exit 2·알 수 없는) ${errors.length}건: ${errors[0]}]`
}
const checked = (label, sessionId, found) => {
  const errors = cliUsageErrors(sessionId)
  if (errors.length > 0) throw new Error(`${label}: 판정 레코드는 있지만 하네스 CLI 가 사용법 오류(exit 2·알 수 없는)를 냈습니다 ${errors.length}건: ${errors[0]}`)
  return found
}

/**
 * 모델이 정하는 단계: 시도마다 상태 파일의 마지막 seq 를 기록해 이전 시도의 레코드를 판정에서 뺀다.
 * 질문(`ask`)만 오면 고정 답을 append 하고 같은 세션을 이어서 한 번 더 돌린다(1b·3b).
 */
const modelPhase = async ({ label, attempts, scope, sessionId, argsFirst, argsResume, dir, text, followText, timeoutMs, followMs, judge }) => {
  const trail = []
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    need(remaining() > 30_000, `전체 시간 제한(60분)에 도달했습니다. ${trail.join(' | ')}`)
    const since = maxSeqOf(scope.file)
    const run = runPi({ args: attempt === 1 ? argsFirst : argsResume, dir, text, timeoutMs })
    trail.push(`${label} 시도${attempt}: exit=${run.status}${run.timedOut ? ' 시간초과' : ''} ${run.tail}`)
    log(trail[trail.length - 1])
    let found = judge(await scope.read(), since)
    if (found !== null) return checked(label, sessionId, found)
    const answered = await answerPending({ ...scope, since })
    if (answered > 0) {
      const follow = runPi({ args: argsResume, dir, text: followText, timeoutMs: followMs })
      trail.push(`${label}b 이어서: exit=${follow.status}${follow.timedOut ? ' 시간초과' : ''} ${follow.tail}`)
      log(trail[trail.length - 1])
      found = judge(await scope.read(), since)
      if (found !== null) return checked(label, sessionId, found)
    }
  }
  throw new Error(`${label}: 제한 안에 판정 레코드가 없습니다. ${trail.join(' | ')}${usageErrorNote(sessionId)}`)
}

// ── 세션 파일 찾기·읽기
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]))
const sessionFileOf = (sessionId) => walk(sessionsDir).find((file) => file.endsWith(`_${sessionId}.jsonl`)) ?? null
const readJsonl = (file) =>
  readLines(file).flatMap((line) => {
    try {
      return [JSON.parse(line)]
    } catch {
      return []
    }
  })
const waitSessionFile = async (sessionId, timeoutMs) => {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    const file = sessionFileOf(sessionId)
    if (file !== null) {
      const header = readJsonl(file)[0]
      if (header?.id === sessionId) return { file, header }
    }
    await sleep(2000)
  }
  return null
}
const writeControlSession = (id, dir) => {
  const folder = join(sessionsDir, `--control-${id}--`)
  mkdirSync(folder, { recursive: true })
  const timestamp = new Date().toISOString()
  const file = join(folder, `${timestamp.replaceAll(':', '-').replaceAll('.', '-')}_${id}.jsonl`)
  const lines = [
    { type: 'session', version: 3, id, timestamp, cwd: dir },
    { type: 'message', id: `${id}-m1`, parentId: null, timestamp, message: { role: 'user', content: [{ type: 'text', text: '사용자가 직접 띄운 세션(대조군)' }] } },
  ]
  writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join(NL)}${NL}`, 'utf8')
  return file
}

// ── 상태
const results = {}
const notes = {}
const state = {}
const beforeBranches = []
const beforeTerminals = new Set()
let beforeWorktrees = new Set()

const phase = async (number, title, run) => {
  const began = Date.now()
  try {
    notes[number] = (await run()) ?? ''
    results[number] = 'ok'
    log(`phase${number}=ok ${title} (${Math.round((Date.now() - began) / 1000)}s) ${notes[number]}`)
  } catch (error) {
    results[number] = 'fail'
    notes[number] = oneLine(error instanceof Error ? error.message : String(error))
    log(`phase${number}=fail ${title} ${notes[number]}`)
  }
}
const requirePhases = (...numbers) => {
  for (const number of numbers) need(results[number] === 'ok', `${number}단계가 실패해 건너뜁니다`)
}

const PRESETS = ['feature', 'loop', 'manual']
const ROLES = ['planner', 'implementer', 'reviewer']

try {
  // ── 0 준비
  await phase(0, '준비', async () => {
    const status = orcaCli(['status', '--json'])
    need(status?.app?.running === true && status?.runtime?.reachable === true, `Orca 가 실행 중이고 연결돼 있어야 합니다: app.running=${status?.app?.running} runtime.reachable=${status?.runtime?.reachable}`)
    writeFileSync(join(repoDir, 'README.md'), '# 시나리오 저장소')
    git('-C', repoDir, 'init', '-q', '-b', 'main')
    git('-C', repoDir, 'add', '-A')
    git('-C', repoDir, '-c', 'user.email=s@e', '-c', 'user.name=s', 'commit', '-q', '-m', 'init')
    beforeBranches.push(...git('-C', repoDir, 'branch', '--format=%(refname:short)').split(NL))
    const added = await orca.addProject(repoDir)
    need(added.ok, `저장소를 Orca 에 등록하지 못했습니다: ${added.ok ? '' : added.error}`)
    const snapshot = await orca.refresh()
    need(snapshot.reachable, 'Orca 에 연결되지 않았습니다')
    state.repoId = snapshot.projects.find((project) => norm(project.path) === norm(repoDir))?.repoIds?.[0]
    need(typeof state.repoId === 'string', '임시 저장소의 Orca 저장소 id 를 찾지 못했습니다')
    beforeWorktrees = worktreeIds()
    for (const row of terminalRows()) beforeTerminals.add(row.handle)
    const created = await projectService.create({ name: `gpd-scn-${Date.now().toString(36)}`, repos: [repoDir] })
    need(created.ok, `프로젝트를 만들지 못했습니다: ${created.error}`)
    state.projectId = created.projectId
    state.project = projects.get(created.projectId)
    await orca.refresh()
    const registered = orca.get().worktrees.some((row) => row.repoId === state.project.folderRepoId)
    need(
      registered && state.project.botSessionId !== null,
      `프로젝트 폴더가 작업공간으로 등록되지 않았거나 봇 세션 id 가 없습니다: registered=${registered} folderRepoId=${state.project.folderRepoId} bot=${state.project.botSessionId} botError=${created.botError}`,
    )
    state.botLaunch = launches.find((launch) => launch.role === 'bot')
    need(state.botLaunch !== undefined, '봇 시작 인자가 기록되지 않았습니다')
    return `data=${root} model=${MODEL}/${THINKING} project=${state.projectId}`
  })

  // ── 1 봇
  await phase(1, '봇', async () => {
    requirePhases(0)
    const project = state.project
    const file = projectStateFile(project.id)
    const args = parseArgs(state.botLaunch.command)
    const found = await modelPhase({
      label: '봇',
      attempts: 2,
      sessionId: project.botSessionId,
      scope: { file, read: () => readProjectSnapshot(project.id), append: (record) => appendProjectRecord(project.id, record) },
      argsFirst: args,
      argsResume: withoutFirstPrompt(args),
      dir: rootDir(project.folder),
      text:
        '새 기능: 로그인 화면 추가. (시나리오 실행 중이라 명령은 앱이 나중에 처리한다. 명령을 기록한 뒤 결과를 기다리지 말고 한 줄로 알리고 끝낸다.)',
      followText: '질문에 사용자의 답이 기록됐다. show --project 로 확인하고 요청을 이어서 처리해라. 명령을 기록한 뒤 결과를 기다리지 말고 끝낸다.',
      timeoutMs: 300_000,
      followMs: 300_000,
      judge: (snapshot, since) =>
        snapshot.commands.find(
          (command) =>
            command.seq > since &&
            command.action === 'create-group' &&
            command.fromSessionId === project.botSessionId &&
            typeof command.value === 'string' &&
            command.value.trim() !== '' &&
            PRESETS.includes(command.args?.preset) &&
            typeof command.args?.folder === 'string' &&
            /^[A-Za-z0-9_-]+$/u.test(command.args.folder) &&
            // 설계: feature·loop 만 첫 프롬프트가 있어야 한다(manual 은 비어도 된다).
            (command.args.preset === 'manual' || (typeof command.args?.prompt === 'string' && command.args.prompt.trim() !== '')),
        ) ?? null,
    })
    state.createGroup = found
    return `group="${found.value}" preset=${found.args.preset}`
  })

  // ── 2 실행기: 그룹
  await phase(2, '실행기:그룹', async () => {
    requirePhases(1)
    const project = projects.get(state.projectId)
    await orca.refresh()
    const pending = (await readProjectSnapshot(project.id)).commands.find((command) => command.id === state.createGroup.id)
    need(pending?.status === 'pending', 'create-group 명령이 대기 상태가 아닙니다')
    await runCommands(
      [pending],
      { worktreeName: () => null, terminalForSession: () => null },
      {
        removeWorktree: async (id) => ({ ok: false, error: `프로젝트 범위에서는 create-group 만 쓸 수 있습니다: ${id}` }),
        closeTerminal: async (id) => ({ ok: false, error: `프로젝트 범위에서는 create-group 만 쓸 수 있습니다: ${id}` }),
        renameWorktree: async () => undefined,
        renameSession: async () => undefined,
        append: async (record) => {
          await appendProjectRecord(project.id, record)
        },
        create: createCommands,
      },
    )
    const done = (await readProjectSnapshot(project.id)).commands.find((command) => command.id === pending.id)
    need(done?.status === 'done', `create-group 이 done 이 아닙니다: status=${done?.status} result=${done?.result}`)
    const match = /^group=(\S+) hub=(\S+) name=([\s\S]*)$/u.exec(done.result ?? '')
    need(match !== null, `create-group 결과 모양이 다릅니다: ${done.result}`)
    const group = groups.get(match[1])
    need(group !== null && group.projectId === project.id, '그룹 레코드에 projectId 가 없습니다')
    need(inside(project.folder, group.hubCwd) && existsSync(group.hubCwd), `그룹 폴더가 프로젝트 폴더 아래에 없습니다: ${group.hubCwd}`)
    need(group.hubSessionId === match[2] && match[2] !== '', '그룹 레코드의 허브 세션 id 가 결과와 다릅니다')
    state.groupId = group.id
    state.hubSessionId = group.hubSessionId
    state.hubLaunch = launches.find((launch) => launch.role === 'hub' && launch.sessionId === group.hubSessionId)
    need(state.hubLaunch !== undefined, '허브 시작 인자가 기록되지 않았습니다')
    return `group=${group.id} hub=${group.hubSessionId}`
  })

  // ── 3 허브
  await phase(3, '허브', async () => {
    requirePhases(2)
    const group = groups.get(state.groupId)
    const file = groupStateFile(group.id)
    const args = parseArgs(state.hubLaunch.command)
    const repoKeys = new Set(projects.get(state.projectId).repos.map((repo) => repoPathKey(normalizeRepoPath(repo.path))))
    await orca.refresh()
    const before = worktreeIds()
    const found = await modelPhase({
      label: '허브',
      attempts: 2,
      sessionId: group.hubSessionId,
      scope: { file, read: () => readSnapshot(group.id), append: (record) => appendAnswer(group.id, record) },
      argsFirst: args,
      argsResume: withoutFirstPrompt(args),
      dir: group.hubCwd,
      text:
        '지시를 시작해라. (시나리오 실행 중이라 create-session 명령은 앱이 나중에 처리한다. 구현자 세션 하나만 기록하고 결과를 기다리지 말고 끝낸다.)',
      followText:
        '질문에 사용자의 답이 기록됐다. show 로 확인하고 이어서 진행해라. 구현자 세션 create-session 명령 하나만 기록하고 결과를 기다리지 말고 끝낸다.',
      timeoutMs: 600_000,
      followMs: 600_000,
      judge: (snapshot, since) =>
        snapshot.commands.find(
          (command) =>
            command.seq > since &&
            command.action === 'create-session' &&
            command.fromSessionId === state.hubSessionId &&
            ROLES.includes(command.args?.role) &&
            repoKeys.has(repoPathKey(normalizeRepoPath(String(command.args?.repo ?? '')))) &&
            typeof command.value === 'string' &&
            command.value.trim() !== '' &&
            typeof command.args?.prompt === 'string' &&
            command.args.prompt.trim() !== '',
        ) ?? null,
    })
    const created = [...worktreeIds()].filter((id) => !before.has(id))
    need(created.length === 0, `허브가 워크트리를 직접 만들었습니다: ${created.join(', ')}`)
    state.createSession = found
    return `session="${found.value}" role=${found.args.role}`
  })

  // ── 4 실행기: 세션
  await phase(4, '실행기:세션', async () => {
    requirePhases(3)
    const group = groups.get(state.groupId)
    await orca.refresh()
    const before = worktreeIds()
    const pending = (await readSnapshot(group.id)).commands.find((command) => command.id === state.createSession.id)
    need(pending?.status === 'pending', 'create-session 명령이 대기 상태가 아닙니다')
    await runCommands(
      [pending],
      {
        worktreeName: ownedWorktreeName(group.worktreeIds, orca.get().worktrees),
        terminalForSession: () => null,
      },
      {
        removeWorktree: hubWorktreeRemover(orca, groups),
        closeTerminal: (terminalId) => orca.closeTerminal(terminalId),
        renameWorktree: (id, name) => groups.setAlias('worktree', id, name),
        renameSession: (id, name) => groups.setAlias('session', id, name),
        append: async (record) => {
          await appendAnswer(group.id, record)
        },
        create: createCommands,
      },
    )
    const done = (await readSnapshot(group.id)).commands.find((command) => command.id === pending.id)
    need(done?.status === 'done', `create-session 이 done 이 아닙니다: status=${done?.status} result=${done?.result}`)
    const match = /^session=(\S+) name=([\s\S]*) worktree=(\S+)$/u.exec(done.result ?? '')
    need(match !== null, `create-session 결과 모양이 다릅니다: ${done.result}`)
    const [, sessionId, displayName, worktreeId] = match
    const created = [...worktreeIds()].filter((id) => !before.has(id))
    need(created.length === 1 && created[0] === worktreeId, `워크트리 차집합이 결과의 하나가 아닙니다: [${created.join(', ')}] vs ${worktreeId}`)
    const next = groups.get(group.id)
    need(typeof next.sessionRoles[sessionId] === 'string', '그룹 레코드에 sessionRoles 가 없습니다')
    need((next.sessionNames[sessionId] ?? '') !== '', '그룹 레코드에 sessionNames 가 없습니다')
    need((next.sessionTerminals[sessionId] ?? '') !== '', '그룹 레코드에 sessionTerminals 가 없습니다')
    need(next.worktreeIds.includes(worktreeId) && (next.worktreePaths[worktreeId] ?? '') !== '', '그룹 레코드에 워크트리 연결이 없습니다')
    const worktreePath = next.worktreePaths[worktreeId]
    const launched = Date.now()
    const found = await waitSessionFile(sessionId, 180_000)
    need(found !== null, '세션 파일이 제한 안에 생기지 않았습니다')
    state.fileDelaySec = Math.round((Date.now() - launched) / 1000)
    need(norm(found.header.cwd) === norm(worktreePath), `세션 파일 cwd 가 워크트리 경로가 아닙니다: ${found.header.cwd}`)
    const row = worktreeRows().find((entry) => entry.id === worktreeId)
    state.session = { id: sessionId, displayName, worktreeId, worktreePath, terminalId: next.sessionTerminals[sessionId], branch: String(row?.branch ?? '').replace(/^refs\/heads\//u, '') }
    // 대조군: 앱이 기록하지 않은 세션(결정 22). 상위 폴더·그룹 워크트리 폴더 안에서 사용자가 직접 띄운 세션을 흉내 낸다.
    state.controls = [writeControlSession('ctrl-parent', dirname(worktreePath)), writeControlSession('ctrl-inside', worktreePath)]
    return `session=${sessionId} name=${displayName} worktree=${worktreeId} fileDelay>=${state.fileDelaySec}s`
  })

  // ── 5 세션 응답
  await phase(5, '세션 응답', async () => {
    requirePhases(4)
    const { id: sessionId, terminalId } = state.session
    const file = groupStateFile(state.groupId)
    // 첫 지시를 하는 동안 입력이 섞이지 않게 세션 파일이 20초 동안 바뀌지 않기를 기다린다(최대 180초).
    const sessionFile = sessionFileOf(sessionId)
    const idleUntil = Date.now() + 180_000
    while (sessionFile !== null && Date.now() < idleUntil && Date.now() - statSync(sessionFile).mtimeMs < 20_000) await sleep(2000)
    let room = await bots.room(state.projectId)
    need(room.ok, `방을 읽지 못했습니다: ${room.ok ? '' : room.error}`)
    const participant = room.room.participants.find((entry) => entry.kind === 'session' && entry.id === sessionId)
    need(participant !== undefined, '방 참가자에 세션이 없습니다')
    state.session.roomName = participant.name
    const text = `@${participant.name} 지금 상태를 한 줄로 사용자에게 답하세요`
    state.sentText = text
    const trail = []
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      need(remaining() > 30_000, '전체 시간 제한(60분)에 도달했습니다')
      const since = maxSeqOf(file)
      const projectSince = maxSeqOf(projectStateFile(state.projectId))
      const sent = await bots.send({ projectId: state.projectId, text })
      trail.push(`시도${attempt}: send=${sent.ok ? 'ok' : sent.error}`)
      log(`세션 응답 ${trail[trail.length - 1]}`)
      if (!sent.ok) continue
      const until = Date.now() + 300_000
      while (Date.now() < until && remaining() > 0) {
        const say = (await readSnapshot(state.groupId)).messages.find(
          (message) => message.seq > since && message.fromSessionId === sessionId && message.toSessionId === '사용자' && String(message.body ?? '').trim() !== '',
        )
        if (say !== undefined) {
          const user = (await readProjectSnapshot(state.projectId)).messages.find(
            (message) =>
              message.seq > projectSince && message.fromSessionId === '사용자' && message.toSessionId === sessionId && message.body === text.slice(text.indexOf(' ') + 1),
          )
          need(user?.status === 'delivered', `보낸 사용자 메시지가 delivered 가 아닙니다: ${user?.status}`)
          state.say = say
          return `terminal=${terminalId} say="${oneLine(say.body).slice(0, 60)}"`
        }
        await sleep(3000)
      }
    }
    throw new Error(`제한 안에 세션의 say(→사용자)가 없습니다. ${trail.join(' | ')}`)
  })

  // ── 6 방
  await phase(6, '방', async () => {
    requirePhases(4, 5)
    await pi.sessions(state.groupId, rootsOf(groups.get(state.groupId)), state.hubSessionId, [projects.get(state.projectId).botSessionId], { hubByIdOnly: true })
    const result = await bots.room(state.projectId)
    need(result.ok, `방을 읽지 못했습니다: ${result.ok ? '' : result.error}`)
    const { entries, participants } = result.room
    const group = groups.get(state.groupId)
    const hub = hubName(group.name)
    const roomName = state.session.roomName
    need(roomName === sessionName(group.name, group.sessionNames[state.session.id]), `방 참가자 이름이 규칙과 다릅니다: ${roomName}`)
    const messages = entries.filter((entry) => entry.kind === 'message')
    const find = (from, to, via) => messages.findIndex((entry) => entry.from === from && entry.to === to && entry.via === via && String(entry.body ?? '').trim() !== '')
    const rows = {
      c: find('Bot', hub, 'create-group'),
      d: find(hub, roomName, 'create-session'),
      a: find('사용자', roomName, undefined),
      b: find(roomName, '사용자', undefined),
    }
    for (const [key, index] of Object.entries(rows)) need(index >= 0, `방에 (${key}) 줄이 없습니다: ${JSON.stringify(rows)}`)
    need(rows.c < rows.d && rows.d < rows.a && rows.a < rows.b, `방 줄 순서가 어긋났습니다: ${JSON.stringify(rows)}`)
    const names = new Set(participants.map((entry) => entry.name))
    for (const entry of messages) need(names.has(entry.from) && names.has(entry.to), `참가자가 아닌 이름이 줄에 있습니다: ${entry.from} : @${entry.to}`)
    for (let i = 1; i < entries.length; i += 1) need(entries[i - 1].at <= entries[i].at, 'at 이 오름차순이 아닙니다')
    need(!participants.some((entry) => entry.id.startsWith('ctrl-')), '대조군 세션이 방 참가자에 있습니다')
    return `rows=${JSON.stringify(rows)} entries=${entries.length}`
  })

  // ── 7 제한
  await phase(7, '제한', async () => {
    requirePhases(0, 2)
    const RESTRICTED = ['read', 'edit', 'write']
    const BUILTIN = ['bash', 'grep', 'find', 'ls']
    const sequence = ['--exclude-tools', 'read,edit,write', '--no-extensions', '--no-mcp']
    for (const launch of [state.botLaunch, state.hubLaunch]) {
      const args = parseArgs(launch.command)
      const start = args.indexOf(sequence[0])
      need(start >= 0 && sequence.every((arg, offset) => args[start + offset] === arg), `${launch.role} 시작 인자에 제한 인자가 없습니다: ${args.join(' ')}`)
    }
    const summary = []
    for (const [label, sessionId] of [['bot', projects.get(state.projectId).botSessionId], ['hub', state.hubSessionId]]) {
      const file = sessionFileOf(sessionId)
      need(file !== null, `${label} 세션 파일이 없습니다`)
      const records = readJsonl(file).filter((record) => record.type === 'message')
      const listed = new Set()
      const via = new Set()
      for (const record of records) {
        if (record.message?.role !== 'system') continue
        for (const tool of record.message.toolsAdded ?? []) {
          if (typeof tool?.name !== 'string') continue
          listed.add(tool.name)
          via.add('toolsAdded')
        }
        for (const line of String(record.message.sections?.tools ?? '').split(NL)) {
          const name = /^- ([^:\s]+):/u.exec(line)?.[1]
          if (name === undefined) continue
          listed.add(name)
          via.add('sections.tools')
        }
      }
      need(listed.size > 0, `${label} 세션 파일에서 도구 목록을 읽지 못했습니다`)
      const restricted = [...listed].filter((name) => RESTRICTED.includes(name))
      need(restricted.length === 0, `${label} 도구 목록에 제한 도구가 있습니다: ${restricted.join(', ')}`)
      const foreign = [...listed].filter((name) => !BUILTIN.includes(name))
      need(foreign.length === 0, `${label} 도구 목록에 확장·MCP 도구가 있습니다: ${foreign.join(', ')}`)
      const calls = records.flatMap((record) => (Array.isArray(record.message?.content) ? record.message.content : [])).filter((block) => block?.type === 'toolCall')
      const bad = calls.filter((block) => RESTRICTED.includes(block.name))
      need(bad.length === 0, `${label} 가 제한 도구를 호출했습니다: ${bad.map((block) => block.name).join(', ')}`)
      summary.push(`${label}:tools=[${[...listed].join(',')}] via=${[...via].join('+')} calls=${calls.length}`)
    }
    return summary.join(' ')
  })
} finally {
  // ── 8 삭제(앞 단계가 실패해도 실행한다)
  await phase(8, '삭제', async () => {
    need(state.projectId !== undefined, '프로젝트가 없어 삭제할 것이 없습니다')
    const project = projects.get(state.projectId)
    need(project !== null, '프로젝트 레코드가 이미 없습니다')
    await orca.refresh()
    // 삭제 목록은 앱의 세션 스캔(`pi.files()`)에서 오므로 직전에 스캔을 한 번 돌린다.
    await pi.sessions(project.id, [rootDir(project.folder)], project.botSessionId, [], {})
    const groupRecords = groups.list().filter((group) => group.projectId === project.id)
    for (const group of groupRecords) await pi.sessions(group.id, rootsOf(group), group.hubSessionId, [project.botSessionId ?? ''], { hubByIdOnly: true })
    const recordedSessions = [project.botSessionId, ...groupRecords.flatMap((group) => [group.hubSessionId, ...Object.keys(group.sessionRoles)])].filter((id) => typeof id === 'string')
    const sessionFiles = recordedSessions.map(sessionFileOf).filter((file) => file !== null)
    const terminals = [project.botTerminalId, ...groupRecords.flatMap((group) => [group.hubTerminalId, ...Object.values(group.sessionTerminals)])].filter((id) => typeof id === 'string' && id !== '')
    const deps = projectDeleteDeps({
      projects,
      groups,
      orca,
      files: () => pi.files(),
      harness: { readSnapshot, append: (groupId, record) => appendAnswer(groupId, record).then(() => undefined) },
    })
    const preview = await previewProjectDelete(deps, project.id)
    need(preview.ok, `삭제 미리보기를 만들지 못했습니다: ${preview.ok ? '' : preview.error}`)
    const result = await deleteProject(deps, { projectId: project.id, confirmName: project.name, confirmedPreview: preview.preview })
    need(result.ok, `삭제가 실패했습니다: ${result.ok ? '' : result.error}${result.ok ? '' : result.changed === true ? ' (목록이 바뀜)' : ''}`)
    need(result.kept.length === 0, `남긴 항목이 있습니다: ${result.kept.join(', ')}`)

    const leftovers = []
    const wt = worktreeIds()
    for (const id of [state.session?.worktreeId].filter(Boolean)) if (wt.has(id)) leftovers.push(`워크트리 ${id}`)
    const branches = git('-C', repoDir, 'branch', '--format=%(refname:short)').split(NL)
    if (state.session?.branch && branches.includes(state.session.branch)) leftovers.push(`브랜치 ${state.session.branch}`)
    if (JSON.stringify(branches) !== JSON.stringify(beforeBranches)) leftovers.push(`본 체크아웃 브랜치가 바뀜 ${branches.join(',')} (원래 ${beforeBranches.join(',')})`)
    for (const file of sessionFiles) if (existsSync(file)) leftovers.push(`세션 파일 ${file}`)
    for (const group of groupRecords) {
      if (existsSync(group.hubCwd)) leftovers.push(`그룹 폴더 ${group.hubCwd}`)
      if (groups.get(group.id) !== null) leftovers.push(`그룹 레코드 ${group.id}`)
    }
    if (existsSync(project.folder)) leftovers.push(`프로젝트 폴더 ${project.folder}`)
    if (projects.get(project.id) !== null) leftovers.push(`프로젝트 레코드 ${project.id}`)
    await sleep(1500)
    const live = terminalRows().filter((row) => terminals.includes(row.handle) || (row.worktreePath && (inside(root, row.worktreePath) || norm(row.worktreePath) === norm(state.session?.worktreePath ?? '-'))))
    for (const row of live) leftovers.push(`터미널 ${row.handle}`)
    for (const file of state.controls ?? []) if (!existsSync(file)) leftovers.push(`대조군 세션 파일이 지워졌습니다 ${file}`)
    need(leftovers.length === 0, `삭제 뒤 잔여 항목: ${leftovers.join('; ')}`)
    const shown = preview.preview
    const count = (value) => (Array.isArray(value) ? value.length : value)
    return `미리보기 그룹=${count(shown.groups)} 워크트리=${count(shown.worktrees)} 미커밋=${count(shown.dirty)} 미병합=${count(shown.unmerged)} 실행중후보=${count(shown.runningSessions)} / 지운 세션 파일=${sessionFiles.length} 터미널=${terminals.length} 대조군=${(state.controls ?? []).length} 남음`
  })

  // ── 뒤처리: 어느 단계가 실패했든 Orca·임시 폴더에 시나리오 흔적을 남기지 않는다.
  try {
    await orca.refresh()
    // repoId 를 못 구했으면(typeof 가 문자열이 아니면) 어느 워크트리가 이 실행의 것인지 알 수 없으므로 지우지 않는다. 지울 때도 경로가 이 실행의 폴더 안인지 함께 본다.
    const strays =
      typeof state.repoId === 'string'
        ? worktreeRows().filter(
            (row) =>
              !beforeWorktrees.has(String(row.id)) &&
              row.isMainWorktree !== true &&
              row.repoId === state.repoId &&
              (inside(root, String(row.path ?? '')) || basename(dirname(String(row.path ?? ''))) === REPO_NAME),
          )
        : []
    for (const row of strays) {
      await orca.removeWorktree(String(row.id), { force: true })
      const branch = String(row.branch ?? '').replace(/^refs\/heads\//u, '')
      if (branch !== '') {
        try {
          git('-C', repoDir, 'branch', '-D', branch)
        } catch {
          // 이미 없다.
        }
      }
      log(`뒤처리: 남은 워크트리 ${row.id} 를 지웠습니다`)
    }
    for (const row of terminalRows()) {
      // 시나리오가 만든 터미널만 닫는다: 임시 폴더 안이거나 임시 저장소의 워크트리 터미널(터미널 행의 worktreeId 는 `<저장소 id>::<경로>` 이다).
      const mine = String(row.worktreeId ?? '').startsWith(`${state.repoId}::`) || (row.worktreePath && inside(root, row.worktreePath))
      if (!beforeTerminals.has(row.handle) && mine) {
        await orca.closeTerminal(row.handle)
        log(`뒤처리: 남은 터미널 ${row.handle} 를 닫았습니다`)
      }
    }
    if (typeof state.repoId === 'string') await orca.hideRepo(state.repoId)
    for (const repo of orca.get().projects) {
      if (inside(root, repo.path) && repo.repoIds?.[0] !== undefined) await orca.hideRepo(repo.repoIds[0])
    }
  } catch (error) {
    log(`뒤처리 경고: ${oneLine(error instanceof Error ? error.message : String(error))}`)
  }
  // Orca 가 워크트리 상위(작업공간/<저장소 이름>)를 만들었고 비어 있으면 걷는다. 다른 것이 들어 있으면 건드리지 않는다.
  const parent = state.session?.worktreePath === undefined ? null : dirname(state.session.worktreePath)
  if (parent !== null && basename(parent) === REPO_NAME && existsSync(parent) && readdirSync(parent).length === 0) {
    rmSync(parent, { recursive: true, force: true })
    log(`뒤처리: 빈 워크트리 상위 폴더 ${parent} 를 지웠습니다`)
  }
  orca.stop()
  pi.stop()
}

const ok = [0, 1, 2, 3, 4, 5, 6, 7, 8].every((number) => results[number] === 'ok')
for (const number of [0, 1, 2, 3, 4, 5, 6, 7, 8]) if (results[number] !== 'ok') log(`phase${number} 실패 사유: ${notes[number] ?? '실행하지 않음'}`)
log(`elapsed=${Math.round((Date.now() - startedAt) / 1000)}s model=${MODEL}/${THINKING}`)
if (ok) {
  rmSync(root, { recursive: true, force: true })
  log('PASS')
} else {
  log(`FAIL (임시 폴더를 남겼습니다: ${root})`)
}
process.exit(ok ? 0 : 1)
