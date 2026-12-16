/**
 * UX-05: 레일의 보드 탭과 인스펙터 4탭을 키보드로 조작한다.
 *
 * 실행 관례는 e2e/app.spec.ts 와 같다: 임시 `GRAPH_PI_DATA_DIR` + `NODE_ENV=production` +
 * `electron.launch({ args: ['.'] })`(빌드 결과 out/ 를 띄운다).
 * 인스펙터 탭은 패널 본문이 그려질 상태(그룹)가 필요해 e2e/inspector.spec.ts 의 픽스처 방식을
 * 필요한 만큼만 가져온다(하네스 CLI 까지는 쓰지 않는다 — 탭은 하네스 없이도 그려진다).
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openBoardAfterFirstRun } from './project-fixture.ts'
import { writeProjectGroups } from './project-fixture.ts'

type Launched = { app: ElectronApplication; window: Page; base: string }

/** 임시 데이터 디렉터리로 앱을 띄운다(사용자의 실제 그룹·세션 상태를 건드리지 않는다). */
async function launchApp(options: { group?: boolean } = {}): Promise<Launched> {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-kbd-'))
  mkdirSync(join(base, 'data'), { recursive: true })
  mkdirSync(join(base, 'sessions'), { recursive: true })
  // 그룹은 앱이 시작할 때 읽으므로 launch 전에 심는다.
  if (options.group === true) seedGroup(base)
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: join(base, 'data'),
      PI_SESSIONS_DIR: join(base, 'sessions'),
      NODE_ENV: 'production',
    },
  })
  const window = await app.firstWindow()
  await expect(window.locator('.app')).toBeVisible()
  return { app, window, base }
}

async function closeApp(launched: Launched): Promise<void> {
  await launched.app.close()
  // Windows 에서 파일 핸들이 풀린 뒤에 지운다(즉시 지우면 EBUSY 가 날 수 있다).
  await rm(launched.base, { recursive: true, force: true, maxRetries: 5 })
}

/**
 * 인스펙터 본문(`.insp-body`)이 그려지려면 그룹이 선택돼 있어야 한다(`empty` 조건).
 * 그룹 레코드 형식은 e2e/inspector.spec.ts 와 같다(필요한 필드만).
 */
function seedGroup(base: string): void {
  const data = join(base, 'data')
  const cwd = join(base, 'repo')
  mkdirSync(cwd, { recursive: true })
  mkdirSync(join(data, 'projects', 'e2e', 'group_kb'), { recursive: true })
  writeProjectGroups(data, [
    {
      id: 'kb',
      name: 'Kb',
      note: '',
      preset: 'manual',
      firstPrompt: '',
      hubSessionId: null,
      parentRepo: cwd,
      createdAt: new Date().toISOString(),
      worktreeIds: [],
      worktreePaths: {},
      worktreeNames: {},
      sessionNames: {},
      worktreeTerminals: {},
      hubTerminalId: null,
      hubCwd: cwd,
    },
  ])
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'kb', view: 'board', listFilter: 'all', inspectorTab: 'goal', inspectorHeight: 260 }),
  )
}

test('레일의 보드 탭은 하나뿐이고 키보드로 보드↔대화를 오간다', async () => {
  const launched = await launchApp()
  const { window } = launched
  try {
    const nav = window.locator('#nav')
    const board = window.getByRole('tab', { name: '보드' })
    await expect(nav).toHaveAttribute('aria-orientation', 'vertical')
    await expect(nav.locator('[role="tab"][aria-controls="view-panel"]')).toHaveCount(1)
    await expect(window.getByRole('tab', { name: '대화' })).toHaveCount(0)

    // 대화로 시작한다: 탭은 선택되지 않았고 보드 섹션이 없다.
    await expect(board).toHaveAttribute('aria-selected', 'false')
    await expect(window.locator('#view-chat')).toBeVisible()
    await board.focus()
    await window.keyboard.press('Enter')
    await expect(board).toHaveAttribute('aria-selected', 'true')
    await expect(window.locator('#view-board')).toBeVisible()
    await window.keyboard.press('Space')
    await expect(board).toHaveAttribute('aria-selected', 'false')
    await expect(window.locator('#view-chat')).toBeVisible()
  } finally {
    await closeApp(launched)
  }
})

test('인스펙터 탭: ArrowRight·End·Home 이 aria-selected·포커스·패널 이름을 함께 옮긴다', async () => {
  const launched = await launchApp({ group: true })
  const { window } = launched
  try {
    // 시작 화면은 대화라 보드 탭을 눌러야 인스펙터가 보인다.
    await window.getByRole('tab', { name: '보드' }).click()
    await expect(window.locator('.insp-tabs')).toBeVisible()
    await expect(window.locator('#insp-panel')).toBeVisible()
    // 이 목록의 탭 4개가 모두 같은 패널(#insp-panel)을 가리킨다.
    await expect(window.locator('.insp-tabs [role="tab"][aria-controls="insp-panel"]')).toHaveCount(4)

    const goal = window.getByRole('tab', { name: 'Goal' })
    const list = window.getByRole('tab', { name: 'List' })
    const audit = window.getByRole('tab', { name: 'Audit' })

    await expect(goal).toHaveAttribute('aria-selected', 'true')
    await expect(window.locator('#insp-panel')).toHaveAttribute('aria-labelledby', 'insp-tab-goal')
    await goal.focus()

    await window.keyboard.press('ArrowRight')
    await expect(list).toHaveAttribute('aria-selected', 'true')
    await expect(list).toBeFocused()
    await expect(window.locator('#insp-panel')).toHaveAttribute('aria-labelledby', 'insp-tab-list')
    await expect(window.locator('.insp-tabs [role="tab"][tabindex="0"]')).toHaveCount(1)

    await window.keyboard.press('End')
    await expect(audit).toHaveAttribute('aria-selected', 'true')
    await expect(audit).toBeFocused()

    await window.keyboard.press('Home')
    await expect(goal).toHaveAttribute('aria-selected', 'true')
    await expect(goal).toBeFocused()
    await expect(window.locator('#insp-panel')).toHaveAttribute('aria-labelledby', 'insp-tab-goal')
  } finally {
    await closeApp(launched)
  }
})
