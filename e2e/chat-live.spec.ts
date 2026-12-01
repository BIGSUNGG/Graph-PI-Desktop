/**
 * 대장 AI-01(대화 실시간 갱신): 세션 파일이 자라면 세션을 다시 고르지 않아도 대화 화면이 따라온다.
 * 감지는 앱이 이미 3초마다 받는 세션 목록 푸시(`src/main/ipc.ts` sync → rememberSessions)의
 * 기존 필드 변화로만 한다(수정 시각·usage). 그래서 여기서는 타이머를 기다리는 대신 파일을 덧붙이고
 * 화면이 스스로 따라오는지 본다.
 *
 * 단언(브리프 결정 번호):
 * ① 다시 고르지 않아도 새 메시지가 보인다.
 * ② 자동 갱신 동안 '메시지를 읽는 중입니다…' 가 한 번도 뜨지 않는다 — 결정 8: MutationObserver 는
 *    현재 textContent 가 아니라 mutation 레코드(addedNodes·characterData)로 판정한다. 로딩 문구가
 *    같은 태스크에서 들어갔다 사라져도 레코드에는 남으므로 거짓 통과가 없다.
 * ③ 바닥을 보고 있었으면 새 메시지가 보이도록 맨 아래로 가고, 마지막 행이 창 안에 보인다(결정 9).
 * ④ 위로 올려 읽는 중이면 앵커 행의 화면상 top 이 읽기 전후 같다(결정 6, 허용 오차 TOLERANCE_PX).
 *    위를 읽는 동안 한 번도 바닥(≤ TOLERANCE_PX)에 닿지 않아야 한다(계획이 'bottom' 으로 덮이는
 *    결정 1 의 결함을 잡는다).
 * ⑤ 200개 상한으로 앞쪽 행이 잘려도 읽던 행이 화면에서 흔들리지 않는다(1차 MAJOR 회귀).
 * ⑥ 앵커 행이 상한에서 잘려 사라지면 남은 첫 행을 컨테이너 위쪽에 붙이고, 맨 아래로 튀지 않는다
 *    (결정 10, `resolveAnchor` 의 잘린 앵커 폴백).
 * ⑦ 파일이 연달아 자라 읽기가 잇따라 걸려도 앵커가 유지되고 바닥으로 튀지 않는다(결정 1 e2e, 최선).
 */
import { appendFileSync, mkdirSync, mkdtempSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'

const SLUG = '-C-Projects-chat-live-fixture'
const SESSION_ID = 'chat-live-hub'
/** ④ 를 위해 스크롤이 넉넉히 생길 만큼 시드한다(턴 40개 = 메시지 80줄). */
const SEED_TURNS = 40
const LOADING_TEXT = '메시지를 읽는 중입니다'
/** 바닥 판정 여유. `src/renderer/src/chat/live.ts` 의 BOTTOM_SLACK_PX 와 같다. */
const BOTTOM_SLACK_PX = 48
/**
 * 위치 비교 허용 오차(px). Windows 화면 배율(125% 등) 때문에 브라우저가 scrollTop·rect 를 소수로
 * 돌려준다(예: 240 → 240.7805938720703). 정수 등가 비교 대신 ±2px 로 본다 — 바닥 판정 여유
 * (BOTTOM_SLACK_PX=48)보다 훨씬 작아 '읽던 자리 유지' 단언의 의미는 그대로다. 같은 이유로
 * 앵커 행의 화면 top 비교에도 같은 값을 쓴다(결정 6).
 */
const TOLERANCE_PX = 2

function sessionLines(cwd: string, startMs: number, turns: number): string[] {
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id: SESSION_ID, cwd, timestamp: new Date(startMs).toISOString() }),
  ]
  for (let index = 0; index < turns; index += 1) {
    const at = new Date(startMs + index * 2_000).toISOString()
    const answerAt = new Date(startMs + index * 2_000 + 1_000).toISOString()
    lines.push(
      JSON.stringify({
        type: 'message',
        message: { role: 'user', at, content: `시드 질문 ${index + 1}: 세션 파일이 자라는 동안 대화가 따라오는지 본다.` },
      }),
    )
    lines.push(
      JSON.stringify({
        type: 'message',
        message: {
          role: 'assistant',
          at: answerAt,
          content: `시드 응답 ${index + 1}: 도구를 실행하고 결과를 정리했다. 이 줄은 화면 높이를 만들어 ④ 를 가능하게 한다.`,
          model: 'deepseek-v4.1-flash',
          usage: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0 },
        },
      }),
    )
  }
  return lines
}

/** 앱 밖(pi 프로세스)에서 자라는 줄을 그대로 흉내 낸다: user 1줄 + assistant 1줄. */
function appendedLines(label: string, at: string): string[] {
  return [
    JSON.stringify({ type: 'message', message: { role: 'user', at, content: label } }),
    JSON.stringify({
      type: 'message',
      message: {
        role: 'assistant',
        at: new Date(Date.parse(at) + 500).toISOString(),
        content: `${label} 에 대한 응답`,
        model: 'deepseek-v4.1-flash',
        usage: { input: 400, output: 120, cacheRead: 0, cacheWrite: 0 },
      },
    }),
  ]
}

/**
 * 임시 데이터 디렉터리에 그룹 1개·세션 파일 1개를 시드한다. 200개 상한(MESSAGE_LIMIT) 회귀를
 * 보려면 `turns` 를 100 이상으로 준다(메시지 = 턴 × 2).
 */
function seedFixture(turns: number): { file: string; data: string; sessions: string } {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-chat-live-'))
  const sessions = join(base, 'sessions')
  const cwd = join(base, 'repo')
  const data = join(base, 'data')
  mkdirSync(cwd, { recursive: true })
  mkdirSync(join(data, 'groups', 'chat-live'), { recursive: true })
  mkdirSync(join(sessions, SLUG), { recursive: true })

  const startedAt = Date.now() - 600_000
  const file = join(sessions, SLUG, `${new Date(startedAt).toISOString().replace(/[:.]/g, '-')}_${SESSION_ID}.jsonl`)
  writeFileSync(file, `${sessionLines(cwd, startedAt, turns).join('\n')}\n`)

  writeFileSync(
    join(data, 'groups.json'),
    JSON.stringify({
      version: 1,
      groups: [
        {
          id: 'chat-live',
          name: 'ChatLive',
          note: '',
          preset: 'manual',
          firstPrompt: '',
          hubSessionId: SESSION_ID,
          parentRepo: cwd,
          createdAt: new Date(startedAt).toISOString(),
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
  // 대화 화면으로 바로 열어 선택 없이도 첫 세션이 골라지게 한다(ChatView 의 기본 선택).
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'chat-live', view: 'chat', listFilter: 'all', inspectorTab: 'goal', inspectorHeight: 260 }),
  )
  writeFileSync(
    join(data, 'orca.json'),
    JSON.stringify({
      reachable: true,
      projects: [{ id: 'p-1', displayName: 'ChatLive', path: cwd, repoIds: ['r-1'] }],
      worktrees: [{ id: 'wt-1', displayName: 'chat-live', branch: 'main', path: cwd, repoId: 'p-1', parentWorktreeId: null }],
      orchestration: null,
    }),
  )
  writeFileSync(join(data, 'groups', 'chat-live', 'state.jsonl'), '')
  return { file, data, sessions }
}

async function launch(env: Record<string, string>): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ...env, NODE_ENV: 'production' } })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1240, height: 860 })
  await expect(page.locator('.app')).toBeVisible()
  return { app, page }
}

type LogMetrics = { scrollTop: number; scrollHeight: number; clientHeight: number }

function logMetrics(page: Page): Promise<LogMetrics> {
  return page.locator('.chat-main .chat-log').evaluate((el) => {
    const log = el as HTMLElement
    return { scrollTop: log.scrollTop, scrollHeight: log.scrollHeight, clientHeight: log.clientHeight }
  })
}

/**
 * ② 로딩 표시가 한 번이라도 뜨는지 화면 안에서 직접 감시한다(폴링으로는 놓칠 수 있다).
 * 결정 8: 콜백이 보는 것은 지금의 `textContent` 가 아니라 **mutation 레코드**다 — 로딩 문구가
 * 들어간 노드(addedNodes)나 그 문자 데이터(characterData)를 레코드에서 직접 확인한다.
 */
async function watchLoadingText(page: Page): Promise<void> {
  await page.evaluate((marker) => {
    const log = document.querySelector('.chat-main .chat-log')
    type Flags = { __chatLoadingSeen?: boolean; __chatLoadingObserver?: MutationObserver }
    const flags = globalThis as unknown as Flags
    flags.__chatLoadingObserver?.disconnect()
    flags.__chatLoadingSeen = false
    if (log === null) return
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'characterData') {
          if ((record.target.textContent ?? '').includes(marker)) flags.__chatLoadingSeen = true
          continue
        }
        for (const node of record.addedNodes) {
          if ((node.textContent ?? '').includes(marker)) {
            flags.__chatLoadingSeen = true
            break
          }
        }
      }
    })
    observer.observe(log, { childList: true, subtree: true, characterData: true })
    flags.__chatLoadingObserver = observer
  }, LOADING_TEXT)
}

function loadingSeen(page: Page): Promise<boolean> {
  return page.evaluate(
    () => (globalThis as unknown as { __chatLoadingSeen?: boolean }).__chatLoadingSeen === true,
  )
}

/**
 * 결정 9: 로그가 창 안에 갇혀 스크롤되는지 확인할 수 있게, 마지막 행의 화면상 위치를 창 높이와 함께 잰다.
 * 로그 박스(.chat-log)만 보면 그 박스가 창보다 커도 통과하므로 실제 창 기준으로 단언한다.
 */
function lastRowInWindow(
  page: Page,
): Promise<{ top: number; bottom: number; innerHeight: number; text: string } | null> {
  return page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('.chat-main .chat-log [data-row-id]'))
    const last = rows.at(-1)
    if (!(last instanceof HTMLElement)) return null
    const rect = last.getBoundingClientRect()
    return {
      top: rect.top,
      bottom: rect.bottom,
      innerHeight: window.innerHeight,
      text: (last.textContent ?? '').slice(0, 40),
    }
  })
}

type RowBox = { top: number; bottom: number; id: string | null }

/** 스크롤 값과 로그 박스의 화면 경계를 한 번에 읽는다(앵커 행이 로그 안에 있는지 판단할 때 쓴다). */
type RowReading = { box: RowBox; metrics: LogMetrics; logBottom: number }

/** 화면에 그려진 사용자 메시지 행 하나의 뷰포트 기준 top·bottom 과 행 식별자(data-row-id). */
function readRow(page: Page, text: string): Promise<RowReading | null> {
  return page.evaluate((needle) => {
    const log = document.querySelector('.chat-main .chat-log')
    if (!(log instanceof HTMLElement)) return null
    const rows = Array.from(document.querySelectorAll('.chat-main .chat-log .msg.user'))
    const row = rows.find((el) => (el.textContent ?? '').includes(needle))
    if (row === undefined) return null
    const rect = row.getBoundingClientRect()
    return {
      box: { top: rect.top, bottom: rect.bottom, id: row.getAttribute('data-row-id') },
      metrics: { scrollTop: log.scrollTop, scrollHeight: log.scrollHeight, clientHeight: log.clientHeight },
      logBottom: log.getBoundingClientRect().bottom,
    }
  }, text)
}

/**
 * 특정 행을 로그 가운데에 놓는다. 시작 직후의 자동 스크롤(맨 아래)이 아직 예약돼 있을 수 있어,
 * 놓은 자리가 잠시 유지되는지까지 확인한 뒤 그때의 값을 돌려준다 — 호출부는 이 값을 기준(baseline)으로 쓴다.
 */
async function centerRow(page: Page, text: string): Promise<RowReading> {
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const placed = await page.evaluate((needle) => {
      const log = document.querySelector('.chat-main .chat-log')
      if (!(log instanceof HTMLElement)) return false
      const rows = Array.from(document.querySelectorAll('.chat-main .chat-log .msg.user'))
      const row = rows.find((el) => (el.textContent ?? '').includes(needle))
      if (row === undefined) return false
      const logTop = log.getBoundingClientRect().top
      const rect = row.getBoundingClientRect()
      log.scrollTop = Math.max(0, log.scrollTop + (rect.top - logTop) - log.clientHeight / 2)
      return true
    }, text)
    if (!placed) {
      await page.waitForTimeout(400)
      continue
    }
    // 아직 예약된 '맨 아래로' 스크롤이 남아 있으면 곧바로 되돌려지므로 잠시 기다려 확인한다.
    await page.waitForTimeout(900)
    const reading = await readRow(page, text)
    // 위아래 어느 쪽에도 붙지 않았는지(가운데 놓였는지) 확인한다.
    if (reading !== null && reading.box.top > 100 && reading.box.bottom < reading.logBottom - 40) return reading
  }
  throw new Error(`앵커 행을 화면 가운데로 옮기지 못했습니다: ${text}`)
}

/**
 * 위를 읽는 동안 한 번이라도 바닥(≤ TOLERANCE_PX)에 닿는지 감시한다. 결정 1 의 회귀(새 읽기가 앵커
 * 계획을 'bottom' 으로 덮어 1800px 점프)는 한 프레임짜리 점프라 폴링으로는 놓칠 수 있다.
 */
async function watchBottomHits(page: Page): Promise<void> {
  await page.evaluate(() => {
    const log = document.querySelector('.chat-main .chat-log')
    type Flags = { __chatBottomHits?: number }
    const flags = globalThis as unknown as Flags
    flags.__chatBottomHits = 0
    if (!(log instanceof HTMLElement)) return
    log.addEventListener(
      'scroll',
      () => {
        const distance = log.scrollHeight - log.scrollTop - log.clientHeight
        if (distance <= 2) flags.__chatBottomHits = (flags.__chatBottomHits ?? 0) + 1
      },
      { passive: true },
    )
  })
}

function bottomHits(page: Page): Promise<number> {
  return page.evaluate(() => (globalThis as unknown as { __chatBottomHits?: number }).__chatBottomHits ?? 0)
}

/**
 * 결정 10: 로그를 창 맨 위 근처로 올려 앵커가 첫 두 행 중 하나가 되게 한다 — 다음 자동 갱신이 두 줄을
 * 덧붙이면 200개 창이 두 행 밀려 그 앵커 행이 잘려 나간다(앞쪽이 잘리는 경계). 첫 행 높이 + 1px 로
 * 올리면 첫 행은 위로 완전히 지나가고 둘째 행이 앵커가 된다(`pickAnchor` 규칙).
 */
async function placeTrimmingScrollTop(page: Page): Promise<{ ids: (string | null)[]; scrollTop: number }> {
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const placed = await page.evaluate(() => {
      const log = document.querySelector('.chat-main .chat-log')
      if (!(log instanceof HTMLElement)) return null
      const first = log.querySelector<HTMLElement>('[data-row-id]')
      if (first === null) return null
      const target = first.getBoundingClientRect().height + 1
      log.scrollTop = target
      return target
    })
    if (placed === null) {
      await page.waitForTimeout(400)
      continue
    }
    await page.waitForTimeout(700)
    const settled = await page.evaluate(() => {
      const log = document.querySelector('.chat-main .chat-log')
      if (!(log instanceof HTMLElement)) return null
      const rows = Array.from(log.querySelectorAll<HTMLElement>('[data-row-id]')).slice(0, 3)
      return { scrollTop: log.scrollTop, ids: rows.map((row) => row.getAttribute('data-row-id')) }
    })
    if (settled === null) continue
    if (Math.abs(settled.scrollTop - placed) <= TOLERANCE_PX) return settled
  }
  throw new Error('로그를 창 맨 위 근처로 올린 자리가 유지되지 않았습니다')
}

test('세션 파일이 자라면 다시 고르지 않아도 대화가 따라오고, 읽던 스크롤 위치를 지킨다', async () => {
  const { file, data, sessions } = seedFixture(SEED_TURNS)

  const { app, page } = await launch({
    GRAPH_PI_DATA_DIR: data,
    PI_SESSIONS_DIR: sessions,
    GP_ORCA_FIXTURE: join(data, 'orca.json'),
  })

  try {
    // 처음 선택 동작은 그대로다: 읽는 동안 로딩 표시가 뜨고, 끝나면 맨 아래로 간다.
    const log = page.locator('.chat-main .chat-log')
    await expect(log).toContainText('시드 질문 1:', { timeout: 20_000 })
    await expect(log).toContainText(`시드 응답 ${SEED_TURNS}`, { timeout: 20_000 })
    await expect.poll(async () => {
      const metrics = await logMetrics(page)
      return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight
    }, { timeout: 20_000 }).toBeLessThanOrEqual(BOTTOM_SLACK_PX)
    // ④ 가 의미 있으려면 로그가 충분히 길어야 한다(위로 올려 둘 여지가 있어야 한다).
    const seeded = await logMetrics(page)
    expect(seeded.scrollHeight - seeded.clientHeight).toBeGreaterThan(BOTTOM_SLACK_PX * 4)

    await watchLoadingText(page)

    // ── ①②③: 세션을 다시 고르지 않고 파일만 덧붙인다.
    appendFileSync(file, `${appendedLines('첫 번째 실시간 메시지', new Date().toISOString()).join('\n')}\n`)
    await expect(log).toContainText('첫 번째 실시간 메시지', { timeout: 20_000 })
    await expect(log).toContainText('첫 번째 실시간 메시지 에 대한 응답', { timeout: 20_000 })
    // ② 자동 갱신은 로딩 표시를 내지 않는다(mutation 레코드 기준 — 결정 8).
    expect(await loadingSeen(page)).toBe(false)
    // 기존 내용이 지워지지 않는다(로딩 상태로 갈아끼우지 않는다).
    await expect(log).toContainText('시드 질문 1:')
    // ③ 바닥을 보고 있었으므로 새 메시지가 보이도록 맨 아래로 간다.
    await expect.poll(async () => {
      const metrics = await logMetrics(page)
      return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight
    }, { timeout: 20_000 }).toBeLessThanOrEqual(BOTTOM_SLACK_PX)
    // ③(결정 9) 마지막 행이 로그 박스가 아니라 **창** 안에 보여야 한다.
    const lastRow = await lastRowInWindow(page)
    expect(lastRow).not.toBeNull()
    expect(lastRow!.bottom).toBeGreaterThan(0)
    expect(lastRow!.bottom).toBeLessThanOrEqual(lastRow!.innerHeight)

    // ── ④: 위로 올려 읽는 중이면 읽던 행의 화면 위치를 지킨다.
    const baseline = await centerRow(page, '시드 질문 20:')
    // 이 시점부터 '바닥에 닿는 순간' 을 센다. 읽기가 겹쳐 계획이 바닥으로 덮이면 여기서 잡힌다.
    await watchBottomHits(page)

    appendFileSync(file, `${appendedLines('두 번째 실시간 메시지', new Date().toISOString()).join('\n')}\n`)
    await expect(log).toContainText('두 번째 실시간 메시지', { timeout: 20_000 })
    expect(await loadingSeen(page)).toBe(false)

    // 결정 6: 앵커 행의 화면상 top 이 읽기 전후 같아야 한다(허용 오차 ±TOLERANCE_PX).
    // 한계: 이 덧붙이기는 로그 **아래**에만 행을 붙여 기존 행을 움직이지 않는다 — 그래서 이 top 비교는
    // 앵커 복원이 없어도 통과한다. 여기서 실제로 지키는 것은 위 행 id 동일성(`:397`)·바닥 미접촉
    // (`:399` `bottomHits`)이고, 복원은 앞행이 잘려 scrollTop 이 밀리는 200개 상한 테스트와 앵커 행이
    // 잘려 사라지는 테스트(아래 결정 10)가 지킨다. 새 단언은 더하지 않는다.
    await expect.poll(async () => {
      const now = await readRow(page, '시드 질문 20:')
      return now === null ? Number.POSITIVE_INFINITY : Math.abs(now.box.top - baseline.box.top)
    }, { timeout: 10_000 }).toBeLessThanOrEqual(TOLERANCE_PX)
    const anchored = await readRow(page, '시드 질문 20:')
    expect(anchored).not.toBeNull()
    expect(anchored!.box.id).toBe(baseline.box.id)
    // 읽기가 도는 동안 바닥으로 튀지 않았다(결정 1 의 계획 덮어쓰기 회귀).
    expect(await bottomHits(page)).toBe(0)
    // 새 내용은 반영되지만 보던 위치는 그대로다.
    const kept = anchored!.metrics
    expect(Math.abs(kept.scrollTop - baseline.metrics.scrollTop)).toBeLessThanOrEqual(TOLERANCE_PX)
    expect(kept.scrollHeight - kept.scrollTop - kept.clientHeight).toBeGreaterThan(BOTTOM_SLACK_PX)
  } finally {
    await app.close()
  }
})

/**
 * 회귀: `pi:messages` 는 매번 마지막 200개만 돌려준다(`MESSAGE_LIMIT`, src/main/ipc.ts `slice(-limit)`).
 * 메시지가 200개를 넘는 세션에서 파일이 자라면 앞쪽 행이 DOM 에서 빠지므로, 읽기 전 raw scrollTop 을
 * 그대로 되돌리면 읽던 행이 위로 밀린다. 적용 직전에 고른 앵커 행은 같은 화면 위치에 남아야 한다.
 */
test('200개 상한으로 앞쪽 행이 잘려도 읽던 행이 화면에서 흔들리지 않는다', async () => {
  /** 240 메시지 = MESSAGE_LIMIT(200) 초과. 앞쪽 40개가 잘린 목록으로 그려진다. */
  const LONG_SEED_TURNS = 120
  const ANCHOR_TEXT = '시드 질문 60:'
  const { file, data, sessions } = seedFixture(LONG_SEED_TURNS)
  const { app, page } = await launch({
    GRAPH_PI_DATA_DIR: data,
    PI_SESSIONS_DIR: sessions,
    GP_ORCA_FIXTURE: join(data, 'orca.json'),
  })

  try {
    const log = page.locator('.chat-main .chat-log')
    await expect(log).toContainText(`시드 응답 ${LONG_SEED_TURNS}`, { timeout: 20_000 })
    // 상한이 실제로 걸려 있어야 이 회귀가 의미 있다(240 → 200줄 = 사용자 100 + 응답 100).
    const rendered = await page.evaluate(() => document.querySelectorAll('.chat-main .chat-log .msg').length)
    expect(rendered).toBe(200)

    // 중간지점 행을 화면 가운데로 올린다(위·아래 어느 쪽에도 붙지 않게).
    await centerRow(page, ANCHOR_TEXT)

    // 결정 7: 안정화 폴링은 **매 샘플을 새 기준으로** 삼는다(re-baseline). 한 번 캡처한 값을 10초 내내
    // 유지하라고 요구하면 늦게 한 번 온 3px 보정에도 영원히 실패한다(거짓 실패).
    await expect.poll(async () => {
      const first = await readRow(page, ANCHOR_TEXT)
      await page.waitForTimeout(500)
      const second = await readRow(page, ANCHOR_TEXT)
      if (first === null || second === null) return Number.POSITIVE_INFINITY
      return Math.max(
        Math.abs(first.metrics.scrollTop - second.metrics.scrollTop),
        Math.abs(first.box.top - second.box.top),
      )
    }, { timeout: 10_000 }).toBeLessThanOrEqual(TOLERANCE_PX)
    // 안정화가 끝난 지금 값을 기준으로 삼는다(결정 7 의 re-baseline).
    const before = await readRow(page, ANCHOR_TEXT)
    expect(before).not.toBeNull()

    // ── 파일을 덧붙여 자동 갱신을 일으킨다(세션 재선택 없음).
    appendFileSync(file, `${appendedLines('세 번째 실시간 메시지', new Date().toISOString()).join('\n')}\n`)
    await expect(log).toContainText('세 번째 실시간 메시지', { timeout: 20_000 })

    // ── 같은 행이 같은 화면 위치에 있어야 한다. 앵커 없이 raw scrollTop 을 되돌리면 40줄 높이만큼 밀린다.
    const after = await readRow(page, ANCHOR_TEXT)
    expect(after).not.toBeNull()
    expect(Math.abs(after!.box.top - before!.box.top)).toBeLessThanOrEqual(TOLERANCE_PX)
    // 행 식별자도 안정적이어야 한다(index key 면 다시 그릴 때 바뀐다).
    expect(after!.box.id).not.toBeNull()
    expect(after!.box.id).toBe(before!.box.id)
  } finally {
    await app.close()
  }
})

/**
 * 결정 10: 앵커 행이 200개 상한에서 잘려 나간 경우의 폴백(`live.ts` `resolveAnchor`)을 덮는다.
 * 앵커를 창의 첫 행 근처에 두고 두 줄을 덧붙이면 그 행이 잘려 사라진다 — 남은 첫 행을 컨테이너
 * 위쪽에 붙이고, 맨 아래(≈1800px)로 튀지 않아야 한다.
 */
test('앵커 행이 200개 상한에서 잘려 사라지면 남은 첫 행을 위에 붙이고 바닥으로 튀지 않는다', async () => {
  const LONG_SEED_TURNS = 120
  const { file, data, sessions } = seedFixture(LONG_SEED_TURNS)
  const { app, page } = await launch({
    GRAPH_PI_DATA_DIR: data,
    PI_SESSIONS_DIR: sessions,
    GP_ORCA_FIXTURE: join(data, 'orca.json'),
  })

  try {
    const log = page.locator('.chat-main .chat-log')
    await expect(log).toContainText(`시드 응답 ${LONG_SEED_TURNS}`, { timeout: 20_000 })
    const rendered = await page.evaluate(() => document.querySelectorAll('.chat-main .chat-log .msg').length)
    expect(rendered).toBe(200)
    // 창의 첫 행은 21번째 턴이다(240줄 중 앞쪽 40줄 = 턴 20개가 잘렸다).
    await expect(log).toContainText('시드 질문 21:')

    // 앵커가 첫 두 행 중 하나가 되게 올린다 — 다음 갱신이 두 줄을 덧붙이면 그 행이 잘린다.
    const beforeTop = await placeTrimmingScrollTop(page)
    expect(beforeTop.ids).toHaveLength(3)
    expect(beforeTop.ids[0]).not.toBeNull()

    appendFileSync(file, `${appendedLines('네 번째 실시간 메시지', new Date().toISOString()).join('\n')}\n`)
    await expect(log).toContainText('네 번째 실시간 메시지', { timeout: 20_000 })

    const afterTop = await page.evaluate(() => {
      const scroller = document.querySelector('.chat-main .chat-log')
      if (!(scroller instanceof HTMLElement)) return null
      const first = scroller.querySelector<HTMLElement>('[data-row-id]')
      if (first === null) return null
      return {
        id: first.getAttribute('data-row-id'),
        offset: first.getBoundingClientRect().top - scroller.getBoundingClientRect().top,
        scrollTop: scroller.scrollTop,
        distance: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight,
      }
    })
    expect(afterTop).not.toBeNull()
    // 창이 두 행 밀렸다: 새 첫 행은 잘린 앵커가 아니라 그 다음 행이다(= beforeTop.ids[2]).
    expect(afterTop!.id).toBe(beforeTop.ids[2])
    // 잘린 앵커 폴백: 남은 첫 행을 컨테이너 위쪽(offset 0)에 붙인다. `.chat-log` 는 padding-top 이
    // 있어 scrollTop 이 0 이 아니라 그 padding 근처에서 첫 행이 위쪽에 붙는다 — 그래서 scrollTop
    // 자체가 아니라 행의 오프셋으로 단언한다(src/renderer/src/styles/mock.css:374).
    expect(Math.abs(afterTop!.offset)).toBeLessThanOrEqual(TOLERANCE_PX)
    // 바닥으로 튀지 않았다: 바닥이면 scrollTop 이 scrollHeight-clientHeight(수천 px)다.
    expect(afterTop!.scrollTop).toBeLessThan(200)
    // 바닥으로 튀지 않았다(폴백이 없으면 남은 scrollTop 이 그대로 남아 첫 행이 위로 잘린다).
    expect(afterTop!.distance).toBeGreaterThan(BOTTOM_SLACK_PX)
    // 잘린 행은 화면에서 사라지고, 창은 여전히 200줄이다(상한이 실제로 걸려 있다).
    const trimmedGone = await page.evaluate((id) => {
      const row = id === null ? null : document.querySelector(`.chat-main .chat-log [data-row-id="${CSS.escape(id)}"]`)
      return { gone: row === null, rendered: document.querySelectorAll('.chat-main .chat-log .msg').length }
    }, beforeTop.ids[0])
    expect(trimmedGone.gone).toBe(true)
    expect(trimmedGone.rendered).toBe(200)
  } finally {
    await app.close()
  }
})

/**
 * 결정 1 의 e2e(최선): 파일이 연달아 자라면 읽기가 잇따라 걸린다. 앞 읽기가 끝나기 전에 다음 읽기가
 * 시작되면(겹친 읽기) 계획이 결과 배열에 묶여 있지 않을 때 앵커 계획이 'bottom' 으로 덮여 바닥으로 튄다.
 * 겹침을 결정적으로 강제할 수는 없다 — preload 의 `window.api` 가 frozen 이라 `invoke` 를 늦출 수 없고,
 * 읽기는 수 ms, 푸시는 3초 간격이다(그래서 순서 로직은 `live.test.ts` 의 consumeScrollPlan 겹친 읽기
 * 테스트가 고정한다). 여기서는 덧붙이기를 연달아 걸어 그 조건을 최대한 만들고, 매 갱신마다 앵커가
 * 그대로인지·바닥에 닿지 않았는지 확인한다.
 */
test('파일이 연달아 자라도 읽던 행이 화면에서 흔들리지 않고 바닥으로 튀지 않는다', async () => {
  const { file, data, sessions } = seedFixture(SEED_TURNS)
  const { app, page } = await launch({
    GRAPH_PI_DATA_DIR: data,
    PI_SESSIONS_DIR: sessions,
    GP_ORCA_FIXTURE: join(data, 'orca.json'),
  })

  try {
    const log = page.locator('.chat-main .chat-log')
    await expect(log).toContainText(`시드 응답 ${SEED_TURNS}`, { timeout: 20_000 })
    const baseline = await centerRow(page, '시드 질문 20:')
    await watchBottomHits(page)
    await watchLoadingText(page)

    for (let index = 0; index < 4; index += 1) {
      const label = `연속 실시간 메시지 ${index + 1}`
      appendFileSync(file, `${appendedLines(label, new Date().toISOString()).join('\n')}\n`)
      await expect(log).toContainText(`${label} 에 대한 응답`, { timeout: 20_000 })
      const now = await readRow(page, '시드 질문 20:')
      expect(now).not.toBeNull()
      expect(Math.abs(now!.box.top - baseline.box.top)).toBeLessThanOrEqual(TOLERANCE_PX)
      expect(now!.box.id).toBe(baseline.box.id)
      // 위를 읽는 중에 바닥에 닿으면 계획이 'bottom' 으로 덮인 것이다.
      expect(await bottomHits(page)).toBe(0)
      expect(now!.metrics.scrollHeight - now!.metrics.scrollTop - now!.metrics.clientHeight).toBeGreaterThan(
        BOTTOM_SLACK_PX,
      )
    }
    // 읽기가 겹치는 동안에도 로딩 표시로 갈아끼우지 않는다(결정 8 방식의 감시).
    expect(await loadingSeen(page)).toBe(false)
  } finally {
    await app.close()
  }
})

/**
 * 최종 리뷰 MINOR 4: 세션 목록이 읽혔는데 그룹에 세션이 하나도 남지 않았으면(파일이 정말 지워짐)
 * 헤더와 로그가 같은 상태를 보여야 한다. 예전 유지 규칙은 '일시 공백' 과 '확정적 없음' 을 구분하지
 * 못해, 헤더만 `세션 없음` 이 되고 로그에는 이전 대화가 그대로 남았다.
 */
test('그룹에서 세션이 정말 사라지면 헤더와 로그가 함께 빈 상태가 된다', async () => {
  const { file, data, sessions } = seedFixture(6)
  const { app, page } = await launch({
    GRAPH_PI_DATA_DIR: data,
    PI_SESSIONS_DIR: sessions,
    GP_ORCA_FIXTURE: join(data, 'orca.json'),
  })

  try {
    const log = page.locator('.chat-main .chat-log')
    await expect(log).toContainText('시드 질문 1:', { timeout: 20_000 })

    // 앱 밖(파일 시스템)에서 세션 파일을 지운다. 다음 3초 스캔이 이 그룹의 빈 목록을 푸시한다.
    unlinkSync(file)

    // 로그가 이전 대화를 남기지 않고 헤더와 함께 빈 상태가 되어야 한다.
    await expect(page.locator('.chat-main .chat-head .who')).toHaveText('세션 없음', { timeout: 20_000 })
    await expect(log).toContainText('세션이 없습니다', { timeout: 20_000 })
    await expect(log).not.toContainText('시드 질문 1:')
  } finally {
    await app.close()
  }
})
