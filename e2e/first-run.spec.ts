/**
 * UX-13: 프로젝트도 그룹도 하나도 없는 첫 실행은 대화 화면으로 시작해 `새 프로젝트` 를 바로 보인다.
 * 규칙은 SPEC-bots 빈 상태 표, 판단은 `viewAtStartup`(src/renderer/src/state/start-view.ts) 이다.
 *
 * 격리 데이터(공용 시드: e2e/project-fixture.ts)로 띄운다. 사용자의 Orca·저장소를 건드리지 않는다.
 * 반대 경우도 고정한다: 프로젝트나 그룹이 하나라도 있으면 저장된 화면(보드)으로 시작하고, 설정도 바꾸지 않는다.
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchProjectApp, makeProjectFixture, type ProjectFixture, type SeedOptions } from './project-fixture.ts'

type Opened = Awaited<ReturnType<typeof launchProjectApp>>

function storedView(fx: ProjectFixture): string | undefined {
  return (JSON.parse(readFileSync(join(fx.data, 'app-settings.json'), 'utf8')) as { view?: string }).view
}

type SettingsApi = { api: { invoke(channel: string, request?: unknown): Promise<{ view: string }> } }

/**
 * 렌더러가 이미 보낸 저장 요청 뒤에 처리되는 `app:settings:get` 으로 저장된 화면을 읽는다. 파일을 한 번 읽는 것과 달리
 * 저장 요청이 디스크에 닿기 전에 지나가는 틈이 없다(group-delete.spec 의 같은 방식).
 */
function savedView(page: Page): Promise<string> {
  return page.evaluate(async () => (await (window as unknown as SettingsApi).api.invoke('app:settings:get')).view)
}

/** 시작 상태(상태·설정·Orca 스냅샷)가 한 번에 적용됐다는 신호: Orca 알약이 `확인 중` 에서 `연결됨` 이 된다(banner.spec 과 같은 신호). */
function orcaPill(page: Page): ReturnType<Page['locator']> {
  return page.locator('.tb-right .pill')
}

async function withApp(
  seed: SeedOptions,
  run: (page: Page, fx: ProjectFixture, app: ElectronApplication) => Promise<void>,
  prepare?: (fx: ProjectFixture) => void,
): Promise<void> {
  const fx = makeProjectFixture(seed)
  prepare?.(fx)
  let opened: Opened | undefined
  try {
    opened = await launchProjectApp(fx)
    await run(opened.page, fx, opened.app)
  } finally {
    await opened?.app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
}

/** 빈 데이터 폴더: 프로젝트·그룹·설정 파일이 모두 없다(픽스처의 Orca 스냅샷과 저장소만 남는다). */
function emptyDataFolder(fx: ProjectFixture): void {
  for (const file of ['projects.json', 'groups.json', 'app-settings.json']) rmSync(join(fx.data, file))
}

const NOTHING: SeedOptions = { projects: () => [], groups: () => [] }

test('빈 데이터 폴더로 시작하면 대화 화면이 열리고 새 프로젝트 버튼이 보인다', async () => {
  await withApp(
    NOTHING,
    async (page, fx) => {
      // 첫 화면: 대화 탭이 활성이고 방 안의 `새 프로젝트` 버튼이 보인다(사이드바 `+` 도 같은 이름이라 방 안에서 찾는다).
      const create = page.locator('#view-chat').getByRole('button', { name: '새 프로젝트' })
      await expect(create).toBeVisible()
      await expect(create).toHaveId('room-project-new')
      const tab = page.locator('.nav-item[data-view="chat"]')
      await expect(tab).toHaveClass(/is-active/)
      await expect(tab).toHaveAttribute('aria-selected', 'true')

      // 보드로 시작하지 않았다: 보드의 빈 그룹 안내가 없고, 하네스 오경보 배너도 없다(UX-02). 배너는 상태가 도착한 뒤에 본다.
      await expect(page.locator('#view-board')).toHaveCount(0)
      await expect(page.getByText('빈 그룹 — 워크트리를 추가하세요.')).toHaveCount(0)
      await expect(orcaPill(page)).toHaveText('Orca 연결됨')
      await expect(page.locator('.banner')).toHaveCount(0)

      // 누르면 새 프로젝트 대화상자가 열린다.
      await create.click()
      await expect(page.locator('#dialog .dialog > h2')).toHaveText('새 프로젝트')

      // 시작할 때 바꾼 화면은 저장된다(view 는 마지막 화면이다).
      await expect.poll(() => storedView(fx)).toBe('chat')
    },
    emptyDataFolder,
  )
})

test('저장된 화면이 보드여도 프로젝트와 그룹이 없으면 대화로 시작한다', async () => {
  await withApp({ ...NOTHING, view: 'board' }, async (page, fx) => {
    await expect(page.locator('#view-chat').getByRole('button', { name: '새 프로젝트' })).toBeVisible()
    await expect(page.locator('.nav-item[data-view="chat"]')).toHaveClass(/is-active/)
    await expect(page.locator('#view-board')).toHaveCount(0)
    await expect.poll(() => storedView(fx)).toBe('chat')
  })
})

test('프로젝트가 있으면 저장된 화면(보드)으로 시작하고 설정을 바꾸지 않는다', async () => {
  await withApp(
    { projects: (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }], groups: () => [], lastProjectId: 'p1', view: 'board' },
    async (page) => {
      // 상태가 도착했다는 신호: 사이드바에 프로젝트가 보인다. 설정은 같은 때 적재된다.
      await expect(page.locator('.sidebar')).toContainText('Nimbus')
      await expect(page.locator('.nav-item[data-view="board"]')).toHaveClass(/is-active/)
      await expect(page.locator('#view-board')).toBeVisible()
      await expect(page.locator('#view-chat')).toHaveCount(0)
      expect(await savedView(page)).toBe('board')
    },
  )
})

/**
 * 적재가 끝나기 전에 사용자가 탭을 누르면 적재 결과가 그 선택을 덮지 않는다.
 * 메인의 `app:settings:get` 처리기를 열어 줄 때까지 붙잡는 것으로 바꾸고 화면을 다시 불러온다. 붙잡은 동안 렌더러는 상태·설정을 적용하지 않으므로(Orca 알약이 `확인 중`)
 * 그 사이에 누른 탭이 "적재 중 고른 화면" 이다. 붙잡은 처리기는 저장된 화면이 보드이던 때의 설정을 돌려줘 사용자가 누르기 전에 읽은 옛 값을 흉내 낸다.
 * 시작 상태가 한꺼번에 적용되면 알약이 `연결됨` 이 되므로 그것을 기다린 뒤 탭을 본다.
 */
async function pickWhileLoading(page: Page, app: ElectronApplication): Promise<void> {
  await expect(orcaPill(page)).toHaveText('Orca 연결됨')
  // 저장된 화면을 보드로 되돌려 두고(응답이 옛 설정이다) 그 값을 붙잡을 처리기가 돌려준다.
  const stale = await page.evaluate(() => (window as unknown as { api: { invoke(channel: string, request?: unknown): Promise<unknown> } }).api.invoke('app:settings:set', { view: 'board' }))
  await app.evaluate(({ ipcMain }, settings) => {
    const holder = globalThis as { releaseSettings?: () => void }
    const gate = new Promise<void>((resolve) => {
      holder.releaseSettings = resolve
    })
    ipcMain.removeHandler('app:settings:get')
    ipcMain.handle('app:settings:get', async () => {
      await gate
      return settings
    })
  }, stale)
  await page.reload()
  await expect(orcaPill(page)).toHaveText('Orca 확인 중')

  const chat = page.getByRole('tab', { name: '대화' })
  await chat.click()
  await expect(chat).toHaveAttribute('aria-selected', 'true')

  await app.evaluate(() => (globalThis as { releaseSettings?: () => void }).releaseSettings?.())
  await expect(orcaPill(page)).toHaveText('Orca 연결됨')
}

test('적재 중에 누른 탭은 시작 규칙이 대화로 되돌리지 않는다', async () => {
  await withApp(NOTHING, async (page, fx, app) => {
    await pickWhileLoading(page, app)
    await expect(page.getByRole('tab', { name: '대화' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('#view-chat')).toBeVisible()
    await expect(page.locator('#view-board')).toHaveCount(0)
    await expect.poll(() => storedView(fx)).toBe('chat')
  })
})

test('적재 중에 누른 탭은 읽어 온 옛 설정의 화면에도 덮이지 않는다', async () => {
  await withApp(
    { projects: (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }], groups: () => [], lastProjectId: 'p1', view: 'board' },
    async (page, fx, app) => {
      await pickWhileLoading(page, app)
      await expect(page.getByRole('tab', { name: '대화' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator('#view-board')).toHaveCount(0)
      await expect.poll(() => storedView(fx)).toBe('chat')
    },
  )
})

/**
 * 없어진 화면 이름은 저장 파일에서 읽을 때 새 이름으로 옮긴다(결정 11): `bots` → `chat`.
 * 예전 버전이 저장한 설정을 그대로 두면 sanitize 가 기본 화면(보드)으로 떨어뜨려 사용자의 마지막 화면이 바뀐다.
 */
test('저장된 화면이 없어진 이름(bots)이면 대화 화면으로 열고 그대로 다시 저장한다', async () => {
  await withApp(
    { projects: (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }], groups: () => [], lastProjectId: 'p1' },
    async (page) => {
      await expect(page.locator('.nav-item[data-view="chat"]')).toHaveClass(/is-active/)
      await expect(page.locator('#view-chat')).toBeVisible()
      // 방(전체)까지 그대로 보인다: 세션을 고른 적이 없다.
      await expect(page.locator('#room-who')).toHaveText('Nimbus')
      // 파일은 다음 저장 때 덮인다. 지금 읽히는 설정은 이미 `chat` 이다.
      expect(await savedView(page)).toBe('chat')
    },
    (fx) => {
      const file = join(fx.data, 'app-settings.json')
      const saved = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      writeFileSync(file, JSON.stringify({ ...saved, view: 'bots' }))
    },
  )
})
