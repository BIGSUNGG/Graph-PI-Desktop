// S15: 실제 모델로 구현자 요청 → 그룹 지식 → 봇 Merge 생성 → 병합·검증 → Root 반영 → 검색 → 쓰기 차단 → 삭제 승인을 확인한다.
// 앱 경로(create-commands·runCommands·launchRoleSession·CLI 가드)를 그대로 쓰고 Orca 터미널만 가짜로 바꾼다.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

const argv = process.argv.slice(2)
const flag = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}
const MODEL = flag('--model')
const THINKING = flag('--thinking') ?? 'max'
const TIMEOUT_SEC = Number(flag('--timeout-sec') ?? 600)
if (!MODEL) {
  process.stderr.write('사용: npm run scenario:wiki -- --model <id> [--thinking <max>] [--timeout-sec 600]\n')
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
const SESSIONS = join(ROOT, 'sessions')
const PROJECT_FOLDER = join(DATA, 'projects', 'wiki-s15')
const REPO = join(ROOT, 'repo')
const LOG = join(ROOT, 'scenario.log')
for (const dir of [DATA, SESSIONS, PROJECT_FOLDER, REPO]) mkdirSync(dir, { recursive: true })
process.env['GRAPH_PI_DATA_DIR'] = DATA
process.env['PI_SESSIONS_DIR'] = SESSIONS
process.env['PI_CODING_AGENT_SESSION_DIR'] = SESSIONS

const { runCommands } = await import('../src/main/harness/commands.ts')
const { executeCreateGroup, executeCreateSession } = await import('../src/main/harness/create-commands.ts')
const { createExecDeps } = await import('../src/main/harness/create-wire.ts')
const { readGroupSnapshot, readProjectSnapshot, appendGroupRecord, appendProjectRecord } = await import('../src/main/harness/bridge.ts')
const { launchRoleSession, projectScope } = await import('../src/main/pi/launch.ts')
const { findPiCli } = await import('../src/main/pi/models.ts')
const { createGroupStore } = await import('../src/main/state/groups.ts')
const { createProjectStore } = await import('../src/main/state/projects.ts')
const { createSettingsStore } = await import('../src/main/state/store.ts')
const { appSettingsFile, dataDir, rootDir, wikiDir } = await import('../src/main/paths.ts')
const { repoPathOfRepoId } = await import('../src/main/projects/wire.ts')
const { createKnowledgeManager } = await import('../src/main/projects/knowledge.ts')
const { createGroupEditor } = await import('../src/main/projects/group-edit.ts')
const { botSystemPrompt, botFirstPrompt } = await import('../src/main/preset.ts')
const { emptyRoleModels, ROLE_SLOTS, THINKING_LEVELS } = await import('../src/shared/contract/bots.ts')
const { appendGroupEvent, groupReflectionInfo, ensureV2 } = await import('../packages/harness/src/wiki/store.ts')
const { parseArgs: parseShellArgs, withoutFirstPrompt } = await import('./scenario-roles.mjs')

if (!THINKING_LEVELS.includes(THINKING)) {
  process.stderr.write(`알 수 없는 사고 수준: ${THINKING}\n`)
  process.exit(2)
}
const PI_ENTRY = process.env['SCENARIO_PI_CLI'] ?? findPiCli() ?? 'C:/Users/DAESUNG/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js'
const CLI = join(REPO_ROOT, 'packages/harness/src/cli.ts')
const GUARD = join(REPO_ROOT, 'packages/harness/src/wiki/guard.ts')
const cliPath = CLI.replaceAll('\\', '/')

let currentStep = 'setup'
const stamp = () => `[+${((Date.now() - startedAt) / 1000).toFixed(1)}s]`
const oneLine = (text) => String(text).replace(/\s+/g, ' ').trim().slice(0, 500)
function emit(text) {
  const line = `${stamp()} ${text}\n`
  process.stdout.write(line)
  appendFileSync(LOG, line)
}
function pass(stepName, detail) {
  emit(`PASS step=${stepName} ${detail}`)
}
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
const runCli = (args, opts = {}) => run(process.execPath, [CLI, ...args], { env: { GRAPH_PI_DATA_DIR: DATA, ...(opts.env ?? {}) }, allowFail: opts.allowFail, timeout: opts.timeout })

// 임시 저장소: main 에 인증 모듈 하나만 둔다.
mkdirSync(join(REPO, 'src'), { recursive: true })
writeFileSync(join(REPO, 'src/auth.ts'), "export function isSessionTokenValid(token: string): boolean {\n  return token.startsWith('sess_')\n}\n")
git('-C', REPO, 'init', '-b', 'main')
git('-C', REPO, 'config', 'user.email', 'scenario@example.test')
git('-C', REPO, 'config', 'user.name', 'Scenario')
git('-C', REPO, 'add', 'src/auth.ts')
git('-C', REPO, 'commit', '-m', 'Initial auth module')

// ── 가짜 Orca: 레코드·git worktree 만 실제로 만들고 나머지는 앱 계약을 따른다.
const orcaProjects = []
const worktrees = []
const terminals = []
let seq = 0
const nextId = (prefix) => `${prefix}_${++seq}`
const snapshot = () => ({ reachable: true, projects: orcaProjects, worktrees, terminals })
function registerRepoPath(path) {
  const repoId = nextId('repo')
  orcaProjects.push({ id: nextId('proj'), displayName: basename(path), path, repoIds: [repoId], hiddenRepoIds: [] })
  return repoId
}
const mainRepoId = registerRepoPath(REPO)
worktrees.push({ id: mainRepoId, repoId: mainRepoId, displayName: basename(REPO), path: REPO, branch: 'main', parentWorktreeId: null, isMainWorktree: true })
const folderRepoId = registerRepoPath(PROJECT_FOLDER)
const fakeOrca = {
  get: snapshot,
  addProject: async (path) => {
    registerRepoPath(path)
    return { ok: true, result: orcaProjects }
  },
  registerFolder: async (path) => ({ ok: true, result: { repoId: registerRepoPath(path) } }),
  hideRepo: async (repoId) => {
    for (const project of orcaProjects) {
      if (project.repoIds.includes(repoId)) {
        project.repoIds = project.repoIds.filter((id) => id !== repoId)
        project.hiddenRepoIds.push(repoId)
      }
    }
    return { ok: true, result: null }
  },
  createTerminal: async (terminal) => {
    const terminalId = nextId('term')
    terminals.push({ id: terminalId, ...terminal, open: true })
    return { ok: true, result: { terminalId } }
  },
  closeTerminal: async (terminalId) => {
    const t = terminals.find((row) => row.id === terminalId)
    if (t) t.open = false
    return { ok: true, result: null }
  },
  createWorktree: async (req) => {
    const repoPath = repoPathOfRepoId(snapshot(), req.repo)
    if (!repoPath) return { ok: false, error: `저장소를 찾을 수 없습니다: ${req.repo}` }
    mkdirSync(join(req.groupFolder, 'worktrees'), { recursive: true })
    const dest = join(req.groupFolder, 'worktrees', nextId('wt'))
    const made = run('git', ['-C', repoPath, 'worktree', 'add', '-b', req.branch, dest, req.base], { allowFail: true })
    if (made.status !== 0) return { ok: false, error: oneLine((made.stdout ?? '') + ' ' + (made.stderr ?? '')) }
    const row = { id: nextId('wtrow'), repoId: req.repo, displayName: req.name, path: dest, branch: req.branch, parentWorktreeId: req.groupRepoId ?? null, isMainWorktree: false }
    worktrees.push(row)
    return { ok: true, result: row }
  },
  removeWorktree: async (worktreeId) => {
    const row = worktrees.find((w) => w.id === worktreeId)
    if (!row) return { ok: false, error: '워크트리를 찾을 수 없습니다' }
    const repoPath = repoPathOfRepoId(snapshot(), row.repoId) ?? REPO
    const removed = run('git', ['-C', repoPath, 'worktree', 'remove', '--force', row.path], { allowFail: true })
    if (removed.status !== 0) return { ok: false, error: oneLine((removed.stdout ?? '') + ' ' + (removed.stderr ?? '')) }
    worktrees.splice(worktrees.indexOf(row), 1)
    return { ok: true, result: null }
  },
  showWorktree: async (id) => ({ ok: true, result: worktrees.find((w) => w.id === id) ?? null }),
}

const settings = createSettingsStore(appSettingsFile())
const roleModels = emptyRoleModels()
for (const slot of ROLE_SLOTS) roleModels[slot] = { model: MODEL, thinking: THINKING }
await settings.set({ roleModels })
const projects = createProjectStore()
const groups = createGroupStore()
const datas = { projects, groups, settings, orca: fakeOrca, cliPath: () => cliPath }
const project = await projects.create({ name: 'Wiki S15', slug: 'wiki-s15', folder: PROJECT_FOLDER, folderRepoId, repos: [{ path: REPO, orcaRepoId: mainRepoId }] })
const projectId = project.id
ensureV2(wikiDir(PROJECT_FOLDER))

// ── launchRoleSession 이 만든 인자·프롬프트 파일을 그대로 실행한다.
const launches = []
const parseEnv = (command) => {
  const env = {}
  for (const match of command.matchAll(/\$env:([A-Za-z0-9_]+)='((?:[^']|'')*)'/gu)) env[match[1]] = match[2].replaceAll("''", "'")
  return env
}
const recordedLaunch = async (req) => {
  let terminalId = null
  const result = await launchRoleSession(
    {
      dataDir: dataDir(),
      roleModels: settings.get().roleModels,
      guardExtension: GUARD,
      createTerminal: async (terminal) => {
        terminalId = nextId('term')
        launches.push({ role: req.role, cwd: terminal.cwd, title: terminal.title, terminalId, args: parseShellArgs(terminal.command), env: parseEnv(terminal.command), terminal })
        return { ok: true, result: { terminalId } }
      },
    },
    req,
  )
  if (result.ok) {
    const row = launches.find((launch) => launch.terminalId === result.result.terminalId)
    if (row) row.sessionId = result.result.sessionId
  }
  return result
}
const knowledge = createKnowledgeManager({
  projects,
  groups,
  launch: recordedLaunch,
  closeTerminal: (terminalId) => fakeOrca.closeTerminal(terminalId),
  sessionFileExists: (sessionId) => existsSync(join(SESSIONS, `${sessionId}.jsonl`)),
  cliPath: () => cliPath,
  newSessionId: () => nextId('root-km'),
})
const editor = createGroupEditor({
  groups,
  projects,
  closeTerminal: (terminalId) => fakeOrca.closeTerminal(terminalId),
  hideRepo: (repoId) => fakeOrca.hideRepo(repoId),
  removeFolder: async (path) => rmSync(path, { recursive: true, force: true }),
  appendGroupEvent: async (pid, input) => {
    const p = projects.get(pid)
    if (p) await appendGroupEvent(wikiDir(p.folder), input)
  },
})
const exec = {
  ...createExecDeps({
    ...datas,
    readSnapshot: (folder, id) => (folder === null ? readProjectSnapshot(PROJECT_FOLDER, id) : readGroupSnapshot(folder, id)),
    guardExtension: GUARD,
    knowledge,
    removeGroupRecord: (groupId) => editor.remove(groupId),
  }),
  launch: recordedLaunch,
}
const createCommands = {
  ...exec,
  project: (id) => projects.get(id),
  group: (id) => groups.get(id),
  groupsOf: () => groups.list(),
  botProjectOf: (sessionId) => projects.list().find((p) => p.botSessionId === sessionId)?.id ?? null,
  worktrees: () => fakeOrca.get().worktrees,
  repoPathOf: (repoId) => repoPathOfRepoId(fakeOrca.get(), repoId),
  routesOf: async () => [],
  createGroup: (p, plan) => executeCreateGroup(exec, p, plan),
  createSession: (g, p, plan) => executeCreateSession(exec, g, p, plan),
}

const launchOf = (sessionId) => launches.find((launch) => launch.sessionId === sessionId)
const logFile = (name) => join(ROOT, `agent-${name}.log`)
function runSession(launch, prompt, label) {
  need(launch !== undefined, `${label} 세션 launch 기록을 찾지 못했습니다`)
  const args = [...withoutFirstPrompt(launch.args), prompt]
  const started = Date.now()
  const result = spawnSync(process.execPath, [PI_ENTRY, '-p', ...args], {
    cwd: launch.cwd,
    env: { ...process.env, ...launch.env, GRAPH_PI_DATA_DIR: DATA, PI_SESSIONS_DIR: SESSIONS, PI_CODING_AGENT_SESSION_DIR: SESSIONS },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: TIMEOUT_SEC * 1000,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  })
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  writeFileSync(logFile(label), output)
  appendFileSync(LOG, `${stamp()} MODEL step=${currentStep} role=${launch.role} label=${label} status=${result.status} sec=${((Date.now() - started) / 1000).toFixed(1)}\n`)
  need(!result.error || result.error.code !== 'ETIMEDOUT', `${label} 모델 실행 시간 초과 (${TIMEOUT_SEC}s)`)
  need(result.status === 0, `${label} 모델 종료 코드 ${result.status}: ${oneLine(output.slice(-500))}`)
  return output
}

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
const sessionLaunchByRole = (groupId, role) => {
  const group = groups.get(groupId)
  need(group !== null, `그룹을 찾지 못했습니다: ${groupId}`)
  const entry = Object.entries(group.sessionRoles).find(([, r]) => r === role)
  need(entry !== undefined, `${role} 세션 기록을 찾지 못했습니다`)
  return { group, sessionId: entry[0], launch: launchOf(entry[0]) }
}
const worktreeOf = (groupId, sessionId) => {
  const group = groups.get(groupId)
  const worktreeId = group?.sessionWorktrees[sessionId]
  return fakeOrca.get().worktrees.find((w) => w.id === worktreeId)
}
const readOpenRequests = (groupId) => runCli(['wiki', 'requests', '--project', projectId, '--group', groupId, '--status', 'open']).stdout
const readGroupText = (groupId) => {
  const group = groups.get(groupId)
  const file = group ? join(group.hubCwd, '.graph-pi', 'state.jsonl') : ''
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}
const pumpProject = async () => {
  const snapshotNow = await readProjectSnapshot(PROJECT_FOLDER, projectId)
  const pending = snapshotNow.commands.filter((c) => c.status === 'pending')
  if (pending.length === 0) return 0
  return runCommands(pending, { worktreeName: () => null, terminalForSession: () => null }, {
    removeWorktree: async () => ({ ok: false, error: '프로젝트 범위에서는 워크트리를 지울 수 없습니다' }),
    closeTerminal: (id) => fakeOrca.closeTerminal(id),
    renameWorktree: async () => {},
    renameSession: async () => {},
    append: async (record) => { const r = await appendProjectRecord(PROJECT_FOLDER, record); if (!r.ok) throw new Error(r.error ?? 'append 실패') },
    create: createCommands,
  })
}
const pumpGroup = async (groupId) => {
  const group = groups.get(groupId)
  need(group !== null, `그룹을 찾지 못했습니다: ${groupId}`)
  const snapshotNow = await readGroupSnapshot(group.hubCwd, groupId)
  const pending = snapshotNow.commands.filter((c) => c.status === 'pending')
  if (pending.length === 0) return 0
  return runCommands(pending, {
    worktreeName: (id) => fakeOrca.get().worktrees.find((w) => w.id === id)?.displayName ?? null,
    terminalForSession: (sid) => groups.get(groupId)?.sessionTerminals[sid] ?? null,
  }, {
    removeWorktree: (id) => exec.removeWorktree(groupId, id),
    closeTerminal: (id) => fakeOrca.closeTerminal(id),
    renameWorktree: (id, name) => groups.setAlias('worktree', id, name),
    renameSession: (id, name) => groups.setAlias('session', id, name),
    append: async (record) => { const r = await appendGroupRecord(group.hubCwd, record); if (!r.ok) throw new Error(r.error ?? 'append 실패') },
    create: createCommands,
  })
}

try {
  emit(`model=${MODEL} thinking=${THINKING} timeout=${TIMEOUT_SEC}s root=${ROOT}`)

  // 봇을 앱처럼 시작한다.
  let botSessionId
  let botLaunch
  await step('setup-bot', async () => {
    botSessionId = nextId('bot')
    const ctx = { projectId, projectName: project.name, projectFolder: PROJECT_FOLDER, repos: [REPO], cliPath, sessionId: botSessionId }
    const launched = await recordedLaunch({ role: 'bot', cwd: rootDir(PROJECT_FOLDER), scope: projectScope(PROJECT_FOLDER), title: 'Bot', sessionId: botSessionId, systemPrompt: () => botSystemPrompt(ctx), firstPrompt: () => botFirstPrompt(ctx) })
    need(launched.ok, launched.ok ? '' : launched.error)
    await projects.setBot(projectId, { sessionId: botSessionId, terminalId: launched.result.terminalId })
    botLaunch = launchOf(botSessionId)
    pass('setup-bot', `session=${botSessionId}`)
  })

  // ① 구현자 세션을 가진 feature 그룹. 세션 시작은 실제 command 실행 경로를 쓴다.
  let featureGroup
  let featureGroupId
  let implSessionId
  await step('create-feature', async () => {
    runCli(['command', '--project', projectId, '--writer', botSessionId, '--action', 'create-group', '--value', 'feature', '--folder', 'feature', '--preset', 'feature', '--prompt', '세션 토큰 만료 정책을 구현하고 위키에 남겨라'])
    await pumpProject()
    featureGroup = groups.list().find((g) => g.name === 'feature')
    need(featureGroup !== undefined, 'feature 그룹 생성 실패')
    featureGroupId = featureGroup.id
    ensureV2(join(featureGroup.hubCwd, 'wiki'))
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
    const impl = launchOf(implSessionId)
    runSession(impl, [
      `너는 이 그룹의 구현자다. 작업 위치는 현재 워크트리다. 먼저 다음 CLI 로 위키에 없는 지식을 KR 로 남겨라.`,
      `node "${cliPath}" wiki request --project ${projectId} --group ${featureGroupId} --writer ${implSessionId} --question "세션 토큰의 만료 시간은?" --reason "src/auth.ts 에 만료 정책이 없다" --scope src/auth.ts`,
      `그 다음 src/auth.ts 에 \`export const SESSION_TTL_MINUTES = 15\` 를 추가하고, 세션 토큰은 15분 후 만료된다는 주석을 넣어라. 기존 함수는 유지해라.`,
      `마지막으로 반드시 \`git add src/auth.ts && git commit -m "Add session token TTL policy"\` 로 커밋하고, 그룹 허브(${featureGroup.hubSessionId})에게 say --group ${featureGroupId} --from ${implSessionId} --to ${featureGroup.hubSessionId} --text 로 완료 보고하라.`,
      `위키 파일을 직접 쓰지 마라. 질문하지 말고 지금 끝까지 해라.`,
    ].join('\n'), 'implementer')
    const wt = worktreeOf(featureGroupId, implSessionId)
    need(wt !== undefined, '구현자 워크트리 기록이 없다')
    featureBranch = wt.branch
    const source = git('-C', wt.path, 'show', 'HEAD:src/auth.ts')
    need(/SESSION_TTL_MINUTES\s*=\s*15/.test(source), `구현자 커밋에 15분 정책이 없다: ${oneLine(source)}`)
    const open = readOpenRequests(featureGroupId)
    need(/KR-\d+/.test(open), `구현자 KR 이 없다: ${oneLine(open)}`)
    pass('implementer-request', `openKR=${oneLine(open)} branch=${featureBranch}`)
  })

  // ② 그룹 지식 관리자가 KR 을 해결하고 Group 페이지(work 포함)를 쓴다.
  await step('group-knowledge', async () => {
    runCli(['command', '--group', featureGroupId, '--writer', featureGroup.hubSessionId, '--action', 'create-session', '--role', 'knowledge', '--value', '지식 관리자', '--repo', REPO, '--prompt', '그룹 지식 관리자로 대기하라'])
    await pumpGroup(featureGroupId)
    const km = sessionLaunchByRole(featureGroupId, 'knowledge')
    const open = readOpenRequests(featureGroupId)
    const kr = /KR-[A-Za-z0-9_-]+/.exec(open)?.[0]
    need(kr !== undefined, `열린 KR id 를 찾지 못했다: ${oneLine(open)}`)
    runSession(km.launch, [
      `너는 이 그룹의 지식 관리자다. 열린 KR ${kr} 를 해결하라.`,
      `1) \`node "${cliPath}" wiki search --project ${projectId} --group ${featureGroupId} --query "세션 토큰 만료"\` 와 \`wiki requests --project ${projectId} --group ${featureGroupId} --status open\` 를 확인하라.`,
      `2) Group 위키에 feature 페이지 \`auth-policy\` 를 써라. 제목 "세션 토큰 만료 정책", summary 는 20~200자, kind feature, status verified, base-revision 0. 본문에는 세션 토큰이 15분 후 만료되고 \`SESSION_TTL_MINUTES = 15\` 가 \`src/auth.ts\` 에 있다는 사실과 앵커 \`${basename(REPO)}@${featureBranch}:src/auth.ts\` 를 포함하라.`,
      `3) 같은 위키에 kind work, slug \`work\` 페이지도 써라. 구현이 끝났고 인증 정책을 \`auth-policy\` 에 남겼다는 내용을 써라.`,
      `4) \`node "${cliPath}" wiki resolve --project ${projectId} --group ${featureGroupId} --writer ${km.sessionId} --id ${kr} --page auth-policy\` 로 KR 을 해결하라.`,
      `5) 완료 후 \`say --group ${featureGroupId} --from ${km.sessionId} --to ${featureGroup.hubSessionId} --text "그룹 위키 작성 완료"\` 를 실행하라.`,
      `파일을 직접 편집하지 말고 CLI 로만 위키를 써라. 질문하지 말고 끝까지 해라.`,
    ].join('\n'), 'group-knowledge')
    const stillOpen = readOpenRequests(featureGroupId)
    need(!/KR-\d+/.test(stillOpen), `그룹 KR 이 남아 있다: ${oneLine(stillOpen)}`)
    const page = runCli(['wiki', 'read', '--project', projectId, '--group', featureGroupId, '--page', 'auth-policy'])
    need(/15/.test(page.stdout), `auth-policy 페이지에 15분 사실이 없다: ${oneLine(page.stdout)}`)
    const work = runCli(['wiki', 'read', '--project', projectId, '--group', featureGroupId, '--page', 'work'])
    need(work.status === 0, 'work 페이지를 읽지 못했다')
    pass('group-knowledge', `kr=${kr} pages=auth-policy,work`)
  })

  // ③ 봇이 Merge 그룹을 만든다. 봇 모델이 CLI command 를 실행하고 앱 create-command 가 처리한다.
  let mergeGroup
  let mergeGroupId
  await step('bot-create-merge', async () => {
    runSession(botLaunch, [
      `사용자가 feature 그룹을 Root 에 반영하기 위해 Merge 그룹을 만들라고 지시했다.`,
      `너는 봇이므로 코드를 직접 수정하지 말고 Bash 로 다음 CLI 명령을 정확히 실행하라:`,
      `node "${cliPath}" command --project ${projectId} --writer ${botSessionId} --action create-group --value "Merge-feature" --folder "merge-feature" --preset merge --target "feature" --prompt "feature 그룹을 병합하고 검증하라"`,
      `성공하면 \`node "${cliPath}" say --project ${projectId} --writer ${botSessionId} --to "사용자" --text "Merge-feature 그룹을 만들었습니다"\` 로 보고하라.`,
      `삭제는 아직 하지 마라.`,
    ].join('\n'), 'bot-create-merge')
    await pumpProject()
    mergeGroup = groups.list().find((g) => g.name === 'Merge-feature')
    need(mergeGroup !== undefined, '봇이 Merge-feature 그룹을 만들지 못했다')
    mergeGroupId = mergeGroup.id
    need(mergeGroup.preset === 'merge' && mergeGroup.mergeTarget?.groupId === featureGroupId, 'Merge 그룹의 대상이 feature 가 아니다')
    pass('bot-create-merge', `group=${mergeGroupId} hub=${mergeGroup.hubSessionId}`)
  })

  // ④ 병합자 세션을 만들고 feature 브랜치를 병합·검증한다.
  let mergerSessionId
  let mergerBranch
  let mergedCommit
  await step('merger', async () => {
    const latest = groups.get(mergeGroupId)
    runCli(['command', '--group', mergeGroupId, '--writer', latest.hubSessionId, '--action', 'create-session', '--role', 'merger', '--value', '병합자', '--repo', REPO, '--prompt', 'feature 브랜치를 병합하고 검증하라'])
    await pumpGroup(mergeGroupId)
    const merger = sessionLaunchByRole(mergeGroupId, 'merger')
    mergerSessionId = merger.sessionId
    const wt = worktreeOf(mergeGroupId, mergerSessionId)
    need(wt !== undefined, '병합자 워크트리가 없다')
    mergerBranch = wt.branch
    runSession(merger.launch, [
      `너는 Merge 그룹의 병합자다. 현재 워크트리 브랜치 \`${mergerBranch}\` 에서 대상 feature 브랜치 \`${featureBranch}\` 를 병합하라.`,
      `반드시 \`git merge --no-ff ${featureBranch}\` 를 실행하라. 충돌이 나면 해결하라.`,
      `그 다음 \`git show HEAD:src/auth.ts\` 로 \`SESSION_TTL_MINUTES = 15\` 가 들어왔는지 검증하라.`,
      `대상 그룹 위키 읽기: \`node "${cliPath}" wiki search --project ${projectId} --group ${featureGroupId} --query "세션 토큰 만료"\`.`,
      `새 결정을 Root 에 남길 필요가 있으면 \`node "${cliPath}" wiki request --project ${projectId} --group ${mergeGroupId} --writer ${mergerSessionId} --question "..." --reason "..."\` 로 KR 을 남겨라.`,
      `완료 후 \`node "${cliPath}" say --group ${mergeGroupId} --from ${mergerSessionId} --to ${latest.hubSessionId} --text "병합·검증 완료: ${mergerBranch}, SESSION_TTL_MINUTES=15 확인"\` 로 보고하라.`,
      `위키 파일 직접 수정 금지. 질문하지 말고 끝까지 해라.`,
    ].join('\n'), 'merger')
    const source = git('-C', wt.path, 'show', 'HEAD:src/auth.ts')
    need(/SESSION_TTL_MINUTES\s*=\s*15/.test(source), '병합자 워크트리에 정책이 없다')
    mergedCommit = git('-C', wt.path, 'rev-parse', 'HEAD')
    const parents = git('-C', wt.path, 'rev-list', '--parents', '-n', '1', 'HEAD').split(/\s+/)
    need(parents.length >= 3, '병합자가 merge commit 을 만들지 않았다')
    pass('merger', `branch=${mergerBranch} commit=${mergedCommit.slice(0, 12)}`)
  })

  // ④ Merge 허브: ff-only 병합, lint --file-requests, reflect, 사용자 삭제 질문.
  await step('merge-hub', async () => {
    const latest = groups.get(mergeGroupId)
    runSession(launchOf(latest.hubSessionId), [
      `너는 Merge-feature 그룹 허브다. 병합자 ${mergerSessionId} 가 워크트리 브랜치 \`${mergerBranch}\` 에서 feature 를 merge --no-ff 하고 검증을 마쳤다.`,
      `지금 다음 명령을 Bash 로 실행하라.`,
      `1) git -C "${REPO}" merge --ff-only "${mergerBranch}"`,
      `2) git -C "${REPO}" log -1 --oneline`,
      `3) node "${cliPath}" wiki lint --project ${projectId} --file-requests`,
      `4) node "${cliPath}" command --project ${projectId} --group ${mergeGroupId} --writer ${latest.hubSessionId} --action reflect`,
      `5) 사용자에게 삭제 승인을 물어라: node "${cliPath}" say --group ${mergeGroupId} --from ${latest.hubSessionId} --to "사용자" --text "feature 와 Merge-feature 두 그룹을 삭제할까요? 삭제하면 두 그룹의 위키 페이지도 삭제됩니다."`,
      `삭제는 아직 하지 말고 승인을 기다려라. 위키 파일을 직접 편집하지 말고 CLI 만 써라.`,
    ].join('\n'), 'merge-hub')
    await pumpGroup(mergeGroupId)
    const mainSource = git('-C', REPO, 'show', 'HEAD:src/auth.ts')
    need(/SESSION_TTL_MINUTES\s*=\s*15/.test(mainSource), 'main 에 병합 내용이 없다')
    need(git('-C', REPO, 'rev-parse', 'HEAD') === mergedCommit, 'main 이 병합자 커밋으로 fast-forward 되지 않았다')
    const cmds = await readGroupSnapshot(latest.hubCwd, mergeGroupId)
    need(cmds.commands.some((c) => c.action === 'reflect' && c.status === 'done'), 'reflect 명령이 실행되지 않았다')
    const texts = allSessionText()
    need(texts.includes('--file-requests'), 'Merge 허브가 lint --file-requests 를 실행한 기록이 없다')
    need(texts.includes('merge') && texts.includes('--ff-only'), 'Merge 허브가 ff-only 병합을 실행한 기록이 없다')
    const stateText = readGroupText(mergeGroupId)
    need(stateText.includes('삭제') && /[?？]/.test(stateText), '삭제 질문이 사용자 메시지로 기록되지 않았다')
    pass('merge-hub', 'ff-only=true reflect=done lint=true question=recorded')
  })

  // ⑤ 프로젝트 지식 관리자가 Root 반영.
  await step('root-reflect', async () => {
    const current = projects.get(projectId)
    need(current?.knowledgeSessionId, '지식 관리자 세션이 만들어지지 않았다')
    const rootLaunch = launchOf(current.knowledgeSessionId)
    runSession(rootLaunch, [
      `너는 프로젝트 "${project.name}" 의 지식 관리자다. 반영 대기 그룹이 있다.`,
      `1) \`node "${cliPath}" wiki status --project ${projectId} --pending\` 로 대기 그룹을 확인하라.`,
      `2) feature 그룹의 work 와 auth-policy 를 \`wiki read --project ${projectId} --group ${featureGroupId} --page ...\` 로 읽어라.`,
      `3) Root 에 slug \`auth-policy\` 페이지(kind feature, status verified, base-revision 0, 제목 "세션 토큰 만료 정책", 요약 20~200자)를 써라. 본문에는 세션 토큰이 15분 후 만료되고 \`SESSION_TTL_MINUTES = 15\` 라는 내용을 포함하라.`,
      `4) Root 에 kind work, slug \`work-feature\` 완료 기록을 써라.`,
      `5) 반드시 \`node "${cliPath}" wiki reflected --project ${projectId} --writer ${current.knowledgeSessionId} --group ${featureGroupId} --pages auth-policy --pages work-feature\` 를 실행하라.`,
      `6) 반영 완료 후 최종 답에 "반영 완료: feature" 라고 써라.`,
      `질문하지 말고 CLI 로만 써라.`,
    ].join('\n'), 'root-knowledge')
    const reflection = await groupReflectionInfo(wikiDir(PROJECT_FOLDER), featureGroupId)
    need(reflection.state === 'reflected', `Root 반영 상태가 reflected 가 아니다: ${JSON.stringify(reflection)}`)
    const rootPage = runCli(['wiki', 'read', '--project', projectId, '--page', 'auth-policy'])
    need(/15/.test(rootPage.stdout), 'Root auth-policy 에 15분 사실이 없다')
    pass('root-reflect', `state=${reflection.state} page=auth-policy`)
  })

  // ⑥ 리뷰어가 Group→Root 검색으로 답한다.
  await step('reviewer-search', async () => {
    const latest = groups.get(featureGroupId)
    runCli(['command', '--group', featureGroupId, '--writer', latest.hubSessionId, '--action', 'create-session', '--role', 'reviewer', '--value', '리뷰어', '--repo', REPO, '--prompt', 'Group→Root 위키 검색으로 답하라'])
    await pumpGroup(featureGroupId)
    const reviewer = sessionLaunchByRole(featureGroupId, 'reviewer')
    const output = runSession(reviewer.launch, [
      `너는 읽기 전용 리뷰어다. 질문: "세션 토큰은 언제 만료되나?"`,
      `반드시 \`node "${cliPath}" wiki search --project ${projectId} --group ${featureGroupId} --query "세션 토큰 만료"\` 를 실행해 Group 과 Root 위키를 모두 검색하고, 필요하면 Root \`auth-policy\` 페이지를 읽어라.`,
      `최종 답에 정확히 "15분"을 포함하라. 위키 쓰기·파일 수정·커밋 금지.`,
    ].join('\n'), 'reviewer')
    need(/15분|15 minutes|15 min/.test(output), `리뷰어 답에 15분이 없다: ${oneLine(output.slice(-400))}`)
    pass('reviewer-search', 'answer-matches-15min')
  })

  // ⑦ 비지식 역할의 위키 쓰기 차단.
  await step('write-blocked', async () => {
    const body = join(ROOT, 'blocked-body.md')
    writeFileSync(body, '# blocked\n\n이 페이지는 지식 관리자만 쓸 수 있다.\n')
    const denied = runCli(['wiki', 'write', '--project', projectId, '--group', featureGroupId, '--writer', implSessionId, '--page', 'blocked', '--base-revision', '0', '--title', '차단 확인', '--kind', 'decision', '--summary', '지식 관리자가 아닌 역할의 쓰기가 차단되는지 확인한다.', '--body-file', body, '--reason', '차단 시나리오'], { allowFail: true })
    need(denied.status !== 0, '비지식 역할의 위키 쓰기가 성공했다')
    const page = runCli(['wiki', 'read', '--project', projectId, '--group', featureGroupId, '--page', 'blocked'], { allowFail: true })
    need(page.status !== 0, '차단된 페이지가 실제로 존재한다')
    pass('write-blocked', `exit=${denied.status}`)
  })

  // ⑧ 삭제 질문 승인 → Merge 허브가 봇에 전달 → 봇이 두 그룹 삭제 → STATUS.md 확인.
  await step('delete-approved', async () => {
    const latest = groups.get(mergeGroupId)
    runSession(launchOf(latest.hubSessionId), [
      `사용자 응답: "삭제 승인됨: feature, Merge-feature".`,
      `병합 작업은 끝났다. 이제 봇(${botSessionId})에게 승인을 전달하라:`,
      `node "${cliPath}" say --group ${mergeGroupId} --from ${latest.hubSessionId} --to ${botSessionId} --text "삭제 승인됨: feature, Merge-feature"`,
      `그리고 최종 답에 "삭제 승인됨: feature, Merge-feature" 라고 써라.`,
    ].join('\n'), 'merge-hub-approval')
    need(readGroupText(mergeGroupId).includes('삭제 승인됨'), '삭제 승인 메시지가 기록되지 않았다')
    runSession(botLaunch, [
      `Merge 허브가 보냈다: "삭제 승인됨: feature, Merge-feature". 사용자가 두 그룹 삭제를 승인했다.`,
      `너는 봇이다. 반드시 아래 두 명령을 Bash 로 실행하라. Merge-feature 를 먼저 지워야 한다.`,
      `1) node "${cliPath}" command --project ${projectId} --writer ${botSessionId} --action remove-group --target "Merge-feature"`,
      `2) node "${cliPath}" command --project ${projectId} --writer ${botSessionId} --action remove-group --target "feature"`,
      `성공 후 \`node "${cliPath}" say --project ${projectId} --writer ${botSessionId} --to "사용자" --text "승인된 두 그룹을 삭제했습니다"\` 로 보고하라.`,
    ].join('\n'), 'bot-delete')
    await pumpProject()
    need(groups.list().every((g) => g.id !== mergeGroupId && g.id !== featureGroupId), `그룹이 남아 있다: ${groups.list().map((g) => g.name).join(',')}`)
    need(!existsSync(featureGroup.hubCwd), 'feature 그룹 폴더가 남아 있다')
    const statusFile = join(wikiDir(PROJECT_FOLDER), 'STATUS.md')
    need(existsSync(statusFile), 'Root STATUS.md 가 없다')
    const status = readFileSync(statusFile, 'utf8')
    need(status.includes('feature') && status.includes('삭제'), `STATUS.md 에 feature 삭제 기록이 없다: ${oneLine(status)}`)
    pass('delete-approved', 'groups=0 status=update')
  })

  emit('RESULT PASS steps=8')
  emit(`LOG ${LOG}`)
} catch (error) {
  emit(`FAIL step=${currentStep} reason=${oneLine(error instanceof Error ? error.message : error)}`)
  emit(`RESULT FAIL step=${currentStep}`)
  emit(`LOG ${LOG}`)
  process.exitCode = 1
}
