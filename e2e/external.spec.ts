/**
 * 수용기준 11: 그룹 워크트리 밖 경로의 세션은 `외부` 라벨로 남고 제어가 비활성된다.
 *
 * 허브가 도는 그룹 폴더(`hubCwd`)는 워크트리 경로가 아니므로, 그 폴더에서 시작한 세션은 외부다.
 * 워크트리 하위 폴더는 내부로 본다(`isExternalSession`).
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import { writeProjectGroups } from './project-fixture.ts'

const SLUG = '-C-Projects-external-fixture'

function writeSession(dir: string, stamp: string, id: string, cwd: string, title: string): void {
  mkdirSync(join(dir, SLUG), { recursive: true })
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp, title }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: title } }),
    JSON.stringify({
      type: 'message',
      message: { role: 'assistant', at: new Date(Date.parse(stamp) + 1000).toISOString(), content: '응답', model: 'm' },
    }),
  ]
  writeFileSync(join(dir, SLUG, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

test('워크트리 밖 세션은 외부 라벨이 붙고 전송이 막힌다', async () => {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-external-'))
  const sessions = join(base, 'sessions')
  const data = join(base, 'data')
  const inside = join(base, 'repo')
  const groupDir = join(data, 'projects', 'e2e', 'group_ext')
  const outside = groupDir
  mkdirSync(outside, { recursive: true })
  mkdirSync(inside, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', inside], { windowsHide: true })
  const worktreeId = inside.split(String.fromCharCode(92)).join('/').replace(/^[A-Z]:/, (d) => d.toLowerCase())
  mkdirSync(data, { recursive: true })

  writeSession(sessions, new Date(Date.now() - 600_000).toISOString(), 'hub', groupDir, 'Ext 관리')
  writeSession(sessions, new Date(Date.now() - 300_000).toISOString(), 'inside-1', inside, '내부 세션')
  writeSession(sessions, new Date(Date.now() - 120_000).toISOString(), 'outside-1', outside, '외부 세션')

  writeProjectGroups(data, [
    {
      id: 'ext',
      name: 'Ext',
      note: '',
      hubSessionId: 'hub',
      parentRepo: inside,
      createdAt: new Date().toISOString(),
      worktreeIds: [worktreeId],
      worktreePaths: { [worktreeId]: inside },
      worktreeTerminals: {},
      hubTerminalId: null,
      hubCwd: groupDir,
    },
  ])
  const projectFile = join(data, 'projects.json')
  const projectStore = JSON.parse(readFileSync(projectFile, 'utf8')) as { projects: { repos: { path: string }[] }[] }
  projectStore.projects[0]!.repos = [{ path: inside }]
  writeFileSync(projectFile, JSON.stringify(projectStore))

  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: data,
      PI_SESSIONS_DIR: sessions,
      NODE_ENV: 'production',
    },
  })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1240, height: 860 })

  await expect(page.locator('.app')).toBeVisible()
  const row = page.locator('.wt-sess-row').filter({ has: page.locator('.badge.external') }).first()
  const badge = row.locator('.badge.external')
  await expect(badge).toBeVisible({ timeout: 20_000 })
  await expect(badge).toHaveText('외부')
  await row.click()

  await expect(page.locator('#view-chat')).toBeVisible()
  await expect(page.locator('#view-chat textarea')).toBeDisabled()
  await expect(page.locator('#view-chat')).toContainText('외부 세션에는 보낼 수 없습니다')

  await app.close()
})
