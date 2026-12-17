/**
 * 내장 터미널 도크의 사용자 동작(수용기준 ④⑤⑥⑦).
 * 세션 시작·재개만으로는 탭이 열리지 않고 `터미널로 보기`로만 열린다. 탭 닫기는 프로세스를 유지하며,
 * 분할·탭 이동·비율이 레이아웃 파일에 남아 앱을 다시 띄워도 같은 배치가 나타난다.
 */
import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import {
  launchProjectApp,
  makeProjectFixture,
  type ProjectFixture,
  type SeedGroup,
  type SeedOptions,
} from './project-fixture.ts'

const SLUG = '-C-Projects-terminal-dock-fixture'

function writeSession(fx: ProjectFixture, id: string, cwd: string, minutesAgo = 5): void {
  const stamp = new Date(Date.now() - minutesAgo * 60_000).toISOString()
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: `${id} 시작` } }),
  ]
  mkdirSync(join(fx.sessions, SLUG), { recursive: true })
  const file = join(fx.sessions, SLUG, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`)
  writeFileSync(file, `${lines.join('\n')}\n`)
  const when = new Date(Date.now() - minutesAgo * 60_000)
  utimesSync(file, when, when)
}

function seed(view: 'chat' | 'board', withWorktrees: boolean): SeedOptions {
  const roles: SeedGroup['sessionRoles'] = withWorktrees
    ? { 's-alpha': 'implementer', 's-beta': 'implementer', 's-gamma': 'implementer' }
    : {}
  return {
    projects: (fx) => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] }],
    groups: () => [
      {
        id: 'g1',
        name: 'login',
        projectId: 'p1',
        hubSessionId: 'hub-1',
        worktreeIds: withWorktrees ? ['alpha', 'beta', 'gamma'] : [],
        sessionRoles: roles,
      },
    ],
    lastProjectId: 'p1',
    lastGroupId: 'g1',
    view,
  }
}

type AttachResult = { ok: boolean; terminalId?: string; state?: 'running' | 'exited'; snapshot?: string; error?: string; reason?: string }

async function api<T>(page: Page, channel: string, request?: unknown): Promise<T> {
  return await page.evaluate(
    async ({ channel, request }) => {
      const client = (window as unknown as { api: { invoke: (channel: string, request?: unknown) => Promise<unknown> } }).api
      return (await client.invoke(channel, request)) as T
    },
    { channel, request },
  )
}

async function attach(page: Page, sessionId: string): Promise<AttachResult> {
  return await api<AttachResult>(page, 'terminal:attach', { sessionId, cols: 80, rows: 24 })
}

async function resume(page: Page, sessionId: string): Promise<{ ok: boolean; error: string | null; resumed?: boolean }> {
  return await api(page, 'pi:send', { sessionId, text: '', mode: 'resume' })
}

async function openTerminal(page: Page, sessionId: string, title: string): Promise<void> {
  const item = page.locator(`#view-chat .chat-item[title="${title}"]`)
  await item.click()
  const button = page.locator('#view-chat .chat-head [data-act="open-terminal"] button')
  await expect(button).toBeEnabled({ timeout: 20_000 })
  await button.click()
  await expect(page.locator(`.dock .dk-tab[data-tab="${sessionId}"]`)).toBeVisible({ timeout: 15_000 })
}

/** 도크의 배치를 DOM에서 읽는다: split 방향·자식 순서와 leaf별 탭 id. */
async function layoutShape(page: Page): Promise<unknown> {
  return await page.evaluate(() => {
    const walk = (node: Element): unknown => {
      if (node.classList.contains('dk-split')) {
        const panes = [...node.children].filter((child) => child.classList.contains('dk-pane'))
        const dir = node.classList.contains('dk-split') && node.querySelector(':scope > .dk-grip')?.getAttribute('aria-orientation') === 'horizontal' ? 'col' : 'row'
        return { kind: 'split', dir, children: panes.map((pane) => walk(pane.firstElementChild!)) }
      }
      const tabs = [...node.querySelectorAll('.dk-tab')].map((tab) => tab.getAttribute('data-tab'))
      return { kind: 'leaf', tabs }
    }
    const dock = document.querySelector('.dock')
    if (dock === null) return null
    const root = dock.firstElementChild
    return root === null ? null : walk(root)
  })
}

test('세션 시작만으로는 탭이 열리지 않고, 닫아도 프로세스가 살아 다시 열린다(④⑥)', async () => {
  const fx = makeProjectFixture(seed('board', false))
  writeSession(fx, 'hub-1', join(fx.workspaces, 'nimbus', 'group_g1'), 30)
  let app: ElectronApplication | undefined
  try {
    const launched = await launchProjectApp(fx)
    app = launched.app
    const page = launched.page

    await expect(page.locator('.dock')).toHaveCount(0)
    await page.getByRole('button', { name: '새 세션' }).click()
    const dialog = page.locator('#dialog')
    await expect(dialog).toBeVisible()
    await dialog.locator('#dlg-s-title').fill('도크 확인')
    await dialog.locator('#dlg-s-prompt').fill('시작만 한다')
    await dialog.getByRole('button', { name: '시작', exact: true }).click()
    await expect(page.locator('#dialog')).toHaveCount(0, { timeout: 20_000 })

    // 시작만으로는 도크가 열리지 않는다.
    await expect(page.locator('.dock')).toHaveCount(0)

    await page.locator('#view-tab-board').click()
    await expect.poll(() => page.locator('#view-chat .chat-item').count()).toBeGreaterThanOrEqual(3)
    const row = page.locator('#view-chat .chat-item').last()
    await row.click()
    await expect(page.locator('#view-chat .chat-item.is-active.running')).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('#view-chat .chat-head [data-act="open-terminal"] button')).toBeEnabled()
    await expect(page.locator('.dock')).toHaveCount(0)

    // 이 버튼을 눌러야만 탭이 열린다.
    await page.locator('#view-chat .chat-head [data-act="open-terminal"] button').click()
    await expect(page.locator('.dock')).toBeVisible()
    const tab = page.locator('.dock .dk-tab').first()
    await expect(tab).toBeVisible()
    const sessionId = (await tab.getAttribute('data-tab')) ?? ''
    expect(sessionId).not.toBe('')
    await expect(page.locator(`.term[data-term="${sessionId}"]`)).toHaveAttribute('data-term-state', 'connected', { timeout: 20_000 })
    const first = await attach(page, sessionId)
    expect(first.ok).toBe(true)
    expect(first.state).toBe('running')
    expect(first.terminalId).toBeTruthy()

    // 터미널 입력이 살아 있음을 본다.
    await api(page, 'terminal:input', { terminalId: first.terminalId, data: 'ping-dock\r' })
    await expect
      .poll(async () => (await attach(page, sessionId)).snapshot ?? '')
      .toContain('FAKE_PI_RECV:ping-dock')

    // 탭만 닫는다 — 프로세스·터미널은 그대로다.
    await tab.locator('.dk-x').click()
    await expect(page.locator('.dock')).toHaveCount(0)
    const afterClose = await attach(page, sessionId)
    expect(afterClose.ok).toBe(true)
    expect(afterClose.state).toBe('running')
    expect(afterClose.terminalId).toBe(first.terminalId)

    // 같은 세션을 다시 열면 같은 터미널 출력이 이어진다.
    await page.locator('#view-chat .chat-head [data-act="open-terminal"] button').click()
    await expect(page.locator(`.dock .dk-tab[data-tab="${sessionId}"]`)).toBeVisible()
    await expect(page.locator(`.term[data-term="${sessionId}"]`)).toHaveAttribute('data-term-state', 'connected', { timeout: 20_000 })
    await expect.poll(async () => (await attach(page, sessionId)).terminalId).toBe(first.terminalId)
    await expect.poll(async () => (await attach(page, sessionId)).snapshot ?? '').toContain('FAKE_PI_RECV:ping-dock')
  } finally {
    await app?.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('탭·본문 우클릭 분할과 탭 드래그 이동, 재시작 뒤 배치가 같다(⑤⑦)', async () => {
  const fx = makeProjectFixture(seed('chat', true))
  const hub = join(fx.workspaces, 'nimbus', 'group_g1')
  writeSession(fx, 'hub-1', hub, 30)
  writeSession(fx, 's-alpha', join(fx.base, 'wt', 'alpha'), 20)
  writeSession(fx, 's-beta', join(fx.base, 'wt', 'beta'), 15)
  writeSession(fx, 's-gamma', join(fx.base, 'wt', 'gamma'), 10)
  let app: ElectronApplication | undefined
  try {
    const launched = await launchProjectApp(fx, { startView: 'chat' })
    app = launched.app
    let page = launched.page

    // 세션 재개만으로는 탭이 열리지 않는다.
    for (const id of ['s-alpha', 's-beta', 's-gamma']) {
      await expect.poll(async () => (await resume(page, id)).ok, { timeout: 20_000 }).toBe(true)
    }
    await expect(page.locator('.dock')).toHaveCount(0)

    await openTerminal(page, 's-alpha', 'alpha')
    await openTerminal(page, 's-beta', 'beta')
    await openTerminal(page, 's-gamma', 'gamma')
    await expect(page.locator('.dock .dk-tab')).toHaveCount(3)
    await expect(page.locator('.dk-split')).toHaveCount(0)
    await expect(page.locator('.term[data-term-state="connected"]')).toHaveCount(1, { timeout: 20_000 })

    // 탭 우클릭 → 오른쪽으로 분할(row).
    await page.locator('.dk-tab[data-tab="s-alpha"]').click({ button: 'right' })
    const menu = page.locator('.dk-menu[aria-label="터미널 탭 메뉴"]')
    await expect(menu).toBeVisible()
    await menu.getByRole('menuitem', { name: '오른쪽으로 분할' }).click()
    await expect(page.locator('.dk-split')).toHaveCount(1)
    await expect(page.locator('.dk-grip[aria-orientation="vertical"]')).toHaveCount(1)
    await expect(page.locator('.dk-leaf')).toHaveCount(2)

    // 본문 우클릭 → 아래로 분할(col) → 중첩 분할.
    const restLeaf = page.locator('.dk-tab[data-tab="s-gamma"]').locator('xpath=ancestor::div[contains(@class,"dk-leaf")]')
    const restLeafId = await restLeaf.getAttribute('data-leaf')
    await restLeaf.locator(`.dk-leaf-body[data-leaf-body="${restLeafId}"]`).click({ button: 'right' })
    await expect(menu).toBeVisible()
    await menu.getByRole('menuitem', { name: '아래로 분할' }).click()
    await expect(page.locator('.dk-split')).toHaveCount(2)
    await expect(page.locator('.dk-grip[aria-orientation="horizontal"]')).toHaveCount(1)
    await expect(page.locator('.dk-grip[aria-orientation="vertical"]')).toHaveCount(1)
    await expect(page.locator('.dk-leaf')).toHaveCount(3)

    // 탭 드래그로 다른 leaf 로 옮긴다: beta 를 alpha leaf 본문 가운데에 떨어뜨린다.
    const alphaLeaf = page.locator('.dk-tab[data-tab="s-alpha"]').locator('xpath=ancestor::div[contains(@class,"dk-leaf")]')
    const alphaLeafId = await alphaLeaf.getAttribute('data-leaf')
    const alphaBody = page.locator(`.dk-leaf-body[data-leaf-body="${alphaLeafId}"]`)
    await page.locator('.dk-tab[data-tab="s-beta"]').dragTo(alphaBody)
    await expect
      .poll(async () =>
        await page.evaluate(() => {
          const alpha = document.querySelector('.dk-tab[data-tab="s-alpha"]')?.closest('.dk-leaf')
          const beta = document.querySelector('.dk-tab[data-tab="s-beta"]')?.closest('.dk-leaf')
          return alpha !== null && alpha === beta
        }),
      )
      .toBe(true)
    await expect(page.locator('.dk-leaf')).toHaveCount(2)

    // 이동 뒤 한 번 더 분할해 중첩 배치로 만든 다음 재시작한다.
    await page.locator('.dk-tab[data-tab="s-beta"]').click({ button: 'right' })
    await expect(menu).toBeVisible()
    await menu.getByRole('menuitem', { name: '아래로 분할' }).click()
    await expect(page.locator('.dk-split')).toHaveCount(2)
    const beforeShape = await layoutShape(page)
    expect(beforeShape).not.toBeNull()
    await expect
      .poll(async () => (await api<{ root: unknown }>(page, 'layout:get')).root)
      .not.toBeNull()
    const beforeStored = (await api<{ root: unknown }>(page, 'layout:get')).root
    expect(existsSync(join(fx.data, 'terminal-layout.json'))).toBe(true)

    await app.close()
    app = undefined

    const again = await launchProjectApp(fx, { startView: 'chat' })
    app = again.app
    page = again.page
    await expect(page.locator('.dock')).toBeVisible({ timeout: 15_000 })
    await expect.poll(async () => await layoutShape(page)).toEqual(beforeShape)
    await expect.poll(async () => (await api<{ root: unknown }>(page, 'layout:get')).root).toEqual(beforeStored)
    await expect(page.locator('.dk-tab')).toHaveCount(3)
    await expect(page.locator('.dk-split')).toHaveCount(2)
    // 앱을 다시 켜면 실행 중이던 세션을 자동으로 이어하므로(ADR-0024) 탭의 터미널도 연결된다.
    await expect(page.locator('.term[data-term-state="connected"]').first()).toBeVisible({ timeout: 20_000 })
  } finally {
    await app?.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})
