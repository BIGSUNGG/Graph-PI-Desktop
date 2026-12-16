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
 *
 * 실행 관례는 e2e/worktree-delete.spec.ts 와 같다:
 * 임시 GRAPH_PI_DATA_DIR/PI_SESSIONS_DIR + NODE_ENV=production + `electron.launch({ args: ['.'] })`.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
// DialogHost 의 Tab 순환과 같은 상수를 쓴다(`focus.ts` 는 type-only import 만 있어 로드 시점에 React·DOM 을 만지지 않는다).
import { FOCUSABLE_SELECTOR as FOCUSABLE } from '../src/renderer/src/dialogs/focus.ts'
import { openBoardAfterFirstRun } from './project-fixture.ts'
import { writeProjectGroups } from './project-fixture.ts'

type Launched = { app: ElectronApplication; page: Page; base: string }

/**
 * 임시 데이터 폴더(`GRAPH_PI_DATA_DIR`/`PI_SESSIONS_DIR`)로 앱을 띄운다.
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

function seedGroupWithWorktree(base: string): void {
  const data = join(base, 'data')
  const cwd = join(base, 'repo')
  mkdirSync(cwd, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', cwd], { windowsHide: true })
  const worktreeId = cwd.split(String.fromCharCode(92)).join('/').replace(/^[A-Z]:/, (d) => d.toLowerCase())
  mkdirSync(join(data, 'projects', 'e2e', 'group_del'), { recursive: true })
  writeProjectGroups(data, [
    {
      id: 'del',
      name: 'Del',
      note: '',
      preset: 'manual',
      firstPrompt: '',
      hubSessionId: null,
      parentRepo: cwd,
      createdAt: new Date().toISOString(),
      worktreeIds: [worktreeId],
      worktreePaths: { [worktreeId]: cwd },
      worktreeNames: {},
      sessionNames: {},
      worktreeTerminals: {},
      hubTerminalId: null,
      hubCwd: cwd,
    },
  ])
  const projectFile = join(data, 'projects.json')
  const projectStore = JSON.parse(readFileSync(projectFile, 'utf8')) as { projects: { repos: { path: string }[] }[] }
  projectStore.projects[0].repos = [{ path: cwd }]
  writeFileSync(projectFile, JSON.stringify(projectStore))
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'del', view: 'board', listFilter: 'all', inspectorTab: 'goal', inspectorHeight: 260 }),
  )
  mkdirSync(join(data, 'projects', 'e2e', 'group_del', '.graph-pi'), { recursive: true })
  writeFileSync(join(data, 'projects', 'e2e', 'group_del', '.graph-pi', 'state.jsonl'), '')
}

/** 워크트리 추가 대화상자가 로컬 프로젝트의 저장소 경로를 보여 주도록 projects.json 을 심는다. */
function seedRepoProjects(base: string, paths: string[]): void {
  const data = join(base, 'data')
  const hub = join(data, 'projects', 'e2e', 'group_add')
  mkdirSync(hub, { recursive: true })
  writeProjectGroups(data, [
    {
      id: 'add',
      name: 'Add',
      note: '',
      parentRepo: paths[0] ?? '',
      createdAt: new Date().toISOString(),
      worktreeIds: [],
      worktreePaths: {},
      worktreeTerminals: {},
      worktreeNames: {},
      sessionNames: {},
      hubTerminalId: null,
      hubCwd: hub,
      hubSessionId: null,
    },
  ])
  const file = join(data, 'projects.json')
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { projects: { repos: { path: string }[] }[] }
  if (parsed.projects[0] !== undefined) parsed.projects[0].repos = paths.map((path) => ({ path }))
  writeFileSync(file, JSON.stringify(parsed))
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'add', view: 'board', listFilter: 'all', inspectorTab: 'goal', inspectorHeight: 260 }),
  )
}

test('워크트리 추가: 첫 입력(이름) 포커스 · Tab 순환 · Esc 복귀 · 오류 role=alert', async () => {
  const launched = await launch()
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
    await openBoardAfterFirstRun(page)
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
    seedRepoProjects(base, ['C:/repo/alpha'])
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
    seedRepoProjects(base, ['C:/repo/alpha', 'C:/repo/beta-service', 'C:/repo/gamma'])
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

test('워크트리 추가: 저장소가 없으면 추가가 레포지토리 선택 오류를 알린다', async () => {
  const launched = await launch((base) => {
    seedRepoProjects(base, [])
  })
  const { page } = launched
  try {
    await openBoardAfterFirstRun(page)
    await page.getByRole('button', { name: '워크트리', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible({ timeout: 20_000 })
    const combo = dialog.locator('.field', { hasText: '레포지토리' }).locator('.combo')
    await expect(combo.locator('.combo-btn')).toContainText('저장소 없음')
    await dialog.getByLabel('이름', { exact: true }).fill('새것')
    await dialog.getByRole('button', { name: '추가', exact: true }).click()
    await expect(dialog.getByRole('alert')).toContainText('레포지토리를 선택하세요')
  } finally {
    await close(launched)
  }
})
