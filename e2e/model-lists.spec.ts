/**
 * UX-15 모델 목록 출처 통일: 앱 설정·새 세션·워크트리 추가 대화상자가 모두 `pi --list-models`(`models:pi`)를 쓴다.
 * 규칙은 docs/30-specs/SPEC-graph-pi-ade.md 결정표 `모델 목록` 행에 있다.
 *
 * pi 를 부르지 않는다: `GP_PI_BIN` 이 가짜 `cli.js` 를 가리켜 `--list-models` 표를 흉내 내고(2초 뒤 출력 → 읽는 중 문구가 보인다),
 * 실패 시나리오는 `GP_PI_BIN`·`APPDATA` 를 모두 빈 곳으로 돌려 `pi 실행 파일을 찾을 수 없습니다` 를 만든다(e2e/role-models.spec.ts 와 같다).
 * 데이터·세션·Orca 는 격리 폴더와 픽스처(e2e/project-fixture.ts)를 쓴다.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { launchProjectApp, makeProjectFixture, type SeedOptions } from './project-fixture.ts'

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
const FAILED_TEXT = '모델 목록을 불러오지 못했습니다: pi 실행 파일을 찾을 수 없습니다'

/** 보드 화면에 그룹 `g1` 이 선택돼 있다(`새 세션`·`워크트리` 버튼이 보인다). */
const SEED: SeedOptions = {
  projects: (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }],
  groups: () => [{ id: 'g1', name: '정산', projectId: 'p1' }],
  lastProjectId: 'p1',
  lastGroupId: 'g1',
  view: 'board',
}

/** 가짜 pi(`fake`)는 2초 뒤 표를 내고, `missing` 은 pi 를 찾지 못하게 한다. */
async function withModelApp(pi: 'fake' | 'missing', run: (page: Page) => Promise<void>): Promise<void> {
  const fx = makeProjectFixture(SEED)
  const fakeCli = join(fx.base, 'fake-pi-cli.js')
  writeFileSync(
    fakeCli,
    `if (process.argv[2] !== '--list-models') process.exit(2)\nsetTimeout(() => process.stdout.write(${JSON.stringify(`${TABLE}\n`)}), 2000)\n`,
  )
  const emptyAppData = join(fx.base, 'appdata')
  mkdirSync(emptyAppData, { recursive: true })
  const { app, page } = await launchProjectApp(fx, {
    env: { GP_PI_BIN: pi === 'fake' ? fakeCli : join(fx.base, 'missing-cli.js'), APPDATA: emptyAppData },
  })
  try {
    await run(page)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true })
  }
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
function modelCombo(page: Page) {
  return page.getByRole('dialog').locator('.field', { hasText: '모델' }).locator('.combo')
}

test('새 세션: 읽는 중에는 시작을 막지 않고, 끝나면 모델 목록이 가짜 pi --list-models 와 같으며 기본이 pi 기본값이다', async () => {
  await withModelApp('fake', async (page) => {
    await openSessionDialog(page)
    const select = page.locator('#dlg-s-model')
    const start = page.locator('#dialog').getByRole('button', { name: '시작', exact: true })

    // 가짜 pi 가 표를 내기 전: 읽는 중 문구, 선택지는 pi 기본값 하나, 시작은 켜져 있다.
    await expect(page.locator('#dlg-s-models-loading')).toHaveText('모델 목록을 읽는 중입니다…')
    await expect(page.locator('#dlg-s-models-loading')).toHaveAttribute('role', 'status')
    await expect(select.locator('option')).toHaveText([DEFAULT_LABEL])
    await expect(start).toBeEnabled()

    // 표가 오면 문구가 사라지고 목록이 같아진다(`:free` 접미사 유지). 고르지 않았으니 값은 ''(pi 기본값).
    await expect(page.locator('#dlg-s-models-loading')).toHaveCount(0, { timeout: 15_000 })
    await expect(select.locator('option')).toHaveText([DEFAULT_LABEL, ...IDS])
    await expect(select).toHaveValue('')
    await expect(page.locator('#dialog').getByRole('alert')).toHaveCount(0)
    await expect(start).toBeEnabled()
  })
})

test('워크트리 추가: 읽는 중에는 추가를 막지 않고, 끝나면 모델 선택지가 가짜 pi --list-models 와 같으며 표시가 pi 기본값이다', async () => {
  await withModelApp('fake', async (page) => {
    await openWorktreeDialog(page)
    const dialog = page.getByRole('dialog')
    const combo = modelCombo(page)
    const add = dialog.getByRole('button', { name: '추가', exact: true })

    await expect(page.locator('#dlg-wt-models-loading')).toHaveText('모델 목록을 읽는 중입니다…')
    await expect(page.locator('#dlg-wt-models-loading')).toHaveAttribute('role', 'status')
    await expect(combo.locator('.combo-val')).toHaveText(DEFAULT_LABEL)
    await expect(add).toBeEnabled()

    await expect(page.locator('#dlg-wt-models-loading')).toHaveCount(0, { timeout: 15_000 })
    // 닫힌 상태 표시는 pi 기본값이고, 열면 선택지가 `pi 기본값` + 같은 목록이다.
    await expect(combo.locator('.combo-val')).toHaveText(DEFAULT_LABEL)
    await combo.locator('.combo-btn').click()
    await expect(combo.getByRole('listbox').getByRole('option')).toHaveText([DEFAULT_LABEL, ...IDS])

    // 고르면 표시가 바뀌고, 다시 pi 기본값을 고르면 돌아온다.
    await combo.getByRole('option', { name: FREE_ID }).click()
    await expect(combo.locator('.combo-val')).toHaveText(FREE_ID)
    await combo.locator('.combo-btn').click()
    await combo.getByRole('option', { name: DEFAULT_LABEL }).click()
    await expect(combo.locator('.combo-val')).toHaveText(DEFAULT_LABEL)
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await expect(add).toBeEnabled()
  })
})

test('pi 를 찾지 못하면 두 대화상자 모두 실패 사유를 알리고 선택지는 pi 기본값 하나이며 시작·추가는 켜져 있다', async () => {
  await withModelApp('missing', async (page) => {
    await openSessionDialog(page)
    await expect(page.locator('#dialog').getByRole('alert')).toHaveText(FAILED_TEXT)
    await expect(page.locator('#dlg-s-models-loading')).toHaveCount(0)
    await expect(page.locator('#dlg-s-model option')).toHaveText([DEFAULT_LABEL])
    await expect(page.locator('#dlg-s-model')).toHaveValue('')
    await expect(page.locator('#dialog').getByRole('button', { name: '시작', exact: true })).toBeEnabled()
    await page.locator('#dialog').getByRole('button', { name: '취소', exact: true }).click()
    await expect(page.locator('#dialog')).toHaveCount(0)

    await openWorktreeDialog(page)
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('alert')).toHaveText(FAILED_TEXT)
    await expect(page.locator('#dlg-wt-models-loading')).toHaveCount(0)
    const combo = modelCombo(page)
    await expect(combo.locator('.combo-val')).toHaveText(DEFAULT_LABEL)
    await combo.locator('.combo-btn').click()
    await expect(combo.getByRole('listbox').getByRole('option')).toHaveText([DEFAULT_LABEL])
    await expect(dialog.getByRole('button', { name: '추가', exact: true })).toBeEnabled()
  })
})
