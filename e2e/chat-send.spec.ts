/**
 * UX-11: 대화 화면의 전송(`pi:send`)이 세션의 터미널로 글을 보내고, 없으면 새 터미널에서 세션을 재개한다.
 * 터미널은 앱이 직접 띄운다. 가짜 pi(e2e/fake-terminal-pi.cjs)가 받은 줄과 화면(`terminal:attach` 스냅샷)으로 확인한다.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import {
  launchProjectApp,
  makeProjectFixture,
  readFakePiCalls,
  type ProjectFixture,
  type SeedOptions,
} from './project-fixture.ts'

const SLUG = '-C-Projects-chat-send-fixture'
const SENT = 'send-check'
const STATUS = '전달됨 · 터미널 입력 대기'
const RESUMED = '재개함 · 새 터미널에서 이어 갑니다'

/** 대화 목록의 제목은 세션 cwd 의 마지막 폴더 이름이다(`titleForFile`). 그래서 세션은 cwd 로 고른다. */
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

/** 시드한 그룹에 세션 기록을 덧붙인다. */
function patchGroup(fx: ProjectFixture, groupId: string, patch: Record<string, unknown>): void {
  const file = join(fx.data, 'groups.json')
  const store = JSON.parse(readFileSync(file, 'utf8')) as { groups: { id: string }[] }
  writeFileSync(file, JSON.stringify({ ...store, groups: store.groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)) }))
}

const PROJECT_SEED: SeedOptions = {
  projects: (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }],
  groups: () => [{ id: 'g1', name: 'login', projectId: 'p1', worktreeIds: ['wt1'] }],
  lastProjectId: 'p1',
  lastGroupId: 'g1',
  view: 'chat',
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

async function invokeSend(page: Page, sessionId: string, text: string, mode: 'resume' | 'send'): Promise<{ ok: boolean; resumed?: boolean; error?: string | null }> {
  return await page.evaluate(
    async ({ sid, body, m }) => {
      const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
      return (await api.invoke('pi:send', { sessionId: sid, text: body, mode: m })) as { ok: boolean; resumed?: boolean; error?: string | null }
    },
    { sid: sessionId, body: text, m: mode },
  )
}

/** 세션을 새 터미널에서 재개한다(빈 본문 + resume). */
async function resumeSession(page: Page, sessionId: string): Promise<void> {
  const result = await invokeSend(page, sessionId, '', 'resume')
  expect(result.ok).toBe(true)
  await expect.poll(async () => (await attach(page, sessionId)).ok, { timeout: 15_000 }).toBe(true)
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

/** 재개는 본문을 새 stdin 줄이 아니라 첫 프롬프트 파일로 넘긴다 — 가짜 pi 의 인자에서 그 파일을 읽는다. */
async function expectPromptFileContains(fx: ProjectFixture, text: string): Promise<void> {
  await expect
    .poll(() =>
      readFakePiCalls(fx).some((call) =>
        call.argv.some((arg) => {
          const file = arg.startsWith('@') ? arg.slice(1) : arg
          return existsSync(file) && readFileSync(file, 'utf8').includes(text)
        }),
      ),
    )
    .toBe(true)
}

async function groupTerminals(fx: ProjectFixture): Promise<Record<string, string>> {
  return JSON.parse(readFileSync(join(fx.data, 'groups.json'), 'utf8')).groups.find((g: { id: string }) => g.id === 'g1').sessionTerminals ?? {}
}

/** 대화 화면으로 간다. 시작 화면이 이미 대화면 아무것도 하지 않는다. */
async function ensureChat(page: Page): Promise<void> {
  await expect(page.locator('#view-chat, #view-board').first()).toBeVisible({ timeout: 15_000 })
  if ((await page.locator('#view-chat').count()) > 0) return
  await page.locator('#view-tab-board').click()
  await expect(page.locator('#view-chat')).toBeVisible({ timeout: 15_000 })
}

/** 대화 화면에서 그 제목(cwd 폴더 이름)의 세션을 골라 보낸다. */
async function sendFromChat(page: Page, title: string): Promise<void> {
  await ensureChat(page)
  await sendFromItem(page, page.locator(`#view-chat .chat-item[title="${title}"]`))
}

async function sendFromItem(page: Page, item: Locator): Promise<void> {
  await ensureChat(page)
  await item.click()
  await expect(item).toHaveClass(/is-active/)
  const box = page.locator('#view-chat textarea')
  await expect(box).toBeEnabled({ timeout: 20_000 })
  await box.fill(SENT)
  await box.press('Enter')
  await expect(page.locator('#view-chat .composer .status')).toHaveText(STATUS)
}

async function withApp(
  seed: SeedOptions,
  prepare: (fx: ProjectFixture) => void,
  run: (page: Page, fx: ProjectFixture, app: ElectronApplication) => Promise<void>,
): Promise<void> {
  const fx = makeProjectFixture(seed)
  prepare(fx)
  const { app, page } = await launchProjectApp(fx, { startView: 'chat' })
  try {
    await run(page, fx, app)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
}

async function releaseGate(app: ElectronApplication, key: string): Promise<void> {
  await expect.poll(async () => await app.evaluate((_electron, name) => typeof Reflect.get(globalThis, name), key)).toBe('function')
  await app.evaluate((_electron, name) => {
    const resolve = Reflect.get(globalThis, name) as (() => void) | undefined
    Object.defineProperty(globalThis, name, { value: undefined, configurable: true })
    resolve?.()
  }, key)
}

async function openChatAndSend(page: Page, title: string): Promise<Locator> {
  await ensureChat(page)
  const item = page.locator(`#view-chat .chat-item[title="${title}"]`)
  await item.click()
  const box = page.locator('#view-chat textarea')
  await expect(box).toBeEnabled({ timeout: 20_000 })
  await box.fill(SENT)
  await box.press('Enter')
  return box
}

test('워크트리 세션에 대화 화면에서 보내면 직접 재개한 터미널이 받는다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1' })
    },
    async (page) => {
      await ensureChat(page)
      await expect(page.locator('#view-chat .chat-item[title="wt1"]')).toBeVisible({ timeout: 20_000 })
      await resumeSession(page, 'wt-sess')
      await sendFromChat(page, 'wt1')
      await expectReceived(page, 'wt-sess', `FAKE_PI_RECV:${SENT}`)
    },
  )
})

test('역할 세션에 대화 화면에서 보내면 그 세션의 터미널이 받는다', async () => {
  await withApp(
    { ...PROJECT_SEED, groups: () => [{ id: 'g1', name: 'login', projectId: 'p1', worktreeIds: ['wt1'], sessionRoles: { 'role-1': 'implementer' } }] },
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      writeSession(fx, 'role-1', join(fx.base, 'wt', 'wt1'), 10)
    },
    async (page) => {
      await ensureChat(page)
      await expect(page.locator('#view-chat .chat-item[title="wt1"]')).toBeVisible({ timeout: 20_000 })
      await resumeSession(page, 'role-1')
      await sendFromChat(page, 'wt1')
      await expectReceived(page, 'role-1', `FAKE_PI_RECV:${SENT}`)
    },
  )
})

test('허브 세션에 대화 화면에서 보내면 허브 터미널이 받는다', async () => {
  await withApp(
    { ...PROJECT_SEED, groups: () => [{ id: 'g1', name: 'login', projectId: 'p1', worktreeIds: ['wt1'] }] },
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1' })
    },
    async (page) => {
      await ensureChat(page)
      await page.locator('#view-chat .chat-item[title="group_g1"]').click()
      const box = page.locator('#view-chat textarea')
      await expect(box).toBeEnabled({ timeout: 20_000 })
      // 허브 세션은 그룹 파일의 hubSessionId 로 이어진다.
      await page.evaluate(async () => {
        const api = (window as unknown as { api: { invoke: (channel: string, request?: unknown) => Promise<unknown> } }).api
        return await api.invoke('pi:send', { sessionId: 'hub-1', text: '', mode: 'resume' })
      })
      await expect.poll(async () => (await attach(page, 'hub-1')).ok).toBe(true)
      await box.fill(SENT)
      await box.press('Enter')
      await expect(page.locator('#view-chat .composer .status')).toHaveText(STATUS)
      await expectReceived(page, 'hub-1', `FAKE_PI_RECV:${SENT}`)
    },
  )
})

test('대화 화면이 보내는 중과 결과를 role=status 로 알리고 전송 버튼을 잠근다(AI-03)', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1' })
    },
    async (page, _fx, app) => {
      await app.evaluate(({ ipcMain }) => {
        let calls = 0
        ipcMain.removeHandler('pi:send')
        ipcMain.handle('pi:send', async () => {
          calls += 1
          await new Promise<void>((resolve) => {
            Object.defineProperty(globalThis, 'releaseAi03Send', { value: resolve, configurable: true })
          })
          return calls === 1 ? { ok: true } : { ok: false, error: '터미널을 찾을 수 없습니다' }
        })
      })
      await ensureChat(page)
      const item = page.locator('#view-chat .chat-item[title="group_g1"]')
      await item.click()
      const box = page.locator('#view-chat textarea')
      const status = page.locator('#view-chat .composer .status')
      const send = page.locator('#view-chat .composer button[type="submit"]')
      await expect(box).toBeEnabled({ timeout: 20_000 })
      await expect(status).toHaveAttribute('role', 'status')

      await box.fill(SENT)
      await box.press('Enter')
      await expect(status).toHaveText('보내는 중…')
      await expect(send).toBeDisabled()
      await releaseGate(app, 'releaseAi03Send')
      await expect(status).toHaveText(STATUS)
      await expect(status).toHaveClass('status ok')
      await expect(box).toHaveValue('')
      await expect(send).toBeDisabled()
      await box.fill(SENT)
      await expect(send).toBeEnabled()

      await box.press('Enter')
      await expect(status).toHaveText('보내는 중…')
      await expect(send).toBeDisabled()
      await releaseGate(app, 'releaseAi03Send')
      await expect(status).toHaveText('터미널을 찾을 수 없습니다')
      await expect(status).toHaveClass('status err')
      await expect(send).toBeEnabled()
    },
  )
})

test('보내는 중에 다른 세션으로 옮겨도 그 세션에는 상태가 붙지 않고 결과는 보낸 세션에 남는다(AI-03)', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1' })
    },
    async (page, _fx, app) => {
      await app.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('pi:send')
        ipcMain.handle('pi:send', async () => {
          await new Promise<void>((resolve) => {
            Object.defineProperty(globalThis, 'releaseAi03MoveSend', { value: resolve, configurable: true })
          })
          return { ok: true }
        })
      })
      await ensureChat(page)
      const a = page.locator('#view-chat .chat-item[title="wt1"]')
      const b = page.locator('#view-chat .chat-item[title="group_g1"]')
      const box = page.locator('#view-chat textarea')
      const status = page.locator('#view-chat .composer .status')
      const send = page.locator('#view-chat .composer button[type="submit"]')

      await a.click()
      await expect(box).toBeEnabled({ timeout: 20_000 })
      await box.fill(SENT)
      await box.press('Enter')
      await expect(status).toHaveText('보내는 중…')
      await expect(send).toBeDisabled()

      await b.click()
      await expect(b).toHaveClass(/is-active/)
      await expect(status).toHaveText('')
      const draft = 'B 에 남는 초안'
      await box.fill(draft)
      await expect(send).toBeEnabled()

      await releaseGate(app, 'releaseAi03MoveSend')
      await expect(status).not.toHaveText(STATUS, { timeout: 2_000 })
      await expect(box).toHaveValue(draft)

      await a.click()
      await expect(status).toHaveText(STATUS)
      await expect(box).toHaveValue('')
      await b.click()
      await expect(status).toHaveText('')
      await expect(box).toHaveValue(draft)
    },
  )
})

test('보내는 중에 다른 화면에 갔다 와도 보내는 중 잠금과 문구가 남는다(AI-03)', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1' })
    },
    async (page, _fx, app) => {
      await app.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('pi:send')
        ipcMain.handle('pi:send', async () => {
          await new Promise<void>((resolve) => {
            Object.defineProperty(globalThis, 'releaseAi03RemountSend', { value: resolve, configurable: true })
          })
          return { ok: true }
        })
      })
      await ensureChat(page)
      const box = page.locator('#view-chat textarea')
      const status = page.locator('#view-chat .composer .status')
      const send = page.locator('#view-chat .composer button[type="submit"]')
      await page.locator('#view-chat .chat-item[title="group_g1"]').click()
      await expect(box).toBeEnabled({ timeout: 20_000 })
      await box.fill(SENT)
      await box.press('Enter')
      await expect(status).toHaveText('보내는 중…')
      await expect(send).toBeDisabled()

      await page.locator('#view-tab-board').click()
      await expect(page.locator('#view-board')).toBeVisible()
      await page.locator('#view-tab-board').click()
      await expect(status).toHaveText('보내는 중…')
      await expect(send).toBeDisabled()

      await releaseGate(app, 'releaseAi03RemountSend')
      await expect(status).toHaveText(STATUS)
      await expect(box).toHaveValue('')
    },
  )
})

test('대화 화면에서 세션을 고르면 세션 대화, `전체` 를 고르면 방으로 돌아간다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 's1', join(fx.base, 'wt', 'wt1'), 5)
    },
    async (page) => {
      await ensureChat(page)
      await page.locator('#chat-all').click()
      await expect(page.locator('#room-log')).toBeVisible()
      await expect(page.locator('#room-who')).toHaveText('Nimbus')

      await page.locator('#view-chat .chat-item[title="wt1"]').click()
      await expect(page.locator('#room-log')).toHaveCount(0)
      await expect(page.locator('.chat-main .chat-head .who')).toHaveText('wt1')

      await page.locator('#chat-all').click()
      await expect(page.locator('#chat-all')).toHaveClass(/is-active/)
      await expect(page.locator('#room-log')).toBeVisible()
      await expect(page.locator('.chat-main .chat-head .who')).toHaveText('Nimbus')

      await page.locator('.proj-head[data-proj]:visible').first().click()
      await expect(page.locator('#room-log')).toBeVisible()
    },
  )
})

test('끝난 세션에 보내면 확인하고, 취소하면 터미널을 띄우지 않는다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1' })
    },
    async (page, fx) => {
      const box = await openChatAndSend(page, 'wt1')
      const dialog = page.locator('#dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('#dialog-title')).toHaveText('세션이 실행 중이 아닙니다')
      await expect(dialog.getByRole('button', { name: '터미널에 그대로 보내기' })).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: '재개하고 보내기' })).toBeFocused()
      await dialog.getByRole('button', { name: '취소' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(box).toHaveValue(SENT)
      await expect(page.locator('#view-chat .composer .status')).toHaveText('')
      expect((await attach(page, 'wt-sess')).ok).toBe(false)
      expect(readFakePiCalls(fx)).toHaveLength(0)
    },
  )
})

test('끝난 세션 확인 창은 Escape 로 닫히고, 잠금이 풀려 다시 보내면 확인 창이 또 뜬다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1' })
    },
    async (page) => {
      const box = await openChatAndSend(page, 'wt1')
      const dialog = page.locator('#dialog')
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(box).toHaveValue(SENT)
      await expect(page.locator('#view-chat .composer button[type="submit"]')).toBeEnabled()
      await box.press('Enter')
      await expect(dialog).toBeVisible()
    },
  )
})

test('끝난 세션에서 `재개하고 보내기` 를 고르면 새 터미널에서 세션을 재개해 보낸다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1' })
    },
    async (page, fx) => {
      const box = await openChatAndSend(page, 'wt1')
      const dialog = page.locator('#dialog')
      await dialog.getByRole('button', { name: '재개하고 보내기' }).click()
      await expect(page.locator('#view-chat .composer .status')).toHaveText(RESUMED)
      await expect(box).toHaveValue('')
      await expectPromptFileContains(fx, SENT)
      expect((await attach(page, 'wt-sess')).ok).toBe(true)
      expect(readFakePiCalls(fx).length).toBeGreaterThan(0)
    },
  )
})

test('`재개하고 보내기` 가 같은 세션에 두 번 동시에 와도 터미널은 한 번만 띄운다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1' })
    },
    async (page, fx) => {
      await ensureChat(page)
      await expect(page.locator('#view-chat .chat-item[title="wt1"]')).toBeVisible({ timeout: 20_000 })
      await page.locator('#view-chat .chat-item[title="wt1"]').click()
      const results = await page.evaluate(async (sessionId) => {
        const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
        return await Promise.all([
          api.invoke('pi:send', { sessionId, text: '첫 번째 글', mode: 'resume' }),
          api.invoke('pi:send', { sessionId, text: '두 번째 글', mode: 'resume' }),
        ])
      }, 'wt-sess')
      expect(results).toHaveLength(2)
      expect(results).toEqual(expect.arrayContaining([{ ok: true, error: null, resumed: true }, { ok: true, error: null }]))
      expect(Object.keys(await groupTerminals(fx))).toEqual(['wt-sess'])
      await expect.poll(() => readFakePiCalls(fx).some((call) => call.argv.includes('--session'))).toBe(true)
      const calls = readFakePiCalls(fx).filter((call) => JSON.stringify(call.argv).includes('wt-sess'))
      expect(new Set(calls.map((call) => JSON.stringify(call))).size).toBe(1)
      await expectPromptFileContains(fx, '첫 번째 글')
      await expectReceived(page, 'wt-sess', '두 번째 글')
    },
  )
})

test('보드 인라인 대화에서 끝난 세션에 보내면 확인 창을 띄우고 취소하면 입력을 남긴다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1' })
    },
    async (page) => {
      await page.locator('#view-tab-board').click()
      await expect(page.locator('#view-board')).toBeVisible()
      await page.locator('.node[data-session="hub-1"]').click()
      const box = page.locator('.inspector .insp-chat textarea')
      await expect(box).toBeEditable({ timeout: 20_000 })
      await box.fill(SENT)
      await box.press('Enter')
      const dialog = page.locator('#dialog')
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: '취소' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(box).toHaveValue(SENT)
    },
  )
})

test('기록된 터미널이 닫혔으면 그대로 보내기를 권하지 않고 재개를 묻는다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1' })
    },
    async (page, fx) => {
      await ensureChat(page)
      await expect(page.locator('#view-chat .chat-item[title="wt1"]')).toBeVisible({ timeout: 20_000 })
      await resumeSession(page, 'wt-sess')
      const old = await attach(page, 'wt-sess')
      expect(old.ok && old.state).toBe('running')
      if (old.ok) await page.evaluate(async (id) => {
        const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
        await api.invoke('terminal:input', { terminalId: id, data: 'exit\r' })
      }, old.terminalId)
      await expect.poll(async () => {
        const now = await attach(page, 'wt-sess')
        return now.ok ? now.state : 'none'
      }).toBe('exited')

      await openChatAndSend(page, 'wt1')
      const dialog = page.locator('#dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('button', { name: '터미널에 그대로 보내기' })).toHaveCount(0)
      await dialog.getByRole('button', { name: '재개하고 보내기' }).click()
      await expect(page.locator('#view-chat .composer .status')).toHaveText(RESUMED)
      await expectPromptFileContains(fx, SENT)
      await expect
        .poll(() => new Set(readFakePiCalls(fx).filter((call) => JSON.stringify(call.argv).includes('wt-sess')).map((call) => JSON.stringify(call))).size)
        .toBe(2)
      const now = await attach(page, 'wt-sess')
      expect(now.ok && now.terminalId).not.toBe(old.ok ? old.terminalId : '')
    },
  )
})

test('같은 워크트리의 두 세션은 각자 자기 터미널로 받는다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'sess-b', join(fx.base, 'wt', 'wt1'), 10)
      writeSession(fx, 'sess-a', join(fx.base, 'wt', 'wt1'), 5)
    },
    async (page) => {
      await ensureChat(page)
      const items = page.locator('#view-chat .chat-item[title="wt1"]')
      await expect(items).toHaveCount(2)
      await resumeSession(page, 'sess-b')
      await resumeSession(page, 'sess-a')
      // 목록은 시작 시각 순이다 — 뒤 항목이 A(나중에 시작)다.
      await sendFromItem(page, items.nth(1))
      await expectReceived(page, 'sess-a', `FAKE_PI_RECV:${SENT}`)
      await sendFromItem(page, items.nth(0))
      await expectReceived(page, 'sess-b', `FAKE_PI_RECV:${SENT}`)
    },
  )
})
