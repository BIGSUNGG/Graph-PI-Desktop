/**
 * UX-11: 대화 화면의 전송(`pi:send`)이 세션이 쓰는 터미널을 찾는다.
 * 터미널은 그룹 파일에 세 군데로 기록된다 — 워크트리(`worktreeTerminals`), 역할 세션(`sessionTerminals`), 허브(`hubTerminalId`).
 * 세션은 cwd 경로로 이 기록을 되찾아야 한다. 가짜 Orca(e2e/fake-orca.cjs)가 받은 `terminal send` 호출과 화면 상태로 확인한다.
 *
 * 사용자의 Orca 를 건드리지 않는다: 데이터·세션 폴더·Orca 스냅샷은 격리 폴더(공용 시드: e2e/project-fixture.ts)다.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import {
  defaultOrca,
  launchProjectApp,
  makeProjectFixture,
  readFakeOrcaCalls,
  type ProjectFixture,
  type SeedOptions,
} from './project-fixture.ts'

const SLUG = '-C-Projects-chat-send-fixture'
const SENT = '이 문장은 터미널로 가야 한다'
const STATUS = '전달됨 · 터미널 입력 대기'

/** 대화 목록의 제목은 세션 cwd 의 마지막 폴더 이름이다(`titleForFile`). 그래서 세션은 cwd 로 고른다. */
function writeSession(fx: ProjectFixture, id: string, cwd: string, minutesAgo: number): void {
  const stamp = new Date(Date.now() - minutesAgo * 60_000).toISOString()
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: `${id} 시작` } }),
  ]
  mkdirSync(join(fx.sessions, SLUG), { recursive: true })
  writeFileSync(join(fx.sessions, SLUG, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

/** 시드한 그룹 파일의 한 그룹에 터미널 기록을 덧붙인다(공용 시드는 기록을 비워 둔다). */
function patchGroup(fx: ProjectFixture, groupId: string, patch: Record<string, unknown>): void {
  const file = join(fx.data, 'groups.json')
  const store = JSON.parse(readFileSync(file, 'utf8')) as { groups: { id: string }[] }
  writeFileSync(file, JSON.stringify({ ...store, groups: store.groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)) }))
}

/** 그룹의 워크트리 `wt1`(공용 시드가 정하는 경로 `<base>/wt/wt1`)을 Orca 스냅샷에도 올린다. 외부 세션으로 막히지 않게 한다. */
function withWorktree(fx: ProjectFixture): { projects: unknown[]; worktrees: unknown[] } {
  const worktrees = [
    { id: 'wt1', displayName: 'login', branch: 'feat/login', path: join(fx.base, 'wt', 'wt1'), repoId: 'rA', parentWorktreeId: null },
  ]
  return { projects: defaultOrca(fx).projects, worktrees }
}

const PROJECT_SEED: SeedOptions = {
  projects: (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }],
  groups: () => [{ id: 'g1', name: 'login', projectId: 'p1', worktreeIds: ['wt1'] }],
  orca: withWorktree,
  lastProjectId: 'p1',
  lastGroupId: 'g1',
  view: 'board',
}

/** 대화 화면에서 그 제목(cwd 폴더 이름)의 세션을 골라 보내고, 화면 상태와 가짜 Orca 가 받은 `terminal send` 를 돌려준다. */
async function sendFromChat(page: Page, fx: ProjectFixture, title: string): Promise<string[] | undefined> {
  await page.getByRole('tab', { name: '대화' }).click()
  const item = page.locator(`#view-chat .chat-item[title="${title}"]`)
  await item.click()
  await expect(item).toHaveClass(/is-active/)
  const box = page.locator('#view-chat textarea')
  await expect(box).toBeEnabled({ timeout: 20_000 })
  await box.fill(SENT)
  await box.press('Enter')
  await expect(page.locator('.composer .status')).toHaveText(STATUS)
  return readFakeOrcaCalls(fx).find((args) => args[0] === 'terminal' && args[1] === 'send')
}

function expectSentTo(call: string[] | undefined, handle: string): void {
  expect(call).toBeDefined()
  const args = call ?? []
  expect(args[args.indexOf('--terminal') + 1]).toBe(handle)
  expect(args[args.indexOf('--text') + 1]).toMatch(new RegExp(`^${SENT}`))
  expect(args).toContain('--enter')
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
    rmSync(fx.base, { recursive: true, force: true })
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

test('터미널을 기록한 워크트리 세션에 대화 화면에서 보낸다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      const hubCwd = join(fx.workspaces, 'nimbus', 'login')
      writeSession(fx, 'hub-1', hubCwd, 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', worktreeTerminals: { wt1: 'term-worktree' } })
    },
    async (page, fx) => {
      expectSentTo(await sendFromChat(page, fx, 'wt1'), 'term-worktree')
    },
  )
})

test('터미널을 기록한 역할 세션에 대화 화면에서 보낸다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      const hubCwd = join(fx.workspaces, 'nimbus', 'login')
      writeSession(fx, 'hub-1', hubCwd, 20)
      // 역할 세션은 워크트리 경로에서 돈다. 워크트리에는 터미널 기록이 없고 세션 기록(sessionTerminals)만 있다.
      writeSession(fx, 'role-1', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', {
        hubSessionId: 'hub-1',
        sessionRoles: { 'role-1': 'implementer' },
        sessionTerminals: { 'role-1': 'term-role' },
      })
    },
    async (page, fx) => {
      expectSentTo(await sendFromChat(page, fx, 'wt1'), 'term-role')
    },
  )
})

test('대화 화면이 보내는 중과 결과를 role=status 로 알리고 전송 버튼을 잠근다(AI-03)', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'login'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', hubTerminalId: 'term-hub' })
    },
    async (page, _fx, app) => {
      // 첫 보내기는 성공, 둘째는 실패를 돌려주되 보내는 순간을 붙잡아 두는 핸들러로 바꾼다.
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
      await page.getByRole('tab', { name: '대화' }).click()
      const item = page.locator('#view-chat .chat-item[title="login"]')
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
      // 성공하면 입력이 비므로 버튼은 빈 입력 규칙으로 비활성이다. 다시 쓰면 잠금이 풀렸는지 보인다.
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
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'login'), 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', {
        hubSessionId: 'hub-1',
        hubTerminalId: 'term-hub',
        worktreeTerminals: { wt1: 'term-worktree' },
      })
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
      await page.getByRole('tab', { name: '대화' }).click()
      const a = page.locator('#view-chat .chat-item[title="wt1"]')
      const b = page.locator('#view-chat .chat-item[title="login"]')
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
      // 보낸 세션 A 의 상태 요소는 B 를 보는 동안 DOM 에 없다. 옛 코드는 결과가 오는 즉시
      // B 의 공유 상태에 `전달됨` 을 썼다. 응답 전후 어느 시점에도 붙지 않는다.
      await expect(status).not.toHaveText(STATUS, { timeout: 2_000 })
      await expect(box).toHaveValue(draft)

      await a.click()
      await expect(status).toHaveText(STATUS)
      await expect(box).toHaveValue(draft)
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
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'login'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', hubTerminalId: 'term-hub' })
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
      await page.getByRole('tab', { name: '대화' }).click()
      const box = page.locator('#view-chat textarea')
      const status = page.locator('#view-chat .composer .status')
      const send = page.locator('#view-chat .composer button[type="submit"]')
      await page.locator('#view-chat .chat-item[title="login"]').click()
      await expect(box).toBeEnabled({ timeout: 20_000 })
      await box.fill(SENT)
      await box.press('Enter')
      await expect(status).toHaveText('보내는 중…')
      await expect(send).toBeDisabled()

      await page.getByRole('tab', { name: '보드' }).click()
      await page.getByRole('tab', { name: '대화' }).click()
      await expect(status).toHaveText('보내는 중…')
      await expect(send).toBeDisabled()

      await releaseGate(app, 'releaseAi03RemountSend')
      await expect(status).toHaveText(STATUS)
      await expect(box).toHaveValue('')
    },
  )
})

test('터미널을 기록한 허브 세션에 대화 화면에서 보낸다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      const hubCwd = join(fx.workspaces, 'nimbus', 'login')
      writeSession(fx, 'hub-1', hubCwd, 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', hubTerminalId: 'term-hub' })
    },
    async (page, fx) => {
      expectSentTo(await sendFromChat(page, fx, 'login'), 'term-hub')
    },
  )
})

/**
 * 결정 5: 대화 화면은 세션을 고르면 세션 대화, `전체`(세션 목록 맨 위)를 고르면 프로젝트 방이다.
 * 세션을 고른 적이 없으면(시작·그룹 선택) 방을 보인다 — 예전 Bots 화면이 이 줄로 옮겨졌다.
 */
test('대화 화면에서 세션을 고르면 세션 대화, `전체` 를 고르면 방으로 돌아간다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 's1', join(fx.base, 'wt', 'wt1'), 5)
    },
    async (page) => {
      await page.getByRole('tab', { name: '대화' }).click()
      // 시작 선택이 세션이면 대화 화면은 그 세션을 보인다 — 방은 `전체` 로 연다(결정 11).
      await page.locator('#chat-all').click()
      // 세션을 고른 적이 없으면 방(전체)이 열린다.
      await expect(page.locator('#room-log')).toBeVisible()
      await expect(page.locator('#room-who')).toHaveText('Nimbus')

      // 세션을 고르면 그 세션 대화로 바뀐다(방 로그는 없다).
      await page.locator('#view-chat .chat-item[title="wt1"]').click()
      await expect(page.locator('#room-log')).toHaveCount(0)
      await expect(page.locator('.chat-main .chat-head .who')).toHaveText('wt1')

      // `전체` 를 누르면 방으로 돌아간다.
      await page.locator('#chat-all').click()
      await expect(page.locator('#chat-all')).toHaveClass(/is-active/)
      await expect(page.locator('#room-log')).toBeVisible()
      await expect(page.locator('.chat-main .chat-head .who')).toHaveText('Nimbus')

      // 그룹·프로젝트를 골라도 방은 그대로다(세션을 고를 때만 세션 대화로 바뀐다).
      await page.locator('.proj-head[data-proj]:visible').first().click()
      await expect(page.locator('#room-log')).toBeVisible()
    },
  )
})
