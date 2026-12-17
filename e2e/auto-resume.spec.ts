/**
 * ADR-0024 자동 이어하기 e2e.
 * 1) 창을 닫고 다시 켜면 실행 중이던 세션을 자동으로 이어하고, 실패한 항목은 카드의 다시 시도로 살아난다.
 * 2) 앱이 꺼질 때 실행 중이던 세션(continue·custom-message 두 경로)을 실제 런처로 다시 이어한다.
 * 모델은 로컬 가짜 completions 서버(fake-model-server.ts)로 응답하므로 네트워크·자격 증명이 필요 없다.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { startFakeModelServer, type FakeModelServer } from './fake-model-server.ts'
import { fixtureWorktreeId, launchProjectApp, makeProjectFixture, type ProjectFixture } from './project-fixture.ts'
import { AUTO_RESUME_PROMPT } from '../src/main/session/auto-resume.ts'

const PROJECT_ID = 'p_auto'
const GROUP_ID = 'g_auto'
const SLUG = 'auto-slug'
const CONTINUE_ID = '11111111-1111-4111-8111-111111111111'
const CUSTOM_ID = '22222222-2222-4222-8222-222222222222'

type RunningRecord = {
  sessionId: string
  role: string
  modelSlot: string | null
  title: string
  cwd: string
  scope: { projectDir: string; groupDir: string | null; stateDir: string }
  startedAt: string
  model?: string
  thinking?: string
}

function fixtureForAutoResume() {
  return makeProjectFixture({
    projects: () => [{ id: PROJECT_ID, name: 'Auto', slug: SLUG, repos: [] }],
    groups: () => [
      {
        id: GROUP_ID,
        name: 'auto',
        projectId: PROJECT_ID,
        worktreeIds: ['wt1'],
        sessionRoles: { [CONTINUE_ID]: 'implementer', [CUSTOM_ID]: 'implementer' },
      },
    ],
    lastProjectId: PROJECT_ID,
    lastGroupId: GROUP_ID,
    view: 'chat',
  })
}

function projectFolder(fx: ProjectFixture): string {
  return join(fx.data, 'projects', SLUG)
}

function groupFolder(fx: ProjectFixture): string {
  return join(projectFolder(fx), `group_${GROUP_ID}`)
}

function writeFakeModels(fx: ProjectFixture, server: FakeModelServer): void {
  mkdirSync(join(fx.data, 'pi'), { recursive: true })
  writeFileSync(
    join(fx.data, 'pi', 'models.json'),
    JSON.stringify({
      providers: {
        fake: {
          baseUrl: server.baseUrl,
          api: 'openai-completions',
          apiKey: 'fake-key',
          models: [{ id: 'echo' }],
        },
      },
    }),
  )
}

function writeSessionLine(lines: string[]): string {
  return lines.join('\n') + '\n'
}

function sessionHeader(id: string, cwd: string): string {
  return JSON.stringify({
    type: 'session',
    version: 3,
    id,
    cwd,
    timestamp: '2026-01-01T00:00:00.000Z',
  })
}

function userLine(id: string, parentId: string | null, text: string): string {
  return JSON.stringify({
    type: 'message',
    id,
    parentId,
    timestamp: '2026-01-01T00:00:01.000Z',
    message: { role: 'user', content: text, timestamp: 1767225601000 },
  })
}

function assistantLine(id: string, parentId: string | null, text: string): string {
  return JSON.stringify({
    type: 'message',
    id,
    parentId,
    timestamp: '2026-01-01T00:00:02.000Z',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text }],
      api: 'openai-completions',
      provider: 'fake',
      model: 'echo',
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'stop',
      timestamp: 1767225602000,
    },
  })
}

function seedSessionFile(
  fx: ProjectFixture,
  id: string,
  cwd: string,
  records: readonly ('user' | 'assistant')[],
  texts: Partial<Record<'user' | 'assistant', string>> = {},
): void {
  const dir = join(fx.data, 'pi', 'sessions', 'project')
  mkdirSync(dir, { recursive: true })
  const lines = [sessionHeader(id, cwd)]
  let parent: string | null = null
  let index = 0
  for (const role of records) {
    index += 1
    const entryId = `e${index}`
    lines.push(
      role === 'user'
        ? userLine(entryId, parent, texts.user ?? '이전 작업을 계속해줘')
        : assistantLine(entryId, parent, texts.assistant ?? '완료'),
    )
    parent = entryId
  }
  writeFileSync(join(dir, `2026-01-01T00-00-00-000Z_${id}.jsonl`), writeSessionLine(lines))
}

function seedRunning(fx: ProjectFixture, records: readonly RunningRecord[]): void {
  writeFileSync(join(fx.data, 'running-sessions.json'), JSON.stringify({ version: 1, sessions: records }))
}

function readRunning(fx: ProjectFixture): RunningRecord[] {
  const file = join(fx.data, 'running-sessions.json')
  if (!existsSync(file)) return []
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { sessions?: RunningRecord[] }
  return parsed.sessions ?? []
}

function readLaunchConfig(fx: ProjectFixture, sessionId: string): Record<string, unknown> {
  const file = join(groupFolder(fx), '.graph-pi', 'launch', sessionId, 'launch.json')
  if (!existsSync(file)) return {}
  return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
}

async function waitFor<T>(
  label: string,
  probe: () => T | null | undefined | false,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = probe()
    if (value !== null && value !== undefined && value !== false) return value
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`${label}: ${timeoutMs}ms 안에 조건이 만족되지 않았습니다`)
}

function findSessionFile(fx: ProjectFixture, sessionId: string): string | null {
  const root = join(fx.data, 'pi', 'sessions')
  if (!existsSync(root)) return null
  const stack = [root]
  while (stack.length > 0) {
    const dir = stack.pop() as string
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) stack.push(path)
      else if (entry.name.toLowerCase().endsWith(`_${sessionId.toLowerCase()}.jsonl`)) return path
    }
  }
  return null
}

function writeRoleModels(fx: ProjectFixture): void {
  const file = join(fx.data, 'app-settings.json')
  const settings = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  settings.roleModels = { implementer: { model: 'fake/echo', thinking: 'off' } }
  writeFileSync(file, JSON.stringify(settings))
}

test('닫았다 다시 켜면 이어하고, 실패한 세션은 다시 시도로 살아난다', async () => {
  const server = await startFakeModelServer()
  const fx = fixtureForAutoResume()
  writeFakeModels(fx, server)
  let app = await launchProjectApp(fx, { startView: 'chat' })
  try {
    const wtId = fixtureWorktreeId(fx, 'wt1')
    const started = await app.page.evaluate(
      async ({ groupId, worktreeId }) => {
        const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
        return api.invoke('pi:start', {
          groupId,
          worktreeId,
          title: '종료 전 작업',
          model: 'fake/echo',
          prompt: '종료 전 작업',
        })
      },
      { groupId: GROUP_ID, worktreeId: wtId },
    )
    expect(started).toMatchObject({ ok: true })
    const record = await waitFor('running record', () =>
      readRunning(fx).find((item) => item.title === '종료 전 작업'),
    )
    const sessionId = record.sessionId
    await waitFor('first assistant reply in session file', () => {
      const file = findSessionFile(fx, sessionId)
      if (file === null) return false
      const text = readFileSync(file, 'utf8')
      return text.includes('"role":"assistant"') && text.includes('OK') ? file : false
    })
    expect(record.model).toBe('fake/echo')
    await app.app.close()
    app = null as unknown as typeof app

    // 앱이 꺼질 때 실행 중이던 세션 기록이 남아 있어야 한다.
    expect(readRunning(fx).some((item) => item.sessionId === sessionId)).toBe(true)

    // 첫 자동 이어하기를 실패시키려고 세션 파일 폴더를 잠시 치운다.
    const sessionsRoot = join(fx.data, 'pi', 'sessions')
    const parked = join(fx.base, 'sessions-parked')
    renameSync(sessionsRoot, parked)

    const second = await launchProjectApp(fx, { startView: 'chat' })
    app = second
    const item = second.page.locator(`[data-resume-session="${sessionId}"]`)
    await expect(item).toHaveAttribute('data-state', 'failed', { timeout: 20_000 })
    await expect(item).toContainText('재개할 세션 파일을 찾지 못했습니다')

    // 파일을 돌려놓고 카드의 다시 시도를 누르면 실제 런처가 이어한다.
    if (existsSync(sessionsRoot)) {
      // 앱이 빈 폴더를 만들었으면 그 안으로 옮긴다(Windows rename 은 빈 대상 폴더를 덮지 않는다).
      for (const entry of readdirSync(parked)) renameSync(join(parked, entry), join(sessionsRoot, entry))
      rmSync(parked, { recursive: true, force: true })
    } else {
      renameSync(parked, sessionsRoot)
    }

    await item.getByRole('button', { name: '재시도' }).click()
    await expect(item).toHaveAttribute('data-state', 'done', { timeout: 30_000 })

    const config = readLaunchConfig(fx, sessionId)
    expect(config['resume']).toMatchObject({ mode: 'custom-message', message: AUTO_RESUME_PROMPT })
    expect(config['model']).toBe('fake/echo')
    await server.waitForRequest((request) => request.body.includes(AUTO_RESUME_PROMPT), 30_000)
  } finally {
    if (app !== null) await app.app.close().catch(() => undefined)
    await server.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('U7 앱이 꺼질 때 실행 중이던 세션을 continue·custom-message 두 경로로 이어한다', async () => {
  const server = await startFakeModelServer()
  const fx = fixtureForAutoResume()
  writeFakeModels(fx, server)
  writeRoleModels(fx)
  const wtPath = join(fx.base, 'wt', 'wt1')
  const continueId = CONTINUE_ID
  const customId = CUSTOM_ID
  seedSessionFile(fx, continueId, wtPath, ['user'], { user: '계속 진행해줘' })
  seedSessionFile(fx, customId, wtPath, ['user', 'assistant'], { user: '시작', assistant: '완료' })
  const scope = { projectDir: projectFolder(fx), groupDir: groupFolder(fx), stateDir: groupFolder(fx) }
  seedRunning(fx, [
    {
      sessionId: continueId,
      role: 'implementer',
      modelSlot: 'implementer',
      title: '계속 세션',
      cwd: wtPath,
      scope,
      startedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      sessionId: customId,
      role: 'implementer',
      modelSlot: 'implementer',
      title: '메시지 세션',
      cwd: wtPath,
      scope,
      startedAt: '2026-01-01T00:00:00.000Z',
    },
  ])

  const { app, page } = await launchProjectApp(fx, { startView: 'chat' })
  try {
    await expect(page.locator('[data-resume-card]')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator(`[data-resume-session="${continueId}"]`)).toHaveAttribute('data-state', 'done', {
      timeout: 30_000,
    })
    await expect(page.locator(`[data-resume-session="${customId}"]`)).toHaveAttribute('data-state', 'done', {
      timeout: 30_000,
    })

    expect(readLaunchConfig(fx, continueId)['resume']).toMatchObject({
      mode: 'continue',
      message: AUTO_RESUME_PROMPT,
    })
    expect(readLaunchConfig(fx, customId)['resume']).toMatchObject({
      mode: 'custom-message',
      message: AUTO_RESUME_PROMPT,
    })

    // 실제 런처가 가짜 모델에 보낸 요청으로 두 경로를 확인한다.
    await server.waitForRequest((request) => request.body.includes('계속 진행해줘'), 30_000)
    await server.waitForRequest(
      (request) => request.body.includes(AUTO_RESUME_PROMPT) && !request.body.includes('계속 진행해줘'),
      30_000,
    )

    // custom-message 경로는 세션 파일에 app-resume 기록을 남긴다. continue 경로는 새 사용자 메시지를 넣지 않는다.
    const customFile = findSessionFile(fx, customId)
    expect(customFile).not.toBeNull()
    const customText = readFileSync(customFile as string, 'utf8')
    expect(customText).toContain('"customType":"app-resume"')
    expect(customText).toContain(AUTO_RESUME_PROMPT)
    const continueFile = findSessionFile(fx, continueId)
    expect(continueFile).not.toBeNull()
    const continueText = readFileSync(continueFile as string, 'utf8')
    expect(continueText).not.toContain('"customType":"app-resume"')
  } finally {
    await app.close()
    await server.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})
