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
  const file = join(fx.data, 'projects', 'e2e', `group_${groupId}`, '.graph-pi', 'state.jsonl')
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, `${JSON.stringify({ type: 'note', groupId })}\n`)
  return file
}

const groupIds = (fx: ProjectFixture): string[] => readGroups(fx).map((group) => group.id)

/** 가짜 Orca 가 받은 `worktree rm` 이 기대한 워크트리만 가리키고 `--force` 없이 불렸는지 본다(자동 삭제는 미커밋 변경을 강제로 지우지 않는다). */
function expectNonForcedRemoval(fx: ProjectFixture, worktreeIds: string[]): void {
  const removals = readFakeOrcaCalls(fx).filter((call) => call[0] === 'worktree' && call[1] === 'rm')
  expect(removals.map((call) => call[3])).toEqual(worktreeIds)
  for (const call of removals) expect(call).not.toContain('--force')
}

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
    // 이름 있는 프로젝트의 그룹이 보인 뒤에 확인한다(사이드바가 아직 비어 있어서 통과하는 일을 막는다).
    await expect(page.locator('aside.sidebar')).not.toContainText('프로젝트 없음')
    await expect.poll(() => groupIds(fx)).toEqual(['g1'])
    expect(existsSync(state)).toBe(true)

    // 닫으면 사라지고, 같은 실행에서는 다시 뜨지 않는다. 고른 그룹의 하네스 배너 같은 다른 배너는 이 배너와 별개라 그 뒤에 보일 수 있다.
    const removed = page.locator('.banner', { hasText: '지웠습니다' })
    await banner.getByRole('button', { name: '배너 닫기' }).click()
    await expect(removed).toHaveCount(0)
    // 상태를 다시 계산해도(주기 동기화·화면 갱신이 쓰는 같은 경로) 닫은 알림은 돌아오지 않는다. 시간을 기다리지 않고 상태를 직접 읽는다.
    const status = await page.evaluate(async () => {
      const api = (globalThis as unknown as { api: { invoke: (channel: string) => Promise<{ banner: { kind: string } | null }> } }).api
      return api.invoke('app:status')
    })
    expect(status.banner?.kind ?? null).not.toBe('loose-groups-removed')
    await expect(removed).toHaveCount(0)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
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
      await expect(banner).toContainText('프로젝트에 속하지 않은 그룹 1개를 지웠습니다. 워크트리 1개는 지우지 못해 Orca 에 남겼습니다.', { timeout: 20_000 })
      await expect(page.locator('.grp[data-group="g-wt"]')).toHaveCount(0)
      await expect.poll(() => groupIds(fx)).toEqual(['g1'])
      expectNonForcedRemoval(fx, ['wtA1'])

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
      expectNonForcedRemoval(fx, ['wtA1'])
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
    await expect(page.locator('#view-chat').getByRole('button', { name: '새 프로젝트' })).toBeVisible()
    await expect(page.locator('.nav-item[data-view="chat"]')).toHaveClass(/is-active/)
    await expect(page.locator('#view-board')).toHaveCount(0)
    await expect(page.locator('.sidebar')).not.toContainText('임시')
    await expect(page.locator('.banner')).toContainText('프로젝트에 속하지 않은 그룹 1개를 지웠습니다.')
    await expect.poll(() => groupIds(fx)).toEqual([])
  })
})

/** `projects.json` 이 없는 데이터로 시작한다. 파일 생략을 지원하지 않는 픽스처라 앱을 띄우기 전에 지운다. */
async function launchWithoutProjectsFile(seed: SeedOptions) {
  const fx = makeProjectFixture(seed)
  rmSync(join(fx.data, 'projects.json'))
  return { fx, ...(await launchProjectApp(fx)) }
}

test('projects.json 이 없는데 프로젝트에 속한 그룹이 있으면 자동 삭제를 통째로 건너뛰어 그룹 기록이 남는다', async () => {
  const { fx, app, page } = await launchWithoutProjectsFile({
    projects: PROJECT,
    groups: () => [
      { id: 'g1', name: '로그인', projectId: 'p1' },
      { id: 'g-null', name: '임시', projectId: null }, // 옛 그룹도 이 데이터에서는 지우지 않는다.
    ],
    lastProjectId: 'p1',
    lastGroupId: 'g1',
    view: 'board',
  })
  try {
    // 자동 삭제는 창을 열기 전에 끝난다. 상태가 도착했다는 신호를 본 뒤 기록을 확인한다.
    await expect(page.locator('.tb-right .pill', { hasText: 'Orca 연결됨' })).toBeVisible()
    await expect(page.locator('.banner', { hasText: '지웠습니다' })).toHaveCount(0)
    expect(groupIds(fx)).toEqual(['g1', 'g-null'])
    expect(existsSync(join(fx.data, 'projects.json'))).toBe(false)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('projects.json 이 없어도 projectId 가 없는 옛 그룹만 있으면 지운다', async () => {
  const { fx, app, page } = await launchWithoutProjectsFile({
    projects: PROJECT,
    groups: () => [{ id: 'g-null', name: '임시', projectId: null }],
    view: 'board',
  })
  try {
    await expect(page.locator('.banner')).toContainText('프로젝트에 속하지 않은 그룹 1개를 지웠습니다.')
    await expect.poll(() => groupIds(fx)).toEqual([])
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})
