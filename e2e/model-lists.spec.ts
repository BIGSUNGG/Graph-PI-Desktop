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
 * 데이터·세션·Orca 는 격리 폴더와 픽스처(e2e/project-fixture.ts)를 쓴다.
 *
 * 시작·추가 요청은 메인의 `pi:start`·`worktree:create` 처리기를 요청을 기록하는 것으로 바꿔 확인한다(진짜 세션·워크트리를 만들지 않는다).
 * 새 세션의 모델이 실제 Orca 호출 인자까지 가는지는 진짜 `pi:start` 처리기 + 가짜 Orca(`fakeOrca`)로 확인한다.
 * 워크트리 추가의 "첫 프롬프트" 는 진짜 `worktree:create` 처리기 + 가짜 Orca 로, 만들기 다음에 시작하는지·모델·프롬프트가
 * `agent launch` 인자에 실리는지·실패했을 때 대화상자가 열린 채 `닫기` 만 남는지를 확인한다(아래 마지막 세 테스트).
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import {
  launchProjectApp,
  makeProjectFixture,
  readFakeOrcaCalls,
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
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 5 })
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
    await expect(select).toHaveAttribute('aria-describedby', 'dlg-s-models-status dlg-s-models-error')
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
    await expect(button).toHaveAttribute('aria-describedby', 'dlg-wt-models-status dlg-wt-models-error')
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

/** 가짜 Orca 가 받은 `agent launch` 호출(새 세션 시작만 부른다). */
function agentLaunches(fx: ProjectFixture): string[][] {
  return readFakeOrcaCalls(fx).filter((args) => args[0] === 'agent' && args[1] === 'launch')
}

/** 인자 목록의 `--model` 바로 다음 값(없으면 null). */
function modelArg(args: string[]): string | null {
  const at = args.indexOf('--model')
  return at < 0 ? null : args[at + 1] ?? null
}

test('새 세션: 목록에서 고른 모델이 진짜 pi:start 처리기를 지나 가짜 Orca 의 agent launch --model 값이 된다', async () => {
  await withModelApp('ready', async ({ page, fx }) => {
    await openSessionDialog(page)
    const select = page.locator('#dlg-s-model')
    await expect.poll(() => selectorOptions(page, select)).toEqual([DEFAULT_LABEL, ...IDS])
    await chooseOption(select, FREE_ID)

    await page.locator('#dialog').getByRole('button', { name: '시작', exact: true }).click()
    // 시작이 성공하면 대화상자가 닫힌다(실패면 오류를 띄우고 열려 있다).
    await expect(page.locator('#dialog')).toHaveCount(0)
    await expect.poll(() => agentLaunches(fx).length).toBe(1)
    const launch = agentLaunches(fx)[0] ?? []
    expect(launch[launch.indexOf('--agent') + 1]).toBe('pi')
    expect(modelArg(launch)).toBe(FREE_ID)
  }, { fakeOrca: true })
})

test('새 세션: pi 기본값으로 시작하면 가짜 Orca 의 agent launch 인자에 --model 이 없다', async () => {
  await withModelApp('ready', async ({ page, fx }) => {
    await openSessionDialog(page)
    await expect(page.locator('#dlg-s-model')).toHaveText(DEFAULT_LABEL)

    await page.locator('#dialog').getByRole('button', { name: '시작', exact: true }).click()
    await expect(page.locator('#dialog')).toHaveCount(0)
    await expect.poll(() => agentLaunches(fx).length).toBe(1)
    expect(modelArg(agentLaunches(fx)[0] ?? [])).toBeNull()
  }, { fakeOrca: true })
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

/** 가짜 Orca 가 받은 `repo set --external-worktree-visibility` 호출(명시 경로 워크트리 등록). */
function worktreeCreates(fx: ProjectFixture): string[][] {
  return readFakeOrcaCalls(fx).filter((args) => args[0] === 'repo' && args[1] === 'set' && args.includes('--external-worktree-visibility'))
}

/** 그룹 폴더 아래 명시 경로에 만드는 새 워크트리 경로. */
function fakeWorktreePath(fx: ProjectFixture, _name: string): string {
  return join(fx.workspaces, 'nimbus', 'group_g1', 'repository', 'repo-a').replaceAll('\\', '/')
}

/** 인자 목록의 `--worktree` 값으로 그 경로에 시작한 `agent launch` 만 고른다. */
function launchesAt(fx: ProjectFixture, path: string): string[][] {
  return agentLaunches(fx).filter((args) => args[args.indexOf('--worktree') + 1] === `path:${path}`)
}

test('워크트리 추가: 첫 프롬프트를 적으면 가짜 Orca 로 worktree create 다음 agent launch 가 돌고, 새 워크트리가 선택된다', async () => {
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

    // 워크트리를 먼저 만들고, 그 워크트리 경로에서 골랐던 모델·적은 프롬프트로 시작한다.
    const path = fakeWorktreePath(fx, 'billing')
    await expect.poll(() => launchesAt(fx, path).length, { timeout: 15_000 }).toBe(1)
    const calls = readFakeOrcaCalls(fx)
    const launchAt = calls.findIndex((args) => args[0] === 'agent' && args[1] === 'launch' && args[args.indexOf('--worktree') + 1] === `path:${path}`)
    const createAt = calls.findIndex((args) => args[0] === 'repo' && args[1] === 'set' && args.includes('--external-worktree-visibility'))
    expect(createAt).toBeGreaterThanOrEqual(0)
    expect(launchAt).toBeGreaterThan(createAt)
    expect(calls.some((args) => args[0] === 'repo' && args[1] === 'set' && args.includes('--external-worktree-visibility'))).toBe(true)
    const launch = calls[launchAt] ?? []
    expect(modelArg(launch)).toBe(FREE_ID)
    expect(launch[launch.indexOf('--prompt') + 1]).toBe('청구서 화면을 만들어 줘')

    // 화면 전환이나 추가 조작 없이, 대화상자가 닫힌 그 순간 그룹 목록에 새 워크트리가 있고 선택 표시(aria-current)가 붙는다.
    await expect(page.locator('.wt-row', { hasText: 'billing' })).toHaveAttribute('aria-current', 'true')
  }, { fakeOrca: true })
})

test('워크트리 추가: 첫 프롬프트를 비우면 워크트리만 만들고 pi 를 시작하지 않는다', async () => {
  await withModelApp('ready', async ({ page, fx }) => {
    await openWorktreeDialog(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('이름', { exact: true }).fill('no-prompt')
    await dialog.getByRole('button', { name: '추가', exact: true }).click()
    await expect(page.locator('#dialog')).toHaveCount(0)

    await expect.poll(() => worktreeCreates(fx).length).toBe(1)
    // 새 행은 보이지만(같은 경로로 상태·스냅샷을 민다) 프롬프트가 없었으므로 선택은 그대로 그룹이다.
    const row = page.locator('.wt-row', { hasText: 'no-prompt' })
    await expect(row).toBeVisible()
    await expect(row).not.toHaveAttribute('aria-current', 'true')
    // 처리기는 시작까지 마친 뒤 응답하므로, 대화상자가 닫힌 뒤 이 워크트리에서 시작한 호출은 없다.
    expect(launchesAt(fx, fakeWorktreePath(fx, 'no-prompt'))).toHaveLength(0)
  }, { fakeOrca: true })
})

test('워크트리 추가: 워크트리는 만들었는데 pi 시작이 실패하면 대화상자를 열어 두고 닫기만 남긴다', async () => {
  await withModelApp('ready', async ({ page, fx }) => {
    await openWorktreeDialog(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('이름', { exact: true }).fill('broken')
    await dialog.getByLabel('첫 프롬프트', { exact: true }).fill('실패해도 워크트리는 남는다')
    await dialog.getByRole('button', { name: '추가', exact: true }).click()

    await expect(dialog.getByRole('alert')).toHaveText(/^워크트리는 만들었지만 pi 를 시작하지 못했습니다: /)
    // 워크트리는 실제로 만들어졌고, 같은 워크트리를 또 만들지 않도록 재제출 버튼(추가·취소)은 없다.
    await expect.poll(() => worktreeCreates(fx).length).toBe(1)
    await expect(dialog.getByRole('button', { name: '추가', exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '취소', exact: true })).toHaveCount(0)
    await dialog.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(page.locator('#dialog')).toHaveCount(0)
  }, { fakeOrca: true, env: { GP_FAKE_ORCA_FAIL_LAUNCH: '1' } })
})
