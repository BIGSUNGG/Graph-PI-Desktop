/**
 * 수용기준 27: `@` 참조 후보가 뜨고, 고르면 토큰이 바뀌며, 해석하지 못한 참조는 전송이 막힌다.
 * 코드 존재가 아니라 화면 동작으로 확인한다.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'

const SLUG = '-C-Projects-refs-fixture'

function writeSession(dir: string, stamp: string, id: string, cwd: string, title: string): void {
  mkdirSync(join(dir, SLUG), { recursive: true })
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp, title }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: title } }),
  ]
  writeFileSync(join(dir, SLUG, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

test('참조 후보를 고르면 토큰이 바뀌고 해석 못한 참조는 전송이 막힌다', async () => {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-refs-'))
  const sessions = join(base, 'sessions')
  const data = join(base, 'data')
  const inside = join(base, 'repo')
  mkdirSync(inside, { recursive: true })
  mkdirSync(data, { recursive: true })

  writeSession(sessions, new Date(Date.now() - 120_000).toISOString(), 'refs-hub', inside, 'Refs 관리')

  writeFileSync(
    join(data, 'groups.json'),
    JSON.stringify({
      version: 1,
      groups: [
        {
          id: 'refs',
          name: 'Refs',
          note: '',
          hubSessionId: 'refs-hub',
          parentRepo: inside,
          createdAt: new Date().toISOString(),
          worktreeIds: ['wt-1'],
          worktreePaths: { 'wt-1': inside },
          worktreeTerminals: {},
          hubTerminalId: null,
          hubCwd: inside,
        },
      ],
    }),
  )
  writeFileSync(
    join(data, 'orca.json'),
    JSON.stringify({
      reachable: true,
      projects: [{ id: 'p-1', displayName: 'Refs', path: inside }],
      worktrees: [
        { id: 'wt-1', displayName: 'backend', branch: 'main', path: inside, repoId: 'p-1', parentWorktreeId: null },
      ],
      orchestration: null,
    }),
  )

  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: data,
      PI_SESSIONS_DIR: sessions,
      GP_ORCA_FIXTURE: join(data, 'orca.json'),
      NODE_ENV: 'production',
    },
  })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1240, height: 860 })

  await expect(page.locator('#view-board')).toBeVisible()
  await page.getByRole('tab', { name: '대화' }).click()
  const box = page.locator('#view-chat textarea')
  await expect(box).toBeEnabled({ timeout: 20_000 })
  await box.click()
  await box.pressSequentially('@back')

  const menu = page.locator('#ref-menu')
  await expect(menu).toBeVisible()
  const item = menu.locator('.ref-item').filter({ hasText: 'backend' }).first()
  await expect(item).toBeVisible()
  await item.click()
  await expect(box).toHaveValue(/@backend /)

  // 해석할 수 없는 참조는 실패 배지로 남고 전송이 막힌다.
  await box.fill('@없는참조 확인해줘')
  await expect(page.locator('.composer .pill.failed')).toBeVisible({ timeout: 20_000 })
  await page.locator('.composer .btn.primary').click()
  await expect(page.locator('.composer .status.err')).toContainText('해석하지 못한 참조가 있습니다')
  await expect(box).toHaveValue('@없는참조 확인해줘')

  await app.close()
})

/**
 * AI-05: `@` 참조 메뉴를 키보드로 고른다(WAI-ARIA APG Combobox). 포커스는 입력창에 두고
 * `aria-activedescendant` 로 활성 후보를 가리킨다. 메뉴가 열려 후보가 있으면 Enter 는 전송이 아니다.
 */
test('참조 메뉴를 키보드로 고를 수 있고 Enter 는 전송하지 않는다', async () => {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-refkeys-'))
  const sessions = join(base, 'sessions')
  const data = join(base, 'data')
  const hub = join(base, 'repo')
  mkdirSync(hub, { recursive: true })
  mkdirSync(data, { recursive: true })
  // `@back` 에 세 후보가 걸리도록 이름을 맞춘다(정확히 `back` 인 워크트리가 있어 '만들기' 항목은 없다).
  const worktreeNames = ['back', 'backend', 'backend-api'] as const
  for (const name of worktreeNames) mkdirSync(join(base, name), { recursive: true })

  writeSession(sessions, new Date(Date.now() - 120_000).toISOString(), 'keys-hub', hub, '키보드 관리')

  const worktreePaths: Record<string, string> = {}
  worktreeNames.forEach((name, index) => {
    worktreePaths[`wt-${index + 1}`] = join(base, name)
  })
  writeFileSync(
    join(data, 'groups.json'),
    JSON.stringify({
      version: 1,
      groups: [
        {
          id: 'keys',
          name: 'Keys',
          note: '',
          hubSessionId: 'keys-hub',
          parentRepo: hub,
          createdAt: new Date().toISOString(),
          worktreeIds: worktreeNames.map((_, index) => `wt-${index + 1}`),
          worktreePaths,
          worktreeTerminals: {},
          hubTerminalId: null,
          hubCwd: hub,
        },
      ],
    }),
  )
  writeFileSync(
    join(data, 'orca.json'),
    JSON.stringify({
      reachable: true,
      projects: [{ id: 'p-1', displayName: 'Keys', path: hub }],
      worktrees: worktreeNames.map((name, index) => ({
        id: `wt-${index + 1}`,
        displayName: name,
        branch: ['main', 'feature/api', 'feature/web'][index],
        path: join(base, name),
        repoId: 'p-1',
        parentWorktreeId: null,
      })),
      orchestration: null,
    }),
  )

  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: data,
      PI_SESSIONS_DIR: sessions,
      GP_ORCA_FIXTURE: join(data, 'orca.json'),
      NODE_ENV: 'production',
    },
  })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1240, height: 860 })

  try {
    await expect(page.locator('#view-board')).toBeVisible()
    await page.getByRole('tab', { name: '대화' }).click()
    const box = page.locator('#view-chat textarea')
    await expect(box).toBeEnabled({ timeout: 20_000 })
    await box.click()
    await box.pressSequentially('@back')

    const menu = page.locator('#ref-menu')
    await expect(menu).toBeVisible()
    await expect(menu).toHaveAttribute('role', 'listbox')

    // 입력창은 combobox 이고 포커스는 그대로 입력창에 있다.
    await expect(box).toHaveAttribute('role', 'combobox')
    await expect(box).toHaveAttribute('aria-autocomplete', 'list')
    await expect(box).toHaveAttribute('aria-controls', 'ref-menu')
    await expect(box).toHaveAttribute('aria-expanded', 'true')
    await expect(box).toBeFocused()

    const options = menu.locator('[role="option"]:not([aria-disabled="true"])')
    await expect(options).toHaveCount(3)
    const ids: string[] = []
    for (let index = 0; index < 3; index += 1) ids.push((await options.nth(index).getAttribute('id')) ?? '')

    // 메뉴가 열리면 첫 후보가 활성이다.
    await expect(box).toHaveAttribute('aria-activedescendant', ids[0] ?? '')
    await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'false')

    // ↓ 는 두 번째·세 번째로 가고 끝에서 처음으로 순환한다.
    await box.press('ArrowDown')
    await expect(box).toHaveAttribute('aria-activedescendant', ids[1] ?? '')
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(options.nth(0)).toHaveAttribute('aria-selected', 'false')
    await box.press('ArrowDown')
    await expect(box).toHaveAttribute('aria-activedescendant', ids[2] ?? '')
    await box.press('ArrowDown')
    await expect(box).toHaveAttribute('aria-activedescendant', ids[0] ?? '')
    // ↑ 는 처음에서 끝으로 순환한다.
    await box.press('ArrowUp')
    await expect(box).toHaveAttribute('aria-activedescendant', ids[2] ?? '')
    // 끝에서 ↓ 는 다시 첫 후보로 순환한다.
    await box.press('ArrowDown')
    await expect(box).toHaveAttribute('aria-activedescendant', ids[0] ?? '')

    // 입력(head)만 바뀌고 후보 목록 서명이 같으면 활성 인덱스를 유지한다 — 입력마다 첫 후보로
    // 돌아가지 않는다. 대소문자만 다른 `@BACK` 은 후보 3개·'만들기' 없음이 같아 서명이 같다.
    await box.press('ArrowDown')
    await expect(box).toHaveAttribute('aria-activedescendant', ids[1] ?? '')
    await box.fill('@BACK')
    await expect(box).toHaveAttribute('aria-activedescendant', ids[1] ?? '')

    // Enter 는 활성 후보를 입력에 넣고 메시지를 보내지 않는다(전송 아님).
    await box.press('Enter')
    await expect(box).toHaveValue('@backend ')
    await expect(menu).toBeHidden()
    await expect(box).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('.composer .status')).toHaveText('')
    await expect(box).toBeFocused()
    // 메뉴가 닫히면 활성 후보 지시도 없어진다.
    expect(await box.getAttribute('aria-activedescendant')).toBeNull()

    // Tab 도 활성 후보를 고른다(포커스 이동·전송 아님). 앞에서 Enter 로 고른 `backend` 와
    // 구분되도록 두 번째 후보(`backend-api`)를 고른다. 새 목록이 도착하면 첫 후보가 활성이다.
    await box.fill('@backend')
    await expect(menu).toBeVisible()
    await expect(box).toHaveAttribute('aria-expanded', 'true')
    const nextOptions = menu.locator('[role="option"]')
    await expect(nextOptions).toHaveCount(2)
    const nextIds: string[] = []
    for (let index = 0; index < 2; index += 1) {
      nextIds.push((await nextOptions.nth(index).getAttribute('id')) ?? '')
    }
    await expect(box).toHaveAttribute('aria-activedescendant', nextIds[0] ?? '')
    await box.press('ArrowDown')
    await expect(box).toHaveAttribute('aria-activedescendant', nextIds[1] ?? '')
    await box.press('Tab')
    await expect(box).toHaveValue('@backend-api ')
    await expect(menu).toBeHidden()
    await expect(box).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('.composer .status')).toHaveText('')
    await expect(box).toBeFocused()

    // Esc 는 메뉴만 닫고 입력은 그대로 둔다.
    await box.fill('@ba')
    await expect(menu).toBeVisible()
    await box.press('Escape')
    await expect(menu).toBeHidden()
    await expect(box).toHaveValue('@ba')
    await expect(box).toHaveAttribute('aria-expanded', 'false')

    // 메뉴가 열려 있어도 Shift+Enter 는 줄바꿈이다(선택·전송하지 않는다).
    // (앞에서 Escape 로 닫은 head `ba` 와 다른 head 를 써야 메뉴가 다시 열린다.)
    await box.fill('@bec')
    await expect(menu).toBeVisible()
    await box.press('Shift+Enter')
    await expect(box).toHaveValue('@bec\n')
    await expect(page.locator('.composer .status')).toHaveText('')

    // 후보가 0개(안내 행만)면 Enter 를 가로채지 않는다 — 기존 전송 경로로 간다.
    await box.fill('@zzz/qqq')
    await expect(menu).toBeVisible()
    await expect(menu.locator('[role="option"]:not([aria-disabled="true"])')).toHaveCount(0)
    await expect(menu.locator('.ref-item')).toHaveCount(1)
    expect(await box.getAttribute('aria-activedescendant')).toBeNull()
    await box.press('Enter')
    await expect(page.locator('.composer .status.err')).toContainText('해석하지 못한 참조가 있습니다')
    await expect(box).toHaveValue('@zzz/qqq')

    // 만들기 행만 있는 목록: 기본 활성 후보가 없다 → Enter 는 전송 경로, Tab 은 아무것도 실행하지 않는다.
    await box.fill('@newwt')
    await expect(menu).toBeVisible()
    const createRow = menu.locator('.ref-item')
    await expect(createRow).toHaveCount(1)
    await expect(createRow).toContainText('워크트리 생성')
    await expect(createRow).toHaveAttribute('aria-selected', 'false')
    expect(await box.getAttribute('aria-activedescendant')).toBeNull()
    await box.press('Enter')
    await expect(page.locator('.composer .status.err')).toContainText('해석하지 못한 참조가 있습니다')
    await expect(box).toHaveValue('@newwt')
    // Tab 은 포커스 이동 키다 — 만들기(브랜치·워크트리 생성)를 실행하지 않는다.
    await box.press('Tab')
    await expect(page.locator('.composer .status')).toContainText('해석하지 못한 참조가 있습니다')
    await expect(box).toHaveValue('@newwt')
    await expect(menu).toBeHidden()
    // ↑/↓ 로 직접 옮겼을 때만 만들기 행이 활성 후보가 된다.
    await box.click()
    await expect(menu).toBeVisible()
    await box.press('ArrowDown')
    await expect(createRow).toHaveAttribute('aria-selected', 'true')
    expect(await box.getAttribute('aria-activedescendant')).toBe((await createRow.getAttribute('id')) ?? '')
    await box.press('Escape')

    // 메뉴가 닫힌 뒤 Enter 는 기존 전송 경로다(터미널이 없는 픽스처라 전송 단계에서 실패한다).
    await box.press('Escape')
    await expect(menu).toBeHidden()
    await box.fill('그냥 확인')
    await box.press('Enter')
    await expect(page.locator('.composer .status.err')).toContainText('터미널을 찾을 수 없습니다')
  } finally {
    await app.close()
  }
})
