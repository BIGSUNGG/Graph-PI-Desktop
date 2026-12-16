/**
 * 수용기준 10(SPEC-mvp-acceptance): 허브는 보드 상단에 전폭으로 서고, 워크트리 컬럼은 그 아래에 놓인다.
 * 컬럼이 하나면 전폭=컬럼 폭이라 의미가 없으므로 컬럼 2개 픽스처로 확인한다.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchProjectApp, makeProjectFixture } from './project-fixture.ts'

function writeSession(sessions: string, cwd: string, id: string, title: string, at: string): void {
  const dir = join(sessions, cwd.replace(/[/:\\]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: at, title }),
    JSON.stringify({ type: 'message', message: { role: 'user', at, content: title } }),
  ]
  writeFileSync(join(dir, `${at.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

test('허브는 전폭으로 위에, 워크트리 컬럼은 그 아래에 놓인다', async () => {
  const fx = makeProjectFixture({
    projects: (f) => [{ id: 'p1', name: 'Order', slug: 'order', repos: [f.repoA] }],
    groups: () => [{ id: 'order', name: 'Order', projectId: 'p1', worktreeIds: ['wt-a', 'wt-b'] }],
    lastGroupId: 'order',
    lastProjectId: 'p1',
    view: 'board',
  })
  const at = new Date(Date.now() - 60_000).toISOString()
  const hubCwd = join(fx.workspaces, 'order', 'group_order')
  const wtA = join(fx.base, 'wt', 'wt-a')
  const wtB = join(fx.base, 'wt', 'wt-b')
  const wtId = (p: string): string => p.replace(/\\/g, '/').replace(/^[A-Z]:/, (d) => d.toLowerCase())
  const file = join(fx.data, 'groups.json')
  const store = JSON.parse(readFileSync(file, 'utf8')) as { groups: { id: string }[] }
  writeFileSync(
    file,
    JSON.stringify({
      ...store,
      groups: store.groups.map((g) =>
        g.id === 'order'
          ? {
              ...g,
              hubSessionId: 'hub',
              worktreeIds: [wtId(wtA), wtId(wtB)],
              worktreePaths: { [wtId(wtA)]: wtA, [wtId(wtB)]: wtB },
              sessionRoles: { 'child-a': 'implementer', 'child-b': 'implementer' },
            }
          : g,
      ),
    }),
  )
  writeSession(fx.sessions, hubCwd, 'hub', '허브', at)
  writeSession(fx.sessions, wtA, 'child-a', 'A 세션', at)
  writeSession(fx.sessions, wtB, 'child-b', 'B 세션', at)

  const { app, page } = await launchProjectApp(fx)
  try {
    await expect.poll(() => page.locator('#view-board .node').count(), { timeout: 20_000 }).toBe(3)
    const hub = await page.locator('#view-board .node[data-session="hub"]').boundingBox()
    const childA = await page.locator('#view-board .node[data-session="child-a"]').boundingBox()
    const childB = await page.locator('#view-board .node[data-session="child-b"]').boundingBox()
    expect(hub).not.toBeNull()
    expect(childA).not.toBeNull()
    expect(childB).not.toBeNull()
    if (hub === null || childA === null || childB === null) throw new Error('노드 위치를 읽지 못했습니다')

    // 허브는 모든 컬럼 위에 있고 폭이 컬럼보다 넓다.
    expect(hub.y).toBeLessThan(childA.y)
    expect(hub.y).toBeLessThan(childB.y)
    expect(hub.width).toBeGreaterThan(childA.width)
    expect(hub.x).toBeLessThanOrEqual(childA.x)

    // 컬럼은 같은 높이에서 옆으로 나란히 선다(루트 컬럼 = 첫 컬럼).
    expect(Math.abs(childA.y - childB.y)).toBeLessThan(2)
    expect(childA.x).toBeLessThan(childB.x)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})
