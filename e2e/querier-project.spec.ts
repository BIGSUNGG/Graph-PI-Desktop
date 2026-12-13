/**
 * 질의자세션 2단계(SPEC-bots): 프로젝트 봇이 프로젝트 범위에서 `create-query` 로 만든 질의자는
 * 프로젝트 폴더에서 읽기 전용으로 돌고, 방 이름은 `Bot/<이름>` 이며, 프로젝트 사이드바 `질의` 묶음·
 * 인스펙터·방 참가자·@ 전달·프로젝트 삭제가 모두 그 기록(`project.querySessions`)을 따른다.
 * 세션 파일·프로젝트 기록·명령 줄을 직접 심고 앱이 읽는 경로만 확인한다(가짜 Orca 의 호출 기록 포함).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  launchProjectApp,
  makeProjectFixture,
  readFakeOrcaCalls,
  type ProjectFixture,
} from './project-fixture.ts'

const SLUG = '-C-project-querier-e2e'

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
  return (JSON.parse(readFileSync(join(fx.data, 'projects.json'), 'utf8')) as { projects: StoredProject[] }).projects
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
  writeSession(fx, new Date(now - 600_000).toISOString(), 'p-bot', project.folder, 'Nimbus 관리')
  writeSession(fx, new Date(now - 300_000).toISOString(), 'p-q1', project.folder, '의존성 조사')
  patchProject(fx, (stored) => {
    stored.botSessionId = 'p-bot'
    stored.querySessions = { 'p-q1': { name: '의존성조사', terminalId: 'term-pq' } }
  })
  return { fx, project: { ...project, botSessionId: 'p-bot', botTerminalId: null, querySessions: { 'p-q1': { name: '의존성조사', terminalId: 'term-pq' } } } }
}

/** 프로젝트 범위 명령 기록 한 줄(pending)을 심고 그 파일 경로를 준다. */
function seedProjectCommand(fx: ProjectFixture, record: Record<string, unknown>): string {
  const dir = join(fx.data, 'projects', 'p1')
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

function sentCalls(fx: ProjectFixture): string[][] {
  return readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send')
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
    await page.getByRole('tab', { name: '보드' }).click()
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
  const { app, page } = await launchProjectApp(fx, { fakeOrca: true })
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

    await expect
      .poll(
        () =>
          sentCalls(fx).some(
            (args) => args.includes('--terminal') && args.includes('term-pq') && args.join(' ').includes('의존성 최신인가'),
          ),
        { timeout: 20_000 },
      )
      .toBe(true)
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
  const { app, page } = await launchProjectApp(fx, { fakeOrca: true })
  try {
    await expect(page.locator('#view-chat')).toBeVisible()
    await expect
      .poll(() => readFileSync(file, 'utf8').trim().split(/\r?\n/u).length, { timeout: 20_000 })
      .toBe(2)
  } finally {
    await app.close()
  }

  const settled = settledLine(file)
  expect(settled.status).toBe('done')
  expect(settled.result ?? '').toContain('name=Bot/결제조사')
  const queriers = readProjects(fx)[0]?.querySessions ?? {}
  const names = Object.values(queriers).map((entry) => entry.name)
  expect(names).toContain('결제조사')
  expect(Object.values(queriers).some((entry) => (entry.terminalId ?? '').startsWith('fake-term-'))).toBe(true)

  // 같은 이름은 봇이 다시 물어도 실패하고, 질의자 수가 늘지 않는다.
  const dup = seedProjectCommand(fx, {
    id: 'cmd-dup',
    action: 'create-query',
    value: '결제조사',
    args: { prompt: '또 만들기' },
  })
  const second = await launchProjectApp(fx, { fakeOrca: true })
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
  const file = seedProjectCommand(fx, {
    id: 'cmd-remove',
    action: 'remove-query',
    target: 'Bot/의존성조사',
  })
  const { app, page } = await launchProjectApp(fx, { fakeOrca: true })
  try {
    await expect
      .poll(() => readFileSync(file, 'utf8').trim().split(/\r?\n/u).length, { timeout: 20_000 })
      .toBe(2)
    await expect(page.locator('[data-project-queriers="p1"]')).toHaveCount(0, { timeout: 20_000 })
  } finally {
    await app.close()
  }

  expect(settledLine(file).status).toBe('done')
  expect(readProjects(fx)[0]?.querySessions).toEqual({})
  expect(
    readFakeOrcaCalls(fx).some((args) => args[0] === 'terminal' && args[1] === 'close' && args.includes('term-pq')),
  ).toBe(true)

  // 삭제할 때도 남아 있는 질의자 터미널을 닫는다(남은 하나를 심고 지운다).
  patchProject(fx, (project) => {
    project.querySessions = { 'p-q1': { name: '의존성조사', terminalId: 'term-pq2' } }
  })
  const removed = seedProjectCommand(fx, { id: 'cmd-noop', action: 'remove-query', target: '없는이름' })
  const { app: app2, page: page2 } = await launchProjectApp(fx, { fakeOrca: true })
  try {
    await expect
      .poll(() => readFileSync(removed, 'utf8').trim().split(/\r?\n/u).length, { timeout: 20_000 })
      .toBe(2)
    await page2.getByRole('button', { name: 'Nimbus 편집' }).click()
    await page2.locator('#dlg-pedit-delete').click()
    await page2.locator('#dlg-pdel-name').fill('Nimbus')
    await page2.locator('#dlg-ok').click()
    await expect(page2.locator('#dialog')).toBeHidden({ timeout: 20_000 })
    await expect
      .poll(
        () =>
          readFakeOrcaCalls(fx).some(
            (args) => args[0] === 'terminal' && args[1] === 'close' && args.includes('term-pq2'),
          ),
        { timeout: 20_000 },
      )
      .toBe(true)
  } finally {
    await app2.close()
  }
})
