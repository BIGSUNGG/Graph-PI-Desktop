/**
 * 시작 화면과 첫 실행 초기화.
 * - 앱은 항상 대화 화면으로 시작한다(적재 중 사용자가 고른 화면은 지킨다).
 * - 표식(`layout-v3`)이 없는 첫 실행은 옛 기록을 한 번 지우고 `view` 를 `chat` 으로 덮는다. 두 번째 실행은 유지한다.
 * 격리 데이터(공용 시드: e2e/project-fixture.ts)로 띄우며 외부 CLI·저장소를 건드리지 않는다.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchProjectApp, makeProjectFixture, type ProjectFixture, type SeedOptions } from './project-fixture.ts'

type Opened = Awaited<ReturnType<typeof launchProjectApp>>
type SettingsApi = { api: { invoke(channel: string, request?: unknown): Promise<{ view: string }> } }
type RawSettingsApi = { api: { invoke(channel: string, request?: unknown): Promise<unknown> } }

function storedView(fx: ProjectFixture): string | undefined {
  return (JSON.parse(readFileSync(join(fx.data, 'app-settings.json'), 'utf8')) as { view?: string }).view
}

function savedView(page: Page): Promise<string> {
  return page.evaluate(async () => (await (window as unknown as SettingsApi).api.invoke('app:settings:get')).view)
}

async function withApp(
  seed: SeedOptions,
  run: (page: Page, fx: ProjectFixture, app: ElectronApplication) => Promise<void>,
  prepare?: (fx: ProjectFixture) => void,
  options: { keepMarker?: boolean } = {},
): Promise<void> {
  const fx = makeProjectFixture(seed)
  if (options.keepMarker !== true) rmSync(join(fx.data, 'layout-v3'), { force: true })
  if (prepare !== undefined) prepare(fx)
  let opened: Opened | undefined
  try {
    opened = await launchProjectApp(fx, { startView: 'chat' })
    await run(opened.page, fx, opened.app)
  } finally {
    await opened?.app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
}

function emptyDataFolder(fx: ProjectFixture): void {
  for (const file of ['projects.json', 'groups.json', 'app-settings.json']) rmSync(join(fx.data, file))
}

const NOTHING: SeedOptions = { projects: () => [], groups: () => [] }
const ONE_PROJECT: SeedOptions = {
  projects: (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }],
  groups: () => [],
  lastProjectId: 'p1',
  view: 'board',
}

test('빈 데이터로 시작하면 대화 화면이 열리고 레일에 대화 버튼이 없다', async () => {
  await withApp(
    NOTHING,
    async (page, fx) => {
      const create = page.locator('#view-chat').getByRole('button', { name: '새 프로젝트' })
      await expect(create).toBeVisible()
      await expect(create).toHaveId('room-project-new')
      const board = page.getByRole('tab', { name: '보드' })
      await expect(board).toHaveAttribute('aria-selected', 'false')
      await expect(page.getByRole('tab', { name: '대화' })).toHaveCount(0)
      await expect(page.locator('#view-board')).toHaveCount(0)
      await expect(page.locator('.banner')).toHaveCount(0)
      await create.click()
      await expect(page.locator('#dialog .dialog > h2')).toHaveText('새 프로젝트')
      await expect.poll(() => storedView(fx)).toBe('chat')
    },
    emptyDataFolder,
  )
})

test('저장된 화면이 보드이고 프로젝트가 있어도 대화로 시작하고 저장값을 대화로 덮는다', async () => {
  await withApp(ONE_PROJECT, async (page, fx) => {
    await expect(page.locator('#view-chat')).toBeVisible()
    await expect(page.locator('#view-board')).toHaveCount(0)
    await expect(page.getByRole('tab', { name: '보드' })).toHaveAttribute('aria-selected', 'false')
    await expect.poll(() => storedView(fx)).toBe('chat')
  })
})

test('첫 실행 초기화는 한 번만 일어나고 두 번째 실행은 새 기록을 유지한다', async () => {
  const fx = makeProjectFixture(ONE_PROJECT)
  rmSync(join(fx.data, 'layout-v3'), { force: true })
  // 첫 실행 전 옛 기록과 표식 없는 상태
  writeFileSync(join(fx.data, 'terminal-layout.json'), JSON.stringify({ version: 1, root: { type: 'leaf', sessions: ['old'] } }))
  const first = await launchProjectApp(fx, { startView: 'chat' })
  try {
    await expect(first.page.locator('#view-chat')).toBeVisible()
    await expect.poll(() => existsSync(join(fx.data, 'layout-v3'))).toBe(true)
    expect(existsSync(join(fx.data, 'terminal-layout.json'))).toBe(false)
    expect(existsSync(join(fx.data, 'groups.json'))).toBe(false)
    expect(storedView(fx)).toBe('chat')
  } finally {
    await first.app.close()
  }
  // 첫 실행 뒤 남긴 기록은 두 번째 실행에서 지워지지 않는다.
  writeFileSync(join(fx.data, 'terminal-layout.json'), JSON.stringify({ version: 1, root: null }))
  const second = await launchProjectApp(fx, { startView: 'chat' })
  try {
    await expect(second.page.locator('#view-chat')).toBeVisible()
    expect(existsSync(join(fx.data, 'terminal-layout.json'))).toBe(true)
  } finally {
    await second.app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

async function holdSettings(page: Page, app: ElectronApplication): Promise<void> {
  const settings = await page.evaluate(() => (window as unknown as RawSettingsApi).api.invoke('app:settings:get'))
  await app.evaluate(({ ipcMain }, value) => {
    const holder = globalThis as { releaseSettings?: () => void }
    const gate = new Promise<void>((resolve) => {
      holder.releaseSettings = resolve
    })
    ipcMain.removeHandler('app:settings:get')
    ipcMain.handle('app:settings:get', async () => {
      await gate
      return value
    })
  }, settings)
}

test('상태·설정을 읽기 전에는 화면 본문과 상단 제목·버튼을 그리지 않는다', async () => {
  await withApp(NOTHING, async (page, _fx, app) => {
    const stale = await page.evaluate(async () => {
      const api = (window as unknown as { api: { invoke(channel: string, request?: unknown): Promise<unknown> } }).api
      await api.invoke('app:settings:set', { view: 'board' })
      return api.invoke('app:settings:get')
    })
    void stale
    await holdSettings(page, app)
    await page.reload()
    // 렌더러가 붙었다는 신호(레일의 보드 탭)만 먼저 보인다.
    await expect(page.getByRole('tab', { name: '보드' })).toBeVisible()
    await expect(page.locator('.views section')).toHaveCount(0)
    await expect(page.locator('#view-board')).toHaveCount(0)
    await expect(page.locator('#view-chat')).toHaveCount(0)
    await expect(page.locator('.topbar').getByRole('heading')).toHaveCount(0)
    await app.evaluate(() => (globalThis as { releaseSettings?: () => void }).releaseSettings?.())
    await expect(page.locator('#view-chat')).toBeVisible()
    await expect(page.locator('.topbar').getByRole('heading', { level: 1, name: '대화' })).toBeVisible()
    await expect(page.locator('#view-board')).toHaveCount(0)
  }, undefined, { keepMarker: true })
})

test('적재 중 보드 탭을 누르면 그 선택이 시작 규칙과 옛 설정을 이긴다', async () => {
  await withApp(
    NOTHING,
    async (page, fx, app) => {
      await holdSettings(page, app)
      await page.reload()
      const board = page.getByRole('tab', { name: '보드' })
      await board.click()
      await expect(board).toHaveAttribute('aria-selected', 'true')
      await app.evaluate(() => (globalThis as { releaseSettings?: () => void }).releaseSettings?.())
      await expect(page.locator('#view-board')).toBeVisible()
      await expect(page.locator('#view-chat')).toHaveCount(0)
      await expect.poll(() => storedView(fx)).toBe('board')
    },
    undefined,
    { keepMarker: true },
  )
})

test('설정을 읽지 못하면 기본 설정(대화)으로 본문을 그린다', async () => {
  await withApp(NOTHING, async (page, _fx, app) => {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('app:settings:get')
      ipcMain.handle('app:settings:get', () => {
        throw new Error('settings read failed')
      })
    })
    await page.reload()
    await expect(page.locator('#view-chat')).toBeVisible()
    await expect(page.locator('.topbar').getByRole('heading', { level: 1, name: '대화' })).toBeVisible()
    await expect(page.locator('#view-board')).toHaveCount(0)
  }, undefined, { keepMarker: true })
})

test('저장된 화면이 없어진 이름(bots)이면 대화로 열고 다시 저장한다', async () => {
  await withApp(
    ONE_PROJECT,
    async (page) => {
      await expect(page.locator('#view-chat')).toBeVisible()
      await expect(page.locator('#room-who')).toHaveText('Nimbus')
      expect(await savedView(page)).toBe('chat')
    },
    (fx) => {
      const file = join(fx.data, 'app-settings.json')
      const saved = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      writeFileSync(file, JSON.stringify({ ...saved, view: 'bots' }))
    },
    { keepMarker: true },
  )
})
