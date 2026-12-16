/**
 * 질의자세션 2단계(SPEC-bots): 프로젝트 봇이 프로젝트 범위에서 `create-query` 로 만든 질의자는
 * 프로젝트 폴더에서 읽기 전용으로 돌고, 방 이름은 `Bot/<이름>` 이며, 프로젝트 사이드바 `질의` 묶음·
 * 인스펙터·방 참가자·@ 전달·프로젝트 삭제가 모두 그 기록(`project.querySessions`)을 따른다.
 * 세션 파일·프로젝트 기록·명령 줄을 직접 심고 앱이 읽는 경로만 확인한다. 터미널은 실제 내장 터미널이
 * 가짜 pi(`e2e/fake-terminal-pi.cjs`)를 띄우며, 실행 인자·첫 프롬프트 파일로 전달을 확인한다.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  launchProjectApp,
  makeProjectFixture,
  readFakePiCalls,
  readProjects as readStoredProjects,
  type ProjectFixture,
} from './project-fixture.ts'

const SLUG = '-C-project-querier-e2e'
const STATUS = '전달됨 · 터미널 입력 대기'

type StoredProject = {
  id: string
  folder: string
  botSessionId: string | null
  botTerminalId: string | null
  querySessions: Record<string, { name: string; terminalId: string | null }>
}

function writeSession(fx: ProjectFixture, stamp: string, id: string, cwd: string, title: string): void {
  mkdirSync(join(fx.sessions, SLUG), { recursive: true })
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: title } }),
  ]
  writeFileSync(join(fx.sessions, SLUG, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

function readProjects(fx: ProjectFixture): StoredProject[] {
  return readStoredProjects(fx) as unknown as StoredProject[]
}

function patchProject(fx: ProjectFixture, change: (project: StoredProject) => void): void {
  const file = join(fx.data, 'projects.json')
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { version: number; projects: StoredProject[] }
  for (const project of parsed.projects) change(project)
  writeFileSync(file, JSON.stringify(parsed))
}

/**
 * 프로젝트 `Nimbus`(폴더 `<workspaces>/nimbus`)와 그룹 `login`, 봇 세션 `p-bot`, 질의자 `p-q1`(터미널 `term-pq`) 픽스처.
 * 질의자 기록은 `projects.json` 의 `querySessions` 에 직접 심는다(앱이 만든 결과와 같은 모양).
 */
function projectQuerierFixture(): { fx: ProjectFixture; project: StoredProject } {
  const fx = makeProjectFixture({
    projects: () => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [] }],
    groups: () => [{ id: 'g1', name: 'login', projectId: 'p1', worktreeIds: [] }],
    view: 'chat',
    lastProjectId: 'p1',
    lastGroupId: 'g1',
  })
  const project = { ...(readProjects(fx)[0] as StoredProject) }
  const now = Date.now()
  writeSession(fx, new Date(now - 600_000).toISOString(), 'p-bot', join(project.folder, 'root'), 'Nimbus 관리')
  writeSession(fx, new Date(now - 300_000).toISOString(), 'p-q1', join(project.folder, 'root'), '의존성 조사')
  ageSession(fx, 'p-bot', 10)
  ageSession(fx, 'p-q1', 5)
  patchProject(fx, (stored) => {
    stored.botSessionId = 'p-bot'
    stored.querySessions = { 'p-q1': { name: '의존성조사', terminalId: 'term-pq' } }
  })
  return { fx, project: { ...project, botSessionId: 'p-bot', botTerminalId: null, querySessions: { 'p-q1': { name: '의존성조사', terminalId: 'term-pq' } } } }
}

/** 프로젝트 범위 명령 기록 한 줄(pending)을 심고 그 파일 경로를 준다. */
function seedProjectCommand(fx: ProjectFixture, record: Record<string, unknown>): string {
  const dir = join(fx.workspaces, 'nimbus', 'root', '.graph-pi')
  mkdirSync(dir, { recursive: true })
  const now = new Date().toISOString()
  const line = {
    type: 'command',
    projectId: 'p1',
    seq: 1,
    at: now,
    schemaVersion: 1,
    writer: 'p-bot',
    fromSessionId: 'p-bot',
    target: '',
    value: '',
    args: {},
    status: 'pending',
    result: null,
    createdAt: now,
    executedAt: null,
    ...record,
  }
  const file = join(dir, 'state.jsonl')
  writeFileSync(file, `${JSON.stringify(line)}\n`)
  return file
}

function settledLine(file: string): { status: string; result: string | null } {
  const lines = readFileSync(file, 'utf8').trim().split(/\r?\n/u)
  return JSON.parse(lines[1] ?? '{}') as { status: string; result: string | null }
}

/** 세션 파일의 수정 시각을 늦추다 — 120초 실행 중 창 밖으로 밀어 `실행 중 아님` 상태를 만든다. */
function ageSession(fx: ProjectFixture, id: string, minutesAgo: number): void {
  const dir = join(fx.sessions, SLUG)
  const name = readdirSync(dir).find((file) => file.endsWith(`_${id}.jsonl`))
  if (name === undefined) throw new Error(`세션 파일을 찾지 못했습니다: ${id}`)
  const when = new Date(Date.now() - minutesAgo * 60_000)
  utimesSync(join(dir, name), when, when)
}

type AttachResult =
  | { ok: true; terminalId: string; state: 'running' | 'exited'; snapshot: string; seq: number }
  | { ok: false; reason: 'no-terminal' | 'unknown-session'; error?: string }

async function attach(page: Page, sessionId: string): Promise<AttachResult> {
  return await page.evaluate(async (sid) => {
    const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
    return (await api.invoke('terminal:attach', { sessionId: sid, cols: 120, rows: 40 })) as AttachResult
  }, sessionId)
}

async function terminalInputOk(page: Page, terminalId: string, data = ''): Promise<boolean> {
  return await page.evaluate(
    async ({ id, body }) => {
      const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
      const result = (await api.invoke('terminal:input', { terminalId: id, data: body })) as { ok: boolean }
      return result.ok
    },
    { id: terminalId, body: data },
  )
}

async function invokeResume(page: Page, sessionId: string): Promise<{ ok: boolean; resumed?: boolean; error?: string | null }> {
  return await page.evaluate(async (sid) => {
    const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
    return (await api.invoke('pi:send', { sessionId: sid, text: '', mode: 'resume' })) as { ok: boolean; resumed?: boolean; error?: string | null }
  }, sessionId)
}

async function startTerminal(page: Page, sessionId: string): Promise<string> {
  const result = await invokeResume(page, sessionId)
  expect(result.ok).toBe(true)
  return await expectAttachable(page, sessionId)
}

async function expectAttachable(page: Page, sessionId: string): Promise<string> {
  await expect
    .poll(
      async () => {
        const attached = await attach(page, sessionId)
        return attached.ok ? attached.terminalId : ''
      },
      { timeout: 15_000 },
    )
    .not.toBe('')
  const attached = await attach(page, sessionId)
  if (!attached.ok) throw new Error('터미널이 붙지 않았습니다')
  return attached.terminalId
}

async function expectReceived(page: Page, sessionId: string, text: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const result = await attach(page, sessionId)
        return result.ok ? result.snapshot : ''
      },
      { timeout: 15_000 },
    )
    .toContain(text)
}

/** 재개·역할 시작은 본문을 첫 프롬프트 파일로 넘긴다 — 가짜 pi 의 실행 인자에서 그 파일을 읽는다. */
function promptTexts(fx: ProjectFixture): string[] {
  return readFakePiCalls(fx).flatMap((call) =>
    call.argv
      .filter((arg) => arg.startsWith('@'))
      .map((arg) => arg.slice(1))
      .filter((file) => existsSync(file))
      .map((file) => readFileSync(file, 'utf8')),
  )
}

function callsForSession(fx: ProjectFixture, sessionId: string): ReturnType<typeof readFakePiCalls> {
  return readFakePiCalls(fx).filter((call) => {
    const index = call.argv.indexOf('--session-id')
    return call.argv[index + 1] === sessionId || call.argv.some((arg) => arg.includes(`_${sessionId}.jsonl`))
  })
}

/** 사이드바에서 봇 질의자를 골라 대화 화면 입력창을 준다. */
async function openBotQuerierChat(page: Page): Promise<Locator> {
  await page.locator('[data-project-queriers="p1"] .wt-sess').getByText('Bot/의존성조사').click()
  const box = page.locator('#view-chat textarea')
  await expect(box).toBeEditable({ timeout: 20_000 })
  return box
}

test('프로젝트 봇 질의자는 사이드바 `질의` 묶음·인스펙터에 Bot/<이름> 으로 보이고 보드에는 서지 않는다', async () => {
  const { fx, project } = projectQuerierFixture()
  const { app, page } = await launchProjectApp(fx)
  try {
    const bundle = page.locator('[data-project-queriers="p1"]')
    await expect(bundle).toBeVisible({ timeout: 20_000 })
    await expect(bundle.locator('.wt-row')).toContainText('질의')
    await expect(bundle.locator('.wt-row b')).toHaveText('1')
    await expect(bundle.locator('.wt-sess')).toContainText('Bot/의존성조사')

    // 프로젝트 질의자는 보드의 질의 열(그룹 질의자)에 서지 않는다.
    await expect(page.locator('#view-board')).toBeVisible()
    await expect(page.locator('[data-querier-column="true"]')).toHaveCount(0)

    await bundle.locator('.wt-sess').getByText('Bot/의존성조사').click()
    const note = page.locator('[data-querier-note="true"]')
    await expect(note).toBeVisible()
    await expect(note).toContainText('읽기 전용')
    await expect(note).toContainText('워크트리 없음')
    // 인스펙터는 프로젝트 폴더와 만든 쪽을 적는다(그룹 질의자에게는 없는 정보).
    await expect(note).toContainText(`폴더 ${project.folder}`)
    await expect(note).toContainText('만든 쪽 Bot')
  } finally {
    await app.close()
  }
})

test('방 참가자·@ 후보에 Bot/<이름> 이 서고 @ 로 보낸 메시지가 그 질의자 터미널로 간다', async () => {
  const { fx } = projectQuerierFixture()
  const { app, page } = await launchProjectApp(fx, { startView: 'chat' })
  try {
    await expect(page.locator('#room-parts')).toContainText('Bot/의존성조사', { timeout: 20_000 })
    const input = page.locator('#room-input')
    await input.click()
    await input.pressSequentially('@의')
    await expect(page.locator('#room-menu').getByRole('option')).toContainText('@Bot/의존성조사')
    await page.keyboard.press('Escape')

    await input.fill('@Bot/의존성조사 이 저장소 의존성 최신인가?')
    await input.press('Enter')
    await expect(page.locator('#room-log')).toContainText('@Bot/의존성조사 이 저장소 의존성 최신인가?')

    await expect.poll(() => promptTexts(fx).some((text) => text.includes('의존성 최신인가')), { timeout: 20_000 }).toBe(true)
    await expect.poll(() => callsForSession(fx, 'p-q1').length, { timeout: 20_000 }).toBeGreaterThan(0)
    await expect.poll(() => readProjects(fx)[0]?.querySessions['p-q1']?.terminalId ?? null).not.toBeNull()
  } finally {
    await app.close()
  }
})

test('프로젝트 봇의 create-query 가 프로젝트 질의자를 만들고 이름이 겹치면 실패로 남는다', async () => {
  const { fx } = projectQuerierFixture()
  const file = seedProjectCommand(fx, {
    id: 'cmd-create',
    action: 'create-query',
    value: '결제조사',
    args: { prompt: '결제 코드가 어디 있나?' },
  })
  const { app, page } = await launchProjectApp(fx, { startView: 'chat' })
  try {
    await expect(page.locator('#view-chat')).toBeVisible()
    await expect
      .poll(() => readFileSync(file, 'utf8').trim().split(/\r?\n/u).length, { timeout: 20_000 })
      .toBe(2)
    const created = Object.keys(readProjects(fx)[0]?.querySessions ?? {}).find((key) => key !== 'p-q1') ?? ''
    await expect.poll(() => readFakePiCalls(fx).some((call) => {
      const index = call.argv.indexOf('--session-id')
      return call.argv[index + 1] === created
    }), { timeout: 20_000 }).toBe(true)
  } finally {
    await app.close()
  }

  const settled = settledLine(file)
  expect(settled.status).toBe('done')
  expect(settled.result ?? '').toContain('name=Bot/결제조사')
  const queriers = readProjects(fx)[0]?.querySessions ?? {}
  const names = Object.values(queriers).map((entry) => entry.name)
  expect(names).toContain('결제조사')
  const createdId = Object.keys(queriers).find((key) => queriers[key]?.name === '결제조사')
  expect(createdId).toBeTruthy()
  expect(queriers[createdId as string]?.terminalId).toMatch(/\S/)
  expect(queriers[createdId as string]?.terminalId).not.toContain('fake-term')
  await expect.poll(() => promptTexts(fx).some((text) => text.includes('결제 코드가 어디 있나?')), { timeout: 20_000 }).toBe(true)

  // 같은 이름은 봇이 다시 물어도 실패하고, 질의자 수가 늘지 않는다.
  const dup = seedProjectCommand(fx, {
    id: 'cmd-dup',
    action: 'create-query',
    value: '결제조사',
    args: { prompt: '또 만들기' },
  })
  const second = await launchProjectApp(fx, { startView: 'chat' })
  try {
    await expect
      .poll(() => readFileSync(dup, 'utf8').trim().split(/\r?\n/u).length, { timeout: 20_000 })
      .toBe(2)
  } finally {
    await second.app.close()
  }
  const failed = settledLine(dup)
  expect(failed.status).not.toBe('done')
  expect(failed.result ?? '').toContain('이미 있는 질의자입니다')
  expect(Object.keys(readProjects(fx)[0]?.querySessions ?? {})).toHaveLength(2)
})

test('프로젝트 봇의 remove-query 가 질의자를 지우고 터미널을 닫으며, 프로젝트 삭제도 남은 터미널을 닫는다', async () => {
  const { fx } = projectQuerierFixture()
  const { app, page } = await launchProjectApp(fx, { startView: 'chat' })
  try {
    await expect(page.locator('[data-project-queriers="p1"]')).toBeVisible({ timeout: 20_000 })
    const liveTerm = await startTerminal(page, 'p-q1')
    const file = seedProjectCommand(fx, { id: 'cmd-remove', action: 'remove-query', target: 'Bot/의존성조사' })
    await expect
      .poll(() => readFileSync(file, 'utf8').trim().split(/\r?\n/u).length, { timeout: 20_000 })
      .toBe(2)
    expect(settledLine(file).status).toBe('done')
    await expect.poll(() => Object.keys(readProjects(fx)[0]?.querySessions ?? {}).length).toBe(0)
    await expect.poll(() => terminalInputOk(page, liveTerm, ''), { timeout: 10_000 }).toBe(false)
  } finally {
    await app.close()
  }

  // 삭제할 때도 남아 있는 질의자 터미널을 닫는다(질의자 기록을 되살리고 실제 터미널을 띄운 뒤 지운다).
  patchProject(fx, (project) => {
    project.querySessions = { 'p-q1': { name: '의존성조사', terminalId: null } }
  })
  const { app: app2, page: page2 } = await launchProjectApp(fx, { startView: 'chat' })
  try {
    await expect(page2.locator('[data-project-queriers="p1"]')).toBeVisible({ timeout: 20_000 })
    const term = await startTerminal(page2, 'p-q1')
    await page2.getByRole('button', { name: 'Nimbus 편집' }).click()
    await page2.locator('#dlg-pedit-delete').click()
    await page2.locator('#dlg-pdel-name').fill('Nimbus')
    await page2.locator('#dlg-ok').click()
    await expect(page2.locator('#dialog')).toBeHidden({ timeout: 20_000 })
    await expect.poll(() => terminalInputOk(page2, term, ''), { timeout: 20_000 }).toBe(false)
  } finally {
    await app2.close()
  }
})

test('실행 중으로 보이지 않아도 봇 질의자의 터미널이 살아 있으면 묻지 않고 보낸다', async () => {
  const { fx } = projectQuerierFixture()
  const { app, page } = await launchProjectApp(fx, { startView: 'chat' })
  try {
    const termId = await startTerminal(page, 'p-q1')
    expect(termId).not.toBe('')
    ageSession(fx, 'p-q1', 5)
    const box = await openBotQuerierChat(page)
    await box.fill('의존성 확인')
    await box.press('Enter')
    await expect(page.locator('#view-chat .composer .status')).toHaveText(STATUS)
    await expect(page.locator('#dialog')).toHaveCount(0)
    await expectReceived(page, 'p-q1', 'FAKE_PI_RECV:의존성 확인')
  } finally {
    await app.close()
  }
})

test('봇 질의자의 `재개하고 보내기` 가 동시에 두 번 와도 터미널은 한 번만 띄운다', async () => {
  const { fx } = projectQuerierFixture()
  ageSession(fx, 'p-q1', 5)
  const { app, page } = await launchProjectApp(fx, { startView: 'chat' })
  try {
    await expect(page.locator('[data-project-queriers="p1"]')).toBeVisible({ timeout: 20_000 })
    const results = await page.evaluate(async (sessionId) => {
      const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
      return await Promise.all([
        api.invoke('pi:send', { sessionId, text: '첫 번째 글', mode: 'resume' }),
        api.invoke('pi:send', { sessionId, text: '두 번째 글', mode: 'resume' }),
      ])
    }, 'p-q1')
    // 먼저 줄을 선 호출만 재개하고, 나머지는 그 터미널로 보낸다(`resumed` 없음).
    expect(results).toHaveLength(2)
    expect(results).toEqual(expect.arrayContaining([{ ok: true, error: null, resumed: true }, { ok: true, error: null }]))

    await expect.poll(() => callsForSession(fx, 'p-q1').length, { timeout: 20_000 }).toBe(1)
    const handle = readProjects(fx)[0]?.querySessions['p-q1']?.terminalId ?? ''
    expect(handle).toMatch(/\S/)
    expect(handle).not.toContain('fake-term')
    await expect.poll(() => promptTexts(fx).some((text) => text.includes('첫 번째 글'))).toBe(true)
    await expectReceived(page, 'p-q1', 'FAKE_PI_RECV:두 번째 글')
  } finally {
    await app.close()
  }
})

test('실행 중인 봇 질의자의 터미널이 닫혔으면 기록을 지우고 재개만 권한다', async () => {
  const { fx } = projectQuerierFixture()
  const { app, page } = await launchProjectApp(fx, { startView: 'chat' })
  try {
    const termId = await startTerminal(page, 'p-q1')
    await page.evaluate(
      async (id) => {
        const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
        await api.invoke('terminal:input', { terminalId: id, data: 'exit\r' })
      },
      termId,
    )
    await expect
      .poll(async () => {
        const result = await attach(page, 'p-q1')
        return result.ok ? result.state : 'gone'
      }, { timeout: 15_000 })
      .not.toBe('running')

    const box = await openBotQuerierChat(page)
    await box.fill('의존성 확인')
    await box.press('Enter')
    const dialog = page.locator('#dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: '재개하고 보내기' })).toBeVisible()
    // 닫힌 터미널은 기록에서 지웠으므로 `그대로 보내기` 선택지를 주지 않는다.
    await expect(dialog.getByRole('button', { name: '터미널에 그대로 보내기' })).toHaveCount(0)
    await expect.poll(() => readProjects(fx)[0]?.querySessions['p-q1']?.terminalId).toBe(null)
  } finally {
    await app.close()
  }
})
