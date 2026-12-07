/**
 * UX-05: 앱의 tablist 3개(화면 전환·인스펙터 4탭·히스토리 기간)를 **키보드만으로** 조작한다.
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
  mkdirSync(join(data, 'groups', 'kb'), { recursive: true })
  writeFileSync(
    join(data, 'groups.json'),
    JSON.stringify({
      version: 1,
      groups: [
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
      ],
    }),
  )
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'kb', view: 'board', listFilter: 'all', inspectorTab: 'goal', inspectorHeight: 260 }),
  )
}

test('화면 전환 탭: 화살표·Home·End 로 선택과 포커스가 함께 움직이고 끝에서 순환한다', async () => {
  const launched = await launchApp()
  const { window } = launched
  try {
    const nav = window.locator('#nav')
    const bots = window.getByRole('tab', { name: 'Bots' })
    const board = window.getByRole('tab', { name: '보드' })
    const chat = window.getByRole('tab', { name: '대화' })
    const history = window.getByRole('tab', { name: '히스토리' })

    // 세로 배치 tablist 이고, 이 목록의 탭 5개가 모두 같은 패널(#view-panel)을 가리킨다.
    await expect(nav).toHaveAttribute('aria-orientation', 'vertical')
    await expect(nav.locator('[role="tab"][aria-controls="view-panel"]')).toHaveCount(5)

    // 빈 데이터로 시작하면 Bots 가 열린다(UX-13). 아래 순서는 보드에서 출발하므로 보드를 먼저 연다.
    await openBoardAfterFirstRun(window)
    await board.focus()
    await expect(board).toBeFocused()

    // ↓ 는 다음 탭(세로 배치이므로 vertical).
    await window.keyboard.press('ArrowDown')
    await expect(chat).toHaveAttribute('aria-selected', 'true')
    await expect(chat).toBeFocused()
    await expect(window.locator('#view-chat')).toBeVisible()

    // roving tabindex: Tab 순서에 남는 탭은 선택된 하나뿐이다.
    await expect(nav.locator('[role="tab"][tabindex="0"]')).toHaveCount(1)
    await expect(nav.locator('[role="tab"][tabindex="0"]')).toHaveAttribute('aria-label', '대화')

    await window.keyboard.press('End')
    await expect(history).toHaveAttribute('aria-selected', 'true')
    await expect(history).toBeFocused()
    await expect(window.locator('#view-history')).toBeVisible()

    // Home 은 첫 탭 — Bots 가 목록 맨 위다.
    await window.keyboard.press('Home')
    await expect(bots).toHaveAttribute('aria-selected', 'true')
    await expect(bots).toBeFocused()
    await expect(window.locator('#view-bots')).toBeVisible()

    // roving tabindex: 포커스가 **첫 탭**일 때 Tab 은 tablist 를 곧바로 벗어난다.
    // (마지막 탭에서 누르면 roving 이 깨져도 통과하므로 첫 탭에서 검사한다.)
    await window.keyboard.press('Tab')
    await expect(nav.locator('[role="tab"]:focus')).toHaveCount(0)

    // ↑ 는 이전 탭, 첫 탭에서는 끝으로 순환한다(Tab 으로 빠져나왔으니 첫 탭으로 되돌린 뒤 누른다).
    await bots.focus()
    await expect(bots).toBeFocused()
    await window.keyboard.press('ArrowUp')
    await expect(history).toHaveAttribute('aria-selected', 'true')
    await expect(history).toBeFocused()
  } finally {
    await closeApp(launched)
  }
})

test('히스토리 기간 탭: ArrowRight 로 전체↔30일 을 오가고 끝에서 순환한다', async () => {
  const launched = await launchApp()
  const { window } = launched
  try {
    await window.getByRole('tab', { name: '히스토리' }).click()
    const recent = window.getByRole('tab', { name: '30일' })
    const all = window.getByRole('tab', { name: '전체' })

    await expect(recent).toHaveAttribute('aria-selected', 'true')
    // 이 목록의 탭 2개가 모두 같은 패널(#history-panel)을 가리킨다.
    await expect(window.locator('.history .tabs [role="tab"][aria-controls="history-panel"]')).toHaveCount(2)
    await expect(window.locator('#history-panel')).toHaveAttribute('aria-labelledby', 'history-tab-recent')
    await recent.focus()

    await window.keyboard.press('ArrowRight')
    await expect(all).toHaveAttribute('aria-selected', 'true')
    await expect(all).toBeFocused()
    await expect(window.locator('#history-panel')).toHaveAttribute('aria-labelledby', 'history-tab-all')
    await expect(window.locator('.history .tabs [role="tab"][tabindex="0"]')).toHaveCount(1)

    // 두 탭뿐이므로 다음 탭은 다시 30일이다(순환).
    await window.keyboard.press('ArrowRight')
    await expect(recent).toHaveAttribute('aria-selected', 'true')
    await expect(recent).toBeFocused()

    // 방향이 다른 화살표(↓)는 이 tablist 를 움직이지 않는다.
    await window.keyboard.press('ArrowDown')
    await expect(recent).toHaveAttribute('aria-selected', 'true')
    await expect(recent).toBeFocused()
  } finally {
    await closeApp(launched)
  }
})

test('인스펙터 탭: ArrowRight·End·Home 이 aria-selected·포커스·패널 이름을 함께 옮긴다', async () => {
  const launched = await launchApp({ group: true })
  const { window } = launched
  try {
    // app-settings 로 그룹이 선택된 상태로 뜨면 인스펙터 본문이 그려진다(빈 안내 문구가 아니다).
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
