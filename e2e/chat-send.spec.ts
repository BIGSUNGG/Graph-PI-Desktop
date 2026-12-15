/**
 * UX-11: 대화 화면의 전송(`pi:send`)이 세션이 쓰는 터미널을 찾는다.
 * 터미널은 그룹 파일에 세 군데로 기록된다 — 워크트리(`worktreeTerminals`), 역할 세션(`sessionTerminals`), 허브(`hubTerminalId`).
 * 세션은 cwd 경로로 이 기록을 되찾아야 한다. 가짜 Orca(e2e/fake-orca.cjs)가 받은 `terminal send` 호출과 화면 상태로 확인한다.
 *
 * 사용자의 Orca 를 건드리지 않는다: 데이터·세션 폴더·Orca 스냅샷은 격리 폴더(공용 시드: e2e/project-fixture.ts)다.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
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
const RESUMED = '재개함 · 새 터미널에서 이어 갑니다'

/** pi 입력창이 떠 있는 화면(맨 아래 경계선 뒤에 재개 안내가 없다). */
const LIVE_SCREEN = ['─'.repeat(40), '  model: gpt-5  cwd: wt1', '▌ ']
/** pi 가 끝난 화면 — 마지막 경계선 뒤에 재개 안내가 남아 있다(`isPiScreen` 이 끝남으로 읽는다). */
const ENDED_SCREEN = [...LIVE_SCREEN, '', 'To resume this session: pi --session 4f1c', '']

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
  // 세션 실행 여부는 파일 수정 시각의 120초 창으로 정해진다 — 지난 대화는 그 시각까지 늦춘다.
  const when = new Date(Date.now() - minutesAgo * 60_000)
  utimesSync(file, when, when)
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
  return sendFromItem(page, fx, page.locator(`#view-chat .chat-item[title="${title}"]`))
}

/** 목록 항목을 직접 고르는 판. 같은 폴더의 세션은 제목이 같아 순서로 고를 때 쓴다. */
async function sendFromItem(page: Page, fx: ProjectFixture, item: Locator): Promise<string[] | undefined> {
  await page.getByRole('tab', { name: '대화' }).click()
  await item.click()
  await expect(item).toHaveClass(/is-active/)
  const box = page.locator('#view-chat textarea')
  await expect(box).toBeEnabled({ timeout: 20_000 })
  await box.fill(SENT)
  await box.press('Enter')
  await expect(page.locator('.composer .status')).toHaveText(STATUS)
  // 보낸 것이 여러 번이면 마지막 호출이 방금 보낸 것이다.
  return readFakeOrcaCalls(fx)
    .filter((args) => args[0] === 'terminal' && args[1] === 'send')
    .at(-1)
}

function expectSentTo(call: string[] | undefined, handle: string): void {
  expect(call).toBeDefined()
  const args = call ?? []
  expect(args[args.indexOf('--terminal') + 1]).toBe(handle)
  expect(args[args.indexOf('--text') + 1]).toMatch(new RegExp(`^${SENT}`))
  expect(args).toContain('--enter')
}

/** 보낸 호출의 터미널 id. 본문·Enter 도 함께 확인한다. */
function sentTerminal(call: string[] | undefined): string {
  expect(call).toBeDefined()
  const args = call ?? []
  expect(args[args.indexOf('--text') + 1]).toMatch(new RegExp(`^${SENT}`))
  expect(args).toContain('--enter')
  return args[args.indexOf('--terminal') + 1] ?? ''
}

async function withApp(
  seed: SeedOptions,
  prepare: (fx: ProjectFixture) => void,
  run: (page: Page, fx: ProjectFixture, app: ElectronApplication) => Promise<void>,
  env: Record<string, string> = {},
  // 가짜 Orca 의 `terminal read` 가 돌려줄 화면. 기본은 모든 터미널이 실행 중인 pi 화면이다.
  screens: Record<string, string[]> = { '*': LIVE_SCREEN },
): Promise<void> {
  const fx = makeProjectFixture(seed)
  prepare(fx)
  const screenFile = join(fx.base, 'screens.json')
  writeFileSync(screenFile, JSON.stringify(screens))
  // 닫힌·사라진 터미널 주입 파일. 비어 있으면 주입 없음이고, 테스트가 켜진 채로 덮어쓴다(prepare 가 먼저 쓴 것은 둔다).
  const injectFiles: Record<string, string> = { closed: join(fx.base, 'closed.json'), stale: join(fx.base, 'stale.json') }
  for (const file of Object.values(injectFiles)) if (!existsSync(file)) writeFileSync(file, '[]')
  const { app, page } = await launchProjectApp(fx, {
    fakeOrca: true,
    env: {
      ...env,
      GP_FAKE_ORCA_READ_FILE: screenFile,
      GP_FAKE_ORCA_CLOSED_FILE: injectFiles['closed'] ?? '',
      GP_FAKE_ORCA_STALE_FILE: injectFiles['stale'] ?? '',
    },
  })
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

test('터미널을 기록한 워크트리 세션에 대화 화면에서 보낸다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      const hubCwd = join(fx.workspaces, 'nimbus', 'group_g1')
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
      const hubCwd = join(fx.workspaces, 'nimbus', 'group_g1')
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
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 10)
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
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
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
      // 보낸 세션 A 의 상태 요소는 B 를 보는 동안 DOM 에 없다. 옛 코드는 결과가 오는 즉시
      // B 의 공유 상태에 `전달됨` 을 썼다. 응답 전후 어느 시점에도 붙지 않는다.
      await expect(status).not.toHaveText(STATUS, { timeout: 2_000 })
      await expect(box).toHaveValue(draft)

      await a.click()
      await expect(status).toHaveText(STATUS)
      // 보낸 세션 A 의 초안은 성공과 함께 비었다 — B 에 적은 글은 A 로 따라오지 않는다(후속-입력초안 D3·D4).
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
      await page.locator('#view-chat .chat-item[title="group_g1"]').click()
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
      const hubCwd = join(fx.workspaces, 'nimbus', 'group_g1')
      writeSession(fx, 'hub-1', hubCwd, 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', hubTerminalId: 'term-hub' })
    },
    async (page, fx) => {
      expectSentTo(await sendFromChat(page, fx, 'group_g1'), 'term-hub')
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

/** 그룹 파일에 기록된 세션별 터미널(아직 기록 전이면 빈 객체). */
function sessionTerminals(fx: ProjectFixture): Record<string, string> {
  const store = JSON.parse(readFileSync(join(fx.data, 'groups.json'), 'utf8')) as {
    groups: { id: string; sessionTerminals?: Record<string, string> }[]
  }
  return store.groups.find((group) => group.id === 'g1')?.sessionTerminals ?? {}
}

/** 그 경로에서 시작한 `agent launch` 호출들. */
function launchesAt(fx: ProjectFixture, path: string): string[][] {
  return readFakeOrcaCalls(fx).filter(
    (args) => args[0] === 'agent' && args[1] === 'launch' && args[args.indexOf('--worktree') + 1] === `path:${path}`,
  )
}

/** 가짜 Orca 가 받은 `terminal close --terminal <id>` 의 id 들. */
function terminalCloses(fx: ProjectFixture): string[] {
  return readFakeOrcaCalls(fx)
    .filter((args) => args[0] === 'terminal' && args[1] === 'close')
    .map((args) => args[args.indexOf('--terminal') + 1] ?? '')
}

/** 보드의 `새 세션` 대화상자로 현재 선택(여기서는 워크트리)에서 세션을 띄운다. */
async function startSession(page: Page): Promise<void> {
  await page.getByRole('button', { name: '새 세션', exact: true }).click()
  const dialog = page.locator('#dialog')
  await expect(dialog.locator('#dlg-s-model')).toBeVisible()
  await dialog.getByRole('button', { name: '시작', exact: true }).click()
  await expect(dialog).toHaveCount(0)
}

test('같은 워크트리에서 띄운 두 세션이 각자 자기 터미널로 간다', async () => {
  const wtCwd = (fx: ProjectFixture): string => join(fx.base, 'wt', 'wt1')
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1' })
    },
    async (page, fx) => {
      // 대화상자의 대상은 현재 선택이다 — 워크트리 `wt1` 을 고른다.
      await page.locator('.grp[data-group="g1"] .grp-head').click()
      const row = page.locator('.wt-row', { hasText: 'login' })
      await row.click()
      await expect(row).toHaveAttribute('aria-current', 'true')

      await startSession(page)
      await expect.poll(() => launchesAt(fx, wtCwd(fx)).length).toBe(1)
      writeSession(fx, 'sess-a', wtCwd(fx), 0)

      await startSession(page)
      await expect.poll(() => launchesAt(fx, wtCwd(fx)).length).toBe(2)
      writeSession(fx, 'sess-b', wtCwd(fx), 0)

      // 두 세션은 같은 폴더라 제목이 같다 — 목록은 시작 시각 순이므로 순서로 고른다.
      // 목록이 둘이 되려면 앱이 두 파일을 다 읽어 짝짓기까지 마친 뒤다(기록을 먼저 쓰고 목록을 민다).
      await page.getByRole('tab', { name: '대화' }).click()
      const items = page.locator('#view-chat .chat-item[title="wt1"]')
      await expect(items).toHaveCount(2)

      const firstTerminal = sentTerminal(await sendFromItem(page, fx, items.nth(0)))
      const secondTerminal = sentTerminal(await sendFromItem(page, fx, items.nth(1)))
      // 고치기 전에는 둘 다 마지막 실행의 터미널로 갔다.
      expect(firstTerminal).not.toBe(secondTerminal)
      // 각 세션은 자기 실행의 터미널로 기록된다.
      const recorded = sessionTerminals(fx)
      expect(recorded['sess-a']).toBe(firstTerminal)
      expect(recorded['sess-b']).toBe(secondTerminal)
    },
    { GP_FAKE_ORCA_LAUNCH_TERMINAL: '1' },
  )
})

test('세션 터미널이 기록된 세션의 삭제 명령은 워크트리 터미널이 아니라 그 세션 터미널을 닫는다', async () => {  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', {
        hubSessionId: 'hub-1',
        worktreeTerminals: { wt1: 'term-worktree' },
        sessionTerminals: { 'wt-sess': 'term-recorded' },
      })
    },
    async (page, fx) => {
      // 앱이 세션 목록을 읽은 뒤에 요청을 남긴다(시작 직후에 남기면 세션 목록이 비어 있어 처리되지 않는다).
      await page.getByRole('tab', { name: '대화' }).click()
      await expect(page.locator('#view-chat .chat-item[title="wt1"]')).toHaveCount(1)
      const at = new Date().toISOString()
      const groupStateDir = join(fx.workspaces, 'nimbus', 'group_g1', '.graph-pi')
      mkdirSync(groupStateDir, { recursive: true })
      appendFileSync(
        join(groupStateDir, 'state.jsonl'),
        `${JSON.stringify({
          type: 'command',
          id: 'close-session-1',
          groupId: 'g1',
          seq: 1,
          at,
          schemaVersion: 1,
          writer: 'hub',
          fromSessionId: 'hub-1',
          action: 'remove-session',
          target: 'wt-sess',
          value: null,
          status: 'pending',
          result: null,
          createdAt: at,
          executedAt: null,
        })}\n`,
      )
      // 허브 명령은 세션 기록 → 허브 → 워크트리 순으로 터미널을 찾는다(`sessionTerminalOf`).
      await expect.poll(() => terminalCloses(fx), { timeout: 20_000 }).toEqual(['term-recorded'])
    },
  )
})

/** 가짜 Orca 가 돌려줄 화면을 앱이 켜진 채로 바꾼다(파일은 `terminal read` 마다 다시 읽는다). */
function writeScreens(fx: ProjectFixture, screens: Record<string, string[]>): void {
  writeFileSync(join(fx.base, 'screens.json'), JSON.stringify(screens))
}

/** 닫힌(`closed`)·사라진(`stale`) 터미널 핸들을 앱이 켜진 채로 주입한다(가짜 Orca 가 호출마다 다시 읽는다). */
function writeHandles(fx: ProjectFixture, kind: 'closed' | 'stale', handles: string[]): void {
  writeFileSync(join(fx.base, `${kind}.json`), JSON.stringify(handles))
}

/** 그룹 파일의 허브 터미널 기록(지웠으면 null). */
function hubTerminalOf(fx: ProjectFixture): string | null {
  const store = JSON.parse(readFileSync(join(fx.data, 'groups.json'), 'utf8')) as {
    groups: { id: string; hubTerminalId?: string | null }[]
  }
  return store.groups.find((group) => group.id === 'g1')?.hubTerminalId ?? null
}

/** 확인 창이 '터미널 없음' 변형인가 — 닫힌 터미널로 보내는 선택지도 그 경고도 없다. */
async function expectNoDeliverChoice(page: Page): Promise<void> {
  const dialog = page.locator('#dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('#dialog-title')).toHaveText('세션이 실행 중이 아닙니다')
  await expect(dialog.getByRole('button', { name: '터미널에 그대로 보내기' })).toHaveCount(0)
  await expect(dialog.locator('.muted')).toHaveCount(0)
}

/** 목록 항목으로 세션을 고르는 판(같은 폴더 두 세션). 결과 상태는 부르는 쪽이 본다. */
async function openChatAndSendItem(page: Page, item: Locator): Promise<Locator> {
  await page.getByRole('tab', { name: '대화' }).click()
  await item.click()
  const box = page.locator('#view-chat textarea')
  await expect(box).toBeEnabled({ timeout: 20_000 })
  await box.fill(SENT)
  await box.press('Enter')
  return box
}

/** 대화 화면에서 세션을 고르고 그 세션에 보낸다(끝난 세션 확인 흐름용 — 결과 상태는 부르는 쪽이 본다). */
async function openChatAndSend(page: Page, title: string): Promise<Locator> {
  await page.getByRole('tab', { name: '대화' }).click()
  await page.locator(`#view-chat .chat-item[title="${title}"]`).click()
  const box = page.locator('#view-chat textarea')
  await expect(box).toBeEnabled({ timeout: 20_000 })
  await box.fill(SENT)
  await box.press('Enter')
  return box
}

test('끝난 세션에 보내면 확인하고, 취소하면 아무것도 보내지 않는다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', hubTerminalId: 'term-hub' })
    },
    async (page, fx) => {
      const box = await openChatAndSend(page, 'group_g1')
      const dialog = page.locator('#dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('#dialog-title')).toHaveText('세션이 실행 중이 아닙니다')
      // 파괴적인 '그대로 보내기' 가 아니라 안전한 선택(재개)에 첫 포커스가 간다.
      await expect(dialog.getByRole('button', { name: '재개하고 보내기' })).toBeFocused()

      await dialog.getByRole('button', { name: '취소' }).click()
      await expect(dialog).toHaveCount(0)
      // 취소는 오류가 아니다: `보내는 중…` 만 지우고 입력은 남긴다.
      await expect(page.locator('#view-chat .composer .status')).toHaveText('')
      await expect(box).toHaveValue(SENT)
      // 셸에 글을 흘리지 않았다 — `terminal send` 가 한 번도 가지 않는다.
      expect(readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send')).toHaveLength(0)
    },
    {},
    { 'term-hub': ENDED_SCREEN },
  )
})

test('끝난 세션 확인 창은 Escape 로 닫히고, 잠금이 풀려 다시 보내면 확인 창이 또 뜬다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', sessionTerminals: { 'wt-sess': 'term-wt' } })
    },
    async (page, fx) => {
      const box = await openChatAndSend(page, 'wt1')
      const dialog = page.locator('#dialog')
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      // 취소와 같다: `보내는 중…` 만 지우고 입력은 남기며 섈로는 아무것도 가지 않는다.
      await expect(page.locator('#view-chat .composer .status')).toHaveText('')
      await expect(box).toHaveValue(SENT)
      expect(readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send')).toHaveLength(0)
      // 잠금이 풀렸다: 같은 세션에 다시 보내면 확인 창이 다시 뜨고, 이번에는 그대로 보내기를 고른다.
      await box.press('Enter')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('button', { name: '재개하고 보내기' })).toBeFocused()
      await dialog.getByRole('button', { name: '터미널에 그대로 보내기' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.locator('#view-chat .composer .status')).toHaveText(STATUS)
      const sends = readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send')
      expect(sends).toHaveLength(1)
      expectSentTo(sends[0], 'term-wt')
    },
    {},
    { 'term-wt': ENDED_SCREEN },
  )
})

test('보드 인라인 대화의 확인 창도 Escape 로 닫히고 입력창이 다시 살아난다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { sessionTerminals: { 'wt-sess': 'term-wt' } })
    },
    async (page, fx) => {
      await page.locator('.node[data-session="wt-sess"]').click()
      const box = page.locator('.inspector .insp-chat textarea')
      await expect(box).toBeEditable({ timeout: 20_000 })
      await box.fill(SENT)
      await box.press('Enter')
      const dialog = page.locator('#dialog')
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      // busy 가 남었다면 입력창이 disabled 로 남는다(잠금이 풀렸다는 증거).
      await expect(box).toBeEditable()
      await expect(box).toHaveValue(SENT)
      expect(readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send')).toHaveLength(0)
      // 다시 보내면 확인 창이 또 뜨고, 그대로 보내기를 고르면 한 번 간다.
      await box.press('Enter')
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: '터미널에 그대로 보내기' }).click()
      await expect(dialog).toHaveCount(0)
      // 보내기가 끝나면 입력이 비운다 — 그 뒤에 호출을 센다(전송은 비동기다).
      await expect(box).toHaveValue('')
      expect(readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send')).toHaveLength(1)
    },
    {},
    { 'term-wt': ENDED_SCREEN },
  )
})

test('끝난 세션에서 `터미널에 그대로 보내기` 를 고르면 기존 터미널로 보낸다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', hubTerminalId: 'term-hub' })
    },
    async (page, fx) => {
      await openChatAndSend(page, 'group_g1')
      const dialog = page.locator('#dialog')
      await dialog.getByRole('button', { name: '터미널에 그대로 보내기' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.locator('#view-chat .composer .status')).toHaveText(STATUS)
      const sent = readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send').at(-1)
      expectSentTo(sent, 'term-hub')
    },
    {},
    { 'term-hub': ENDED_SCREEN },
  )
})

test('끝난 세션에서 `재개하고 보내기` 를 고르면 새 터미널에서 세션을 재개해 보낸다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      // 허브는 따로 있고, 보낼 세션은 앱이 재개할 수 있는(파일이 있는) 사용자 세션이다.
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      // 터미널 기록이 없으므로 `그대로 보내기` 는 없다.
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1' })
    },
    async (page, fx) => {
      const box = await openChatAndSend(page, 'wt1')
      const dialog = page.locator('#dialog')
      // 기록된 터미널이 없으면 `그대로 보내기` 도, 그 경고 문구도 없다.
      await expect(dialog.getByRole('button', { name: '터미널에 그대로 보내기' })).toHaveCount(0)
      await expect(dialog.locator('.muted')).toHaveCount(0)
      await dialog.getByRole('button', { name: '재개하고 보내기' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.locator('#view-chat .composer .status')).toHaveText(RESUMED)
      await expect(box).toHaveValue('')

      // 새 터미널의 명령이 `pi --session <세션 파일> @<프롬프트 파일>` 이다(`userResumeCommand`).
      const created = readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'create').at(-1)
      expect(created).toBeDefined()
      const command = (created ?? [])[(created ?? []).indexOf('--command') + 1] ?? ''
      expect(command).toContain('--session')
      expect(command).toContain('@')
      // 그 터미널이 이 세션의 터미널로 기록돼 다음 전송이 그리로 간다(핸들은 가짜 Orca 가 만든다).
      const handle = sessionTerminals(fx)['wt-sess'] ?? ''
      expect(handle).toMatch(/^fake-term-/)
      expect(created).toContain(`path:${join(fx.base, 'wt', 'wt1')}`)

      // 다음 전송은 기록된 새 터미널로 간다(그 핸들의 화면을 pi 로 바꾼다 — 핸들은 실행 중에 정해진다).
      writeScreens(fx, { '*': LIVE_SCREEN })
      await box.fill(SENT)
      await box.press('Enter')
      await expect(page.locator('#view-chat .composer .status')).toHaveText(STATUS)
      const sent = readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send').at(-1)
      expectSentTo(sent, handle)
    },
    {},
    { 'term-hub': ENDED_SCREEN },
  )
})

test('실행 중으로 보이지 않아도 기록된 터미널이 pi 화면이면 묻지 않고 보낸다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', hubTerminalId: 'term-hub' })
    },
    async (page, fx) => {
      await openChatAndSend(page, 'group_g1')
      const dialog = page.locator('#dialog')
      await expect(page.locator('#view-chat .composer .status')).toHaveText(STATUS)
      await expect(dialog).toHaveCount(0)
      expectSentTo(readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send').at(-1), 'term-hub')
    },
    {},
    // 화면이 pi 입력창이면 세션 파일 시각과 무관하게 그 터미널이 살아 있다.
    { 'term-hub': LIVE_SCREEN },
  )
})

test('끝난 역할 세션에서 `재개하고 보내기` 를 고르면 `--session-id` 로 다시 띄운다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      // 역할 세션의 재개는 RoleResumer 가 맡는다(사용자 세션의 `--session` 경로가 아니다).
      patchGroup(fx, 'g1', {
        sessionRoles: { 'wt-sess': 'implementer' },
        sessionTerminals: { 'wt-sess': 'term-role' },
      })
    },
    async (page, fx) => {
      await openChatAndSend(page, 'wt1')
      const dialog = page.locator('#dialog')
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: '재개하고 보내기' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.locator('#view-chat .composer .status')).toHaveText(RESUMED)

      const created = readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'create').at(-1)
      expect(created).toBeDefined()
      const command = (created ?? [])[(created ?? []).indexOf('--command') + 1] ?? ''
      expect(command).toContain('--session-id')
      expect(command).toContain('wt-sess')
      // 새 터미널이 그 세션의 터미널로 기록된다.
      expect(sessionTerminals(fx)['wt-sess']).toMatch(/^fake-term-/)
    },
    {},
    { 'term-role': ENDED_SCREEN },
  )
})

test('재개가 실패하면 `재개 실패` 상태를 보이고 입력을 남긴다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
    },
    async (page) => {
      const box = await openChatAndSend(page, 'wt1')
      await page.locator('#dialog').getByRole('button', { name: '재개하고 보내기' }).click()
      await expect(page.locator('#dialog')).toHaveCount(0)
      await expect(page.locator('#view-chat .composer .status')).toHaveText(/^재개 실패 · /)
      await expect(box).toHaveValue(SENT)
    },
    // 가짜 Orca 가 `terminal create` 를 거부한다.
    { GP_FAKE_ORCA_FAIL_CREATE: '1' },
    { '*': ENDED_SCREEN },
  )
})

test('`재개하고 보내기` 가 같은 세션에 두 번 동시에 와도 터미널은 한 번만 띄우고 나머지 글은 앞 호출이 띄운 터미널로 보낸다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 20)
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', worktreeTerminals: { wt1: 'term-wt' } })
    },
    async (page, fx) => {
      // 세션 목록을 먼저 읽게 한다(보내기는 앱이 아는 세션만 받는다).
      await page.getByRole('tab', { name: '대화' }).click()
      await page.locator('#view-chat .chat-item[title="wt1"]').click()
      // 채팅 입력창과 상세 인라인 대화가 거의 동시에 `재개하고 보내기` 를 누른 상황: IPC 두 번을 나란히 보낸다.
      const results = await page.evaluate(async (sessionId) => {
        const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
        return await Promise.all([
          api.invoke('pi:send', { sessionId, text: '첫 번째 글', mode: 'resume' }),
          api.invoke('pi:send', { sessionId, text: '두 번째 글', mode: 'resume' }),
        ])
      }, 'wt-sess')
      // 둘 다 성공이다 — 먼저 줄을 선 호출만 재개하고, 나머지는 재개하지 않고(`resumed` 없음) 그 터미널로 보냈다.
      // 두 IPC 중 어느 쪽이 먼저 줄을 서는지는 정하지 않는다(부하에 따라 바뀐다).
      expect(results).toHaveLength(2)
      expect(results).toEqual(expect.arrayContaining([{ ok: true, error: null, resumed: true }, { ok: true, error: null }]))
      const deliveredText = (results[0] as { resumed?: boolean }).resumed === true ? '두 번째 글' : '첫 번째 글'
      const calls = readFakeOrcaCalls(fx)
      // 터미널은 한 번만 뜨다: 같은 세션 파일에 pi 가 둘뜨지 않는다.
      expect(calls.filter((args) => args[0] === 'terminal' && args[1] === 'create')).toHaveLength(1)
      const handle = sessionTerminals(fx)['wt-sess'] ?? ''
      expect(handle).toMatch(/^fake-term-/)
      // 재개하지 않은 호출의 글은 새 터미널로 보내진다(`terminal send` 한 번).
      const sends = calls.filter((args) => args[0] === 'terminal' && args[1] === 'send')
      expect(sends).toHaveLength(1)
      const sent = sends[0] ?? []
      expect(sent[sent.indexOf('--terminal') + 1]).toBe(handle)
      expect(sent[sent.indexOf('--text') + 1]).toContain(deliveredText)
    },
    {},
    { 'term-wt': ENDED_SCREEN },
  )
})

test('보드 인라인 대화도 끝난 세션이면 같은 확인을 띄우고, 취소하면 입력을 남긴다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { sessionTerminals: { 'wt-sess': 'term-wt' } })
    },
    async (page, fx) => {
      await page.locator('.node[data-session="wt-sess"]').click()
      const box = page.locator('.inspector .insp-chat textarea')
      await expect(box).toBeEditable({ timeout: 20_000 })
      await box.fill(SENT)
      await box.press('Enter')

      const dialog = page.locator('#dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('#dialog-title')).toHaveText('세션이 실행 중이 아닙니다')
      await dialog.getByRole('button', { name: '취소' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(box).toHaveValue(SENT)
      expect(readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send')).toHaveLength(0)
    },
    {},
    { 'term-wt': ENDED_SCREEN },
  )
})

test('기록된 터미널이 닫혔으면 대화 화면은 그 터미널로 보내지 않고 재개만 권한다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', hubTerminalId: 'term-hub' })
      writeHandles(fx, 'closed', ['term-hub'])
    },
    async (page, fx) => {
      const box = await openChatAndSend(page, 'group_g1')
      // 예전에는 닫힌 터미널로 `그대로 보내기` 를 권했고, 고르면 Orca 오류가 떴다.
      await expectNoDeliverChoice(page)
      expect(readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send')).toHaveLength(0)
      // 닫힌 기록은 그 그룹에서 지웠다 — 다음에도 그 핸들로 가지 않는다.
      expect(hubTerminalOf(fx)).toBe(null)

      // 재개하면 새 터미널이 이 세션(허브)의 터미널로 기록된다(허브 재개는 RoleResumer 가 맡는다).
      await page.locator('#dialog').getByRole('button', { name: '재개하고 보내기' }).click()
      await expect(page.locator('#view-chat .composer .status')).toHaveText(RESUMED)
      await expect(box).toHaveValue('')
      const resumed = hubTerminalOf(fx) ?? ''
      expect(resumed).toMatch(/^fake-term-/)
      // 닫힌 터미널로는 재개 전후 모두 `terminal send` 가 가지 않는다.
      const sentTo = readFakeOrcaCalls(fx)
        .filter((args) => args[0] === 'terminal' && args[1] === 'send')
        .map((args) => args[args.indexOf('--terminal') + 1])
      expect(sentTo).not.toContain('term-hub')
      expect(sentTo).not.toContain(resumed)
    },
    {},
    {},
  )
})

test('실행 중인 세션의 기록된 터미널이 닫혔으면 Orca 오류 대신 재개를 묻는다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      // 최근 활동(실행 중) 세션 + 닫힌 터미널 기록.
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 0)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', hubTerminalId: 'term-hub' })
      writeHandles(fx, 'closed', ['term-hub'])
    },
    async (page, fx) => {
      const box = await openChatAndSend(page, 'group_g1')
      // 확인 창이 뜬 뒤에 보낸 호출을 센다(보내기는 비동기다).
      await expectNoDeliverChoice(page)
      // 닫힘을 확인할 때만 그 터미널로 한 번 시도하고, 그 뒤로는 보내지 않는다.
      const sends = readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send')
      expect(sends).toHaveLength(1)
      expectSentTo(sends[0], 'term-hub')
      await page.locator('#dialog').getByRole('button', { name: '취소' }).click()
      await expect(page.locator('#dialog')).toHaveCount(0)
      // 예전에는 입력창에 `terminal_not_writable: …` 오류가 떴다.
      await expect(page.locator('#view-chat .composer .status')).toHaveText('')
      await expect(box).toHaveValue(SENT)
      expect(hubTerminalOf(fx)).toBe(null)
    },
    {},
    {},
  )
})

test('확인 창이 뜬 뒤 터미널이 닫히면 그대로 보내기는 실패 문구를 남기고 다음에는 그 선택지도 없다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 10)
      patchGroup(fx, 'g1', { hubSessionId: 'hub-1', hubTerminalId: 'term-hub' })
    },
    async (page, fx) => {
      const box = await openChatAndSend(page, 'group_g1')
      const dialog = page.locator('#dialog')
      // 아직 살아 있는(셸) 터미널이라 `그대로 보내기` 선택지가 있다.
      await expect(dialog.getByRole('button', { name: '터미널에 그대로 보내기' })).toBeVisible()
      // 그 사이 사용자가 터미널을 닫았다.
      writeHandles(fx, 'closed', ['term-hub'])
      await dialog.getByRole('button', { name: '터미널에 그대로 보내기' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.locator('#view-chat .composer .status')).toHaveText('터미널이 닫혀 보내지 못했습니다')
      // 실패해도 입력은 남긴다.
      await expect(box).toHaveValue(SENT)

      // 닫힌 기록을 지웠으므로 다시 보내면 확인 창에 `그대로 보내기` 가 없다.
      await box.press('Enter')
      await expectNoDeliverChoice(page)
      expect(readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send')).toHaveLength(1)
    },
    {},
    { 'term-hub': ENDED_SCREEN },
  )
})

test('같은 워크트리 다른 세션의 터미널로는 대신 보내지 않는다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      // B(먼길부터) 의 터미널이 워크트리 터미널로 기록되어 있고, A 는 자기 터미널 기록이 없다.
      writeSession(fx, 'sess-b', join(fx.base, 'wt', 'wt1'), 10)
      writeSession(fx, 'sess-a', join(fx.base, 'wt', 'wt1'), 5)
      patchGroup(fx, 'g1', { sessionTerminals: { 'sess-b': 'term-b' }, worktreeTerminals: { wt1: 'term-b' } })
    },
    async (page, fx) => {
      await page.getByRole('tab', { name: '대화' }).click()
      const items = page.locator('#view-chat .chat-item[title="wt1"]')
      await expect(items).toHaveCount(2)
      // 목록은 시작 시각 순이다 — 뒤 항목이 A(나중에 시작)다.
      const box = await openChatAndSendItem(page, items.nth(1))
      await expectNoDeliverChoice(page)
      // B 의 터미널로 대신 가지 않는다(되짚기는 자기 기록이 없을 때만, 남의 터미널은 아니다).
      expect(readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send')).toHaveLength(0)
      await page.locator('#dialog').getByRole('button', { name: '취소' }).click()
      await expect(box).toHaveValue(SENT)

      // B 에 보내면 자기 터미널로 간다.
      writeScreens(fx, { 'term-b': LIVE_SCREEN })
      expectSentTo(await sendFromItem(page, fx, items.nth(0)), 'term-b')
    },
    {},
    {},
  )
})

test('Orca 가 모르는(사라진) 터미널 기록도 닫힌 것으로 보고 지운다', async () => {
  await withApp(
    PROJECT_SEED,
    (fx) => {
      writeSession(fx, 'wt-sess', join(fx.base, 'wt', 'wt1'), 10)
      patchGroup(fx, 'g1', { sessionTerminals: { 'wt-sess': 'term-gone' } })
      writeHandles(fx, 'stale', ['term-gone'])
    },
    async (page, fx) => {
      await openChatAndSend(page, 'wt1')
      await expectNoDeliverChoice(page)
      expect(readFakeOrcaCalls(fx).filter((args) => args[0] === 'terminal' && args[1] === 'send')).toHaveLength(0)
      // 사라진 핸들은 세션 기록에서 지운다.
      expect(sessionTerminals(fx)).toEqual({})
      // 재개하면 새 터미널로 이어 간다.
      await page.locator('#dialog').getByRole('button', { name: '재개하고 보내기' }).click()
      await expect(page.locator('#view-chat .composer .status')).toHaveText(RESUMED)
      expect(sessionTerminals(fx)['wt-sess']).toMatch(/^fake-term-/)
    },
    {},
    {},
  )
})
