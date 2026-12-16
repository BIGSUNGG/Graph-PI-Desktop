/**
 * 보드 배경(설정 토글): 켜면 `.graph-wrap` 에 `has-bg` 가 붙어 그라디언트가 칠해지고,
 * 노드 카드는 여전히 불투명(`--card`)이라 텍스트 대비가 유지된다.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchProjectApp, makeProjectFixture } from './project-fixture.ts'

function writeSession(dir: string, stamp: string, id: string, cwd: string, title: string): void {
  const root = join(dir, cwd.replace(/[/:\\]/g, '-'))
  mkdirSync(root, { recursive: true })
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp, title }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: title } }),
    JSON.stringify({
      type: 'message',
      message: { role: 'assistant', at: new Date(Date.parse(stamp) + 1000).toISOString(), content: '응답', model: 'm' },
    }),
  ]
  writeFileSync(join(root, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

test('배경 토글이 보드 캔버스에만 적용되고 노드 카드는 불투명하다', async () => {
  const fx = makeProjectFixture({
    projects: (f) => [{ id: 'p1', name: 'Bg', slug: 'bg', repos: [f.repoA] }],
    groups: () => [{ id: 'bg', name: 'Bg', projectId: 'p1', worktreeIds: ['wt-1'] }],
    lastGroupId: 'bg',
    lastProjectId: 'p1',
    view: 'board',
  })
  const hubCwd = join(fx.workspaces, 'bg', 'group_bg')
  const worktreePath = join(fx.base, 'wt', 'wt-1')
  const wtId = worktreePath.replace(/\\/g, '/').replace(/^[A-Z]:/, (d) => d.toLowerCase())
  const file = join(fx.data, 'groups.json')
  const store = JSON.parse(readFileSync(file, 'utf8')) as { groups: { id: string }[] }
  writeFileSync(
    file,
    JSON.stringify({
      ...store,
      groups: store.groups.map((g) =>
        g.id === 'bg'
          ? { ...g, hubSessionId: 'bg-hub', worktreeIds: [wtId], worktreePaths: { [wtId]: worktreePath }, sessionRoles: { 'bg-sess': 'implementer' } }
          : g,
      ),
    }),
  )
  writeSession(fx.sessions, new Date(Date.now() - 300_000).toISOString(), 'bg-hub', hubCwd, 'Bg 관리')
  writeSession(fx.sessions, new Date(Date.now() - 120_000).toISOString(), 'bg-sess', worktreePath, 'Bg 작업')

  const { app, page } = await launchProjectApp(fx)
  try {
    const wrap = page.locator('.graph-wrap')
    const toggle = page.locator('.tb-bg')
    await expect(wrap).toBeVisible()
    // 기본값은 켜짐이다(계약 DEFAULT_SETTINGS.background = true).
    await expect(wrap).toHaveClass(/has-bg/)
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')

    const cardBg = await page
      .locator('#view-board .board-session-card')
      .first()
      .evaluate((el) => getComputedStyle(el).fill)
    // has-bg 일 때도 세션 카드는 `--color-background-surface`(#262626)로 불투명하게 남는다.
    expect(cardBg).toBe('rgb(38, 38, 38)')
    expect(await wrap.evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('radial-gradient')

    await toggle.click()
    await expect(wrap).not.toHaveClass(/has-bg/)
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')

    await toggle.click()
    await expect(wrap).toHaveClass(/has-bg/)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})
