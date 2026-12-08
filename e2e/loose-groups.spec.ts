/**
 * 시작 시 자동 삭제(SPEC-bots `시작 시 자동 삭제`, ADR-0014): 프로젝트에 속하지 않은 그룹은 앱이 시작할 때 확인 없이 지워지고 상단 배너로 알린다.
 * 격리 데이터와 가짜 Orca CLI(e2e/fake-orca.cjs)를 쓴다. Orca 가 워크트리 삭제를 거부하는 경우는 `GP_FAKE_ORCA_FAIL_RM` 으로 주입한다.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchProjectApp, makeProjectFixture, readFakeOrcaCalls, readGroups, withProjectApp, type ProjectFixture, type SeedOptions } from './project-fixture.ts'

const PROJECT: SeedOptions['projects'] = (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }]

/** 하네스 상태(`<dataDir>/groups/<그룹 id>/state.jsonl`)를 심는다. 자동 삭제는 이 파일을 지우지 않는다. */
function seedHarnessState(fx: ProjectFixture, groupId: string): string {
  const file = join(fx.data, 'groups', groupId, 'state.jsonl')
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, `${JSON.stringify({ type: 'note', groupId })}\n`)
  return file
}

const groupIds = (fx: ProjectFixture): string[] => readGroups(fx).map((group) => group.id)

test('프로젝트에 속하지 않은 그룹은 시작할 때 지워지고, 배너로 알리며, 하네스 상태는 남는다', async () => {
  const seed: SeedOptions = {
    projects: PROJECT,
    groups: () => [
      { id: 'g1', name: '로그인', projectId: 'p1' },
      { id: 'g-null', name: '임시', projectId: null },
      { id: 'g-orphan', name: '고아', projectId: 'p-gone' }, // 없는 프로젝트를 가리킨다.
    ],
    lastProjectId: 'p1',
    lastGroupId: 'g1',
    view: 'board',
  }
  const fx = makeProjectFixture(seed)
  // 자동 삭제는 앱을 시작할 때 한 번 돈다. 하네스 상태 파일은 앱을 띄우기 전에 심어야 삭제가 그것을 건드렸는지 알 수 있다.
  const state = seedHarnessState(fx, 'g-null')
  const { app, page } = await launchProjectApp(fx)
  try {
    const banner = page.locator('.banner')
    await expect(banner).toContainText('프로젝트에 속하지 않은 그룹 2개를 지웠습니다.')
    await expect(banner).not.toContainText('Orca 에 남겼습니다')
    await expect(page.locator('.grp[data-group="g1"]')).toBeVisible()
    await expect(page.locator('.grp[data-group="g-null"]')).toHaveCount(0)
    await expect(page.locator('.grp[data-group="g-orphan"]')).toHaveCount(0)
    await expect(page.locator('.sidebar')).not.toContainText('임시')
    await expect(page.locator('.proj.proj-none')).toHaveCount(0)
    await expect.poll(() => groupIds(fx)).toEqual(['g1'])
    expect(existsSync(state)).toBe(true)

    // 닫으면 사라지고, 같은 실행에서는 다시 뜨지 않는다. 고른 그룹의 하네스 배너 같은 다른 배너는 이 배너와 별개라 그 뒤에 보일 수 있다.
    const removed = page.locator('.banner', { hasText: '지웠습니다' })
    await banner.getByRole('button', { name: '배너 닫기' }).click()
    await expect(removed).toHaveCount(0)
    await page.waitForTimeout(3_500) // 주기 동기화를 한 번 지나도
    await expect(removed).toHaveCount(0)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true })
  }
})

test('Orca 가 워크트리 삭제를 거부하면 그 워크트리는 Orca 에 남기고 그룹 기록은 지우며 개수를 알린다', async () => {
  const seed: SeedOptions = {
    projects: PROJECT,
    groups: () => [
      { id: 'g1', name: '로그인', projectId: 'p1' },
      { id: 'g-wt', name: '임시', projectId: null, worktreeIds: ['wtA1'] },
    ],
    lastProjectId: 'p1',
    lastGroupId: 'g1',
    view: 'board',
  }
  await withProjectApp(
    seed,
    async (page, fx) => {
      // 워크트리가 있는 그룹은 Orca 가 연결된 뒤에 지운다. 지울 때까지 사이드바는 그 그룹을 그리지 않는다.
      const banner = page.locator('.banner')
      await expect(banner).toContainText('프로젝트에 속하지 않은 그룹 1개를 지웠습니다. 워크트리 1개는 미커밋 변경이 있어 Orca 에 남겼습니다.', { timeout: 20_000 })
      await expect(page.locator('.grp[data-group="g-wt"]')).toHaveCount(0)
      await expect.poll(() => groupIds(fx)).toEqual(['g1'])
      expect(readFakeOrcaCalls(fx).filter((call) => call[0] === 'worktree' && call[1] === 'rm').map((call) => call[3])).toEqual(['wtA1'])

      await banner.getByRole('button', { name: '배너 닫기' }).click()
      await expect(page.locator('.banner', { hasText: '지웠습니다' })).toHaveCount(0)
    },
    { fakeOrca: true, env: { GP_FAKE_ORCA_FAIL_RM: 'wtA1' } },
  )
})

test('Orca 가 워크트리를 지우면 첫 문장만 알리고 그룹 기록은 지운다', async () => {
  const seed: SeedOptions = {
    projects: PROJECT,
    groups: () => [
      { id: 'g1', name: '로그인', projectId: 'p1' },
      { id: 'g-wt', name: '임시', projectId: null, worktreeIds: ['wtA1'] },
    ],
    lastProjectId: 'p1',
    lastGroupId: 'g1',
    view: 'board',
  }
  await withProjectApp(
    seed,
    async (page, fx) => {
      const banner = page.locator('.banner')
      await expect(banner).toContainText('프로젝트에 속하지 않은 그룹 1개를 지웠습니다.', { timeout: 20_000 })
      await expect(banner).not.toContainText('Orca 에 남겼습니다')
      await expect.poll(() => groupIds(fx)).toEqual(['g1'])
      expect(readFakeOrcaCalls(fx).filter((call) => call[0] === 'worktree' && call[1] === 'rm').map((call) => call[3])).toEqual(['wtA1'])
    },
    { fakeOrca: true },
  )
})

test('프로젝트에 속하지 않은 그룹만 있는 데이터는 삭제 뒤 기준으로 첫 실행 화면(Bots, 새 프로젝트)으로 시작한다', async () => {
  const seed: SeedOptions = {
    projects: () => [],
    groups: () => [{ id: 'g1', name: '임시', projectId: null }],
    lastGroupId: 'g1',
    view: 'board',
  }
  await withProjectApp(seed, async (page, fx) => {
    await expect(page.locator('#view-bots').getByRole('button', { name: '새 프로젝트' })).toBeVisible()
    await expect(page.locator('.nav-item[data-view="bots"]')).toHaveClass(/is-active/)
    await expect(page.locator('#view-board')).toHaveCount(0)
    await expect(page.locator('.sidebar')).not.toContainText('임시')
    await expect(page.locator('.banner')).toContainText('프로젝트에 속하지 않은 그룹 1개를 지웠습니다.')
    await expect.poll(() => groupIds(fx)).toEqual([])
  })
})
