/**
 * 통합 스모크: 임시 레포 → git 워크트리 → Pi 세션 실행 → 앱 계약 계층(createPiService)이
 * 세션 노드(모델·시작 시각·마지막 활동·토큰)를 읽는지 확인 → 자원 정리(잔여 0).
 *
 * 근거: docs/30-specs/SPEC-mvp-acceptance.md (14·20행), docs/40-guides/build-and-verify.md
 * 실행: npm run smoke:integration
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'

import { createWorktreeService } from '../src/main/worktree-service.ts'
import { createPiService } from '../src/main/pi/index.ts'

const MODEL = process.env['SMOKE_MODEL'] ?? 'opencode-go/deepseek-v4.1-flash'
const NODE_WAIT_MS = Number(process.env['SMOKE_WAIT_MS'] ?? 240_000)
const stamp = Date.now().toString(36)
const name = `smoke-${stamp}`
const branch = `smoke/${stamp}`

const results = []
function step(label, ok, detail) {
  results.push({ label, ok, detail })
  process.stdout.write(`smoke-integration ${label} ${ok ? 'PASS' : 'FAIL'} ${detail}\n`)
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

const norm = (value) => value.split(sep).join('/').toLowerCase()

async function waitForNode(pi, cwd) {
  const started = Date.now()
  let last = null
  while (Date.now() - started < NODE_WAIT_MS) {
    const scanned = await pi.sessions('smoke', [cwd])
    last = scanned
    const node = scanned.sessions.find(
      (session) => norm(session.worktreeId) === norm(cwd) || norm(session.filePath).includes(norm(cwd)),
    )
    if (node !== undefined) return node
    await sleep(3000)
  }
  return { warnings: last?.warnings ?? [] }
}

const tmpRepo = mkdtempSync(join(tmpdir(), 'graph-pi-smoke-'))
const tmpGroup = mkdtempSync(join(tmpdir(), 'graph-pi-smoke-group-'))
const worktrees = createWorktreeService({ repoPaths: () => [tmpRepo], intervalMs: 3000 })
let created = null

try {
  execFileSync('git', ['init', '-q', '-b', 'main', tmpRepo])
  writeFileSync(join(tmpRepo, 'README.md'), 'smoke repo\n')
  execFileSync('git', ['-C', tmpRepo, 'add', '-A'])
  execFileSync('git', ['-C', tmpRepo, '-c', 'user.email=smoke@example.com', '-c', 'user.name=Smoke', 'commit', '-q', '-m', 'smoke: init'])
  step('temp-repo', true, tmpRepo)
  await worktrees.refresh()

  const createdRes = await worktrees.createWorktree({ repoPath: tmpRepo, name, branch, base: 'main', groupFolder: tmpGroup })
  if (!createdRes.ok) {
    step('worktree-create', false, createdRes.error)
    process.exitCode = 1
  } else {
    created = createdRes.result
    step('worktree-create', created.path !== '', `${created.id} ${created.path}`)
    if (created.path === '') process.exitCode = 1
  }

  if (created !== null && created.path !== '') {
    try {
      const args = ['-p', '--model', MODEL, '--no-tools', '--name', 'smoke', 'ok 이라고만 답해줘.']
      if (process.platform === 'win32') {
        execFileSync('cmd.exe', ['/c', 'pi', ...args], { cwd: created.path, encoding: 'utf8', timeout: 240_000 })
      } else {
        execFileSync('pi', args, { cwd: created.path, encoding: 'utf8', timeout: 240_000 })
      }
      step('agent-launch', true, `pi -p (${MODEL})`)
    } catch (error) {
      step('agent-launch', false, String(error.message).slice(0, 160))
      process.exitCode = 1
    }

    const pi = createPiService({})
    const node = await waitForNode(pi, created.path)
    const nodeOk = typeof node.id === 'string' && node.id !== ''
    if (!nodeOk) {
      step('session-node', false, `${NODE_WAIT_MS}ms 안에 세션 노드를 찾지 못함`)
      process.exitCode = 1
    } else {
      const hasModel = typeof node.model === 'string' && node.model !== ''
      const started = Date.parse(node.startedAt)
      const last = Date.parse(node.lastActivityAt)
      const hasTokens = typeof node.usage.input === 'number' && typeof node.usage.output === 'number'
      step('session-node', true, `id=${node.id.slice(0, 8)} state=${node.state} messages-file=${node.filePath !== ''}`)
      step('session-fields', hasModel && Number.isFinite(started) && Number.isFinite(last), `model=${node.model} started=${node.startedAt} last=${node.lastActivityAt}`)
      step('session-usage', hasTokens && node.usage.input >= 0 && node.usage.output >= 0, `input=${node.usage.input} output=${node.usage.output} cacheRead=${node.usage.cacheRead}`)
      const read = await pi.messages(node.id)
      step('session-messages', read.messages.length > 0, `messages=${read.messages.length} warnings=${read.warnings.length}`)
      if (!hasModel || !Number.isFinite(started) || !hasTokens || read.messages.length === 0) process.exitCode = 1
    }
  }
} finally {
  if (created !== null) {
    let removed = await worktrees.removeWorktree(created, { force: true })
    for (let attempt = 0; attempt < 4 && !removed.ok; attempt += 1) {
      await sleep(2000)
      removed = await worktrees.removeWorktree(created, { force: true })
    }
    step('worktree-remove', removed.ok, removed.ok ? created.id : removed.error)
    await worktrees.refresh()
    const left = worktrees.get().worktrees.filter((w) => w.id === created.id || w.path === created.path)
    step('no-leftover', left.length === 0, `remaining=${left.length}`)
    if (!removed.ok || left.length > 0) process.exitCode = 1
  }
  worktrees.stop()
  for (const dir of [tmpRepo, tmpGroup]) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        rmSync(dir, { recursive: true, force: true })
        break
      } catch {
        await sleep(2000)
      }
    }
  }
  const failed = results.filter((r) => !r.ok).length
  process.stdout.write(`smoke-integration ${failed === 0 ? 'PASS' : 'FAIL'} (steps=${results.length}, failed=${failed})\n`)
}
