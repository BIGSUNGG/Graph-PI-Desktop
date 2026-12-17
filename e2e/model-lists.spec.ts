/**
 * UX-15 모델 목록 출처 통일: 앱 설정·새 세션·워크트리 추가 대화상자가 모두 `pi --list-models`(`models:pi`)를 쓴다.
 * 규칙은 docs/30-specs/SPEC-graph-pi-ade.md 결정표 `모델 목록` 행에 있다.
 *
 * pi 를 부르지 않는다: `GP_PI_BIN` 이 가짜 `cli.js`(e2e/project-fixture.ts `writeFakePiCli`)를 가리켜 `--list-models` 표를 흉내 낸다.
 *  - `held`: 신호 파일이 생길 때까지 표를 내지 않는다 → 테스트가 읽는 중 상태를 본 다음 `release()` 로 신호 파일을 만든다(시간에 기대지 않는다).
 *  - `ready`: 처음부터 바로 표를 낸다.
 * 앱은 시작할 때 한 번 미리 읽으므로(`src/main/index.ts` `void listPiModels()`) 대화상자는 그 읽기에 합류하거나 캐시를 받는다.
 * 가짜 pi 는 불릴 때마다 로그 파일에 한 줄을 남겨(`ctx.piCalls()`) 읽은 횟수를 센다.
 *  - `missing`: `GP_PI_BIN`·`APPDATA` 를 모두 빈 곳으로 돌려 `pi 실행 파일을 찾을 수 없습니다` 를 만든다(e2e/role-models.spec.ts 와 같다).
 * 데이터·세션은 격리 폴더와 픽스처(e2e/project-fixture.ts)를 쓴다.
 *
 * 시작·추가 요청은 메인의 `pi:start`·`worktree:create` 처리기를 요청을 기록하는 것으로 바꿔 확인한다(진짜 세션·워크트리를 만들지 않는다).
 * 새 세션의 모델이 실제 터미널 실행 인자까지 가는지는 진짜 `pi:start` 처리기 + 가짜 터미널 pi(`fake-terminal-pi.cjs`)로 확인한다.
 * 워크트리 추가의 "첫 프롬프트" 는 진짜 `worktree:create` 처리기로, 만들기 다음에 그 경로에서 pi 가 뜨고
 * 모델·프롬프트 파일이 인자에 실리는지를 확인한다.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import {
  launchProjectApp,
  makeProjectFixture,
  readFakePiCalls,
  writeFakePiCli,
  type LaunchOptions,
  type ProjectFixture,
  type SeedOptions,
} from './project-fixture.ts'
import { chooseOption, selectorOptions } from './selector.ts'

/** `pi --list-models` 머리글 + 모델 줄(`:free` 접미사 1줄 포함). */
const TABLE = [
  'provider      model                          context  max-out  thinking  images',
  'anthropic     claude-haiku-5-5               1M       128K     yes       yes',
  'opencode-go   deepseek-v4.1-flash            128K     32K      yes       no',
  'tokenharbor   deepseek-v4-flash:free         128K     32K      yes       no',
].join('\n')
const FREE_ID = 'tokenharbor/deepseek-v4-flash:free'
const IDS = ['anthropic/claude-haiku-5-5', 'opencode-go/deepseek-v4.1-flash', FREE_ID]
const DEFAULT_LABEL = 'pi 기본값'
const LOADING_TEXT = '모델 목록을 읽는 중입니다…'
const FAILED_TEXT = '모델 목록을 불러오지 못했습니다: pi 실행 파일을 찾을 수 없습니다'

/** 보드 화면에 그룹 `g1` 이 선택돼 있다(`새 세션`·`워크트리` 버튼이 보인다). */
const SEED: SeedOptions = {
  projects: (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }],
  groups: () => [{ id: 'g1', name: '정산', projectId: 'p1' }],
  lastProjectId: 'p1',
  lastGroupId: 'g1',
  view: 'board',
}

type PiMode = 'held' | 'ready' | 'missing'
type Ctx = { app: ElectronApplication; page: Page; fx: ProjectFixture; release: () => void; piCalls: () => number }

async function withModelApp(pi: PiMode, run: (ctx: Ctx) => Promise<void>, launch: LaunchOptions = {}): Promise<void> {
  const fx = makeProjectFixture(SEED)
  // 이 스펙은 모델 목록 읽기만 본다. 미로그인 경고(⚠)가 끼지 않게 목록의 제공자를 모두 로그인 상태로 둔다.
  writeFileSync(
    join(fx.data, 'pi', 'auth.json'),
    JSON.stringify({
      anthropic: { type: 'api_key', key: 'test-key' },
      'opencode-go': { type: 'api_key', key: 'test-key' },
    }),
  )
  const signalFile = join(fx.base, 'pi-signal')
  const logFile = join(fx.base, 'pi-calls.log')
  const release = (): void => writeFileSync(signalFile, '')
  const piCalls = (): number => (existsSync(logFile) ? readFileSync(logFile, 'utf8').split(/\r?\n/).filter((line) => line !== '').length : 0)
  let app: ElectronApplication | undefined
  try {
    const emptyAppData = join(fx.base, 'appdata')
    mkdirSync(emptyAppData, { recursive: true })
    const fakeCli = writeFakePiCli(join(fx.base, 'fake-pi-cli.js'), { table: TABLE, logFile, ...(pi === 'held' ? { signalFile } : {}) })
    const launched = await launchProjectApp(fx, {
      ...launch,
      env: { ...launch.env, GP_PI_BIN: pi === 'missing' ? join(fx.base, 'missing-cli.js') : fakeCli, APPDATA: emptyAppData },
    })
    app = launched.app
    await run({ app, page: launched.page, fx, release, piCalls })
  } finally {
    // 기다리는 가짜 pi 가 남지 않게 신호 파일을 먼저 만든다.
    release()
    await app?.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
}

type SentChannel = 'pi:start' | 'worktree:create'
type SentRequest = { groupId: string; model: string | null }

/** 메인의 시작·추가 처리기를 요청을 기록하고 성공을 돌려주는 것으로 바꾼다(계약 응답 모양 그대로). */
async function recordRequests(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const store: Record<string, unknown[]> = { 'pi:start': [], 'worktree:create': [] }
    ;(globalThis as { __sentRequests?: Record<string, unknown[]> }).__sentRequests = store
    ipcMain.removeHandler('pi:start')
    ipcMain.handle('pi:start', (_event, request: unknown) => {
      store['pi:start']?.push(request)
      return { ok: true, sessionId: null, error: null }
    })
    ipcMain.removeHandler('worktree:create')
    ipcMain.handle('worktree:create', (_event, request: unknown) => {
      store['worktree:create']?.push(request)
      return { ok: true, error: null, worktreeId: 'wt-fake', piError: null }
    })
  })
}

async function sentRequests(app: ElectronApplication, channel: SentChannel): Promise<SentRequest[]> {
  return app.evaluate((_electron, name) => (globalThis as { __sentRequests?: Record<string, unknown[]> }).__sentRequests?.[name] ?? [], channel) as Promise<SentRequest[]>
}

async function openSessionDialog(page: Page): Promise<void> {
  await page.getByRole('button', { name: '새 세션', exact: true }).click()
  await expect(page.locator('#dlg-s-model')).toBeVisible()
}

async function openWorktreeDialog(page: Page): Promise<void> {
  await page.getByRole('button', { name: '워크트리', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: '모델', exact: true })).toBeVisible()
}

/** 워크트리 추가 대화상자의 모델 ComboSelect. */
function modelCombo(page: Page): Locator {
  return page.getByRole('dialog').locator('.field', { hasText: '모델' }).locator('.combo')
}

/** 상태 자리가 같은 노드로 남아 있는지 확인하려고 잡아 둔다. */
async function isAttached(handle: { evaluate: <R>(fn: (node: Element) => R) => Promise<R> }): Promise<boolean> {
  return handle.evaluate((node) => node.isConnected)
}

test('새 세션: 읽는 중에는 시작을 막지 않고 상태 자리는 그대로 두고 문구만 바뀐다. 끝나면 목록이 가짜 pi --list-models 와 같다', async () => {
  await withModelApp('held', async ({ page, release }) => {
    await openSessionDialog(page)
    const select = page.locator('#dlg-s-model')
    const status = page.locator('#dlg-s-models-status')
    const start = page.locator('#dialog').getByRole('button', { name: '시작', exact: true })

    // 가짜 pi 가 표를 내기 전: 읽는 중 문구(role=status), 선택지는 pi 기본값 하나, 시작은 켜져 있다.
    await expect(status).toHaveText(LOADING_TEXT)
    await expect(status).toHaveAttribute('role', 'status')
    await expect(select).toHaveAttribute('aria-describedby', 'dlg-s-models-status dlg-s-models-error dlg-s-models-unlogged')
    await expect(select).toHaveAccessibleDescription(LOADING_TEXT)
    await expect.poll(() => selectorOptions(page, select)).toEqual([DEFAULT_LABEL])
    await expect(start).toBeEnabled()
    const statusNode = await status.elementHandle()
    if (statusNode === null) throw new Error('상태 자리가 없다')

    // 표가 오면 같은 상태 자리의 문구만 비고(자리는 남는다) 목록이 같아진다(`:free` 접미사 유지). 고르지 않았으니 값은 ''(pi 기본값).
    release()
    await expect.poll(() => selectorOptions(page, select)).toEqual([DEFAULT_LABEL, ...IDS])
    await expect(status).toHaveText('')
    await expect(status).toHaveCount(1)
    expect(await isAttached(statusNode)).toBe(true)
    await expect(select).toHaveText(DEFAULT_LABEL)
    await expect(select).toHaveAccessibleDescription('')
    await expect(page.locator('#dialog').getByRole('alert')).toHaveCount(0)
    await expect(start).toBeEnabled()
  })
})

test('워크트리 추가: 읽는 중에는 추가를 막지 않고 상태 자리는 그대로 두고 문구만 바뀐다. 끝나면 선택지가 가짜 pi --list-models 와 같다', async () => {
  await withModelApp('held', async ({ page, release }) => {
    await openWorktreeDialog(page)
    const dialog = page.getByRole('dialog')
    const combo = modelCombo(page)
    const button = combo.locator('.combo-btn')
    const status = page.locator('#dlg-wt-models-status')
    const add = dialog.getByRole('button', { name: '추가', exact: true })

    await expect(status).toHaveText(LOADING_TEXT)
    await expect(status).toHaveAttribute('role', 'status')
    await expect(button).toHaveAttribute('aria-describedby', 'dlg-wt-models-status dlg-wt-models-error dlg-wt-models-unlogged')
    await expect(button).toHaveAccessibleDescription(LOADING_TEXT)
    await expect(combo.locator('.combo-val')).toHaveText(DEFAULT_LABEL)
    await expect(add).toBeEnabled()
    const statusNode = await status.elementHandle()
    if (statusNode === null) throw new Error('상태 자리가 없다')

    release()
    await expect(status).toHaveText('')
    await expect(status).toHaveCount(1)
    expect(await isAttached(statusNode)).toBe(true)
    await expect(button).toHaveAccessibleDescription('')
    // 닫힌 상태 표시는 pi 기본값이고, 열면 선택지가 `pi 기본값` + 같은 목록이다.
    await expect(combo.locator('.combo-val')).toHaveText(DEFAULT_LABEL)
    await button.click()
    await expect(combo.getByRole('listbox').getByRole('option')).toHaveText([DEFAULT_LABEL, ...IDS])

    // 고르면 표시가 바뀌고, 다시 pi 기본값을 고르면 돌아온다.
    await combo.getByRole('option', { name: FREE_ID }).click()
    await expect(combo.locator('.combo-val')).toHaveText(FREE_ID)
    await button.click()
    await combo.getByRole('option', { name: DEFAULT_LABEL }).click()
    await expect(combo.locator('.combo-val')).toHaveText(DEFAULT_LABEL)
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await expect(add).toBeEnabled()
  })
})

test('pi 를 찾지 못하면 두 대화상자 모두 실패 사유를 알리고 칸과 잇고, 선택지는 pi 기본값 하나이며 시작·추가는 켜져 있다', async () => {
  await withModelApp('missing', async ({ page }) => {
    await openSessionDialog(page)
    const alert = page.locator('#dialog').getByRole('alert')
    await expect(alert).toHaveText(FAILED_TEXT)
    await expect(alert).toHaveAttribute('id', 'dlg-s-models-error')
    await expect(page.locator('#dlg-s-models-status')).toHaveText('')
    await expect(page.locator('#dlg-s-model')).toHaveAccessibleDescription(FAILED_TEXT)
    await expect.poll(() => selectorOptions(page, page.locator('#dlg-s-model'))).toEqual([DEFAULT_LABEL])
    await expect(page.locator('#dlg-s-model')).toHaveText(DEFAULT_LABEL)
    await expect(page.locator('#dialog').getByRole('button', { name: '시작', exact: true })).toBeEnabled()
    await page.locator('#dialog').getByRole('button', { name: '취소', exact: true }).click()
    await expect(page.locator('#dialog')).toHaveCount(0)

    await openWorktreeDialog(page)
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('alert')).toHaveText(FAILED_TEXT)
    await expect(dialog.getByRole('alert')).toHaveAttribute('id', 'dlg-wt-models-error')
    await expect(page.locator('#dlg-wt-models-status')).toHaveText('')
    const combo = modelCombo(page)
    await expect(combo.locator('.combo-btn')).toHaveAccessibleDescription(FAILED_TEXT)
    await expect(combo.locator('.combo-val')).toHaveText(DEFAULT_LABEL)
    await combo.locator('.combo-btn').click()
    await expect(combo.getByRole('listbox').getByRole('option')).toHaveText([DEFAULT_LABEL])
    await expect(dialog.getByRole('button', { name: '추가', exact: true })).toBeEnabled()
  })
})

test('새 세션: 기본값으로 시작하면 요청 모델은 null 이고, 목록에서 고르면 그 id 다', async () => {
  await withModelApp('ready', async ({ app, page }) => {
    await recordRequests(app)
    await openSessionDialog(page)
    const select = page.locator('#dlg-s-model')
    await expect.poll(() => selectorOptions(page, select)).toEqual([DEFAULT_LABEL, ...IDS])

    await page.locator('#dialog').getByRole('button', { name: '시작', exact: true }).click()
    await expect(page.locator('#dialog')).toHaveCount(0)
    expect(await sentRequests(app, 'pi:start')).toMatchObject([{ groupId: 'g1', model: null }])

    await openSessionDialog(page)
    await expect.poll(() => selectorOptions(page, select)).toEqual([DEFAULT_LABEL, ...IDS])
    await chooseOption(select, IDS[1] ?? '')
    await page.locator('#dialog').getByRole('button', { name: '시작', exact: true }).click()
    await expect(page.locator('#dialog')).toHaveCount(0)
    expect(await sentRequests(app, 'pi:start')).toMatchObject([{ model: null }, { groupId: 'g1', model: IDS[1] }])
  })
})

test('워크트리 추가: 기본값으로 추가하면 요청 모델은 null 이고, 목록에서 고르면 그 id 다', async () => {
  await withModelApp('ready', async ({ app, page }) => {
    await recordRequests(app)
    await openWorktreeDialog(page)
    const dialog = page.getByRole('dialog')
    const combo = modelCombo(page)
    await combo.locator('.combo-btn').click()
    await expect(combo.getByRole('listbox').getByRole('option')).toHaveText([DEFAULT_LABEL, ...IDS])
    await combo.getByRole('option', { name: DEFAULT_LABEL }).click()

    await dialog.getByLabel('이름', { exact: true }).fill('billing')
    await dialog.getByRole('button', { name: '추가', exact: true }).click()
    await expect(page.locator('#dialog')).toHaveCount(0)
    expect(await sentRequests(app, 'worktree:create')).toMatchObject([{ groupId: 'g1', name: 'billing', model: null }])

    await openWorktreeDialog(page)
    const again = modelCombo(page)
    await again.locator('.combo-btn').click()
    await again.getByRole('option', { name: FREE_ID }).click()
    await page.getByRole('dialog').getByLabel('이름', { exact: true }).fill('payments')
    await page.getByRole('dialog').getByRole('button', { name: '추가', exact: true }).click()
    await expect(page.locator('#dialog')).toHaveCount(0)
    expect(await sentRequests(app, 'worktree:create')).toMatchObject([{ model: null }, { groupId: 'g1', name: 'payments', model: FREE_ID }])
  })
})

/** 가짜 런처가 읽은 launch.json 의 모델·첫 프롬프트 파일. */
function launchConfigs(fx: ProjectFixture): { cwd: string; model: string | null; firstPromptPath: string | null }[] {
  return readFakePiCalls(fx).flatMap((call) => {
    const arg = call.argv.find((value) => value.startsWith('@') && value.endsWith('launch.json'))
    if (arg === undefined) return []
    const config = JSON.parse(readFileSync(arg.slice(1), 'utf8')) as { model?: string | null; firstPromptPath?: string | null }
    return [{ cwd: resolve(call.cwd), model: config.model ?? null, firstPromptPath: config.firstPromptPath ?? null }]
  })
}

test('새 세션: 목록에서 고른 모델이 진짜 pi:start 처리기를 지나 터미널 pi 의 --model 값이 된다', async () => {
  await withModelApp('ready', async ({ page, fx }) => {
    await openSessionDialog(page)
    const select = page.locator('#dlg-s-model')
    await expect.poll(() => selectorOptions(page, select)).toEqual([DEFAULT_LABEL, ...IDS])
    await chooseOption(select, FREE_ID)

    await page.locator('#dialog').getByRole('button', { name: '시작', exact: true }).click()
    // 시작이 성공하면 대화상자가 닫힌다(실패면 오류를 띄우고 열려 있다).
    await expect(page.locator('#dialog')).toHaveCount(0)
    await expect
      .poll(() => launchConfigs(fx).some((config) => config.model === FREE_ID), { timeout: 20_000 })
      .toBe(true)
  })
})

test('새 세션: pi 기본값으로 시작하면 터미널 pi 인자에 --model 이 없다', async () => {
  await withModelApp('ready', async ({ page, fx }) => {
    await openSessionDialog(page)
    await expect(page.locator('#dlg-s-model')).toHaveText(DEFAULT_LABEL)

    await page.locator('#dialog').getByRole('button', { name: '시작', exact: true }).click()
    await expect(page.locator('#dialog')).toHaveCount(0)
    // 앱이 먼저 띄우는 허브 몫과 이번 새 세션 몫이 각각 한 번씩, 둘 다 모델을 요청하지 않는다.
    await expect.poll(() => launchConfigs(fx).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2)
    expect(launchConfigs(fx).every((config) => config.model === null)).toBe(true)
  })
})

test('앱이 시작할 때 목록을 한 번 미리 읽어 두어, 새 세션을 열면 읽는 중 없이 목록이 있고 다시 읽지 않는다', async () => {
  await withModelApp('ready', async ({ page, piCalls }) => {
    // 대화상자를 열지 않았는데 가짜 pi 가 한 번 불렸다(앱 시작 때 미리 읽기).
    await expect.poll(piCalls).toBe(1)

    await openSessionDialog(page)
    await expect.poll(() => selectorOptions(page, page.locator('#dlg-s-model'))).toEqual([DEFAULT_LABEL, ...IDS])
    await expect(page.locator('#dlg-s-models-status')).toHaveText('')
    // 대화상자는 같은 결과를 받았을 뿐 다시 읽지 않았다(메인이 첫 성공을 캐시한다).
    expect(piCalls()).toBe(1)
  })
})

/** 그룹 폴더 아래 명시 경로에 만드는 새 워크트리 경로. */
function worktreePath(fx: ProjectFixture): string {
  return join(fx.workspaces, 'nimbus', 'group_g1', 'repository', 'repo-a')
}

test('워크트리 추가: 첫 프롬프트를 적으면 워크트리를 만든 뒤 그 경로에서 pi 가 모델·프롬프트로 시작하고 새 워크트리가 선택된다', async () => {
  await withModelApp('ready', async ({ page, fx }) => {
    await openWorktreeDialog(page)
    const dialog = page.getByRole('dialog')
    const combo = modelCombo(page)
    await combo.locator('.combo-btn').click()
    await expect(combo.getByRole('option', { name: FREE_ID })).toBeVisible()
    await combo.getByRole('option', { name: FREE_ID }).click()

    await dialog.getByLabel('이름', { exact: true }).fill('billing')
    await dialog.getByLabel('첫 프롬프트', { exact: true }).fill('청구서 화면을 만들어 줘')
    await dialog.getByRole('button', { name: '추가', exact: true }).click()
    await expect(page.locator('#dialog')).toHaveCount(0)

    const path = worktreePath(fx)
    expect(existsSync(path)).toBe(true)
    await expect.poll(() => launchConfigs(fx).filter((config) => config.cwd === resolve(path)).length, { timeout: 20_000 }).toBe(1)
    const launch = launchConfigs(fx).find((config) => config.cwd === resolve(path))
    expect(launch?.model).toBe(FREE_ID)
    expect(readFileSync(launch?.firstPromptPath ?? '', 'utf8')).toBe('청구서 화면을 만들어 줘')

    // 화면 전환이나 추가 조작 없이, 대화상자가 닫힌 그 순간 그룹 목록에 새 워크트리가 있고 선택 표시(aria-current)가 붙는다.
    await expect(page.locator('.wt-row', { hasText: 'billing' })).toHaveAttribute('aria-current', 'true')
  })
})

test('워크트리 추가: 첫 프롬프트를 비우면 워크트리만 만들고 pi 를 시작하지 않는다', async () => {
  await withModelApp('ready', async ({ page, fx }) => {
    await openWorktreeDialog(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('이름', { exact: true }).fill('no-prompt')
    await dialog.getByRole('button', { name: '추가', exact: true }).click()
    await expect(page.locator('#dialog')).toHaveCount(0)

    const path = worktreePath(fx)
    expect(existsSync(path)).toBe(true)
    // 새 행은 보이지만 프롬프트가 없었으므로 선택은 그대로 그룹이다.
    const row = page.locator('.wt-row', { hasText: 'no-prompt' })
    await expect(row).toBeVisible()
    await expect(row).not.toHaveAttribute('aria-current', 'true')
    expect(launchConfigs(fx).filter((config) => config.cwd === resolve(path))).toHaveLength(0)
  })
})
