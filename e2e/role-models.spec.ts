/**
 * 앱 설정 › 역할별 모델(결정 12, 단위 8). 목업 `mock/index.html` 의 `#settings-open` 장면(role-models)과 같은 구조를 확인한다.
 *
 * pi 를 부르지 않는다: `GP_PI_BIN` 이 가짜 `cli.js` 를 가리켜 `--list-models` 표를 흉내 내고(2초 뒤 출력 → 로딩 문구가 보인다),
 * 실패 시나리오는 `GP_PI_BIN`·`APPDATA` 를 모두 빈 곳으로 돌려 `pi 실행 파일을 찾을 수 없습니다` 를 만든다.
 * 데이터·세션·Orca 는 격리 폴더와 픽스처(`GRAPH_PI_DATA_DIR`·`PI_SESSIONS_DIR`·`GP_ORCA_FIXTURE`)를 쓴다.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { chooseOption, selectorOptions } from './selector.ts'

const TABLE = [
  'provider      model                          context  max-out  thinking  images',
  'anthropic     claude-haiku-5-5               1M       128K     yes       yes',
  'opencode-go   deepseek-v4.1-flash            128K     32K      yes       no',
  'tokenharbor   deepseek-v4-flash:free         128K     32K      yes       no',
].join('\n')

type Fixture = { base: string; data: string; sessions: string; fixture: string; fakeCli: string; emptyAppData: string }

function makeFixture(): Fixture {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-role-models-'))
  const data = join(base, 'data')
  const sessions = join(base, 'sessions')
  const emptyAppData = join(base, 'appdata')
  for (const dir of [data, sessions, emptyAppData]) mkdirSync(dir, { recursive: true })
  const fixture = join(data, 'orca.json')
  writeFileSync(fixture, JSON.stringify({ reachable: true, projects: [], worktrees: [] }))
  const fakeCli = join(base, 'fake-pi-cli.js')
  writeFileSync(
    fakeCli,
    `if (process.argv[2] !== '--list-models') process.exit(2)\nsetTimeout(() => process.stdout.write(${JSON.stringify(`${TABLE}\n`)}), 2000)\n`,
  )
  return { base, data, sessions, fixture, fakeCli, emptyAppData }
}

async function launch(fx: Fixture, piBin: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: fx.data,
      PI_SESSIONS_DIR: fx.sessions,
      GP_ORCA_FIXTURE: fx.fixture,
      GP_PI_BIN: piBin,
      APPDATA: fx.emptyAppData,
      NODE_ENV: 'production',
    },
  })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1240, height: 860 })
  return { app, page }
}

function savedRoleModels(fx: Fixture): unknown {
  const raw: unknown = JSON.parse(readFileSync(join(fx.data, 'app-settings.json'), 'utf8'))
  return typeof raw === 'object' && raw !== null ? (raw as { roleModels?: unknown }).roleModels : undefined
}

test('설정에서 역할별 모델·사고 수준을 고르고 저장하면 다시 열어도 유지되고 다시 실행해도 남는다', async () => {
  const fx = makeFixture()
  const { app, page } = await launch(fx, fx.fakeCli)

  await page.locator('#settings-open').click()
  const dialog = page.locator('#dialog .dialog')
  await expect(dialog.getByRole('heading', { name: '앱 설정' })).toBeVisible()
  await expect(dialog.getByRole('heading', { name: '역할별 모델' })).toBeVisible()
  // 11역할 × (모델 + 사고 수준) = 22칸. 목록을 읽는 동안에도 열려 있고 막히지 않는다.
  await expect(page.locator('#dialog [role="combobox"]')).toHaveCount(22)
  await expect(page.getByRole('combobox', { name: '지식 관리자 모델' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: '병합자 모델' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: '질의자 모델' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: '감사자 모델' })).toBeVisible()
  await expect(page.locator('#dlg-models-loading')).toHaveText('모델 목록을 읽는 중입니다…')
  await expect.poll(() => selectorOptions(page, page.locator('#dlg-role-bot-model'))).toEqual(['pi 기본값'])
  await expect(dialog.getByText('비워 두면 pi 기본 모델을 씁니다. 변경은 새로 시작하는 세션부터 적용됩니다.')).toBeVisible()

  // 가짜 pi 가 표를 내면 로딩 문구가 사라지고 후보가 채워진다(`:free` 접미사 유지).
  await expect(page.locator('#dlg-models-loading')).toHaveCount(0, { timeout: 15_000 })
  await expect.poll(() => selectorOptions(page, page.locator('#dlg-role-bot-model'))).toEqual([
    'pi 기본값',
    'anthropic/claude-haiku-5-5',
    'opencode-go/deepseek-v4.1-flash',
    'tokenharbor/deepseek-v4-flash:free',
  ])
  await expect.poll(() => selectorOptions(page, page.locator('#dlg-role-reviewer-thinking'))).toEqual([
    '기본값',
    'off',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ])

  await chooseOption(page.getByRole('combobox', { name: '봇 모델' }), 'tokenharbor/deepseek-v4-flash:free')
  await chooseOption(page.getByRole('combobox', { name: '봇 사고 수준' }), 'high')
  await chooseOption(page.getByRole('combobox', { name: '구현자 모델', exact: true }), 'opencode-go/deepseek-v4.1-flash')
  await chooseOption(page.getByRole('combobox', { name: '구현자 사고 수준', exact: true }), 'max')
  await chooseOption(page.getByRole('combobox', { name: '리뷰어 사고 수준' }), 'low')
  await dialog.getByRole('button', { name: '저장' }).click()
  await expect(page.locator('#dialog')).toHaveCount(0)

  const expected = {
    bot: { model: 'tokenharbor/deepseek-v4-flash:free', thinking: 'high' },
    hub: { model: null, thinking: null },
    planner: { model: null, thinking: null },
    architect: { model: null, thinking: null },
    implementer: { model: 'opencode-go/deepseek-v4.1-flash', thinking: 'max' },
    senior: { model: null, thinking: null },
    reviewer: { model: null, thinking: 'low' },
    knowledge: { model: null, thinking: null },
    merger: { model: null, thinking: null },
    querier: { model: null, thinking: null },
    auditor: { model: null, thinking: null },
  }
  await expect.poll(() => savedRoleModels(fx)).toEqual(expected)

  // 다시 열면 저장한 값이 보이고(목록은 캐시돼 로딩 문구 없이 바로 나온다), 취소하면 바꾼 것이 반영되지 않는다.
  await page.locator('#settings-open').click()
  await expect(page.getByRole('combobox', { name: '봇 모델' })).toHaveText('tokenharbor/deepseek-v4-flash:free')
  await expect(page.getByRole('combobox', { name: '봇 사고 수준' })).toHaveText('high')
  await expect(page.getByRole('combobox', { name: '허브 모델' })).toHaveText('pi 기본값')
  await expect(page.locator('#dlg-models-loading')).toHaveCount(0)
  await chooseOption(page.getByRole('combobox', { name: '허브 사고 수준' }), 'xhigh')
  await page.locator('#dialog').getByRole('button', { name: '취소' }).click()
  await expect(page.locator('#dialog')).toHaveCount(0)
  expect(savedRoleModels(fx)).toEqual(expected)

  await app.close()

  // 앱을 다시 실행해도 남아 있다.
  const again = await launch(fx, fx.fakeCli)
  await again.page.locator('#settings-open').click()
  await expect(again.page.getByRole('combobox', { name: '봇 사고 수준' })).toHaveText('high')
  await expect(again.page.getByRole('combobox', { name: '구현자 사고 수준', exact: true })).toHaveText('max')
  await expect(again.page.getByRole('combobox', { name: '봇 모델' })).toHaveText('tokenharbor/deepseek-v4-flash:free')
  await again.app.close()
})

test('모델 목록을 못 읽어도 저장한 값은 남고 실패 사유가 알림으로 보인다', async () => {
  const fx = makeFixture()
  writeFileSync(
    join(fx.data, 'app-settings.json'),
    JSON.stringify({
      roleModels: { bot: { model: 'saved/model:free', thinking: 'high' }, reviewer: { model: null, thinking: 'low' } },
    }),
  )
  // 가짜 cli 대신 없는 파일 + 빈 APPDATA → 경로를 못 찾는다.
  const { app, page } = await launch(fx, join(fx.base, 'missing-cli.js'))

  await page.locator('#settings-open').click()
  const alert = page.locator('#dialog').getByRole('alert')
  await expect(alert).toHaveText('모델 목록을 불러오지 못했습니다: pi 실행 파일을 찾을 수 없습니다')
  await expect(page.locator('#dlg-models-loading')).toHaveCount(0)

  // 목록이 비어도 저장한 모델 값은 선택지에 남고, 다른 칸은 `pi 기본값` 하나뿐이다.
  await expect.poll(() => selectorOptions(page, page.locator('#dlg-role-bot-model'))).toEqual(['pi 기본값', 'saved/model:free'])
  await expect(page.getByRole('combobox', { name: '봇 모델' })).toHaveText('saved/model:free')
  await expect.poll(() => selectorOptions(page, page.locator('#dlg-role-hub-model'))).toEqual(['pi 기본값'])
  await expect(page.getByRole('combobox', { name: '봇 사고 수준' })).toHaveText('high')

  // 바꾸지 않고 저장해도 저장한 값이 지워지지 않는다.
  await page.locator('#dialog').getByRole('button', { name: '저장' }).click()
  await expect(page.locator('#dialog')).toHaveCount(0)
  await expect
    .poll(() => savedRoleModels(fx))
    .toEqual({
      bot: { model: 'saved/model:free', thinking: 'high' },
      hub: { model: null, thinking: null },
      planner: { model: null, thinking: null },
      architect: { model: null, thinking: null },
      implementer: { model: null, thinking: null },
      senior: { model: null, thinking: null },
      reviewer: { model: null, thinking: 'low' },
      knowledge: { model: null, thinking: null },
      merger: { model: null, thinking: null },
      querier: { model: null, thinking: null },
      auditor: { model: null, thinking: null },
    })

  await app.close()
})

test('설정 파일을 쓸 수 없으면 대화상자를 닫지 않고 오류를 보이며 다시 저장하면 반영된다', async () => {
  const fx = makeFixture()
  // 저장 경로가 폴더면 rename 이 실패한다(파일 쓰기 실패를 흉내 낸다).
  const settingsFile = join(fx.data, 'app-settings.json')
  mkdirSync(settingsFile)
  const { app, page } = await launch(fx, fx.fakeCli)

  await page.locator('#settings-open').click()
  await expect(page.locator('#dlg-models-loading')).toHaveCount(0, { timeout: 15_000 })
  await chooseOption(page.getByRole('combobox', { name: '구현자 모델', exact: true }), 'opencode-go/deepseek-v4.1-flash')
  await page.locator('#dialog').getByRole('button', { name: '저장' }).click()

  const error = page.locator('#dlg-settings-save-error')
  await expect(error).toBeVisible()
  await expect(error).toContainText('설정을 저장하지 못했습니다: ')
  await expect(error).toHaveAttribute('role', 'alert')
  // 닫히지 않고 고른 값도 그대로이며 저장 버튼을 다시 누를 수 있다.
  await expect(page.locator('#dialog [role="combobox"]')).toHaveCount(22)
  await expect(page.getByRole('combobox', { name: '구현자 모델', exact: true })).toHaveText('opencode-go/deepseek-v4.1-flash')
  await expect(page.locator('#dialog').getByRole('button', { name: '저장' })).toBeEnabled()

  // 화면의 설정 값도 바뀌지 않았다: 취소하고 다시 열면 비어 있다.
  await page.locator('#dialog').getByRole('button', { name: '취소' }).click()
  await page.locator('#settings-open').click()
  await expect(page.getByRole('combobox', { name: '구현자 모델', exact: true })).toHaveText('pi 기본값')
  await chooseOption(page.getByRole('combobox', { name: '구현자 모델', exact: true }), 'opencode-go/deepseek-v4.1-flash')

  // 쓸 수 있게 되면(폴더를 치우면) 같은 대화상자에서 다시 저장되고 닫힌다.
  rmSync(settingsFile, { recursive: true })
  await page.locator('#dialog').getByRole('button', { name: '저장' }).click()
  await expect(page.locator('#dialog')).toHaveCount(0)
  await expect
    .poll(() => (savedRoleModels(fx) as { implementer?: unknown } | undefined)?.implementer)
    .toEqual({ model: 'opencode-go/deepseek-v4.1-flash', thinking: null })

  await app.close()
})
