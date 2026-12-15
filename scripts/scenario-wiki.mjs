// W6: 실제 모델로 위키 쓰기(지식 관리자) → 읽기(구현자) → stale 판정을 확인하는 시나리오.
//
// 앱과 같은 경로를 쓴다 — `launchRoleSession` 이 만든 pi 인자와 프롬프트 파일을 그대로 받아, Orca 터미널 대신
// 자식 프로세스(`pi -p`)로 실행한다. 다른 점은 그 하나뿐이다. Orca 없이 돌고, 실제 모델·네트워크가 필요하므로
// `npm test`·`npm run e2e` 에 넣지 않는다.
//
// 사용: npm run scenario:wiki -- --model <id> [--thinking <수준>] [--timeout-sec 600]
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { groupScope } from '../src/main/pi/launch.ts'
import { join } from 'node:path'
import { parseArgs } from './scenario-roles.mjs'

const { THINKING_LEVELS } = await import('../src/shared/contract/bots.ts')

const PROJECT = 'p_scnwiki'
const PAGE = 'architecture/auth.md'
const KM = 'scn-wiki-km'
const IMPL = 'scn-wiki-impl'
const HUB = 'scn-wiki-hub'
const REPO_ROOT = process.cwd()
const CLI = join(REPO_ROOT, 'packages/harness/src/cli.ts')
const GUARD = join(REPO_ROOT, 'packages/harness/src/wiki/guard.ts')

const now = Date.now()
const startedAt = now
const ROOT = mkdtempSync(join(tmpdir(), 'graph-pi-scenario-wiki-'))
const DATA = join(ROOT, 'data')
const PROJECT_FOLDER = join(DATA, 'projects', PROJECT)
const GROUP_FOLDER = join(PROJECT_FOLDER, 'group_scn')
const REPO = join(ROOT, 'repo')
const EMPTY = join(ROOT, 'empty')
const LOG = join(ROOT, 'scenario.log')
const cliEnv = { ...process.env, GRAPH_PI_DATA_DIR: DATA }

let passed = 0

const stamp = () => `[+${((Date.now() - startedAt) / 1000).toFixed(1)}s]`
const oneLine = (text) => String(text).replace(/\s+/g, ' ').trim().slice(0, 300)

/** 표준 출력과 `<root>/scenario.log` 에 같은 줄을 남긴다. */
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

/** 어느 단계에서 실패했는지 남긴다 — RESULT 와 FAIL 줄의 step 값이 맞아야 로그를 찾기 쉽다. */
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
  process.stderr.write('사용: npm run scenario:wiki -- --model <id> [--thinking <수준>] [--timeout-sec 600]\n')
  process.exit(2)
}

/** `--model`·`--thinking`·`--timeout-sec`. 모델은 기본값 없이 파일 인자나 `GP_WIKI_MODEL` 로만 받는다. */
function parseScenarioArgs(argv) {
  const opts = { model: process.env.GP_WIKI_MODEL ?? '', thinking: null, timeoutSec: 600 }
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
    else if (flag === '--thinking') opts.thinking = value()
    else if (flag === '--timeout-sec') {
      const seconds = Number(value())
      if (!Number.isInteger(seconds) || seconds <= 0) usage('--timeout-sec 는 1 이상의 정수여야 합니다')
      opts.timeoutSec = seconds
    } else usage(`알 수 없는 인자: ${argv[i]}`)
  }
  if (opts.model.trim() === '') usage('모델을 지정하세요: --model <id> 또는 GP_WIKI_MODEL')
  if (opts.thinking !== null && !THINKING_LEVELS.includes(opts.thinking)) {
    usage(`--thinking 은 ${THINKING_LEVELS.join('|')} 중 하나여야 합니다`)
  }
  return opts
}

const git = (args) =>
  execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** CLI 를 직접 실행한다(에이전트 없이 결정적인 단계). */
const cliRun = (args) =>
  spawnSync(process.execPath, [CLI, ...args], { cwd: REPO_ROOT, env: cliEnv, encoding: 'utf8' })

const killTree = (pid) => {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
    else process.kill(pid, 'SIGKILL')
  } catch {
    // 이미 끝난 프로세스다.
  }
}

/** pi 를 `-p` 로 돌리고 끝까지 기다린다. 시간 초과면 프로세스 트리를 죽인다. */
function runPi(piCli, args, cwd, timeoutSec) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [piCli, '-p', ...args], {
      cwd,
      env: { ...process.env, GRAPH_PI_DATA_DIR: DATA, PI_CODING_AGENT_SESSION_DIR: join(ROOT, 'sessions') },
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
      resolve({ status: null, stdout, stderr: `${stderr}${String(error)}`, timedOut })
    })
    child.on('close', (status) => {
      clearTimeout(timer)
      resolve({ status, stdout, stderr, timedOut })
    })
  })
}

/**
 * 앱과 같은 `launchRoleSession` 으로 명령줄을 만들고(터미널만 가짜), 그 인자로 pi 를 `-p` 실행한다.
 * 프롬프트 파일·`--session-id`·`--append-system-prompt`·모델·가드 `-e` 는 모두 launch 가 만든 그대로다.
 */
async function runAgent({ role, sessionId, cwd, model, thinking, systemPrompt, firstPrompt, timeoutSec }) {
  const { launchRoleSession } = await import('../src/main/pi/launch.ts')
  const { findPiCli } = await import('../src/main/pi/models.ts')
  const piCli = findPiCli()
  if (piCli === null) throw new Error('pi 실행 파일을 찾지 못했습니다(GP_PI_BIN 또는 전역 npm 설치 확인)')

  const unset = { model: null, thinking: null }
  let captured = null
  const launched = await launchRoleSession(
    {
      dataDir: DATA,
      roleModels: {
        bot: unset,
        hub: unset,
        planner: unset,
        implementer: { model, thinking },
        reviewer: unset,
        knowledge: { model, thinking },
      },
      guardExtension: GUARD,
      createTerminal: async (req) => {
        captured = req
        return { ok: true, result: { terminalId: `scn-term-${role}` } }
      },
    },
    { role, cwd, title: `scenario ${role}`, sessionId, systemPrompt, firstPrompt, scope: groupScope(PROJECT_FOLDER, GROUP_FOLDER) },
  )
  if (!launched.ok) throw new Error(`세션 실행 실패: ${launched.error}`)

  const args = parseArgs(captured.command)
  const result = await runPi(piCli, args, cwd, timeoutSec)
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
  return { ...result, logFile }
}

function requireAgentOk(result, timeoutSec) {
  if (result.timedOut) throw new Error(`timeout ${timeoutSec}s (${result.logFile})`)
  if (result.status !== 0) {
    const tail = oneLine(result.stderr.trim() === '' ? result.stdout : result.stderr)
    throw new Error(`exit=${result.status} ${tail} (${result.logFile})`)
  }
}

async function main() {
  const opts = parseScenarioArgs(process.argv.slice(2))
  mkdirSync(DATA, { recursive: true })
  mkdirSync(PROJECT_FOLDER, { recursive: true })
  mkdirSync(GROUP_FOLDER, { recursive: true })
  mkdirSync(join(REPO, 'src'), { recursive: true })
  mkdirSync(EMPTY, { recursive: true })
  writeFileSync(LOG, '')

  writeFileSync(
    join(REPO, 'src/auth.ts'),
    [
      "export const AUTH_MARKER = 'zebra-" + randomBytes(3).toString('hex') + "';",
      '',
      'export function verifyToken(token: string): boolean {',
      '  return token.startsWith(AUTH_MARKER);',
      '}',
      '',
    ].join('\n'),
  )
  const marker = readFileSync(join(REPO, 'src/auth.ts'), 'utf8').match(/AUTH_MARKER = '([^']+)'/)[1]
  git(['init', '-q', '-b', 'main'])
  git(['add', '-A'])
  git(['-c', 'user.name=scenario', '-c', 'user.email=scenario@example.com', 'commit', '-q', '-m', 'init'])
  const head = git(['rev-parse', 'HEAD'])

  emit(`scenario:wiki model=${opts.model} thinking=${opts.thinking ?? 'default'} timeout-sec=${opts.timeoutSec}`)
  emit(`data=${DATA} repo=${REPO} marker=${marker} head=${head}`)

  const { addWikiWriter, wikiWriters, readPage, wikiDir, WIKI_WRITER_ONLY } = await import(
    '../packages/harness/src/wiki/store.ts'
  )
  const { roleSystemPrompt } = await import('../src/main/preset.ts')

  let failure = null
  try {
    await step('writer', async () => {
      await addWikiWriter(PROJECT_FOLDER, KM)
      const writers = await wikiWriters(PROJECT_FOLDER)
      if (!writers.includes(KM)) throw new Error('writers.json 에 지식 관리자 id 가 없다')
      pass('writer', `session=${KM} writers=${writers.length}`)
    })

    await step('knowledge', async () => {
      const res = await runAgent({
        role: 'knowledge',
        sessionId: KM,
        cwd: REPO,
        model: opts.model,
        thinking: opts.thinking,
        timeoutSec: opts.timeoutSec,
        systemPrompt: roleSystemPrompt({
          role: 'knowledge',
          projectId: PROJECT,
          groupId: 'scn-wiki-group',
          groupName: '시나리오 위키',
          displayName: '시나리오 지식 관리자',
          hubSessionId: HUB,
          sessionId: KM,
          cliPath: CLI,
        }),
        firstPrompt: [
          `저장소 경로는 ${REPO} 이다. src/auth.ts 를 조사해 ${PAGE} 페이지를 verified 로 써라.`,
          '- 제목은 "인증 모듈", module 은 auth 로 한다.',
          '- 본문에 AUTH_MARKER 값을 그대로 적어라.',
          '- 시스템 프롬프트의 wiki write 명령을 그대로 쓰고, --repo 와 --source src/auth.ts 를 넣어라.',
        ].join('\n'),
      })
      requireAgentOk(res, opts.timeoutSec)

      const loaded = await readPage(PROJECT_FOLDER, PAGE)
      if (!loaded.ok) throw new Error(`페이지를 읽지 못했다: ${loaded.error}`)
      const { meta, body } = loaded.page
      if (meta.status !== 'verified') throw new Error(`상태=${meta.status} (verified 기대)`)
      if (loaded.status !== 'verified') throw new Error(`계산된 상태=${loaded.status} reason=${loaded.staleReason ?? 'none'}`)
      if (meta.verifiedCommit !== head) throw new Error(`verified_commit=${meta.verifiedCommit} head=${head}`)
      if (!meta.sourceFiles.includes('src/auth.ts')) throw new Error(`source_files=${JSON.stringify(meta.sourceFiles)}`)
      if (meta.updatedBy !== KM) throw new Error(`updated_by=${meta.updatedBy} (${KM} 기대)`)
      if (!body.includes(marker)) throw new Error('본문에 AUTH_MARKER 값이 없다')
      const logText = readFileSync(join(wikiDir(PROJECT_FOLDER), 'log.md'), 'utf8')
      if (!logText.includes(PAGE)) throw new Error('log.md 에 페이지 기록이 없다')
      pass('knowledge', `page=${PAGE} commit=${head.slice(0, 8)} marker=${marker}`)
    })

    await step('deny', async () => {
      const bodyFile = join(EMPTY, 'denied.md')
      writeFileSync(bodyFile, '거부 확인\n')
      const res = cliRun([
        'wiki',
        'write',
        '--project',
        PROJECT,
        '--writer',
        IMPL,
        '--page',
        'architecture/denied.md',
        '--title',
        '거부 확인',
        '--module',
        'auth',
        '--level',
        '1',
        '--status',
        'draft',
        '--body-file',
        bodyFile,
      ])
      if (res.status !== 1) throw new Error(`exit=${res.status} (1 기대) stderr=${oneLine(res.stderr)}`)
      if (!res.stderr.includes(WIKI_WRITER_ONLY)) throw new Error(`다른 오류: ${oneLine(res.stderr)}`)
      pass('deny', 'exit=1 code=WIKI_WRITER_ONLY')
    })

    await step('implementer', async () => {
      const res = await runAgent({
        role: 'implementer',
        sessionId: IMPL,
        cwd: EMPTY,
        model: opts.model,
        thinking: opts.thinking,
        timeoutSec: opts.timeoutSec,
        systemPrompt: roleSystemPrompt({
          role: 'implementer',
          projectId: PROJECT,
          groupId: 'scn-wiki-group',
          groupName: '시나리오 위키',
          displayName: '시나리오 구현자',
          hubSessionId: HUB,
          sessionId: IMPL,
          cliPath: CLI,
        }),
        firstPrompt: [
          '빈 폴더에서 시작한다. 이 프로젝트의 위키에서 인증 페이지를 찾아라.',
          '1. 시스템 프롬프트의 wiki search 명령으로 "인증" 을 검색한다.',
          '2. 찾은 페이지를 wiki read 로 읽는다.',
          '답의 마지막 줄에 MARKER=<AUTH_MARKER 값> 을 적는다.',
        ].join('\n'),
      })
      requireAgentOk(res, opts.timeoutSec)

      const answers = [...res.stdout.matchAll(/MARKER=([^\s`'"*]+)/g)].map((match) => match[1].trim())
      const last = answers.at(-1)
      if (last !== marker) {
        throw new Error(`MARKER=${last ?? '없음'} (${marker} 기대) (${res.logFile})`)
      }
      pass('implementer', `marker=${marker}`)
    })

    await step('stale', async () => {
      appendFileSync(join(REPO, 'src/auth.ts'), '// stale 확인용 변경\n')
      git(['-c', 'user.name=scenario', '-c', 'user.email=scenario@example.com', 'commit', '-q', '-am', '변경'])
      const res = cliRun(['wiki', 'sync', '--project', PROJECT])
      if (res.status !== 0) throw new Error(`exit=${res.status} stderr=${oneLine(res.stderr)}`)
      const line = res.stdout.split(/\r?\n/).find((entry) => entry.startsWith(PAGE))
      if (line === undefined) throw new Error(`sync 출력에 ${PAGE} 가 없다: ${oneLine(res.stdout)}`)
      pass('stale', `page=${PAGE} reason=${oneLine(line.slice(PAGE.length + 1))}`)
    })
  } catch (error) {
    failure = error instanceof StepError ? { step: error.step, reason: oneLine(error.message) } : null
    if (failure === null) throw error
  }

  if (failure !== null) {
    fail(failure.step, failure.reason)
    process.stdout.write(`RESULT FAIL step=${failure.step} reason=${failure.reason} (${passed}/5)\n`)
    process.stdout.write(`log=${LOG}\n`)
    process.exit(1)
  }
  process.stdout.write(`RESULT PASS (5/5)\n`)
  process.stdout.write(`log=${LOG}\n`)
  process.exit(0)
}

main().catch((error) => {
  process.stderr.write(`${String(error)}\n`)
  process.exit(1)
})
