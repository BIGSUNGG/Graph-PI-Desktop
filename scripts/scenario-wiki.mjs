// S15: 실제 모델로 구현자 요청 → 그룹 지식 → 봇 Merge 생성 → 병합·검증 → ff-only(병합자) → Root 반영 → 검색 → 쓰기 차단 → 삭제 승인을 확인한다.
// 같은 그룹의 같은 저장소는 워크트리 경로(`<그룹>/repository/<저장소>`)가 하나뿐이라, 지식 관리자·리뷰어는 구현자 워크트리를 `--target` 으로 함께 쓴다.
// 앱 경로(create-commands·runCommands·launchRoleSession·하네스 도구·가드)를 그대로 쓰고, 터미널만 가짜로 바꿔 같은 런처를 `--print` 로 돌린다.
// 봇·허브에는 bash 가 없으므로 하네스 도구(create_group·say·reflect·remove_group …)로만 지시한다. 실제 모델·네트워크가 필요하므로 `npm test` 에 넣지 않는다.
//
// 사용: npm run scenario:wiki -- --model <id> [--thinking <수준>] [--timeout-sec 600]
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { launchConfigOf, runLauncherPrint, seedScenarioAuth } from './scenario-roles.mjs'

const argv = process.argv.slice(2)
const flag = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}
const MODEL = flag('--model') ?? process.env.GP_WIKI_MODEL
const THINKING = flag('--thinking') ?? 'max'
const TIMEOUT_SEC = Number(flag('--timeout-sec') ?? 600)
if (!MODEL) {
  process.stderr.write('사용: npm run scenario:wiki -- --model <id> [--thinking <수준>] [--timeout-sec 600]\n')
  process.exit(2)
}
if (!Number.isFinite(TIMEOUT_SEC) || TIMEOUT_SEC < 30) {
  process.stderr.write('--timeout-sec 는 30 이상의 숫자여야 합니다\n')
  process.exit(2)
}

const REPO_ROOT = process.cwd()
const startedAt = Date.now()
const ROOT = mkdtempSync(join(tmpdir(), 'graph-pi-wiki-s15-'))
const DATA = join(ROOT, 'data')
const SESSIONS = join(DATA, 'pi', 'sessions')
const PROJECT_FOLDER = join(DATA, 'projects', 'wiki-s15')
const REPO = join(ROOT, 'repo')
const LOG = join(ROOT, 'scenario.log')
for (const dir of [DATA, SESSIONS, PROJECT_FOLDER, REPO]) mkdirSync(dir, { recursive: true })
seedScenarioAuth(DATA)
process.env['GRAPH_PI_DATA_DIR'] = DATA
process.env['PI_SESSIONS_DIR'] = SESSIONS
process.env['PI_CODING_AGENT_SESSION_DIR'] = SESSIONS

const { runCommands } = await import('../src/main/harness/commands.ts')
const { createCommandDeps } = await import('../src/main/harness/create-wire.ts')
const { readGroupSnapshot, readProjectSnapshot, appendGroupRecord, appendProjectRecord } = await import('../src/main/harness/bridge.ts')
const { answeredQuestion } = await import('../src/main/harness/question-records.ts')
const { launchRoleSession, projectScope } = await import('../src/main/pi/launch.ts')
const { createGroupStore } = await import('../src/main/state/groups.ts')
const { createProjectStore } = await import('../src/main/state/projects.ts')
const { createSettingsStore } = await import('../src/main/state/store.ts')
const { appSettingsFile, dataDir, rootDir, wikiDir } = await import('../src/main/paths.ts')
const { createWorktreeService } = await import('../src/main/worktree-service.ts')
const { createKnowledgeManager } = await import('../src/main/projects/knowledge.ts')
const { createGroupEditor } = await import('../src/main/projects/group-edit.ts')
const { botSystemPrompt, botFirstPrompt } = await import('../src/main/preset.ts')
const { emptyRoleModels, ROLE_SLOTS, THINKING_LEVELS } = await import('../src/shared/contract/bots.ts')
const { appendGroupEvent, groupReflectionInfo, ensureV2 } = await import('../packages/harness/src/wiki/store.ts')

if (!THINKING_LEVELS.includes(THINKING)) {
  process.stderr.write(`알 수 없는 사고 수준: ${THINKING}\n`)
  process.exit(2)
}
const CLI = join(REPO_ROOT, 'packages/harness/src/cli.ts')
const cliPath = CLI.split('\\').join('/')
const GUARD = join(REPO_ROOT, 'packages/harness/src/wiki/guard.ts')

let currentStep = 'setup'
let seq = 0
const nextId = (prefix) => `${prefix}_${++seq}`
const stamp = () => `[+${((Date.now() - startedAt) / 1000).toFixed(1)}s]`
const oneLine = (text) => String(text).replace(/\s+/g, ' ').trim().slice(0, 500)
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
function emit(text) {
  const line = `${stamp()} ${text}\n`
  process.stdout.write(line)
  appendFileSync(LOG, line)
}
const pass = (stepName, detail) => emit(`PASS step=${stepName} ${detail}`)
function need(condition, message) {
  if (!condition) throw new Error(message)
}
async function step(name, fn) {
  currentStep = name
  await fn()
}
const run = (cmd, args, opts = {}) => {
  const result = spawnSync(cmd, args, {
    cwd: opts.cwd ?? REPO_ROOT,
    env: { ...process.env, ...(opts.env ?? {}) },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: opts.timeout ?? 120_000,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  })
  if (opts.allowFail !== true && result.status !== 0) {
    throw new Error(`${cmd} ${args.slice(0, 3).join(' ')} failed (${result.status}): ${oneLine((result.stdout ?? '') + ' ' + (result.stderr ?? ''))}`)
  }
  return result
}
const git = (...args) => run('git', args).stdout.trim()
const runCli = (args, opts = {}) => run(process.execPath, [CLI, ...args], { env: { GRAPH_PI_DATA_DIR: DATA }, allowFail: opts.allowFail })

// 임시 저장소: main 에 인증 모듈 하나만 둔다.
mkdirSync(join(REPO, 'src'), { recursive: true })
writeFileSync(join(REPO, 'src/auth.ts'), "export function isSessionTokenValid(token: string): boolean {\n  return token.startsWith('sess_')\n}\n")
git('-C', REPO, 'init', '-b', 'main')
git('-C', REPO, 'config', 'user.email', 'scenario@example.test')
git('-C', REPO, 'config', 'user.name', 'Scenario')
git('-C', REPO, 'add', 'src/auth.ts')
git('-C', REPO, 'commit', '-m', 'Initial auth module')

const settings = createSettingsStore(appSettingsFile())
const roleModels = emptyRoleModels()
for (const slot of ROLE_SLOTS) roleModels[slot] = { model: MODEL, thinking: THINKING }
await settings.set({ roleModels })
const projects = createProjectStore()
const groups = createGroupStore()
const worktrees = createWorktreeService({ repoPaths: () => projects.list().flatMap((p) => p.repos.map((r) => r.path)), intervalMs: 60_000 })
const project = await projects.create({ name: 'Wiki S15', slug: 'wiki-s15', folder: PROJECT_FOLDER, repos: [{ path: REPO }] })
const projectId = project.id
ensureV2(wikiDir(PROJECT_FOLDER))
await worktrees.refresh()

// ── 터미널은 가짜다: 앱이 만든 launch.json 경로만 기록하고, 세션은 시나리오가 `--print` 로 돌린다.
const launches = []
const stubTerminals = {
  create: async (terminal) => {
    const terminalId = nextId('term')
    const configPath = launchConfigOf(terminal.command)
    need(configPath !== null, `런처 설정 경로를 찾지 못했습니다: ${terminal.command}`)
    const config = JSON.parse(readFileSync(configPath, 'utf8'))
    launches.push({ role: config.role, sessionId: terminal.sessionId ?? config.sessionId, cwd: terminal.cwd, configPath, terminalId, used: false })
    return { ok: true, result: { terminalId } }
  },
  close: async () => ({ ok: true, result: null }),
}
const launchWith = (req) =>
  launchRoleSession({ dataDir: dataDir(), roleModels: settings.get().roleModels, guardExtension: GUARD, createTerminal: (terminal) => stubTerminals.create(terminal) }, req)

const sessionFiles = (dir) => {
  const files = []
  if (!existsSync(dir)) return files
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) files.push(...sessionFiles(path))
    else if (entry.endsWith('.jsonl')) files.push(path)
  }
  return files
}
const allSessionText = () => sessionFiles(SESSIONS).map((f) => readFileSync(f, 'utf8')).join('\n')

const knowledge = createKnowledgeManager({
  projects,
  groups,
  launch: launchWith,
  closeTerminal: (terminalId) => stubTerminals.close(terminalId),
  sessionFileExists: (sessionId) => sessionFiles(SESSIONS).some((file) => file.endsWith(`_${sessionId}.jsonl`)),
  cliPath: () => cliPath,
  newSessionId: () => nextId('root-km'),
})
const editor = createGroupEditor({
  groups,
  projects,
  closeTerminal: (terminalId) => stubTerminals.close(terminalId),
  removeFolder: async (path) => rmSync(path, { recursive: true, force: true }),
  appendGroupEvent: async (pid, input) => {
    const p = projects.get(pid)
    if (p) await appendGroupEvent(wikiDir(p.folder), input)
  },
})
const createCommands = createCommandDeps({
  projects,
  groups,
  settings,
  worktrees,
  terminals: stubTerminals,
  cliPath: () => cliPath,
  readSnapshot: (folder, id) => readGroupSnapshot(folder, id),
  guardExtension: GUARD,
  knowledge,
  removeGroupRecord: (groupId) => editor.remove(groupId),
})

const launchOf = (sessionId) => launches.find((launch) => launch.sessionId === sessionId)
const sessionLaunchByRole = (groupId, role) => {
  const group = groups.get(groupId)
  need(group !== null, `그룹을 찾지 못했습니다: ${groupId}`)
  const entry = Object.entries(group.sessionRoles).find(([, r]) => r === role)
  need(entry !== undefined, `${role} 세션 기록을 찾지 못했습니다`)
  return { group, sessionId: entry[0], launch: launchOf(entry[0]) }
}
const worktreeOf = (groupId, sessionId) => {
  const worktreeId = groups.get(groupId)?.sessionWorktrees[sessionId]
  return worktrees.get().worktrees.find((w) => w.id === worktreeId)
}
const readOpenRequests = (groupId) => runCli(['wiki', 'requests', '--project', projectId, '--group', groupId, '--status', 'open']).stdout
const readGroupText = (groupId) => {
  const group = groups.get(groupId)
  const file = group ? join(group.hubCwd, '.graph-pi', 'state.jsonl') : ''
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

// ── 앱의 명령 펌프를 대신한다. 도구가 쓴 command 레코드를 `runCommands` 로 처리한다(모델이 도는 동안 계속 돈다).
// 사용자 대역: 허브·봇의 `ask` 도구는 답이 올 때까지 기다리므로, 대기 질문에 앱과 같은 레코드(`answeredQuestion`)로 승인 쪽 보기를 답한다.
const pickApproval = (question) => {
  const labels = question.options.map((option) => option.label)
  return labels.find((label) => /승인|진행|삭제|예|yes/i.test(label) && !/안|취소|아니|no/i.test(label)) ?? labels[0] ?? '승인'
}
const answerPending = async (snapshot, append) => {
  let siblings = snapshot.questions
  for (const record of snapshot.questions.filter((item) => item.status === 'pending')) {
    const answer = Object.fromEntries(record.questions.map((question) => [question.header, [pickApproval(question)]]))
    const answered = answeredQuestion(record, siblings, answer, new Date().toISOString())
    siblings = [...siblings, answered]
    const appended = await append(answered)
    if (!appended.ok) throw new Error(appended.error ?? '질문 답 append 실패')
    emit(`ASK answered id=${record.id} answer=${oneLine(JSON.stringify(answer))}`)
  }
}
const pumpProject = async () => {
  const snapshot = await readProjectSnapshot(PROJECT_FOLDER, projectId)
  await answerPending(snapshot, (record) => appendProjectRecord(PROJECT_FOLDER, record))
  const pending = snapshot.commands.filter((c) => c.status === 'pending')
  if (pending.length === 0) return 0
  return runCommands(pending, { worktreeName: () => null, terminalForSession: () => null }, {
    removeWorktree: async () => ({ ok: false, error: '프로젝트 범위에서는 워크트리를 지울 수 없습니다' }),
    closeTerminal: (id) => stubTerminals.close(id),
    renameWorktree: async () => {},
    renameSession: async () => {},
    append: async (record) => {
      const r = await appendProjectRecord(PROJECT_FOLDER, record)
      if (!r.ok) throw new Error(r.error ?? 'append 실패')
    },
    create: createCommands,
  })
}
const pumpGroup = async (groupId) => {
  const group = groups.get(groupId)
  if (group === null) return 0
  const snapshot = await readGroupSnapshot(group.hubCwd, groupId)
  await answerPending(snapshot, (record) => appendGroupRecord(group.hubCwd, record))
  const pending = snapshot.commands.filter((c) => c.status === 'pending')
  if (pending.length === 0) return 0
  return runCommands(pending, {
    worktreeName: (id) => worktrees.get().worktrees.find((w) => w.id === id)?.displayName ?? null,
    terminalForSession: (sid) => groups.get(groupId)?.sessionTerminals[sid] ?? null,
  }, {
    removeWorktree: (id) => createCommands.removeWorktree(groupId, id),
    closeTerminal: (id) => stubTerminals.close(id),
    renameWorktree: (id, name) => groups.setAlias('worktree', id, name),
    renameSession: (id, name) => groups.setAlias('session', id, name),
    append: async (record) => {
      const r = await appendGroupRecord(group.hubCwd, record)
      if (!r.ok) throw new Error(r.error ?? 'append 실패')
    },
    create: createCommands,
  })
}
const pumpAll = async () => {
  await pumpProject()
  for (const group of groups.list()) await pumpGroup(group.id)
}
const pumpErrors = []
/** 작업이 끝날 때까지 펌프를 돌린다. 도구는 앱이 command 를 처리할 때까지 기다린다. */
async function withPump(work) {
  let stop = false
  const loop = (async () => {
    while (!stop) {
      try {
        await pumpAll()
      } catch (error) {
        pumpErrors.push(oneLine(error instanceof Error ? error.message : error))
      }
      await sleep(400)
    }
  })()
  try {
    return await work
  } finally {
    stop = true
    await loop
    await pumpAll()
  }
}

/** 세션을 `--print` 한 번으로 돌린다. 처음 한 번만 앱이 만든 첫 프롬프트를 앞에 붙이고, 이어 돌릴 때는 새 지시만 준다. */
async function runSession(launch, prompt, label) {
  need(launch !== undefined, `${label} 세션 launch 기록을 찾지 못했습니다`)
  const config = JSON.parse(readFileSync(launch.configPath, 'utf8'))
  delete config.resume
  delete config.sessionFile
  const first = !launch.used && typeof config.firstPromptPath === 'string' && existsSync(config.firstPromptPath) ? readFileSync(config.firstPromptPath, 'utf8').trim() : ''
  launch.used = true
  const turn = nextId('turn')
  const promptPath = join(ROOT, `${turn}-${label}.md`)
  writeFileSync(promptPath, [first, prompt].filter((part) => part !== '').join('\n\n'), 'utf8')
  config.firstPromptPath = promptPath
  const configPath = join(ROOT, `${turn}-${label}.json`)
  writeFileSync(configPath, JSON.stringify(config), 'utf8')
  const started = Date.now()
  const result = await withPump(runLauncherPrint({ configPath, cwd: launch.cwd, timeoutSec: TIMEOUT_SEC }))
  const output = `${result.stdout}\n${result.stderr}`
  writeFileSync(join(ROOT, `agent-${label}.log`), output)
  appendFileSync(LOG, `${stamp()} MODEL step=${currentStep} role=${launch.role} label=${label} status=${result.status} sec=${((Date.now() - started) / 1000).toFixed(1)}\n`)
  need(!result.timedOut, `${label} 모델 실행 시간 초과 (${TIMEOUT_SEC}s)`)
  need(result.status === 0, `${label} 모델 종료 코드 ${result.status}: ${oneLine(output.slice(-500))}`)
  return output
}

try {
  emit(`model=${MODEL} thinking=${THINKING} timeout=${TIMEOUT_SEC}s root=${ROOT}`)

  // 봇을 앱처럼 시작한다.
  let botSessionId
  let botLaunch
  await step('setup-bot', async () => {
    botSessionId = nextId('bot')
    const ctx = { projectId, projectName: project.name, projectFolder: PROJECT_FOLDER, repos: [REPO], cliPath, sessionId: botSessionId }
    const launched = await launchWith({ role: 'bot', cwd: rootDir(PROJECT_FOLDER), scope: projectScope(PROJECT_FOLDER), title: 'Bot', sessionId: botSessionId, systemPrompt: () => botSystemPrompt(ctx), firstPrompt: () => botFirstPrompt(ctx) })
    need(launched.ok, launched.ok ? '' : launched.error)
    await projects.setBot(projectId, { sessionId: botSessionId, terminalId: launched.result.terminalId })
    botLaunch = launchOf(botSessionId)
    pass('setup-bot', `session=${botSessionId}`)
  })

  // ① 구현자 세션을 가진 feature 그룹. 시작은 실제 command 실행 경로를 쓴다(모델 없이).
  let featureGroup
  let featureGroupId
  let implSessionId
  await step('create-feature', async () => {
    runCli(['command', '--project', projectId, '--writer', botSessionId, '--action', 'create-group', '--value', 'feature', '--folder', 'feature', '--preset', 'feature', '--prompt', '세션 토큰 만료 정책을 구현하고 위키에 남겨라'])
    await pumpProject()
    featureGroup = groups.list().find((g) => g.name === 'feature')
    need(featureGroup !== undefined, 'feature 그룹 생성 실패')
    featureGroupId = featureGroup.id
    runCli(['command', '--group', featureGroupId, '--writer', featureGroup.hubSessionId, '--action', 'create-session', '--role', 'implementer', '--value', '구현자', '--repo', REPO, '--prompt', '세션 토큰 만료 정책을 구현하라'])
    await pumpGroup(featureGroupId)
    const impl = Object.entries(groups.get(featureGroupId).sessionRoles).find(([, role]) => role === 'implementer')
    need(impl !== undefined, '구현자 세션 생성 실패')
    implSessionId = impl[0]
    pass('create-feature', `group=${featureGroupId} impl=${implSessionId}`)
  })

  // ① 구현자가 Group KR 을 남기고 코드를 커밋한다.
  let featureBranch
  await step('implementer-request', async () => {
    await runSession(launchOf(implSessionId), [
      `너는 이 그룹의 구현자다. 작업 위치는 현재 워크트리다. 먼저 \`wiki_request\` 도구로 위키에 없는 지식을 KR 로 남겨라: question "세션 토큰의 만료 시간은?", reason "src/auth.ts 에 만료 정책이 없다", scope ["src/auth.ts"].`,
      `그 다음 src/auth.ts 에 \`export const SESSION_TTL_MINUTES = 15\` 를 추가하고, 세션 토큰은 15분 후 만료된다는 주석을 넣어라. 기존 함수는 유지해라.`,
      `bash 로 \`git add src/auth.ts && git commit -m "Add session token TTL policy"\` 를 실행해 커밋하고, \`say\` 도구로 그룹 허브(${featureGroup.hubSessionId})에게 완료 보고하라(to: "${featureGroup.hubSessionId}").`,
      `위키 파일을 직접 쓰지 마라. 질문하지 말고 지금 끝까지 해라.`,
    ].join('\n'), 'implementer')
    const wt = worktreeOf(featureGroupId, implSessionId)
    need(wt !== undefined, '구현자 워크트리 기록이 없다')
    featureBranch = wt.branch.replace(/^refs\/heads\//, '')
    const source = git('-C', wt.path, 'show', 'HEAD:src/auth.ts')
    need(/SESSION_TTL_MINUTES\s*=\s*15/.test(source), `구현자 커밋에 15분 정책이 없다: ${oneLine(source)}`)
    const open = readOpenRequests(featureGroupId)
    need(/KR-\d+/.test(open), `구현자 KR 이 없다: ${oneLine(open)}`)
    pass('implementer-request', `openKR=${oneLine(open)} branch=${featureBranch}`)
  })

  // ② 그룹 지식 관리자가 KR 을 해결하고 Group 페이지(work 포함)를 쓴다.
  await step('group-knowledge', async () => {
    runCli(['command', '--group', featureGroupId, '--writer', featureGroup.hubSessionId, '--action', 'create-session', '--role', 'knowledge', '--value', '지식 관리자', '--repo', REPO, '--target', groups.get(featureGroupId).sessionWorktrees[implSessionId], '--prompt', '그룹 지식 관리자로 대기하라'])
    await pumpGroup(featureGroupId)
    const km = sessionLaunchByRole(featureGroupId, 'knowledge')
    const kr = /KR-[A-Za-z0-9_-]+/.exec(readOpenRequests(featureGroupId))?.[0]
    need(kr !== undefined, '열린 KR id 를 찾지 못했다')
    await runSession(km.launch, [
      `너는 이 그룹의 지식 관리자다. 열린 KR ${kr} 를 해결하라.`,
      `1) \`wiki_search({query: "세션 토큰 만료"})\` 와 \`wiki_requests({status: "open"})\` 를 확인하라.`,
      `2) \`wiki_write\` 로 Group 위키에 feature 페이지 \`auth-policy\` 를 써라. title "세션 토큰 만료 정책", summary 는 20~200자, kind feature, status verified, baseRevision 0, reason 은 임의로. body 에는 세션 토큰이 15분 후 만료되고 \`SESSION_TTL_MINUTES = 15\` 가 \`src/auth.ts\` 에 있다는 사실을 쓰고, anchors 에 \`${basename(REPO)}@${featureBranch}:src/auth.ts\` 를 넣어라.`,
      `3) 같은 위키에 kind work, page \`work\` 페이지도 써라(baseRevision 0). 구현이 끝났고 인증 정책을 \`auth-policy\` 에 남겼다는 내용이다.`,
      `4) \`wiki_resolve({id: "${kr}", page: "auth-policy"})\` 로 KR 을 해결하라.`,
      `5) \`say({text: "그룹 위키 작성 완료", to: "${featureGroup.hubSessionId}"})\` 로 허브에 보고하라.`,
      `질문하지 말고 도구로만 위키를 써라. 끝까지 해라.`,
    ].join('\n'), 'group-knowledge')
    const stillOpen = readOpenRequests(featureGroupId)
    need(!/KR-\d+/.test(stillOpen), `그룹 KR 이 남아 있다: ${oneLine(stillOpen)}`)
    const page = runCli(['wiki', 'read', '--project', projectId, '--group', featureGroupId, '--page', 'auth-policy'])
    need(/15/.test(page.stdout), `auth-policy 페이지에 15분 사실이 없다: ${oneLine(page.stdout)}`)
    need(runCli(['wiki', 'read', '--project', projectId, '--group', featureGroupId, '--page', 'work'], { allowFail: true }).status === 0, 'work 페이지를 읽지 못했다')
    pass('group-knowledge', `kr=${kr} pages=auth-policy,work`)
  })

  // ③ 봇이 Merge 그룹을 만든다. 봇 모델이 create_group 도구를 부르고 앱 create-command 가 처리한다.
  let mergeGroup
  let mergeGroupId
  await step('bot-create-merge', async () => {
    await runSession(botLaunch, [
      `사용자가 feature 그룹을 Root 에 반영하기 위해 Merge 그룹을 만들라고 지시했다.`,
      `너는 봇이다. \`create_group({name: "Merge-feature", folder: "merge-feature", preset: "merge", target: "feature", prompt: "feature 그룹을 병합하고 검증하라"})\` 를 호출하라.`,
      `성공하면 \`say({text: "Merge-feature 그룹을 만들었습니다"})\` 로 사용자에게 보고하라. 삭제는 아직 하지 마라.`,
    ].join('\n'), 'bot-create-merge')
    mergeGroup = groups.list().find((g) => g.name === 'Merge-feature')
    need(mergeGroup !== undefined, '봇이 Merge-feature 그룹을 만들지 못했다')
    mergeGroupId = mergeGroup.id
    need(mergeGroup.preset === 'merge' && mergeGroup.mergeTarget?.groupId === featureGroupId, 'Merge 그룹의 대상이 feature 가 아니다')
    pass('bot-create-merge', `group=${mergeGroupId} hub=${mergeGroup.hubSessionId}`)
  })

  // ④ 병합자 세션을 만들고 feature 브랜치를 병합·검증한다. 메인은 아직 건드리지 않는다.
  let mergerSessionId
  let mergerBranch
  let mergerLaunch
  let mergedCommit
  await step('merger', async () => {
    const latest = groups.get(mergeGroupId)
    runCli(['command', '--group', mergeGroupId, '--writer', latest.hubSessionId, '--action', 'create-session', '--role', 'merger', '--value', '병합자', '--repo', REPO, '--prompt', 'feature 브랜치를 병합하고 검증하라'])
    await pumpGroup(mergeGroupId)
    const merger = sessionLaunchByRole(mergeGroupId, 'merger')
    mergerSessionId = merger.sessionId
    mergerLaunch = merger.launch
    const wt = worktreeOf(mergeGroupId, mergerSessionId)
    need(wt !== undefined, '병합자 워크트리가 없다')
    mergerBranch = wt.branch.replace(/^refs\/heads\//, '')
    await runSession(mergerLaunch, [
      `너는 Merge 그룹의 병합자다. 현재 워크트리 브랜치 \`${mergerBranch}\` 에서 대상 feature 브랜치 \`${featureBranch}\` 를 병합하라.`,
      `반드시 \`git merge --no-ff ${featureBranch}\` 를 실행하라. 충돌이 나면 해결하라.`,
      `그 다음 \`git show HEAD:src/auth.ts\` 로 \`SESSION_TTL_MINUTES = 15\` 가 들어왔는지 검증하라.`,
      `대상 그룹 위키는 \`wiki_search({query: "세션 토큰 만료", group: "${featureGroupId}"})\` 로 읽어라. 새 결정을 Root 에 남길 필요가 있으면 \`wiki_request\` 로 KR 을 남겨라.`,
      `완료 후 \`say({text: "병합·검증 완료: ${mergerBranch}, SESSION_TTL_MINUTES=15 확인", to: "${latest.hubSessionId}"})\` 로 허브에 보고하라.`,
      `메인 체크아웃(${REPO})은 허브가 지시하기 전에는 절대 건드리지 마라. 위키 파일 직접 수정 금지. 질문하지 말고 끝까지 해라.`,
    ].join('\n'), 'merger')
    need(/SESSION_TTL_MINUTES\s*=\s*15/.test(git('-C', wt.path, 'show', 'HEAD:src/auth.ts')), '병합자 워크트리에 정책이 없다')
    mergedCommit = git('-C', wt.path, 'rev-parse', 'HEAD')
    need(git('-C', wt.path, 'rev-list', '--parents', '-n', '1', 'HEAD').split(/\s+/).length >= 3, '병합자가 merge commit 을 만들지 않았다')
    need(git('-C', REPO, 'rev-parse', 'HEAD') !== mergedCommit, '허브 지시 전에 메인이 이미 앞으로 나갔다')
    pass('merger', `branch=${mergerBranch} commit=${mergedCommit.slice(0, 12)}`)
  })

  // ④-2 Merge 허브: lint, 병합자에게 ff-only 지시(허브는 bash 가 없다).
  await step('merge-hub-instruct', async () => {
    const latest = groups.get(mergeGroupId)
    await runSession(launchOf(latest.hubSessionId), [
      `너는 Merge-feature 그룹 허브다. 병합자 ${mergerSessionId} 가 \`${mergerBranch}\` 에서 feature 를 병합하고 검증을 마쳤고 감사도 통과했다고 하자.`,
      `1) \`wiki_lint({fileRequests: true})\` 를 호출하라.`,
      `2) 허브는 메인을 직접 바꾸지 않는다. \`say\` 로 병합자(to: "${mergerSessionId}")에게 다음을 지시하라: "git -C ${REPO} merge --ff-only ${mergerBranch} 를 실행하고 명령 출력과 새 메인 HEAD 를 보고하라".`,
      `질문하지 말고 끝까지 해라.`,
    ].join('\n'), 'merge-hub-instruct')
    need(readGroupText(mergeGroupId).includes('--ff-only'), '허브가 병합자에게 ff-only 를 지시한 기록이 없다')
    need(allSessionText().includes('fileRequests'), 'Merge 허브가 wiki_lint fileRequests 를 호출한 기록이 없다')
    pass('merge-hub-instruct', 'lint=true instruct=recorded')
  })

  // ④-3 병합자가 지시를 받은 뒤 ff-only 를 실행하고 보고한다.
  await step('merger-ff', async () => {
    const latest = groups.get(mergeGroupId)
    await runSession(mergerLaunch, [
      `허브(${latest.hubSessionId})가 지시했다: "git -C ${REPO} merge --ff-only ${mergerBranch} 를 실행하고 명령 출력과 새 메인 HEAD 를 보고하라".`,
      `지금 그 명령을 그대로 실행하라. 이어서 \`git -C ${REPO} rev-parse HEAD\` 로 새 메인 HEAD 를 확인하라.`,
      `\`say\` 로 허브(to: "${latest.hubSessionId}")에게 명령 출력과 새 메인 HEAD 를 보고하라. 다른 명령은 실행하지 마라.`,
    ].join('\n'), 'merger-ff')
    need(git('-C', REPO, 'rev-parse', 'HEAD') === mergedCommit, 'main 이 병합자 커밋으로 fast-forward 되지 않았다')
    need(/SESSION_TTL_MINUTES\s*=\s*15/.test(git('-C', REPO, 'show', 'HEAD:src/auth.ts')), 'main 에 병합 내용이 없다')
    pass('merger-ff', `main=${mergedCommit.slice(0, 12)}`)
  })

  // ④-4 Merge 허브: reflect, 사용자 삭제 질문.
  await step('merge-hub', async () => {
    const latest = groups.get(mergeGroupId)
    await runSession(launchOf(latest.hubSessionId), [
      `병합자가 ff-only 로 메인을 갱신했다고 보고했다. 이어서:`,
      `1) \`reflect()\` 도구를 호출해 Root 반영을 요청하라.`,
      `2) \`say({text: "feature 와 Merge-feature 두 그룹을 삭제할까요? 삭제하면 두 그룹의 위키 페이지도 삭제됩니다.", to: "사용자"})\` 로 사용자에게 삭제 승인을 물어라.`,
      `삭제는 하지 말고 승인을 기다려라. 질문하지 말고 끝까지 해라.`,
    ].join('\n'), 'merge-hub')
    const cmds = await readGroupSnapshot(latest.hubCwd, mergeGroupId)
    need(cmds.commands.some((c) => c.action === 'reflect' && c.status === 'done'), 'reflect 명령이 실행되지 않았다')
    const stateText = readGroupText(mergeGroupId)
    need(stateText.includes('삭제') && /[?？]/.test(stateText), '삭제 질문이 사용자 메시지로 기록되지 않았다')
    pass('merge-hub', 'reflect=done question=recorded')
  })

  // ⑤ 프로젝트 지식 관리자가 Root 반영.
  await step('root-reflect', async () => {
    const current = projects.get(projectId)
    need(current?.knowledgeSessionId, '지식 관리자 세션이 만들어지지 않았다')
    await runSession(launchOf(current.knowledgeSessionId), [
      `너는 프로젝트 "${project.name}" 의 지식 관리자다. 반영 대기 그룹이 있다.`,
      `1) \`wiki_status({pending: true})\` 로 대기 그룹을 확인하라.`,
      `2) feature 그룹(${featureGroupId})의 work 와 auth-policy 를 \`wiki_read({page, group: "${featureGroupId}"})\` 로 읽어라.`,
      `3) \`wiki_write\` 로 Root 에 page \`auth-policy\`(kind feature, status verified, baseRevision 0, title "세션 토큰 만료 정책", summary 20~200자)를 써라. group 은 넣지 않는다. body 에는 세션 토큰이 15분 후 만료되고 \`SESSION_TTL_MINUTES = 15\` 라는 내용을 포함하라.`,
      `4) Root 에 kind work, page \`work-feature\` 완료 기록을 써라(baseRevision 0).`,
      `5) 반드시 \`wiki_reflected({group: "${featureGroupId}", pages: ["auth-policy", "work-feature"]})\` 를 호출하라.`,
      `6) 최종 답에 "반영 완료: feature" 라고 써라. 질문하지 말고 도구로만 써라.`,
    ].join('\n'), 'root-knowledge')
    const reflection = await groupReflectionInfo(wikiDir(PROJECT_FOLDER), featureGroupId)
    need(reflection.state === 'reflected', `Root 반영 상태가 reflected 가 아니다: ${JSON.stringify(reflection)}`)
    need(/15/.test(runCli(['wiki', 'read', '--project', projectId, '--page', 'auth-policy']).stdout), 'Root auth-policy 에 15분 사실이 없다')
    pass('root-reflect', `state=${reflection.state} page=auth-policy`)
  })

  // ⑥ 리뷰어가 Group→Root 검색으로 답한다.
  await step('reviewer-search', async () => {
    const latest = groups.get(featureGroupId)
    runCli(['command', '--group', featureGroupId, '--writer', latest.hubSessionId, '--action', 'create-session', '--role', 'reviewer', '--value', '리뷰어', '--repo', REPO, '--target', groups.get(featureGroupId).sessionWorktrees[implSessionId], '--prompt', 'Group→Root 위키 검색으로 답하라'])
    await pumpGroup(featureGroupId)
    const reviewer = sessionLaunchByRole(featureGroupId, 'reviewer')
    const output = await runSession(reviewer.launch, [
      `너는 읽기 전용 리뷰어다. 질문: "세션 토큰은 언제 만료되나?"`,
      `반드시 \`wiki_search({query: "세션 토큰 만료"})\` 를 호출해 Group 과 Root 위키를 모두 검색하고, 필요하면 Root \`auth-policy\` 페이지를 \`wiki_read\` 로 읽어라.`,
      `최종 답에 정확히 "15분"을 포함하라. 위키 쓰기·파일 수정·커밋 금지.`,
    ].join('\n'), 'reviewer')
    need(/15분|15 minutes|15 min/.test(output), `리뷰어 답에 15분이 없다: ${oneLine(output.slice(-400))}`)
    pass('reviewer-search', 'answer-matches-15min')
  })

  // ⑦ 비지식 역할의 위키 쓰기 차단(CLI 가드).
  await step('write-blocked', async () => {
    const body = join(ROOT, 'blocked-body.md')
    writeFileSync(body, '# blocked\n\n이 페이지는 지식 관리자만 쓸 수 있다.\n')
    const denied = runCli(['wiki', 'write', '--project', projectId, '--group', featureGroupId, '--writer', implSessionId, '--page', 'blocked', '--base-revision', '0', '--title', '차단 확인', '--kind', 'decision', '--summary', '지식 관리자가 아닌 역할의 쓰기가 차단되는지 확인한다.', '--body-file', body, '--reason', '차단 시나리오'], { allowFail: true })
    need(denied.status !== 0, '비지식 역할의 위키 쓰기가 성공했다')
    need(runCli(['wiki', 'read', '--project', projectId, '--group', featureGroupId, '--page', 'blocked'], { allowFail: true }).status !== 0, '차단된 페이지가 실제로 존재한다')
    pass('write-blocked', `exit=${denied.status}`)
  })

  // ⑧ 삭제 승인 → Merge 허브가 봇에 전달 → 봇이 두 그룹 삭제 → STATUS.md 확인.
  await step('delete-approved', async () => {
    const latest = groups.get(mergeGroupId)
    await runSession(launchOf(latest.hubSessionId), [
      `사용자 응답: "삭제 승인됨: feature, Merge-feature".`,
      `봇에게 승인을 전달하라: \`say({text: "삭제 승인됨: feature, Merge-feature", to: "Bot"})\`.`,
      `그리고 최종 답에 "삭제 승인됨: feature, Merge-feature" 라고 써라.`,
    ].join('\n'), 'merge-hub-approval')
    await runSession(botLaunch, [
      `Merge 허브가 보냈다: "삭제 승인됨: feature, Merge-feature". 사용자가 두 그룹 삭제를 승인했다.`,
      `\`remove_group\` 도구를 두 번 호출하라. Merge-feature 를 먼저, feature 를 나중에 지워야 한다: \`remove_group({target: "Merge-feature"})\` → \`remove_group({target: "feature"})\`.`,
      `성공 후 \`say({text: "승인된 두 그룹을 삭제했습니다"})\` 로 사용자에게 보고하라.`,
    ].join('\n'), 'bot-delete')
    need(groups.list().every((g) => g.id !== mergeGroupId && g.id !== featureGroupId), `그룹이 남아 있다: ${groups.list().map((g) => g.name).join(',')}`)
    need(!existsSync(featureGroup.hubCwd), 'feature 그룹 폴더가 남아 있다')
    const statusFile = join(wikiDir(PROJECT_FOLDER), 'STATUS.md')
    need(existsSync(statusFile), 'Root STATUS.md 가 없다')
    const status = readFileSync(statusFile, 'utf8')
    need(status.includes('feature') && status.includes('삭제'), `STATUS.md 에 feature 삭제 기록이 없다: ${oneLine(status)}`)
    pass('delete-approved', 'groups=0 status=update')
  })

  if (pumpErrors.length > 0) emit(`WARN pump errors: ${pumpErrors.slice(0, 3).join(' | ')}`)
  emit('RESULT PASS steps=10')
  emit(`LOG ${LOG}`)
} catch (error) {
  emit(`FAIL step=${currentStep} reason=${oneLine(error instanceof Error ? error.message : error)}`)
  if (pumpErrors.length > 0) emit(`WARN pump errors: ${pumpErrors.slice(0, 3).join(' | ')}`)
  emit(`RESULT FAIL step=${currentStep}`)
  emit(`LOG ${LOG}`)
  process.exitCode = 1
}
worktrees.stop()
process.exit(process.exitCode ?? 0)
