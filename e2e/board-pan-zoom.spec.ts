/**
 * UX-04 보드 확대·이동. 목업의 viewBox 줌 대신 `.board-viewport` 변환 하나로 그린다.
 * 계약: 드래그·Ctrl+휠·휠 이동·Shift+휠 이동, Ctrl +/−/0, 배율 막대와 상태 문구,
 * 그룹별 기억, 입력 중 무시, 실제 키 입력이 창 확대를 막는지, 960×640 에서 페이지 스크롤 없음.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { writeProjectGroups } from './project-fixture.ts'

type Transform = { tx: number; ty: number; s: number }

function parseTransform(value: string | null): Transform {
  const match = /translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/u.exec(value ?? '')
  if (match === null) throw new Error(`transform 을 읽지 못했습니다: ${value}`)
  return { tx: Number(match[1]), ty: Number(match[2]), s: Number(match[3]) }
}

async function readView(page: Page): Promise<{ transform: Transform; pct: number }> {
  const transform = parseTransform(await page.locator('.board-viewport').getAttribute('transform'))
  const pct = Number((await page.locator('.board-zoom-pct').innerText()).replace('%', ''))
  return { transform, pct }
}

test('보드는 끌기·휠·키로 이동·확대하고 그룹별 보기를 기억한다', async () => {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-panzoom-'))
  const data = join(base, 'data')
  const sessions = join(base, 'sessions')
  const repoA = join(base, 'repo-a')
  const hubA = join(base, 'hub-a')
  const hubB = join(base, 'hub-b')
  for (const dir of [repoA, hubA, hubB]) mkdirSync(dir, { recursive: true })
  mkdirSync(join(data, 'projects', 'e2e', 'group_a'), { recursive: true })
  mkdirSync(join(data, 'projects', 'e2e', 'group_b'), { recursive: true })

  const at = new Date(Date.now() - 300_000).toISOString()
  const slug = (dir: string): string => dir.replace(/[/:\\]/g, '-')
  const writeSession = (cwd: string, id: string, title: string): void => {
    const dir = join(sessions, slug(cwd))
    mkdirSync(dir, { recursive: true })
    const lines = [
      JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: at, title }),
      JSON.stringify({ type: 'message', message: { role: 'user', at, content: title } }),
      JSON.stringify({ type: 'message', message: { role: 'assistant', at, content: '응답' } }),
    ]
    writeFileSync(join(dir, `${at.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
  }
  writeSession(hubA, 'a-hub', 'A 관리')
  // 보드가 영역보다 높아지도록 세션을 충분히 만든다(배율 1 에서도 위아래 이동).
  for (let i = 1; i <= 12; i += 1) writeSession(repoA, `a-${i}`, `A 작업 ${i}`)
  writeSession(hubB, 'b-hub', 'B 관리')

  const group = (id: string, name: string, hub: string, hubCwd: string, worktreeIds: string[]) => ({
    id,
    name,
    note: '',
    preset: 'manual',
    firstPrompt: '',
    hubSessionId: hub,
    parentRepo: repoA,
    createdAt: at,
    worktreeIds,
    worktreePaths: Object.fromEntries(worktreeIds.map((worktreeId) => [worktreeId, repoA])),
    worktreeNames: {},
    sessionNames: {},
    worktreeTerminals: {},
    hubTerminalId: null,
    hubCwd,
  })
  writeProjectGroups(data, [group('a', 'A', 'a-hub', hubA, ['wt-a']), group('b', 'B', 'b-hub', hubB, [])])
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'a', view: 'board', listFilter: 'all', inspectorTab: 'goal', inspectorHeight: 260 }),
  )
  writeFileSync(
    join(data, 'orca.json'),
    JSON.stringify({
      reachable: true,
      projects: [{ id: 'p-1', displayName: 'A', path: repoA, repoIds: ['r-1'] }],
      worktrees: [{ id: 'wt-a', displayName: 'a', branch: 'main', path: repoA, repoId: 'p-1', parentWorktreeId: null }],
    }),
  )

  const app: ElectronApplication = await electron.launch({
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
  await expect.poll(() => page.locator('#view-board .node[data-session]').count(), { timeout: 20_000 }).toBe(13)

  const graph = page.locator('.graph-area')
  const board = page.locator('.board-zoom')
  const reset = board.getByRole('button', { name: '원래 크기' })
  const pct = page.locator('.board-zoom-pct')
  const status = page.locator('.graph-area [role="status"]')

  try {
    // 처음 보기: 배율 1, 버튼 비활성. 높은 그래프라 세로 이동 여지가 있다.
    await expect(pct).toHaveText('100%')
    await expect(reset).toBeDisabled()
    const initial = await readView(page)
    expect(initial.transform.s).toBeGreaterThan(0)
    expect((await page.locator('.board-viewport').getAttribute('transform')) ?? '').toContain('translate(')

    // Ctrl+= 두 번: 120% → 144%, transform 배율이 커진다.
    await page.keyboard.press('Control+=')
    await expect(pct).toHaveText('120%')
    const zoomed = await readView(page)
    expect(zoomed.transform.s).toBeGreaterThan(initial.transform.s)
    await expect(status).toHaveText('보드 배율 120%')
    await page.keyboard.press('Control+=')
    await expect(pct).toHaveText('144%')
    await expect(status).toHaveText('보드 배율 144%')

    // 빈 곳 끌기: 변환이 바뀌고 배율은 그대로다.
    const beforeDrag = await readView(page)
    const areaBox = await graph.boundingBox()
    if (areaBox === null) throw new Error('그래프 영역이 없습니다')
    await page.mouse.move(areaBox.x + 6, areaBox.y + 6)
    await page.mouse.down()
    await page.mouse.move(areaBox.x + 6, areaBox.y - 44, { steps: 6 })
    await page.mouse.up()
    await expect
      .poll(async () => JSON.stringify((await readView(page)).transform))
      .not.toBe(JSON.stringify(beforeDrag.transform))
    expect((await readView(page)).pct).toBe(144)
    await expect(page.locator('.node.is-sel')).toHaveCount(0)
    await expect(graph).not.toHaveClass(/is-panning/u)

    // 처음 보기 버튼과 Ctrl+0, Ctrl+-.
    await page.keyboard.press('Control+0')
    await expect(pct).toHaveText('100%')
    await expect(reset).toBeDisabled()
    await page.keyboard.press('Control+-')
    await expect(pct).toHaveText('83%')
    await expect(status).toHaveText('보드 배율 83%')
    await page.keyboard.press('Control+0')
    await expect(pct).toHaveText('100%')
    await expect(reset).toBeDisabled()

    // Ctrl+휠 확대, 일반 휠 세로 이동, Shift+휠 가로 이동.
    await graph.dispatchEvent('wheel', { ctrlKey: true, deltaY: -100, deltaMode: 0, bubbles: true, cancelable: true })
    await expect(pct).toHaveText('120%')
    const beforeWheel = await readView(page)
    await graph.dispatchEvent('wheel', { deltaY: 100, deltaMode: 0, bubbles: true, cancelable: true })
    await expect.poll(async () => (await readView(page)).transform.ty).not.toBe(beforeWheel.transform.ty)
    // 폭이 영역보다 넓어지도록 더 확대한 뒤 가로 휠을 본다.
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('Control+=')
    await expect.poll(async () => (await readView(page)).pct).toBeGreaterThan(200)
    const beforeShift = await readView(page)
    // Shift 없는 가로 휠(deltaX 만)은 이동하지 않는다(목업과 같은 규칙).
    const beforePlainX = await readView(page)
    await graph.dispatchEvent('wheel', { deltaX: 100, deltaMode: 0, bubbles: true, cancelable: true })
    await page.waitForTimeout(50)
    expect(await readView(page)).toEqual(beforePlainX)
    await graph.dispatchEvent('wheel', { shiftKey: true, deltaY: 100, deltaMode: 0, bubbles: true, cancelable: true })
    await expect.poll(async () => (await readView(page)).transform.tx).not.toBe(beforeShift.transform.tx)

    // 배율 막대의 버튼도 Ctrl+0 과 같다.
    await reset.click()
    await expect(pct).toHaveText('100%')
    await expect(reset).toBeDisabled()

    // 3px 미만 움직임은 클릭이다: 세션 노드 위에서 2px 움직여 누르면 그 노드가 선택되고 보기는 그대로다.
    const clickedNode = page.locator('.node[data-session="a-1"]')
    const nodeBox = await clickedNode.boundingBox()
    if (nodeBox === null) throw new Error('세션 노드가 없습니다')
    const beforeClick = await readView(page)
    const nodeX = nodeBox.x + nodeBox.width / 2
    const nodeY = nodeBox.y + nodeBox.height / 2
    await page.mouse.move(nodeX, nodeY)
    await page.mouse.down()
    await page.mouse.move(nodeX + 2, nodeY + 2)
    await page.mouse.up()
    await expect(clickedNode).toHaveClass(/is-sel/u)
    await expect(page.locator('.node.is-sel')).toHaveCount(1)
    expect(await readView(page)).toEqual(beforeClick)

    // 노드를 고른 뒤 빈 곳을 끌어도 선택이 바뀌지 않는다.
    const picked = page.locator('.node[data-session="a-1"]')
    await picked.click()
    await expect(picked).toHaveClass(/is-sel/u)
    await page.keyboard.press('Control+=')
    await expect(pct).toHaveText('120%')
    const selBox = await graph.boundingBox()
    if (selBox === null) throw new Error('그래프 영역이 없습니다')
    await page.mouse.move(selBox.x + 6, selBox.y + 6)
    await page.mouse.down()
    await page.mouse.move(selBox.x + 46, selBox.y + 46, { steps: 5 })
    await page.mouse.up()
    await expect(picked).toHaveClass(/is-sel/u)
    await expect(page.locator('.node.is-sel')).toHaveCount(1)

    // 그룹 A 의 배율·위치 → B 100% → A 복원 (메모리).
    const beforeSwitch = await readView(page)
    await page.locator('.grp[data-group="b"] .grp-head').click()
    await expect(page.locator('.grp[data-group="b"]')).toHaveClass(/is-active/u)
    await expect(pct).toHaveText('100%')
    // 전환은 알리지 않는다: 이전 그룹 배율 문구가 새 그룹에 남지 않는다.
    await expect(status).toHaveText('')
    await page.locator('.grp[data-group="a"] .grp-head').click()
    await expect(page.locator('.grp[data-group="a"]')).toHaveClass(/is-active/u)
    await expect(pct).toHaveText('120%')
    await expect(status).toHaveText('')
    expect((await readView(page)).transform).toEqual(beforeSwitch.transform)

    // 다른 화면에 갔다 와도 그룹 A 의 배율·위치가 남는다.
    const beforeLeave = await readView(page)
    await page.locator('[data-view="chat"]').click()
    await expect(page.locator('#view-chat')).toBeVisible()
    await page.locator('[data-view="board"]').click()
    await expect(page.locator('#view-board')).toBeVisible()
    await expect(page.locator('#view-board .node[data-session]')).toHaveCount(13)
    await expect.poll(async () => JSON.stringify((await readView(page)).transform)).toBe(JSON.stringify(beforeLeave.transform))
    await expect(pct).toHaveText('120%')

    // 모달이 열려 배경이 inert 면(다른 요소에 포커스가 있어도) 배율 키를 무시한다.
    await page.getByRole('button', { name: '워크트리', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(page.locator('.workspace')).toHaveAttribute('inert', '')
    const beforeModal = await readView(page)
    await dialog.getByRole('button', { name: '추가', exact: true }).focus()
    await page.keyboard.press('Control+=')
    await expect(pct).toHaveText('120%')
    expect(await readView(page)).toEqual(beforeModal)
    await page.keyboard.press('Escape')
    await expect(page.locator('#dialog')).toHaveCount(0)

    // Ctrl+휠 알림은 500ms 뒤 한 번이다. 휠 직후(같은 작업에서)에는 이전 문구가 남아 있다.
    const statusImmediately = await page.evaluate(() => {
      const area = document.querySelector('.graph-area')
      if (area === null) throw new Error('그래프 영역이 없습니다')
      area.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -100, deltaMode: 0, bubbles: true, cancelable: true }))
      return document.querySelector('.graph-area [role="status"]')?.textContent
    })
    expect(statusImmediately).toBe('')
    await expect(pct).toHaveText('144%')
    await expect(status).toHaveText('보드 배율 144%')

    // 인스펙터 채팅 입력 중에는 배율 키를 무시한다.
    await page.locator('.node[data-session="a-1"]').click()
    const input = page.locator('.inspector .insp-chat textarea')
    await expect(input).toBeVisible()
    await input.focus()
    await page.keyboard.press('Control+=')
    await expect(pct).toHaveText('144%')

    // 실제 입력으로 Ctrl+- 를 보내도 보드만 바뀌고 창 배율은 1 이다.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    const factors = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (win === undefined) throw new Error('창이 없습니다')
      const before = win.webContents.getZoomFactor()
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: '-', modifiers: ['control'] })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: '-', modifiers: ['control'] })
      await new Promise((resolve) => setTimeout(resolve, 250))
      return { before, after: win.webContents.getZoomFactor() }
    })
    expect(factors.after).toBe(factors.before)
    await expect(pct).toHaveText('120%')

    // 960×640 에서 보드 화면이 스크롤되지 않는다.
    await page.setViewportSize({ width: 960, height: 640 })
    await expect.poll(async () => page.locator('.views').evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0)
  } finally {
    await app.close()
  }
})
