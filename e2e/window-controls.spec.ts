/**
 * UX-01: 창 최소화·최대화·닫기 버튼.
 *
 * `frame: false` 였을 때는 OS 캡션 버튼이 아예 없었다. 지금은 `titleBarStyle: 'hidden'` +
 * `titleBarOverlay`(src/main/index.ts) 로 OS 가 버튼을 그리고, 타이틀바는 그 자리를 비운다.
 * 실제 Orca CLI 상태에 기대지 않도록 픽스처(`GP_ORCA_FIXTURE`)로 띄운다 — banner.spec.ts 와 같은 패턴.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

const SLUG = '-C-Projects-wco-fixture'

/** Window Controls Overlay API 는 lib.dom 타입에 없어 최소 형태로 직접 좁힌다. */
type Wco = {
  visible: boolean
  getTitlebarAreaRect(): { x: number; y: number; width: number; height: number }
}

/** 오버레이 사각형·`.titlebar`·우측 pill 의 기하(CSS px). WCO 나 타이틀바가 없으면 null. */
type Chrome = {
  overlayVisible: boolean
  overlayY: number
  overlayHeight: number
  overlayRight: number
  titlebarHeight: number
  pillRight: number | null
  innerWidth: number
}

/**
 * 오버레이 띠와 `.titlebar` 띠의 허용 오차(CSS px)는 **대칭이 아니다** — 오차가 한 방향이기 때문이다.
 *
 * `titleBarOverlay.height` 는 DIP 고정이고 앱은 `round(36 × 확대율)` 로 요청한다
 * (src/shared/window-chrome.ts). Chromium 은 `getTitlebarAreaRect()` 를 enclosing rect 로 보고하므로
 * CSS px 값은 `ceil(요청 DIP / 확대율)` 이 된다. 요청값이 36z±0.5 안에 있으니 z ≥ 0.5 에서
 * `ceil(36 + 0.5/z) = 37` → 초과는 1 CSS px 미만이다.
 * 실측(화면 배율 1.75): 0.8 → 37 vs 35.993(+1.007), 1.1 → 37 vs 35.998(+1.002),
 * 1.25 → 36 vs 36(0.000), 저장 줌 -2(0.694) → 37 vs 35.987(+1.013).
 *
 * 반대로 짧은 쪽은 반올림 오차만 남는다(0.013). 오버레이가 짧으면 OS 버튼이 타이틀바 위에서
 * 잘리는데 예전 ±1.5 대칭 허용 오차는 그 방향의 1.4 px 회귀를 통과시켰다. 그래서 한쪽 경계 둘로 나눈다.
 * 수정 전 고정 36 DIP 는 확대 0.8 에서 45 vs 35.993 = 9.007 이라 두 경계 모두 한참 밖이다.
 */
const CHROME_SHORT_SLACK_CSS_PX = 0.05
const CHROME_LONG_SLACK_CSS_PX = 1.1

/**
 * pill 오른쪽 끝과 창 버튼 자리(titlebar-area 오른쪽 끝) 사이 간격 상한(CSS px).
 * mock.css `.titlebar` 는 `10px + (100vw - titlebar-area-x - titlebar-area-width)` 를 우측 패딩으로
 * 비우므로 의도값은 10 px 이고, 실측 9.99~10.00(확대 0.694~1.25). 하한(겹침)만 보면 `env(titlebar-area-*)`
 * 단위가 `100vw` 와 어긋나 수백 px 를 비워도 통과하므로 상한을 둔다.
 */
const PILL_GAP_MAX_CSS_PX = 40

function writeSession(dir: string, stamp: string, id: string, cwd: string, title: string): void {
  mkdirSync(join(dir, SLUG), { recursive: true })
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: title } }),
  ]
  writeFileSync(join(dir, SLUG, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

function seedGroup(data: string, cwd: string, hubId: string): void {
  writeFileSync(
    join(data, 'groups.json'),
    JSON.stringify({
      version: 1,
      groups: [
        {
          id: 'wco',
          name: 'WCO',
          note: '',
          parentRepo: cwd,
          createdAt: new Date().toISOString(),
          worktreeIds: ['wt-1'],
          worktreePaths: { 'wt-1': cwd },
          worktreeTerminals: {},
          worktreeNames: {},
          sessionNames: {},
          hubTerminalId: null,
          hubCwd: cwd,
          hubSessionId: hubId,
        },
      ],
    }),
  )
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'wco', view: 'board', listFilter: 'all', inspectorTab: 'goal' }),
  )
}

type Launched = { app: ElectronApplication; window: Page; profile: string }

/**
 * 픽스처 데이터로 앱을 띄우고 타이틀바가 보일 때까지 기다린다.
 *
 * Chromium 프로필도 `--user-data-dir` 로 임시 폴더에 격리한다 — 격리하지 않으면 확대 수준이 사용자의 실제
 * 프로필(`%APPDATA%/graph-pi-desktop/Preferences` 의 `per_host_zoom_levels`)에 남아, 이 스펙이 사용자
 * 화면 배율을 바꾼다. 실측: 이 인자를 넘기면 `app.getPath('userData')`·`sessionData` 가 그 경로로 바뀌고,
 * Preferences 도 그 안에 쓰인다(`file:///…/out/renderer/index.html: -2` 확인). 앱 코드에 테스트 전용
 * 분기는 없다. 같은 profile 을 다시 넘기면 저장된 확대가 복원된다 — 저장 줌 테스트가 그 성질을 쓴다.
 */
async function launchApp(profile = mkdtempSync(join(tmpdir(), 'graph-pi-wco-profile-'))): Promise<Launched> {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-wco-'))
  const sessions = join(base, 'sessions')
  const data = join(base, 'data')
  const repo = join(base, 'repo')
  mkdirSync(repo, { recursive: true })
  mkdirSync(data, { recursive: true })
  writeSession(sessions, new Date(Date.now() - 60_000).toISOString(), 'hub', repo, 'WCO 관리')
  seedGroup(data, repo, 'hub')
  writeFileSync(
    join(data, 'orca.json'),
    JSON.stringify({
      reachable: true,
      projects: [{ id: 'p-1', displayName: 'WCO', path: repo }],
      worktrees: [
        { id: 'wt-1', displayName: 'wco', branch: 'main', path: repo, repoId: 'p-1', parentWorktreeId: null },
      ],
      orchestration: null,
    }),
  )

  const app = await electron.launch({
    args: ['.', `--user-data-dir=${profile}`],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: data,
      PI_SESSIONS_DIR: sessions,
      GP_ORCA_FIXTURE: join(data, 'orca.json'),
      NODE_ENV: 'production',
    },
  })
  const window = await app.firstWindow()
  await expect(window.locator('.titlebar')).toBeVisible()
  return { app, window, profile }
}

/** OS 창 버튼 오버레이 사각형과 `.titlebar`·pill 의 실제 기하를 CSS px 로 읽는다. */
async function readChrome(window: Page): Promise<Chrome | null> {
  return window.evaluate(() => {
    const wco = (navigator as unknown as { windowControlsOverlay?: Wco }).windowControlsOverlay
    const bar = document.querySelector('.titlebar')
    if (wco === undefined || bar === null) return null
    const rect = wco.getTitlebarAreaRect()
    const pill = document.querySelector('.titlebar .pill')
    return {
      overlayVisible: wco.visible,
      overlayY: rect.y,
      overlayHeight: rect.height,
      overlayRight: rect.x + rect.width,
      titlebarHeight: bar.getBoundingClientRect().height,
      pillRight: pill === null ? null : pill.getBoundingClientRect().right,
      innerWidth: document.documentElement.clientWidth,
    }
  })
}

/**
 * 확대 전환은 비동기다(preload 보고 → 메인 IPC → `setTitleBarOverlay`). 같은 값이 두 번 연속 나올 때까지
 * 기다렸다가 그 값을 돌려준다. 정합 여부는 여기서 판단하지 않는다 — 결함이면 값이 곧바로 안정되므로
 * 호출부의 단언이 실제 측정값과 함께 실패한다(공허한 통과 없음).
 */
async function settleChrome(window: Page): Promise<Chrome> {
  let previous: Chrome | null = null
  await expect
    .poll(
      async () => {
        const current = await readChrome(window)
        if (current === null) throw new Error('.titlebar 또는 WCO 가 없다')
        const stable =
          previous !== null &&
          previous.overlayHeight === current.overlayHeight &&
          previous.titlebarHeight === current.titlebarHeight
        previous = current
        return stable
      },
      { timeout: 15_000, message: 'WCO 기하가 안정되지 않는다' },
    )
    .toBe(true)
  if (previous === null) throw new Error('.titlebar 또는 WCO 가 없다')
  return previous
}

/** 메인에서 페이지 확대율을 읽는다. */
async function zoomFactor(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win === undefined) throw new Error('창이 없다')
    return win.webContents.getZoomFactor()
  })
}

/** 메인에서 확대 수준(Chromium 단계)을 읽는다. */
async function zoomLevel(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win === undefined) throw new Error('창이 없다')
    return win.webContents.getZoomLevel()
  })
}

/**
 * 메인에서 확대율을 바꾼다(Electron 기본 메뉴의 확대 역할과 같은 경로).
 * 바꾼 뒤 `getZoomFactor()` 로 되읽어 실제로 적용됐는지 확인한다 — 조용히 무시되면 이후 측정이 모두
 * 100% 값이라 이 테스트 전체가 공허하게 통과한다.
 */
async function setZoomFactor(app: ElectronApplication, factor: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, value) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win === undefined) throw new Error('창이 없다')
    win.webContents.setZoomFactor(value)
  }, factor)
  await expect
    .poll(() => zoomFactor(app), { timeout: 5_000, message: `확대 ${String(factor)} 이 적용되지 않았다` })
    .toBeCloseTo(factor, 3)
}

/** 메인에서 확대 수준(Chromium 단계)을 바꾸고 되읽는다. 1.2^n 이라 -2 → 0.694… */
async function setZoomLevel(app: ElectronApplication, level: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, value) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win === undefined) throw new Error('창이 없다')
    win.webContents.setZoomLevel(value)
  }, level)
  await expect
    .poll(() => zoomLevel(app), { timeout: 5_000, message: `확대 수준 ${String(level)} 이 적용되지 않았다` })
    .toBe(level)
}

/**
 * 오버레이 띠가 `.titlebar` 띠에 맞는지 — 한쪽 경계 두 개로 본다(근거는 위 허용 오차 상수 주석).
 * 짧으면 OS 버튼이 잘리고, 허용치 넘게 길면 본문을 덮는다.
 */
function expectOverlayBand(chrome: Chrome, where: string): void {
  expect(chrome.overlayY, `${where}: 오버레이 띠가 창 위쪽(0)에서 시작하지 않는다`).toBe(0)
  expect(
    chrome.titlebarHeight - chrome.overlayHeight,
    `${where}: 오버레이(${chrome.overlayHeight}px)가 타이틀바(${chrome.titlebarHeight}px)보다 짧다 — OS 버튼이 잘린다`,
  ).toBeLessThanOrEqual(CHROME_SHORT_SLACK_CSS_PX)
  expect(
    chrome.overlayHeight - chrome.titlebarHeight,
    `${where}: 오버레이(${chrome.overlayHeight}px)가 타이틀바(${chrome.titlebarHeight}px)보다 길다 — 본문을 덮는다`,
  ).toBeLessThanOrEqual(CHROME_LONG_SLACK_CSS_PX)
}

/** 우측 pill 이 창 버튼 자리에 가리지도, 그 자리를 과다 예약하지도 않는지. */
function expectPillGap(chrome: Chrome, where: string): void {
  expect(chrome.pillRight, `${where}: .titlebar .pill 이 없다`).not.toBeNull()
  const gap = chrome.overlayRight - (chrome.pillRight ?? Number.NEGATIVE_INFINITY)
  expect(gap, `${where}: pill 이 창 버튼 자리와 겹친다(간격 ${String(gap)}px)`).toBeGreaterThanOrEqual(0)
  expect(
    gap,
    `${where}: 버튼 자리를 과다 예약했다(간격 ${gap.toFixed(2)}px > ${String(PILL_GAP_MAX_CSS_PX)}px)`,
  ).toBeLessThanOrEqual(PILL_GAP_MAX_CSS_PX)
}

test('창 버튼 자리가 있고 오버레이가 타이틀바 띠와 겹친다', async () => {
  const { app, window } = await launchApp()
  try {
    // 새로 만든 프로필이므로 확대는 100% 여야 한다 — 아래 "줌 1" 단언의 전제를 명시적으로 고정한다.
    expect(await zoomFactor(app), '새 프로필인데 확대가 100% 가 아니다').toBe(1)

    const chrome = await readChrome(window)
    expect(chrome, '.titlebar 또는 WCO 가 없다').not.toBeNull()
    if (chrome === null) throw new Error('.titlebar 또는 WCO 가 없다')

    // (a) WCO 가 켜져 있다 — titleBarOverlay 가 없으면 visible 이 false 이거나 API 자체가 없다.
    expect(chrome.overlayVisible, 'WCO 가 켜지지 않았다').toBe(true)

    // (b) titlebar-area 가 창 내부 폭보다 좁다 = 오른쪽에 창 버튼 자리가 있다.
    expect(chrome.overlayRight).toBeLessThan(chrome.innerWidth)

    // (c) pill 이 버튼 자리를 침범하지 않고, 그 자리를 과다 예약하지도 않는다(간격 상한).
    expectPillGap(chrome, '확대 1')

    // (d) OS 버튼이 그려지는 띠가 타이틀바 띠와 같다. 창 플래그(isMinimizable 등)는
    //     frame:false 였던 예전 창에서도 참이라 아무것도 증명하지 못한다 — 기하로 바꾼다.
    //     확대 1 에서는 앱이 요청한 36 DIP 가 36 CSS px 그대로라 이 테스트만으로는 고정 36 DIP
    //     결함을 구분하지 못한다. 확대가 걸린 쪽(0.8/1.25)은 아래 테스트가 잡는다.
    expectOverlayBand(chrome, '확대 1')
  } finally {
    await app.close()
  }
})

test('페이지 확대가 바뀌어도 오버레이 높이가 타이틀바를 따른다', async () => {
  const { app, window } = await launchApp()
  try {
    expect(await zoomFactor(app), '새 프로필인데 확대가 100% 가 아니다').toBe(1)
    expectOverlayBand(await settleChrome(window), '확대 1')

    // 여기서 오버레이 높이를 직접 만지지 않는다 — 확대가 바뀌면 preload 가 확대율을 보고하고
    // 메인이 overlayHeight() 로 다시 계산하는 경로 자체가 검증 대상이다. 이 경로가 없던 수정 전
    // (고정 36 DIP)에는 0.8 에서 오버레이 45 px vs 타이틀바 35.993 px = 9.007 이라 아래 단언이 실패한다.
    for (const factor of [0.8, 1.25]) {
      // setZoomFactor 는 내부에서 getZoomFactor 되읽기까지 단언한다(확대가 무시되면 여기서 실패).
      await setZoomFactor(app, factor)
      const chrome = await settleChrome(window)
      expectOverlayBand(chrome, `확대 ${String(factor)}`)
      // 확대하면 창 버튼 자리와 `100vw` 의 단위가 어긋날 수 있다 — 0.8 에서도 간격 상한을 본다.
      expectPillGap(chrome, `확대 ${String(factor)}`)
    }
  } finally {
    await app.close()
  }
})

test('저장된 확대(-2)로 시작해도 첫 화면부터 오버레이가 타이틀바와 맞는다', async () => {
  // 1차 실행: 격리된 프로필에 확대 수준 -2 를 저장하고 닫는다(Chromium per_host_zoom_levels).
  const first = await launchApp()
  try {
    await setZoomLevel(first.app, -2)
  } finally {
    await first.app.close()
  }

  // 2차 실행: 같은 프로필로 다시 띄우고, 확대를 건드리지 않고 첫 화면을 잰다. preload 의 초기
  // reportZoom() 이 복원된 확대를 읽지 않고 1 로 보고하면 오버레이가 36 DIP 로 남아 띠가 어긋난다.
  const second = await launchApp(first.profile)
  try {
    expect(await zoomLevel(second.app), '저장된 확대가 복원되지 않았다').toBe(-2)
    expect(await zoomFactor(second.app), '저장된 확대가 페이지에 적용되지 않았다').toBeLessThan(1)

    // 재시도 없이 첫 측정으로 단언한다 — 나중 resize 로 고쳐지는 것을 통과시키지 않는다.
    const chrome = await readChrome(second.window)
    if (chrome === null) throw new Error('.titlebar 또는 WCO 가 없다')
    expectOverlayBand(chrome, '저장된 확대 -2 첫 화면')
    expectPillGap(chrome, '저장된 확대 -2 첫 화면')
  } finally {
    await second.app.close()
  }
})
