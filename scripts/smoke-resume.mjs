/**
 * 질문 답변 후 재개 실측(수용기준 26): 임시 레포 → git 워크트리 → 내장 터미널 PTY 세션 실행 →
 * 앱이 쓰는 `resumeSession` 으로 재개 프롬프트를 보내고, 그 문장이 세션 파일에 사용자 메시지로 남는지 본다.
 * 실행: node scripts/smoke-resume.mjs
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'

import { createWorktreeService } from '../src/main/worktree-service.ts'
import { createTerminalManager } from '../src/main/terminal/manager.ts'
import { launchRoleSession } from '../src/main/pi/launch.ts'
import { createPiService } from '../src/main/pi/index.ts'
import { resumePrompt, resumeSession } from '../src/main/harness/resume.ts'
import { emptyRoleModels, ROLE_SLOTS } from '../src/shared/contract/bots.ts'

const MODEL = process.env['SMOKE_MODEL'] ?? 'opencode-go/deepseek-v4.1-flash'
const WAIT_MS = Number(process.env['SMOKE_WAIT_MS'] ?? 180_000)
const stamp = Date.now().toString(36)
const name = `resume-${stamp}`
const branch = `resume/${stamp}`

const results = []
const step = (label, ok, detail) => {
  results.push(ok)
  process.stdout.write(`smoke-resume ${label} ${ok ? 'PASS' : 'FAIL'} ${detail}\n`)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const norm = (value) => value.split(sep).join('/').toLowerCase()

/** 세션 파일에서 사용자 메시지 본문만 꺼낸다. */
function userTexts(filePath) {
  try {
    return readFileSync(filePath, 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '')
      .flatMap((line) => {
        try {
          const record = JSON.parse(line)
          const message = record?.message
          if (message?.role !== 'user') return []
          if (typeof message.content === 'string') return [message.content]
          if (Array.isArray(message.content)) {
            return message.content
              .filter((part) => part?.type === 'text' && typeof part.text === 'string')
              .map((part) => part.text)
          }
          return []
        } catch {
          return []
        }
      })
  } catch {
    return []
  }
}

const tmpRepo = mkdtempSync(join(tmpdir(), 'graph-pi-resume-'))
const tmpGroup = mkdtempSync(join(tmpdir(), 'graph-pi-resume-group-'))
const worktrees = createWorktreeService({ repoPaths: () => [tmpRepo], intervalMs: 3000 })
const terminals = createTerminalManager()
let created = null
let terminalId = ''

try {
  execFileSync('git', ['init', '-q', '-b', 'main', tmpRepo])
  execFileSync('git', ['-C', tmpRepo, 'commit', '-q', '--allow-empty', '-m', 'resume: init'])
  await worktrees.refresh()

  const made = await worktrees.createWorktree({ repoPath: tmpRepo, name, branch, base: 'main', groupFolder: tmpGroup })
  if (!made.ok || made.result.path === '') {
    step('worktree-create', false, made.ok ? '경로 없음' : made.error)
    throw new Error('worktree-create')
  }
  created = made.result
  step('worktree-create', true, `${created.id} ${created.path}`)

  const roleModels = emptyRoleModels()
  for (const slot of ROLE_SLOTS) roleModels[slot] = { model: MODEL, thinking: null }
  const launched = await launchRoleSession(
    { dataDir: join(tmpGroup, 'data'), roleModels, guardExtension: null, createTerminal: (req) => terminals.create(req) },
    {
      role: 'implementer',
      cwd: created.path,
      scope: { projectDir: tmpGroup, groupDir: null, stateDir: join(tmpGroup, 'state') },
      title: 'smoke-resume',
      sessionId: `smoke-resume-${stamp}`,
      firstPrompt: '재개 스모크 시작합니다. 준비되면 짧게 답하세요.',
    },
  )
  if (!launched.ok) {
    step('agent-launch', false, launched.error)
    throw new Error('agent-launch')
  }
  terminalId = launched.result.terminalId
  step('agent-launch', terminalId !== '', terminalId === '' ? 'terminalId 없음' : terminalId)

  const pi = createPiService({})
  let node = null
  const started = Date.now()
  while (Date.now() - started < WAIT_MS) {
    const scanned = await pi.sessions('smoke', [created.path])
    // 세션 파일 경로는 슬러그로 인코딩되므로 worktreeId(cwd) 비교를 먼저 본다.
    node =
      scanned.sessions.find((s) => norm(s.worktreeId) === norm(created.path)) ??
      scanned.sessions.find((s) => norm(s.filePath).includes(norm(created.path))) ??
      null
    if (node !== null) break
    await sleep(3000)
  }
  step('session-node', node !== null, node === null ? '세션 노드 없음' : `id=${node.id.slice(0, 8)}`)

  if (node !== null && terminalId !== '') {
    const at = new Date().toISOString()
    const prompt = resumePrompt({
      type: 'question',
      id: `smoke-resume-${stamp}`,
      groupId: 'smoke',
      seq: 1,
      at,
      schemaVersion: 1,
      writer: 'hub',
      sessionId: node.id,
      sequence: 1,
      questions: [{ header: '재개 확인', question: '계속 진행할까요?', multiSelect: false, options: [] }],
      status: 'answered',
      answer: { '재개 확인': ['계속'] },
      createdAt: at,
      deliveredAt: at,
      answeredAt: at,
      answerAppliedAt: null,
    })
    const sender = {
      sendPrompt: async (id, text) => {
        const sent = await terminals.sendPrompt(id, text)
        return sent.ok ? { ok: true } : { ok: false, error: sent.error }
      },
    }
    const resumed = await resumeSession(sender, { session: node, terminalId, prompt })
    step('resume-send', resumed.ok, resumed.ok ? prompt : String(resumed.error))

    let landed = false
    const sendStart = Date.now()
    while (Date.now() - sendStart < WAIT_MS) {
      landed = userTexts(node.filePath ?? '').some((text) => text.includes(prompt))
      if (landed) break
      await sleep(3000)
    }
    step('resume-in-session-file', landed, landed ? 'user 메시지 확인' : '세션 파일에서 찾지 못함')
  }
} finally {
  if (terminalId !== '') terminals.close(terminalId)
  if (created !== null) {
    let removed = await worktrees.removeWorktree(created, { force: true })
    for (let attempt = 0; attempt < 3 && !removed.ok; attempt += 1) {
      await sleep(2000)
      removed = await worktrees.removeWorktree(created, { force: true })
    }
    step('worktree-remove', removed.ok, removed.ok ? created.id : removed.error)
  }
  terminals.dispose()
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
  const failed = results.filter((ok) => !ok).length
  process.stdout.write(`smoke-resume ${failed === 0 ? 'PASS' : 'FAIL'} (steps=${results.length}, failed=${failed}, tag=${stamp})\n`)
  process.exit(failed === 0 ? 0 : 1)
}
