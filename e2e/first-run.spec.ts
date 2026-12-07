/**
 * UX-13: 프로젝트도 그룹도 하나도 없는 첫 실행은 Bots 로 시작해 `새 프로젝트` 를 바로 보인다.
 * 규칙은 SPEC-bots 빈 상태 표, 판단은 `viewAtStartup`(src/renderer/src/state/start-view.ts) 이다.
 *
 * 격리 데이터(공용 시드: e2e/project-fixture.ts)로 띄운다. 사용자의 Orca·저장소를 건드리지 않는다.
 * 반대 경우도 고정한다: 프로젝트나 그룹이 하나라도 있으면 저장된 화면(보드)으로 시작하고, 설정도 바꾸지 않는다.
 */
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { launchProjectApp, makeProjectFixture, type ProjectFixture, type SeedOptions } from './project-fixture.ts'

type Opened = Awaited<ReturnType<typeof launchProjectApp>>

function storedView(fx: ProjectFixture): string | undefined {
  return (JSON.parse(readFileSync(join(fx.data, 'app-settings.json'), 'utf8')) as { view?: string }).view
}

async function withApp(seed: SeedOptions, run: (page: Page, fx: ProjectFixture) => Promise<void>, prepare?: (fx: ProjectFixture) => void): Promise<void> {
  const fx = makeProjectFixture(seed)
  prepare?.(fx)
  let opened: Opened | undefined
  try {
    opened = await launchProjectApp(fx)
    await run(opened.page, fx)
  } finally {
    await opened?.app.close()
    rmSync(fx.base, { recursive: true, force: true })
  }
}

/** 빈 데이터 폴더: 프로젝트·그룹·설정 파일이 모두 없다(픽스처의 Orca 스냅샷과 저장소만 남는다). */
function emptyDataFolder(fx: ProjectFixture): void {
  for (const file of ['projects.json', 'groups.json', 'app-settings.json']) rmSync(join(fx.data, file))
}

const NOTHING: SeedOptions = { projects: () => [], groups: () => [] }

test('빈 데이터 폴더로 시작하면 Bots 가 열리고 새 프로젝트 버튼이 보인다', async () => {
  await withApp(
    NOTHING,
    async (page, fx) => {
      // 첫 화면: Bots 탭이 활성이고 방 안의 `새 프로젝트` 버튼이 보인다(사이드바 `+` 도 같은 이름이라 방 안에서 찾는다).
      const create = page.locator('#view-bots').getByRole('button', { name: '새 프로젝트' })
      await expect(create).toBeVisible()
      await expect(create).toHaveId('bots-project-new')
      const tab = page.locator('.nav-item[data-view="bots"]')
      await expect(tab).toHaveClass(/is-active/)
      await expect(tab).toHaveAttribute('aria-selected', 'true')

      // 보드로 시작하지 않았다: 보드의 빈 그룹 안내가 없고, 하네스 오경보 배너도 없다(UX-02).
      await expect(page.locator('#view-board')).toHaveCount(0)
      await expect(page.getByText('빈 그룹 — 워크트리를 추가하세요.')).toHaveCount(0)
      await expect(page.locator('.banner')).toHaveCount(0)

      // 누르면 새 프로젝트 대화상자가 열린다.
      await create.click()
      await expect(page.locator('#dialog .dialog > h2')).toHaveText('새 프로젝트')

      // 시작할 때 바꾼 화면은 저장된다(view 는 마지막 화면이다).
      await expect.poll(() => storedView(fx)).toBe('bots')
    },
    emptyDataFolder,
  )
})

test('저장된 화면이 보드여도 프로젝트와 그룹이 없으면 Bots 로 시작한다', async () => {
  await withApp({ ...NOTHING, view: 'board' }, async (page, fx) => {
    await expect(page.locator('#view-bots').getByRole('button', { name: '새 프로젝트' })).toBeVisible()
    await expect(page.locator('.nav-item[data-view="bots"]')).toHaveClass(/is-active/)
    await expect(page.locator('#view-board')).toHaveCount(0)
    await expect.poll(() => storedView(fx)).toBe('bots')
  })
})

test('프로젝트가 있으면 저장된 화면(보드)으로 시작하고 설정을 바꾸지 않는다', async () => {
  await withApp(
    { projects: (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }], groups: () => [], lastProjectId: 'p1', view: 'board' },
    async (page, fx) => {
      // 상태가 도착했다는 신호: 사이드바에 프로젝트가 보인다. 설정은 같은 때 적재된다.
      await expect(page.locator('.sidebar')).toContainText('Nimbus')
      await expect(page.locator('.nav-item[data-view="board"]')).toHaveClass(/is-active/)
      await expect(page.locator('#view-board')).toBeVisible()
      await expect(page.locator('#view-bots')).toHaveCount(0)
      expect(storedView(fx)).toBe('board')
    },
  )
})

test('프로젝트 없음 그룹만 있어도 저장된 화면(보드)으로 시작하고 설정을 바꾸지 않는다', async () => {
  await withApp(
    { projects: () => [], groups: () => [{ id: 'g1', name: '임시', projectId: null }], lastGroupId: 'g1', view: 'board' },
    async (page, fx) => {
      await expect(page.locator('.sidebar')).toContainText('임시')
      await expect(page.locator('.nav-item[data-view="board"]')).toHaveClass(/is-active/)
      await expect(page.locator('#view-board')).toBeVisible()
      await expect(page.locator('#view-bots')).toHaveCount(0)
      expect(storedView(fx)).toBe('board')
    },
  )
})
