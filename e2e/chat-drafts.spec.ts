/**
 * 후속-입력초안: 화면·세션·프로젝트를 오가도 입력 초안이 남는다(결정 D1~D5).
 *
 * 단언하는 것:
 *   ① 채팅 입력창의 초안은 내비 탭·사이드바 `검색` 으로 화면을 바꿨다 와도 남고, `@` 로 끝나는 초안을
 *      다시 열어도 참조 메뉴가 저절로 열리지 않는다(결정 D3·D5).
 *   ② 세션을 바꾸면 그 세션의 초안이 보인다 — 앞 세션의 글이 따라오지 않는다(결정 D3).
 *   ③ 방(`전체`)의 초안은 화면과 프로젝트를 오가도 그 방에 남는다(결정 D3).
 *   ④ 보드 인라인 대화의 초안이 화면을 오가도 남고, 같은 세션의 채팅 입력창과 같은 초안을 본다(결정 D2).
 *   ⑤ 성공한 보내기는 보는 화면이 아니어도 그 세션의 초안을 비우고, 보내는 중에 더 쓴 글은 남긴다(결정 D4).
 *
 * 실행 관례는 e2e/chat-send.spec.ts 와 같다: 격리 폴더 + 가짜 Orca + `NODE_ENV=production`(빌드 결과 out/).
 */
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { defaultOrca, launchProjectApp, makeProjectFixture, type ProjectFixture, type SeedOptions } from './project-fixture.ts'

const SLUG = '-C-Projects-chat-drafts-fixture'
const STATUS = '전달됨 · 터미널 입력 대기'

/** 대화 목록의 제목은 세션 cwd 의 마지막 폴더 이름이다 — 그래서 세션은 cwd 로 고른다. */
function writeSession(fx: ProjectFixture, id: string, cwd: string, minutesAgo: number): void {
  const stamp = new Date(Date.now() - minutesAgo * 60_000).toISOString()
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: `${id} 시작` } }),
  ]
  mkdirSync(join(fx.sessions, SLUG), { recursive: true })
  const file = join(fx.sessions, SLUG, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`)
  writeFileSync(file, `${lines.join('\n')}\n`)
  const when = new Date(Date.now() - minutesAgo * 60_000)
  utimesSync(file, when, when)
}

/** 시드한 그룹 파일의 한 그룹에 터미널 기록을 덧붙인다(공용 시드는 기록을 비워 둔다). */
function patchGroup(fx: ProjectFixture, groupId: string, patch: Record<string, unknown>): void {
  const file = join(fx.data, 'groups.json')
  const store = JSON.parse(readFileSync(file, 'utf8')) as { groups: { id: string }[] }
  writeFileSync(file, JSON.stringify({ ...store, groups: store.groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)) }))
}

/** 그룹의 워크트리 `wt1`(`<base>/wt/wt1`)을 Orca 스냅샷에도 올린다 — 워크트리 세션이 외부로 막히지 않게 한다. */
function withWorktree(fx: ProjectFixture): { projects: unknown[]; worktrees: unknown[] } {
  const worktrees = [
    { id: 'wt1', displayName: 'login', branch: 'feat/login', path: join(fx.base, 'wt', 'wt1'), repoId: 'rA', parentWorktreeId: null },
  ]
  return { projects: defaultOrca(fx).projects, worktrees }
}

const CHAT_SEED: SeedOptions = {
  projects: (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }],
  groups: () => [{ id: 'g1', name: 'login', projectId: 'p1', worktreeIds: ['wt1'] }],
  orca: withWorktree,
  lastProjectId: 'p1',
  lastGroupId: 'g1',
  view: 'board',
}

const ROOM_SEED: SeedOptions = {
  projects: (fx) => [
    { id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] },
    { id: 'p2', name: 'Zeta', slug: 'zeta', repos: [fx.repoB] },
  ],
  groups: () => [
    { id: 'g1', name: 'login', projectId: 'p1' },
    { id: 'g2', name: 'pay', projectId: 'p2' },
  ],
  lastProjectId: 'p1',
  lastGroupId: 'g1',
  view: 'chat',
}

async function withApp(
  seed: SeedOptions,
  prepare: (fx: ProjectFixture) => void,
  run: (page: Page, fx: ProjectFixture, app: ElectronApplication) => Promise<void>,
): Promise<void> {
  const fx = makeProjectFixture(seed)
  prepare(fx)
  const { app, page } = await launchProjectApp(fx, { fakeOrca: true })
  try {
    await run(page, fx, app)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
}

/** 게이트가 설치된 뒤 풀어 준다. 스텁은 앱마다 새로 설치되고 앱과 함께 사라진다. */
async function releaseGate(app: ElectronApplication, key: string): Promise<void> {
  await expect.poll(async () => await app.evaluate((_electron, name) => typeof Reflect.get(globalThis, name), key)).toBe('function')
  await app.evaluate((_electron, name) => {
    const resolve = Reflect.get(globalThis, name) as (() => void) | undefined
    Object.defineProperty(globalThis, name, { value: undefined, configurable: true })
    resolve?.()
  }, key)
}

test('화면을 오가도 채팅 입력 초안이 남고, `@` 로 끝나는 초안은 참조 메뉴를 저절로 열지 않는다', async () => {
  await withApp(
    CHAT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'login'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', hubTerminalId: 'term-hub' })
    },
    async (page) => {
      await page.getByRole('tab', { name: '대화' }).click()
      await page.locator('#view-chat .chat-item[title="login"]').click()
      const box = page.locator('#view-chat textarea')
      await expect(box).toBeEnabled({ timeout: 20_000 })

      const draft = '이 초안은 화면을 오가도 남아야 한다'
      await box.fill(draft)
      await page.getByRole('tab', { name: '보드' }).click()
      await expect(page.locator('#view-board')).toBeVisible()
      await page.getByRole('tab', { name: '대화' }).click()
      await expect(box).toHaveValue(draft)

      // 사이드바 `검색` 버튼도 화면을 바꾼다(히스토리). 돌아와도 초안은 그대로다.
      await page.locator('.sidebar').getByRole('button', { name: /검색/ }).click()
      await expect(page.locator('#view-history')).toBeVisible()
      await page.getByRole('tab', { name: '대화' }).click()
      await expect(box).toHaveValue(draft)

      // `@이름` 으로 끝나는 초안을 다시 열어도 메뉴가 저절로 열리지 않는다(결정 D5).
      await box.fill('@hub')
      await page.getByRole('tab', { name: '보드' }).click()
      await expect(page.locator('#view-board')).toBeVisible()
      await page.getByRole('tab', { name: '대화' }).click()
      await expect(box).toHaveValue('@hub')
      await box.click()
      await box.press('End')
      await expect(box).toHaveAttribute('aria-expanded', 'false')
    },
  )
})

test('세션을 바꾸면 그 세션의 초안이 보이고 앞 세션의 글이 따라오지 않는다', async () => {
  await withApp(
    CHAT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'login'), 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', hubTerminalId: 'term-hub', worktreeTerminals: { wt1: 'term-worktree' } })
    },
    async (page) => {
      await page.getByRole('tab', { name: '대화' }).click()
      const login = page.locator('#view-chat .chat-item[title="login"]')
      const wt = page.locator('#view-chat .chat-item[title="wt1"]')
      const box = page.locator('#view-chat textarea')

      await login.click()
      await expect(box).toBeEnabled({ timeout: 20_000 })
      await box.fill('허브 세션의 초안')

      await wt.click()
      await expect(box).toHaveValue('')
      await box.fill('워크트리 세션의 초안')

      await login.click()
      await expect(box).toHaveValue('허브 세션의 초안')
      await wt.click()
      await expect(box).toHaveValue('워크트리 세션의 초안')

      // 화면을 갔다 와도 고른 세션의 초안이 그대로다.
      await page.getByRole('tab', { name: '보드' }).click()
      await page.getByRole('tab', { name: '대화' }).click()
      await expect(box).toHaveValue('워크트리 세션의 초안')
    },
  )
})

test('방(`전체`)의 초안은 화면과 프로젝트를 오가도 그 방에 남는다', async () => {
  await withApp(
    ROOM_SEED,
    () => {
      // 방만 보면 되므로 세션은 두지 않는다.
    },
    async (page) => {
      await page.locator('#chat-all').click()
      const input = page.locator('#room-input')
      await expect(input).toBeEnabled()

      await input.fill('Nimbus 방의 초안')
      await page.getByRole('tab', { name: '보드' }).click()
      await expect(page.locator('#view-board')).toBeVisible()
      await page.getByRole('tab', { name: '대화' }).click()
      await expect(input).toHaveValue('Nimbus 방의 초안')

      await page.locator('.proj-head[data-proj="p2"]').click()
      await expect(page.locator('#room-who')).toHaveText('Zeta')
      await expect(input).toHaveValue('')
      await input.fill('Zeta 방의 초안')

      await page.locator('.proj-head[data-proj="p1"]').click()
      await expect(page.locator('#room-who')).toHaveText('Nimbus')
      await expect(input).toHaveValue('Nimbus 방의 초안')
      await page.locator('.proj-head[data-proj="p2"]').click()
      await expect(input).toHaveValue('Zeta 방의 초안')
    },
  )
})

test('보드 인라인 대화의 초안이 화면을 오가도 남고 같은 세션의 채팅 입력창과 같은 초안을 본다', async () => {
  await withApp(
    CHAT_SEED,
    (fx) => {
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { sessionTerminals: { 'wt-sess': 'term-wt' } })
    },
    async (page) => {
      await page.locator('.node[data-session="wt-sess"]').click()
      const inline = page.locator('.inspector .insp-chat textarea')
      await expect(inline).toBeEditable({ timeout: 20_000 })

      await inline.fill('보드 인라인 초안')
      // 같은 세션을 그리는 보드 아래 인라인 대화도 같은 초안을 본다(결정 D2).
      await expect(page.locator('.board-chat .insp-chat textarea')).toHaveValue('보드 인라인 초안')

      await page.getByRole('tab', { name: '대화' }).click()
      const box = page.locator('#view-chat textarea')
      await expect(box).toHaveValue('보드 인라인 초안')

      await page.getByRole('tab', { name: '보드' }).click()
      await expect(page.locator('.inspector .insp-chat textarea')).toHaveValue('보드 인라인 초안')
    },
  )
})

test('성공한 보내기는 보는 화면이 아니어도 그 세션의 초안을 비우고, 보내는 중에 더 쓴 글은 남긴다', async () => {
  await withApp(
    CHAT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'login'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', hubTerminalId: 'term-hub' })
    },
    async (page, _fx, app) => {
      // 보내는 순간을 붙잡아 두는 핸들러 — 성공은 풀어 줄 때 돌려준다.
      await app.evaluate(({ ipcMain }) => {
        let calls = 0
        ipcMain.removeHandler('pi:send')
        ipcMain.handle('pi:send', async () => {
          calls += 1
          const key = `releaseDraft${String(calls)}`
          await new Promise<void>((resolve) => {
            Object.defineProperty(globalThis, key, { value: resolve, configurable: true })
          })
          return { ok: true }
        })
      })

      await page.getByRole('tab', { name: '대화' }).click()
      await page.locator('#view-chat .chat-item[title="login"]').click()
      const box = page.locator('#view-chat textarea')
      const status = page.locator('#view-chat .composer .status')
      await expect(box).toBeEnabled({ timeout: 20_000 })

      // ① 보는 화면을 떠난 사이에 성공한 보내기는 그 세션의 초안을 비운다(결정 D4).
      await box.fill('보는 중에 보낸 글')
      await box.press('Enter')
      await expect(status).toHaveText('보내는 중…')
      await page.getByRole('tab', { name: '보드' }).click()
      await expect(page.locator('#view-board')).toBeVisible()
      await releaseGate(app, 'releaseDraft1')
      await page.getByRole('tab', { name: '대화' }).click()
      await expect(box).toHaveValue('')

      // ② 보내는 중에 더 쓴 글은 성공해도 지우지 않는다(결정 D4).
      await box.fill('보내는 중에 쓴 글')
      await box.press('Enter')
      await expect(status).toHaveText('보내는 중…')
      await box.pressSequentially(' 더')
      await expect(box).toHaveValue('보내는 중에 쓴 글 더')
      await releaseGate(app, 'releaseDraft2')
      await expect(status).toHaveText(STATUS)
      await expect(box).toHaveValue('보내는 중에 쓴 글 더')
    },
  )
})
