// R6: 실제 모델로 경로 판정(Router) → 자동 검증 실패 → 재라우팅 → 단순/복잡 감사 실행을 확인하는 시나리오.
//
// 앱과 같은 함수를 쓴다 — `launchRoleSession` 이 만든 pi 인자, `runPendingAudits`·`runVerify`·`git` 은 실제 함수다.
// Orca 터미널 대신 자식 프로세스(`pi -p`)로 실행하는 것만 다르다. 실제 모델·네트워크가 필요하므로
// `npm test`·`npm run e2e` 에 넣지 않는다.
//
// 사용: npm run scenario:router -- --model <id> [--timeout-sec 600]
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from './scenario-roles.mjs'
import { groupScope } from '../src/main/pi/launch.ts'

const REPO_ROOT = process.cwd()
const CLI = join(REPO_ROOT, 'packages/harness/src/cli.ts')
const GUARD = join(REPO_ROOT, 'packages/harness/src/wiki/guard.ts')

const ROOT = mkdtempSync(join(tmpdir(), 'graph-pi-router-'))
const DATA = join(ROOT, 'data')
const REPO = join(ROOT, 'repo')
const PROJECT_FOLDER = join(ROOT, 'project')
const HUB_DIR = join(PROJECT_FOLDER, 'group_router')
const WT_SIMPLE = join(ROOT, 'wt-simple')
const WT_COMPLEX = join(ROOT, 'wt-complex')
const SESSIONS = join(ROOT, 'sessions')
const LOG = join(ROOT, 'scenario.log')

const PROJECT = 'p_router'
const GROUP = 'g_router'
const HUB = 's-router-hub'
const AGENT_SIMPLE = 's-router-simple'
const AGENT_COMPLEX = 's-router-complex'

const now = Date.now()
const startedAt = now
let passed = 0

const stamp = () => `[+${((Date.now() - startedAt) / 1000).toFixed(1)}s]`
const oneLine = (text) => String(text).replace(/\s+/g, ' ').trim().slice(0, 300)

function emit(line) {
  const text = `${stamp()} ${line}\n`
  process.stdout.write(text)
  appendFileSync(LOG, text)
}

function pass(step, detail) {
  passed += 1
  emit(`PASS step=${step} ${detail}`)
}

function fail(step, reason) {
  emit(`FAIL step=${step} reason=${oneLine(reason)}`)
}

class StepError extends Error {
  constructor(step, error) {
    super(error instanceof Error ? error.message : String(error))
    this.step = step
  }
}

async function step(name, fn) {
  try {
    await fn()
  } catch (error) {
    throw new StepError(name, error)
  }
}

const usage = (message) => {
  if (message !== undefined) process.stderr.write(`${message}\n`)
  process.stderr.write('사용: npm run scenario:router -- --model <id> [--timeout-sec 600]\n')
  process.exit(2)
}

function parseScenarioArgs(argv) {
  const opts = { model: '', timeoutSec: 600 }
  for (let i = 0; i < argv.length; i += 1) {
    const [flag, inline] = argv[i].split(/=(.*)/s, 2)
    const value = () => {
      if (inline !== undefined) return inline
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('--')) usage(`${flag} 값이 필요합니다`)
      i += 1
      return next
    }
    if (flag === '--model') opts.model = value()
    else if (flag === '--timeout-sec') {
      const seconds = Number(value())
      if (!Number.isInteger(seconds) || seconds <= 0) usage('--timeout-sec 는 1 이상의 정수여야 합니다')
      opts.timeoutSec = seconds
    } else usage(`알 수 없는 인자: ${argv[i]}`)
  }
  if (opts.model.trim() === '') usage('모델을 지정하세요: --model <id>')
  return opts
}

const git = (args, cwd = REPO) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const cli = (args) =>
  execFileSync(process.execPath, [CLI, ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, GRAPH_PI_DATA_DIR: DATA, GRAPH_PI_PROJECT_DIR: PROJECT_FOLDER, GRAPH_PI_GROUP_DIR: HUB_DIR },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })

const gitCommit = (cwd, message) => {
  git(['add', '-A'], cwd)
  git(['-c', 'user.name=scenario', '-c', 'user.email=scenario@example.com', 'commit', '-q', '-m', message], cwd)
  return git(['rev-parse', 'HEAD'], cwd)
}

const killTree = (pid) => {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
    else process.kill(pid, 'SIGKILL')
  } catch {
    // 이미 끝난 프로세스다.
  }
}

/** pi 를 `-p` 로 실행하고 stdout·stderr·종료 상태를 돌려준다. 시간 초과면 프로세스 트리를 죽인다. */
function runPi(piCli, args, cwd, timeoutSec, role) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [piCli, '-p', ...args], {
      cwd,
      env: {
        ...process.env,
        GRAPH_PI_DATA_DIR: DATA,
        GRAPH_PI_PROJECT_DIR: PROJECT_FOLDER,
        GRAPH_PI_GROUP_DIR: HUB_DIR,
        GRAPH_PI_ROLE: role,
        PI_CODING_AGENT_SESSION_DIR: SESSIONS,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    child.stdout.on('data', (chunk) => {
      stdout = `${stdout}${chunk}`.slice(-200_000)
    })
    child.stderr.on('data', (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-200_000)
    })
    const timer = setTimeout(() => {
      timedOut = true
      killTree(child.pid)
    }, timeoutSec * 1000)
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ status: null, stdout, stderr: `${stderr}${String(error)}`, timedOut, child })
    })
    child.on('close', (status) => {
      clearTimeout(timer)
      resolve({ status, stdout, stderr, timedOut, child })
    })
  })
}

function writeAgentLog(role, piCli, args, result) {
  const logFile = join(ROOT, `agent-${role}.log`)
  writeFileSync(
    logFile,
    [
      `command: ${process.execPath} ${piCli} -p ${args.join(' ')}`,
      '',
      'stdout (마지막 20줄):',
      result.stdout.replace(/\s+$/, '').split(/\r?\n/).slice(-20).join('\n'),
      '',
      'stderr (마지막 20줄):',
      result.stderr.replace(/\s+$/, '').split(/\r?\n/).slice(-20).join('\n'),
      '',
    ].join('\n'),
    'utf8',
  )
  return logFile
}

/** launchRoleSession 으로 명령을 만들고(터미널만 가짜) 그 인자로 pi 를 실행한다. */
async function launchAndRun({ role, modelSlot, cwd, title, sessionId, systemPrompt, firstPrompt, roleModels }) {
  const { launchRoleSession } = await import('../src/main/pi/launch.ts')
  const { findPiCli } = await import('../src/main/pi/models.ts')
  const piCli = findPiCli()
  if (piCli === null) throw new Error('pi 실행 파일을 찾지 못했습니다(GP_PI_BIN 또는 전역 npm 설치 확인)')

  let captured = null
  const launched = await launchRoleSession(
    {
      dataDir: DATA,
      roleModels,
      guardExtension: GUARD,
      createTerminal: async (req) => {
        captured = req
        return { ok: true, result: { terminalId: `scn-router-${role}` } }
      },
    },
    {
      role,
      modelSlot,
      cwd,
      title,
      sessionId,
      systemPrompt,
      scope: groupScope(PROJECT_FOLDER, HUB_DIR),
      ...(firstPrompt === undefined ? {} : { firstPrompt }),
    },
  )
  if (!launched.ok) throw new Error(`세션 실행 실패: ${launched.error}`)
  const args = parseArgs(captured.command)
  return { piCli, args, cwd, role }
}

function requireAgentOk(role, piCli, args, result, timeoutSec) {
  const logFile = writeAgentLog(role, piCli, args, result)
  if (result.timedOut) throw new Error(`timeout ${timeoutSec}s (${logFile})`)
  if (result.status !== 0) {
    const tail = oneLine(result.stderr.trim() === '' ? result.stdout : result.stderr)
    throw new Error(`exit=${result.status} ${tail} (${logFile})`)
  }
  return logFile
}

const unset = { model: null, thinking: null }

async function main() {
  const opts = parseScenarioArgs(process.argv.slice(2))
  process.env.GRAPH_PI_DATA_DIR = DATA
  for (const dir of [DATA, REPO, PROJECT_FOLDER, HUB_DIR, SESSIONS]) mkdirSync(dir, { recursive: true })
  writeFileSync(LOG, '')

  writeFileSync(join(REPO, 'package.json'), JSON.stringify({ name: 'scenario-router', private: true, scripts: { test: 'node --test' } }, null, 2))
  writeFileSync(join(REPO, 'README.md'), '# Router scenario\n\nThis is teh sample.\n')
  mkdirSync(join(REPO, 'src'), { recursive: true })
  mkdirSync(join(REPO, 'test'), { recursive: true })
  writeFileSync(join(REPO, 'src/token.js'), "export function marker() {\n  return 'router';\n}\n")
  writeFileSync(
    join(REPO, 'test/token.test.js'),
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { marker } from '../src/token.js';\ntest('marker', () => {\n  assert.equal(marker(), 'router');\n});\n",
  )
  git(['init', '-q', '-b', 'main'])
  const head = gitCommit(REPO, 'init')
  git(['worktree', 'add', '-q', '-b', 'simple', WT_SIMPLE, 'main'])
  git(['worktree', 'add', '-q', '-b', 'complex', WT_COMPLEX, 'main'])

  // 하네스 저장소·프로젝트 최소본. CLI 와 runPendingAudits 가 프로젝트 id 를 해석할 때 쓴다.
  writeFileSync(
    join(DATA, 'groups.json'),
    JSON.stringify({
      version: 1,
      groups: [
        {
          id: GROUP,
          name: '시나리오 라우터',
          note: '',
          hubSessionId: HUB,
          preset: 'manual',
          firstPrompt: '',
          createdAt: new Date().toISOString(),
          worktreeIds: ['wt-simple', 'wt-complex'],
          worktreePaths: { 'wt-simple': WT_SIMPLE, 'wt-complex': WT_COMPLEX },
          hubTerminalId: null,
          worktreeTerminals: {},
          hubCwd: HUB_DIR,
          worktreeNames: {},
          sessionNames: {},
          projectId: PROJECT,
          sessionRoles: { [AGENT_SIMPLE]: 'implementer', [AGENT_COMPLEX]: 'implementer' },
          sessionTerminals: {},
          sessionWorktrees: { [AGENT_SIMPLE]: 'wt-simple', [AGENT_COMPLEX]: 'wt-complex' },
          hubRepoId: null,
        },
      ],
    }),
  )
  writeFileSync(
    join(DATA, 'projects.json'),
    JSON.stringify({
      version: 1,
      projects: [
        {
          id: PROJECT,
          name: '라우터 시나리오',
          slug: 'router-scenario',
          folder: PROJECT_FOLDER,
          folderRepoId: null,
          repos: [],
          botSessionId: null,
          botTerminalId: null,
          deleting: null,
          createdAt: new Date().toISOString(),
        },
      ],
    }),
  )

  const { hubSystemPrompt } = await import('../src/main/preset.ts')
  const { createHarnessStore } = await import('../packages/harness/src/store.ts')
  const { runPendingAudits } = await import('../src/main/harness/audit-run.ts')
  const { runVerify } = await import('../src/main/harness/verify.ts')
  const { randomUUID } = await import('node:crypto')
  const { readSessionStats } = await import('../src/main/pi/stats.ts')
  const { stateFile } = await import('../src/main/paths.ts')
  const store = createHarnessStore({ stateFile: stateFile(HUB_DIR) })

  const roleModels = {
    bot: unset,
    hub: { model: opts.model, thinking: null },
    planner: unset,
    architect: unset,
    implementer: unset,
    senior: unset,
    reviewer: { model: opts.model, thinking: 'low' },
    knowledge: unset,
    auditor: { model: opts.model, thinking: 'high' },
  }
  const hubCtx = {
    groupId: GROUP,
    groupName: '시나리오 라우터',
    groupCwd: HUB_DIR,
    cliPath: CLI,
    preset: 'manual',
    firstPrompt: '',
    project: { projectId: PROJECT, projectName: '라우터 시나리오', hubSessionId: HUB, repos: [] },
  }
  const hubSystem = hubSystemPrompt(hubCtx)

  emit(`scenario:router model=${opts.model} timeout-sec=${opts.timeoutSec}`)
  emit(`data=${DATA} repo=${REPO} head=${head.slice(0, 8)}`)

  const auditCtx = {
    group: {
      hubCwd: HUB_DIR,
      worktreePaths: { 'wt-simple': WT_SIMPLE, 'wt-complex': WT_COMPLEX },
      sessionWorktrees: { [AGENT_SIMPLE]: 'wt-simple', [AGENT_COMPLEX]: 'wt-complex' },
      hubSessionId: HUB,
    },
    roleModels,
    cliPath: CLI,
  }

  /** 감사 실행기는 앱처럼 곧바로 돌아가고(세션 id 만), 에이전트 프로세스는 뒤에서 돈다. */
  const auditAgents = []
  let launchCount = 0
  let lastAuditArgv = null
  const auditDeps = {
    headCommit: async (cwd) => {
      try {
        return git(['rev-parse', 'HEAD'], cwd)
      } catch {
        return null
      }
    },
    worktreeState: async (cwd) => {
      try {
        return git(['status', '--porcelain', '--untracked-files=all'], cwd)
      } catch {
        return null
      }
    },
    verify: (cwd, cmd) => runVerify(cwd, cmd),
    launch: async ({ cwd, slot, systemPrompt, firstPrompt, title }) => {
      launchCount += 1
      const sessionId = randomUUID()
      const { findPiCli } = await import('../src/main/pi/models.ts')
      const piCli = findPiCli()
      if (piCli === null) return { ok: false, error: 'pi 실행 파일을 찾지 못했습니다' }
      const { launchRoleSession } = await import('../src/main/pi/launch.ts')
      let captured = null
      const launched = await launchRoleSession(
        {
          dataDir: DATA,
          roleModels,
          guardExtension: GUARD,
          createTerminal: async (req) => {
            captured = req
            return { ok: true, result: { terminalId: `scn-router-audit-${String(launchCount)}` } }
          },
        },
        { role: 'auditor', modelSlot: slot, cwd, title, sessionId, systemPrompt: systemPrompt(sessionId), scope: groupScope(PROJECT_FOLDER, HUB_DIR), ...(firstPrompt === undefined ? {} : { firstPrompt }) },
      )
      if (!launched.ok) return { ok: false, error: launched.error }
      const args = parseArgs(captured.command)
      lastAuditArgv = { slot, args, cwd }
      const running = runPi(piCli, args, cwd, opts.timeoutSec, 'auditor').then((result) => {
        writeAgentLog(`auditor-${slot}`, piCli, args, result)
        return result
      })
      auditAgents.push(running)
      return { ok: true, sessionId }
    },
    append: async (groupId, record) => {
      await store.append(groupId, record)
    },
    now: () => new Date().toISOString(),
    newId: () => randomUUID(),
  }

  const snapshot = () => store.snapshot(GROUP)
  const latestRoute = (routes, itemId) =>
    routes.filter((route) => route.listItemId === itemId).sort((a, b) => b.seq - a.seq)[0] ?? null

  let failure = null
  try {
    await step('route', async () => {
      const run = await launchAndRun({
        role: 'hub',
        cwd: HUB_DIR,
        title: '시나리오 허브',
        sessionId: HUB,
        systemPrompt: hubSystem,
        firstPrompt: [
          '첫 요청 1: README 의 teh 오타를 the 로 고친다.',
          '첫 요청 2: 로그인 토큰의 서명 검증을 추가한다.',
        ].join('\n'),
        roleModels,
        timeoutSec: opts.timeoutSec,
      })
      const result = await runPi(run.piCli, run.args, run.cwd, opts.timeoutSec, 'hub')
      requireAgentOk('hub', run.piCli, run.args, result, opts.timeoutSec)

      const state = await snapshot()
      if (state.routes.length < 2) throw new Error(`route 레코드 ${String(state.routes.length)}개 (2개 이상 기대)`)
      const paths = new Set(state.routes.map((route) => route.path))
      if (!paths.has('simple') || !paths.has('complex')) throw new Error(`경로=${[...paths].join(',')} (simple·complex 기대)`)
      const complexRoute = state.routes.find((route) => route.path === 'complex')
      if (!complexRoute.risks.includes('auth')) throw new Error(`complex risks=${JSON.stringify(complexRoute.risks)} (auth 기대)`)

      for (const command of state.commands.filter((record) => record.action === 'create-session')) {
        const role = command.args?.role
        const item = command.args?.item
        const route = item === undefined ? null : latestRoute(state.routes, item)
        if (role !== undefined && role !== 'knowledge' && route !== null && !route.roles.includes(role)) {
          throw new Error(`create-session role=${role} 가 항목 ${item} 의 roles=${route.roles.join(',')} 밖이다`)
        }
      }
      emit(`INFO route items=${state.listItems.map((item) => item.id).join(',')} routes=${state.routes.map((route) => `${route.path}:${route.listItemId}`).join(',')}`)
      pass('route', `items=${state.listItems.length} routes=${state.routes.length} simple+complex`)
    })

    const state = await snapshot()
    const simpleItem = state.routes.find((route) => route.path === 'simple')?.listItemId
    const complexItem = state.routes.find((route) => route.path === 'complex')?.listItemId
    if (simpleItem === undefined || complexItem === undefined) throw new StepError('route', 'simple·complex 항목을 찾지 못했다')

    await step('verify-fail', async () => {
      cli(['goal', '--group', GROUP, '--writer', HUB, '--id', 'g-simple-1', '--session', AGENT_SIMPLE, '--parent-list-item', simpleItem, '--objective', 'README 의 teh 오타를 고친다', '--check', 'README 에 teh 가 없다', '--verify', 'npm test'])
      writeFileSync(join(WT_SIMPLE, 'test/token.test.js'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('broken', () => {\n  assert.equal(1, 2);\n});\n")
      cli(['goal', 'submit', '--group', GROUP, '--writer', HUB, '--id', 'g-simple-1'])
      const before = launchCount
      await runPendingAudits(GROUP, await snapshot(), auditCtx, auditDeps)
      await new Promise((resolve) => setTimeout(resolve, 200))
      if (launchCount !== before) throw new Error(`검증 실패인데 감사 세션을 띄웠다(launch ${String(launchCount - before)}회)`)

      const after = await snapshot()
      const verifier = after.audits.filter((audit) => audit.writer === 'verifier').sort((a, b) => b.seq - a.seq)[0]
      if (verifier === undefined) throw new Error('verifier 감사 레코드가 없다')
      if (verifier.verdict !== 'rejected') throw new Error(`verifier verdict=${String(verifier.verdict)} (rejected 기대)`)
      const retry = latestRoute(after.routes, simpleItem)
      if (retry === null || retry.trigger !== 'retry') throw new Error(`새 경로 trigger=${String(retry?.trigger)} (retry 기대)`)
      if (retry.pathAttempt !== 2) throw new Error(`pathAttempt=${String(retry.pathAttempt)} (2 기대)`)
      pass('verify-fail', `audit=${verifier.id} trigger=${retry.trigger} pathAttempt=${String(retry.pathAttempt)}`)
    })

    const retryRoute = latestRoute((await snapshot()).routes, simpleItem)
    if (retryRoute === null) throw new StepError('verify-fail', '재시도 경로가 없다')

    await step('audit-simple', async () => {
      writeFileSync(join(WT_SIMPLE, 'README.md'), '# Router scenario\n\nThis is the sample.\n')
      writeFileSync(
        join(WT_SIMPLE, 'test/token.test.js'),
        "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { marker } from '../src/token.js';\ntest('marker', () => {\n  assert.equal(marker(), 'router');\n});\n",
      )
      gitCommit(WT_SIMPLE, 'fix typo and test')
      cli(['goal', '--group', GROUP, '--writer', HUB, '--id', 'g-simple-2', '--session', AGENT_SIMPLE, '--parent-list-item', retryRoute.listItemId, '--objective', 'README 의 teh 오타를 고친다', '--check', 'README 에 teh 가 없다', '--verify', 'npm test'])
      cli(['goal', 'submit', '--group', GROUP, '--writer', HUB, '--id', 'g-simple-2'])
      const before = launchCount
      await runPendingAudits(GROUP, await snapshot(), auditCtx, auditDeps)
      if (launchCount !== before + 1) throw new Error(`감사 실행 ${String(launchCount - before)}회 (1회 기대)`)
      const results = await Promise.all(auditAgents.splice(0))
      const failed = results.find((result) => result.timedOut || result.status !== 0)
      if (failed !== undefined) throw new Error(`감사 pi 실패 exit=${String(failed.status)} timeout=${String(failed.timedOut)}`)

      const argv = lastAuditArgv?.args ?? []
      for (const part of ['--tools', 'read,grep,find,ls,bash', '--model', opts.model, '--thinking', 'low']) {
        if (!argv.includes(part)) throw new Error(`감사 인자에 ${part} 가 없다: ${argv.join(' ')}`)
      }
      if (lastAuditArgv?.cwd !== WT_SIMPLE) throw new Error(`감사 cwd=${String(lastAuditArgv?.cwd)} (wt-simple 기대)`)

      let audit = null
      const deadline = Date.now() + opts.timeoutSec * 1000
      while (Date.now() < deadline) {
        const current = await snapshot()
        audit = current.audits.filter((record) => record.goalId === 'g-simple-2' && record.state === 'finished').sort((a, b) => b.seq - a.seq)[0] ?? null
        if (audit !== null) break
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      if (audit === null) throw new Error('단순 감사가 끝나지 않았다')
      if (audit.verdict === null) throw new Error('단순 감사 verdict 가 없다')
      const simpleHead = git(['rev-parse', 'HEAD'], WT_SIMPLE)
      if (audit.commitHash !== simpleHead) throw new Error(`commitHash=${String(audit.commitHash)} head=${simpleHead}`)
      emit(`INFO audit-simple verdict=${audit.verdict} cause=${String(audit.cause)} model=${String(audit.model)}`)
      pass('audit-simple', `verdict=${audit.verdict} commit=${simpleHead.slice(0, 8)} thinking=low`)
    })

    await step('audit-complex', async () => {
      writeFileSync(
        join(WT_COMPLEX, 'src/token.js'),
        [
          "export function marker() {",
          "  return 'router';",
          '}',
          '',
          'export function verifySignature(token, signature, secret) {',
          "  return token.length > 0 && signature === `${token}.${secret}`;",
          '}',
          '',
        ].join('\n'),
      )
      writeFileSync(
        join(WT_COMPLEX, 'test/token.test.js'),
        [
          "import test from 'node:test';",
          "import assert from 'node:assert/strict';",
          "import { marker, verifySignature } from '../src/token.js';",
          "test('marker', () => {",
          "  assert.equal(marker(), 'router');",
          '});',
          "test('signature', () => {",
          "  assert.equal(verifySignature('abc', 'abc.secret', 'secret'), true);",
          "  assert.equal(verifySignature('', '.secret', 'secret'), false);",
          '});',
          '',
        ].join('\n'),
      )
      const complexHead = gitCommit(WT_COMPLEX, 'add signature verification')
      cli(['goal', '--group', GROUP, '--writer', HUB, '--id', 'g-complex-1', '--session', AGENT_COMPLEX, '--parent-list-item', complexItem, '--objective', '로그인 토큰의 서명 검증을 추가한다', '--check', 'src/token.js 에 verifySignature 가 있고 npm test 가 통과한다', '--verify', 'npm test'])
      cli(['goal', 'submit', '--group', GROUP, '--writer', HUB, '--id', 'g-complex-1'])
      const before = launchCount
      await runPendingAudits(GROUP, await snapshot(), auditCtx, auditDeps)
      if (launchCount !== before + 1) throw new Error(`감사 실행 ${String(launchCount - before)}회 (1회 기대)`)
      const results = await Promise.all(auditAgents.splice(0))
      const failed = results.find((result) => result.timedOut || result.status !== 0)
      if (failed !== undefined) throw new Error(`감사 pi 실패 exit=${String(failed.status)} timeout=${String(failed.timedOut)}`)

      const argv = lastAuditArgv?.args ?? []
      if (!argv.includes('high')) throw new Error(`복잡 감사 인자에 high 가 없다: ${argv.join(' ')}`)
      if (lastAuditArgv?.cwd !== WT_COMPLEX) throw new Error(`감사 cwd=${String(lastAuditArgv?.cwd)} (wt-complex 기대)`)

      let audit = null
      const deadline = Date.now() + opts.timeoutSec * 1000
      while (Date.now() < deadline) {
        const current = await snapshot()
        audit = current.audits.filter((record) => record.goalId === 'g-complex-1' && record.state === 'finished').sort((a, b) => b.seq - a.seq)[0] ?? null
        if (audit !== null) break
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      if (audit === null) throw new Error('복잡 감사가 끝나지 않았다')
      if (audit.commitHash !== complexHead) throw new Error(`commitHash=${String(audit.commitHash)} head=${complexHead}`)
      emit(`INFO audit-complex verdict=${audit.verdict} cause=${String(audit.cause)} model=${String(audit.model)}`)
      pass('audit-complex', `verdict=${audit.verdict} commit=${complexHead.slice(0, 8)} thinking=high`)
    })

    await step('tokens', async () => {
      const files = []
      const walk = (dir) => {
        for (const entry of readdirSync(dir)) {
          const path = join(dir, entry)
          if (statSync(path).isDirectory()) walk(path)
          else if (path.endsWith('.jsonl')) files.push(path)
        }
      }
      walk(SESSIONS)
      let input = 0
      let output = 0
      let cacheRead = 0
      let agents = 0
      for (const file of files) {
        if (!readFileSync(file, 'utf8').includes('"type":"session"')) continue
        agents += 1
        const stats = await readSessionStats(file)
        input += stats.usage.input
        output += stats.usage.output
        cacheRead += stats.usage.cacheRead
      }
      emit(`tokens in=${String(input)} out=${String(output)} cacheRead=${String(cacheRead)} agents=${String(agents)} elapsed=${String(Math.round((Date.now() - startedAt) / 1000))}s`)
      pass('tokens', `agents=${String(agents)}`)
    })
  } catch (error) {
    failure = error
    const stepName = error instanceof StepError ? error.step : 'unknown'
    fail(stepName, error instanceof Error ? error.message : String(error))
  }

  emit(failure === null ? `RESULT PASS (${String(passed)}/${String(passed)})` : `RESULT FAIL (${String(passed)}/7) root=${ROOT}`)
  process.exitCode = failure === null ? 0 : 1
}

await main()
