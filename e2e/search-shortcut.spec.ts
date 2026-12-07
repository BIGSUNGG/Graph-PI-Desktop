/**
 * UX-07 사이드바 `검색` 버튼과 `Ctrl K`: 둘 다 히스토리 검색 입력을 연다(화면 전환 + 포커스 + 내용 전체 선택).
 * 규칙은 docs/30-specs/SPEC-graph-pi-ade.md `### 5. 히스토리 브라우저` 에 있다.
 *
 * 단언하는 것:
 *   ① 다른 화면에서 `검색` 버튼을 누르면 히스토리 화면이 되고 입력이 포커스를 갖는다.
 *      내비 탭으로 히스토리에 갈 때는 포커스가 입력으로 가지 않는다(지금 동작 그대로).
 *   ② 사이드바 밖(body)에 포커스가 있으면 `Control+K` 가 같은 동작을 한다. 히스토리 검색 입력 안에서는 남은 검색어가 전부 선택된다.
 *      글자 키가 한글로 오는 모양(`key` 가 `ㅏ`, `code` 는 `KeyK`)을 합성한 이벤트로도 동작한다.
 *   ③ 모달 다이얼로그가 열려 있으면 `Control+K` 는 화면도 다이얼로그도 바꾸지 않는다. 포커스를 글 입력이 아닌 `취소` 버튼에 두고 확인한다(`inert` 분기만 시험).
 *   ④ 글을 쓰는 중(Bots 입력)에는 `Control+K` 가 화면을 바꾸지 않고 작성 중인 글이 남는다.
 * 조합 중·키 반복·이미 처리된 키 같은 무시 조건은 `src/renderer/src/shell/shortcuts.test.ts` 가 덮는다.
 *
 * 실행 관례는 e2e/keyboard-tabs.spec.ts·e2e/dialog-focus.spec.ts 와 같다: 임시 데이터 폴더 + `GP_ORCA_FIXTURE`
 * (실제 Orca 에 붙지 않는다) + `NODE_ENV=production` + `electron.launch({ args: ['.'] })`(빌드 결과 out/ 를 띄운다).
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openBoardAfterFirstRun, withProjectApp, type SeedOptions } from './project-fixture.ts'

type Launched = { app: ElectronApplication; window: Page; base: string }

/**
 * 임시 데이터 디렉터리로 앱을 띄운다(사용자의 실제 상태·Orca 를 건드리지 않는다).
 * 프로젝트·그룹이 없으면 앱은 Bots 로 시작하므로(UX-13) 보드 탭을 눌러 보드에서 출발한다.
 */
async function launchApp(): Promise<Launched> {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-search-'))
  const data = join(base, 'data')
  mkdirSync(data, { recursive: true })
  mkdirSync(join(base, 'sessions'), { recursive: true })
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ view: 'board', listFilter: 'all', inspectorTab: 'goal', inspectorHeight: 260 }),
  )
  writeFileSync(join(data, 'orca.json'), JSON.stringify({ reachable: true, projects: [], worktrees: [] }))
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: data,
      PI_SESSIONS_DIR: join(base, 'sessions'),
      GP_ORCA_FIXTURE: join(data, 'orca.json'),
      NODE_ENV: 'production',
    },
  })
  const window = await app.firstWindow()
  await expect(window.locator('.app')).toBeVisible()
  await openBoardAfterFirstRun(window)
  return { app, window, base }
}

async function closeApp(launched: Launched): Promise<void> {
  await launched.app.close()
  // Windows 에서 파일 핸들이 풀린 뒤에 지운다(즉시 지우면 EBUSY 가 날 수 있다).
  await rm(launched.base, { recursive: true, force: true, maxRetries: 5 })
}

test('검색 버튼: 다른 화면에서 누르면 히스토리 화면이 되고 검색 입력이 포커스를 갖는다', async () => {
  const launched = await launchApp()
  const { window } = launched
  try {
    const search = window.getByRole('textbox', { name: '히스토리 검색' })
    await expect(window.locator('#view-board')).toBeVisible()
    await expect(search).toHaveCount(0)

    await window.locator('.sidebar').getByRole('button', { name: /검색/ }).click()
    await expect(window.locator('#view-history')).toBeVisible()
    await expect(search).toBeFocused()

    // 버튼은 단축키를 접근성 트리에도 알린다.
    await expect(window.locator('.nav-search')).toHaveAttribute('aria-keyshortcuts', 'Control+K Meta+K')

    // 내비 탭으로 히스토리에 갈 때는 포커스가 탭에 남는다(입력으로 가지 않는다).
    await window.getByRole('tab', { name: '보드' }).click()
    await expect(window.locator('#view-board')).toBeVisible()
    await window.getByRole('tab', { name: '히스토리' }).click()
    await expect(window.locator('#view-history')).toBeVisible()
    await expect(search).not.toBeFocused()
    await expect(window.getByRole('tab', { name: '히스토리' })).toBeFocused()
  } finally {
    await closeApp(launched)
  }
})

test('Ctrl K: 다른 화면에서 누르면 히스토리 화면이 되고 검색 입력이 포커스를 갖는다', async () => {
  const launched = await launchApp()
  const { window } = launched
  try {
    const search = window.getByRole('textbox', { name: '히스토리 검색' })
    await expect(window.locator('#view-board')).toBeVisible()

    // 포커스를 사이드바 밖(body)에 둔다.
    await window.locator('body').click({ position: { x: 1, y: 1 } })
    expect(await window.evaluate(() => document.activeElement?.closest('.sidebar') != null), '포커스가 사이드바 밖이어야 한다').toBe(false)
    await window.keyboard.press('Control+K')
    await expect(window.locator('#view-history')).toBeVisible()
    await expect(search).toBeFocused()
  } finally {
    await closeApp(launched)
  }
})

test('Ctrl K: 이미 히스토리 화면이면 입력에 포커스하고 남은 검색어를 전부 선택한다', async () => {
  const launched = await launchApp()
  const { window } = launched
  try {
    const search = window.getByRole('textbox', { name: '히스토리 검색' })
    await window.getByRole('tab', { name: '히스토리' }).click()
    await expect(window.locator('#view-history')).toBeVisible()

    await search.fill('지난 검색어')
    // 포커스를 다른 요소(기간 탭)로 옮긴다. 입력값은 남는다.
    await window.getByRole('tab', { name: '전체' }).click()
    await expect(search).not.toBeFocused()
    await expect(search).toHaveValue('지난 검색어')

    await window.keyboard.press('Control+K')
    await expect(window.locator('#view-history')).toBeVisible()
    await expect(search).toBeFocused()
    // 바로 새 검색어를 칠 수 있도록 내용이 전부 선택돼 있다.
    await expect
      .poll(() => search.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]))
      .toEqual([0, '지난 검색어'.length])

    // 히스토리 검색 입력 안에서도 동작한다(다시 눌러도 같은 상태). 글을 쓰는 다른 요소와 달리 이 입력만 예외다.
    await window.keyboard.type('ab')
    await expect(search).toHaveValue('ab')
    await window.keyboard.press('Control+K')
    await expect(search).toBeFocused()
    await expect
      .poll(() => search.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]))
      .toEqual([0, 2])
  } finally {
    await closeApp(launched)
  }
})

test('Ctrl K: 글자 키가 한글로 오면(key ㅏ, code KeyK) 물리 키 위치로 판정해 동작한다', async () => {
  const launched = await launchApp()
  const { window } = launched
  try {
    await expect(window.locator('#view-board')).toBeVisible()
    await window.locator('body').click({ position: { x: 1, y: 1 } })
    // Playwright 의 keyboard 는 `key` 를 'k' 로 만든다. 글자 키가 한글로 오는 모양(key 'ㅏ', code 'KeyK')을 합성해 보낸다.
    // 실제 Windows 한글 IME 로 확인한 것이 아니다(작업일지 한계).
    await window.evaluate(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ㅏ', code: 'KeyK', ctrlKey: true, bubbles: true, cancelable: true }),
      )
    })
    await expect(window.locator('#view-history')).toBeVisible()
    await expect(window.getByRole('textbox', { name: '히스토리 검색' })).toBeFocused()
  } finally {
    await closeApp(launched)
  }
})

test('Ctrl K: 모달 다이얼로그가 열려 있으면 화면도 다이얼로그도 바뀌지 않는다', async () => {
  const launched = await launchApp()
  const { window } = launched
  try {
    await expect(window.locator('#view-board')).toBeVisible()
    await window.getByRole('button', { name: '새 프로젝트', exact: true }).click()
    const dialog = window.getByRole('dialog')
    await expect(dialog).toBeVisible({ timeout: 20_000 })

    // 다이얼로그가 열리면 포커스는 글 입력(#dlg-pname)에 간다. 그대로 두면 글 입력 무시 조건이 먼저 막아 `inert` 분기를 시험하지 못한다.
    // 포커스를 글 입력이 아닌 버튼(`취소`)으로 옮겨, 사이드바 `inert` 검사(Sidebar.tsx)만 키를 막게 한다.
    const cancel = dialog.getByRole('button', { name: '취소', exact: true })
    await cancel.focus()
    await expect(cancel).toBeFocused()

    await window.keyboard.press('Control+K')
    // 키 처리는 동기라 한 번 더 이벤트 루프를 돈 뒤에도 그대로인지 확인한다.
    await window.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
    await expect(window.locator('#view-board')).toBeVisible()
    await expect(window.locator('#view-history')).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await expect(cancel).toBeFocused()
    await expect(window.getByRole('textbox', { name: '히스토리 검색' })).toHaveCount(0)
  } finally {
    await closeApp(launched)
  }
})

const BOTS_SEED: SeedOptions = {
  projects: (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }],
  groups: () => [],
  lastProjectId: 'p1',
  view: 'bots',
}

test('Ctrl K: 글을 쓰는 중(Bots 입력)에는 화면을 바꾸지 않고 작성 중인 글이 남는다', async () => {
  await withProjectApp(BOTS_SEED, async (page) => {
    const input = page.locator('#bots-input')
    await expect(input).toBeEnabled()
    await input.fill('보내기 전 초안')
    await expect(input).toBeFocused()

    await page.keyboard.press('Control+K')
    // 키 처리는 동기라 한 번 더 이벤트 루프를 돈 뒤에도 그대로인지 확인한다.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
    await expect(page.locator('#view-bots')).toBeVisible()
    await expect(page.locator('#view-history')).toHaveCount(0)
    await expect(input).toHaveValue('보내기 전 초안')
    await expect(input).toBeFocused()

    // 입력 밖(body)이면 내비 탭과 같은 화면 이동이다. 단축키는 다시 동작한다.
    await page.locator('body').click({ position: { x: 1, y: 1 } })
    await page.keyboard.press('Control+K')
    await expect(page.locator('#view-history')).toBeVisible()
    await expect(page.getByRole('textbox', { name: '히스토리 검색' })).toBeFocused()
  })
})
