/**
 * UX-06 다이얼로그 포커스(WAI-ARIA APG Dialog(Modal)) 검증.
 *
 * 단언하는 것(워크트리 추가·워크트리 삭제 확인 등 다이얼로그):
 *   ① 열림 직후 첫 입력(없으면 첫 포커스 가능 요소)에 포커스
 *   ② 마지막 포커스 요소에서 Tab → 첫 요소, 첫 요소에서 Shift+Tab → 마지막
 *   ③ Esc 로 닫힌 뒤 다이얼로그를 연 버튼으로 포커스 복귀
 *   ④ getByLabel 로 입력을 찾을 수 있다(접근 가능한 이름)
 *   ⑤ 오류 문구는 role=alert
 *   ⑥ role=dialog · aria-modal · aria-labelledby → 제목
 *   ⑦ ComboSelect 팝업이 열려 있으면 Esc 는 팝업만 닫고, 다이얼로그는 다음 Esc 에 닫힌다
 * 골격(`#dialog.backdrop > .dialog`)과 기존 className 은 그대로다(ADR-0008).
 *
 * 격리: 모든 테스트가 `GP_ORCA_FIXTURE` 로 Orca 스냅샷을 고정한다. 이 PC 에서 실행 중인 실제
 * Orca 에 붙으면 `.wt-item` 이 수십 개 잡히고, 삭제 같은 조작이 실제 워크트리를 지울 수 있다.
 *
 * 실행 관례는 e2e/worktree-delete.spec.ts 와 같다:
 * 임시 GRAPH_PI_DATA_DIR/PI_SESSIONS_DIR + NODE_ENV=production + `electron.launch({ args: ['.'] })`.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
// DialogHost 의 Tab 순환과 같은 상수를 쓴다(`focus.ts` 는 type-only import 만 있어 로드 시점에 React·DOM 을 만지지 않는다).
import { FOCUSABLE_SELECTOR as FOCUSABLE } from '../src/renderer/src/dialogs/focus.ts'
import { openBoardAfterFirstRun, writeFakePiCli } from './project-fixture.ts'

type Launched = { app: ElectronApplication; page: Page; base: string }

/**
 * 임시 데이터 폴더(`GRAPH_PI_DATA_DIR`/`PI_SESSIONS_DIR`)로 앱을 띄운다.
 * `seed` 는 launch 전에 폴더를 심고 추가 env(예: `GP_ORCA_FIXTURE`)를 돌려줄 수 있다.
 */
async function launch(seed?: (base: string) => Record<string, string> | void): Promise<Launched> {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-dlgfocus-'))
  mkdirSync(join(base, 'data'), { recursive: true })
  mkdirSync(join(base, 'sessions'), { recursive: true })
  const extra = seed?.(base) ?? {}
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: join(base, 'data'),
      PI_SESSIONS_DIR: join(base, 'sessions'),
      // 워크트리 추가 대화상자가 모델 목록을 읽는다 → 진짜 `pi --list-models` 대신 바로 답하는 가짜 pi.
      GP_PI_BIN: writeFakePiCli(join(base, 'fake-pi-cli.js')),
      NODE_ENV: 'production',
      ...extra,
    },
  })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1240, height: 860 })
  await expect(page.locator('.app')).toBeVisible()
  return { app, page, base }
}

async function close(launched: Launched): Promise<void> {
  await launched.app.close()
  // Windows 에서 파일 핸들이 풀린 뒤에 지운다(즉시 지우면 EBUSY 가 날 수 있다).
  await rm(launched.base, { recursive: true, force: true, maxRetries: 5 })
}

/** 그룹 1개 + 워크트리 1개를 심고, 같은 orca.json 을 `GP_ORCA_FIXTURE` 로 고정한다. */
function seedGroupWithWorktree(base: string): Record<string, string> {
  const data = join(base, 'data')
  const cwd = join(base, 'repo')
  mkdirSync(cwd, { recursive: true })
  mkdirSync(join(data, 'groups', 'del'), { recursive: true })
  writeFileSync(
    join(data, 'groups.json'),
    JSON.stringify({
      version: 1,
      groups: [
        {
          id: 'del',
          name: 'Del',
          note: '',
          preset: 'manual',
          firstPrompt: '',
          hubSessionId: null,
          parentRepo: cwd,
          createdAt: new Date().toISOString(),
          worktreeIds: ['wt-1'],
          worktreePaths: { 'wt-1': cwd },
          worktreeNames: {},
          sessionNames: {},
          worktreeTerminals: {},
          hubTerminalId: null,
          hubCwd: cwd,
        },
      ],
    }),
  )
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'del', view: 'board', listFilter: 'all', inspectorTab: 'goal', inspectorHeight: 260 }),
  )
  writeFileSync(
    join(data, 'orca.json'),
    JSON.stringify({
      reachable: true,
      projects: [{ id: 'p-1', displayName: 'Del', path: cwd, repoIds: ['r-1'] }],
      worktrees: [{ id: 'wt-1', displayName: 'del-main', branch: 'main', path: cwd, repoId: 'p-1', parentWorktreeId: null }],
      orchestration: null,
    }),
  )
  writeFileSync(join(base, 'data', 'groups', 'del', 'state.jsonl'), '')
  // 픽스처를 돌려주지 않으면 앱이 이 PC 의 실제 Orca 에 붙어 엉뚱한 워크트리를 보여준다.
  return { GP_ORCA_FIXTURE: join(data, 'orca.json') }
}

test('워크트리 추가: 첫 입력(이름) 포커스 · Tab 순환 · Esc 복귀 · 오류 role=alert', async () => {
  // 상단 액션 버튼은 Orca 가 reachable 일 때만 활성화된다(canLaunch) → 픽스처로 고정한다.
  const launched = await launch((base) => {
    const fixture = join(base, 'orca.json')
    writeFileSync(
      fixture,
      JSON.stringify({
        reachable: true,
        projects: [{ id: 'p-1', displayName: 'alpha', path: 'C:/repo/alpha' }],
        worktrees: [],
      }),
    )
    return { GP_ORCA_FIXTURE: fixture }
  })
  const { page } = launched
  try {
    // 프로젝트·그룹이 없으면 앱은 Bots 로 시작한다(UX-13). `워크트리` 버튼은 보드 상단에 있다.
    await openBoardAfterFirstRun(page)
    const opener = page.getByRole('button', { name: '워크트리', exact: true })
    await opener.click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible({ timeout: 20_000 })
    await expect(dialog).toHaveAttribute('aria-modal', 'true')
    await expect(dialog).toHaveAccessibleName('워크트리 추가')

    // ① 첫 입력 = 이름(레포지토리는 ComboSelect 버튼이라 입력이 아니다). ④ getByLabel.
    const name = page.getByLabel('이름', { exact: true })
    await expect(name).toBeFocused()

    // ② 마지막(.추가) → Tab → 첫 요소(레포지토리 콤보 버튼), 첫 요소 → Shift+Tab → 마지막.
    const focusables = dialog.locator(FOCUSABLE)
    const first = focusables.first()
    const last = focusables.last()
    await expect(last).toHaveText('추가')
    await last.focus()
    await page.keyboard.press('Tab')
    await expect(first).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(last).toBeFocused()

    // ⑤ 그룹이 없으므로 추가는 오류로 끝나고, 그 문구는 role=alert 다.
    await dialog.getByRole('button', { name: '추가', exact: true }).click()
    await expect(dialog.getByRole('alert')).toContainText('그룹을 먼저 선택하세요')

    // ③ Esc 로 닫으면 상단 `워크트리` 버튼으로 복귀.
    await page.keyboard.press('Escape')
    await expect(page.locator('#dialog')).toHaveCount(0)
    await expect(opener).toBeFocused()
  } finally {
    await close(launched)
  }
})

test('워크트리 삭제 확인: 입력이 없으면 첫 포커스 가능 요소(취소)로 진입하고 Esc 는 행 버튼으로 복귀', async () => {
  const launched = await launch(seedGroupWithWorktree)
  const { page } = launched
  try {
    const opener = page.locator('.wt-item .wt-del')
    await expect(opener).toHaveCount(1, { timeout: 20_000 })
    await opener.click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await expect(dialog).toHaveAttribute('aria-modal', 'true')
    await expect(dialog).toHaveAccessibleName('워크트리 삭제')

    // ① 입력이 없는 다이얼로그 → 첫 포커스 가능 요소(취소)로 진입(파괴적 동작에 먼저 포커스를 두지 않는다).
    const focusables = dialog.locator(FOCUSABLE)
    const first = focusables.first()
    const last = focusables.last()
    await expect(first).toHaveText('취소')
    await expect(first).toBeFocused()
    // 첫 포커스는 DOM 순서가 아니라 `data-initial-focus` 로 명시된다(파괴 버튼이 먼저 그려져도 안전).
    await expect(first).toHaveAttribute('data-initial-focus', '')
    await expect(last).toHaveText('삭제')

    // ② 첫 요소에서 Shift+Tab → 마지막, 마지막에서 Tab → 첫 요소.
    await page.keyboard.press('Shift+Tab')
    await expect(last).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(first).toBeFocused()

    // ③ Esc 로 닫으면 삭제를 연 행 버튼(.wt-del)으로 복귀하고, 아무것도 지워지지 않는다.
    await page.keyboard.press('Escape')
    await expect(page.locator('#dialog')).toHaveCount(0)
    await expect(opener).toBeFocused()
    await expect(page.locator('.wt-item')).toHaveCount(1)
  } finally {
    await close(launched)
  }
})

test('워크트리 추가: ComboSelect 팝업의 Esc 는 팝업만 닫고, 다음 Esc 가 다이얼로그를 닫는다', async () => {
  const launched = await launch((base) => {
    const fixture = join(base, 'orca.json')
    writeFileSync(
      fixture,
      JSON.stringify({
        reachable: true,
        projects: [{ id: 'p-1', displayName: 'alpha', path: 'C:/repo/alpha', repoIds: ['r-1'] }],
        worktrees: [],
        orchestration: null,
      }),
    )
    return { GP_ORCA_FIXTURE: fixture }
  })
  const { page } = launched
  try {
    // 프로젝트·그룹이 없으면 앱은 Bots 로 시작한다(UX-13). `워크트리` 버튼은 보드 상단에 있다.
    await openBoardAfterFirstRun(page)
    const opener = page.getByRole('button', { name: '워크트리', exact: true })
    await opener.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible({ timeout: 20_000 })

    // 레포지토리 ComboSelect 를 연다 → 검색 입력으로 포커스가 간다.
    const combo = dialog.locator('.field', { hasText: '레포지토리' }).locator('.combo')
    await combo.locator('.combo-btn').click()
    await expect(combo.locator('.combo-pop')).toHaveCount(1)
    await expect(combo.locator('.combo-input')).toBeFocused()

    // ⑦ 첫 Esc: React 합성 keydown(#root)이 window 리스너보다 먼저 돌아 팝업만 닫는다.
    // DialogHost 는 defaultPrevented 를 보고 다이얼로그를 남긴다. 포커스는 트리거 버튼으로 돌아온다.
    await page.keyboard.press('Escape')
    await expect(combo.locator('.combo-pop')).toHaveCount(0)
    await expect(page.locator('#dialog')).toHaveCount(1)
    await expect(combo.locator('.combo-btn')).toBeFocused()

    // 둘째 Esc: 이제 카드 안에 Esc 를 소비하는 위젯이 없으므로 다이얼로그가 닫히고 연 버튼으로 복귀한다.
    await page.keyboard.press('Escape')
    await expect(page.locator('#dialog')).toHaveCount(0)
    await expect(opener).toBeFocused()
  } finally {
    await close(launched)
  }
})

test('워크트리 추가: 레포지토리 콤보는 클릭하면 목록이 열리고 타이핑으로 걸러진다', async () => {
  const launched = await launch((base) => {
    const fixture = join(base, 'orca.json')
    writeFileSync(
      fixture,
      JSON.stringify({
        reachable: true,
        projects: [
          { id: 'p-1', displayName: 'alpha', path: 'C:/repo/alpha', repoIds: ['r-1'] },
          { id: 'p-2', displayName: 'beta-service', path: 'C:/repo/beta-service', repoIds: ['r-2'] },
          { id: 'p-3', displayName: 'gamma', path: 'C:/repo/gamma', repoIds: ['r-3'] },
        ],
        worktrees: [],
        orchestration: null,
      }),
    )
    return { GP_ORCA_FIXTURE: fixture }
  })
  const { page } = launched
  try {
    await openBoardAfterFirstRun(page)
    await page.getByRole('button', { name: '워크트리', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible({ timeout: 20_000 })

    const combo = dialog.locator('.field', { hasText: '레포지토리' }).locator('.combo')
    await combo.locator('.combo-btn').click()
    await expect(combo.locator('.combo-item')).toHaveCount(3)

    await combo.locator('.combo-input').fill('BETA')
    await expect(combo.locator('.combo-item')).toHaveCount(1)
    await combo.locator('.combo-input').press('Enter')
    await expect(combo.locator('.combo-val')).toContainText('beta-service')
    await expect(combo.locator('.combo-pop')).toHaveCount(0)
  } finally {
    await close(launched)
  }
})

test('워크트리 추가: Orca 에서 숨긴 저장소만 가진 프로젝트는 레포지토리 목록에 없고 기본값도 되지 않는다(UX-14)', async () => {
  const launched = await launch((base) => {
    const fixture = join(base, 'orca.json')
    // `repo list` 의 hiddenAt 이 있던 저장소는 `hiddenRepoIds` 로 온다. 숨긴 프로젝트를 목록 맨 앞에 둬 기본값 후보가 되게 한다.
    writeFileSync(
      fixture,
      JSON.stringify({
        reachable: true,
        projects: [
          { id: 'p-hidden', displayName: 'smoke-run-7f3a', path: 'C:/repo/smoke-run-7f3a', repoIds: ['r-1'], hiddenRepoIds: ['r-1'] },
          { id: 'p-mixed', displayName: 'mixed-service', path: 'C:/repo/mixed-service', repoIds: ['r-2', 'r-3'], hiddenRepoIds: ['r-2'] },
          { id: 'p-shown', displayName: 'shown-api', path: 'C:/repo/shown-api', repoIds: ['r-4'] },
        ],
        worktrees: [],
        orchestration: null,
      }),
    )
    return { GP_ORCA_FIXTURE: fixture }
  })
  const { page } = launched
  try {
    await openBoardAfterFirstRun(page)
    await page.getByRole('button', { name: '워크트리', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible({ timeout: 20_000 })

    const combo = dialog.locator('.field', { hasText: '레포지토리' }).locator('.combo')
    // 기본 선택은 보이는 첫 프로젝트다(숨긴 저장소가 아니다).
    await expect(combo.locator('.combo-val')).toContainText('mixed-service')
    await combo.locator('.combo-btn').click()
    await expect(combo.locator('.combo-item')).toHaveCount(2)
    await expect(combo.locator('.combo-item', { hasText: 'smoke-run-7f3a' })).toHaveCount(0)
    await expect(combo.locator('.combo-item', { hasText: 'mixed-service' })).toHaveCount(1)
    await expect(combo.locator('.combo-item', { hasText: 'shown-api' })).toHaveCount(1)
  } finally {
    await close(launched)
  }
})
