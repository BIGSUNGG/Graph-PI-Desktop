/**
 * 하네스 상태가 없으면 배너와 4탭 안내가 보이고, 그룹이 없으면 배너가 뜨지 않는다.
 * 배너 닫기는 라이브 영역·파일 생김/사라짐·낯선 요청을 따른다.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import { showBoard, writeProjectGroups } from './project-fixture.ts'

const SLUG = '-C-Projects-banner-fixture'

function writeSession(dir: string, stamp: string, id: string, cwd: string, title: string): void {
  mkdirSync(join(dir, SLUG), { recursive: true })
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: title } }),
  ]
  writeFileSync(join(dir, SLUG, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

function seedGroup(data: string, sessions: string, cwd: string, hubId: string): void {
  writeProjectGroups(data, [
    {
      id: 'bn',
      name: 'Banner',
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
  ])
  // 지식 관리자 세션 파일이 있으면 시작 때 ensureBot 이 프로젝트 지식 세션을 다시 띄우지 않는다(모델 안내 배너·방 참가자 변화 방지).
  writeSession(sessions, new Date(Date.now() - 50_000).toISOString(), 'knowledge', join(data, 'projects', 'e2e', 'root'), 'Banner 지식 관리자')
  const projectsFile = join(data, 'projects.json')
  const projects = JSON.parse(readFileSync(projectsFile, 'utf8')) as { projects: Array<Record<string, unknown>> }
  if (projects.projects[0] !== undefined) {
    projects.projects[0].knowledgeSessionId = 'knowledge'
    projects.projects[0].knowledgeTerminalId = null
  }
  writeFileSync(projectsFile, JSON.stringify(projects))
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'bn', view: 'board', listFilter: 'all', inspectorTab: 'goal' }),
  )
}

function groupFixture(prefix: string): { base: string; repo: string; stateFile: string } {
  const base = mkdtempSync(join(tmpdir(), prefix))
  const repo = join(base, 'repo')
  mkdirSync(join(base, 'data', 'pi'), { recursive: true })
  writeFileSync(join(base, 'data', 'pi', 'auth.json'), JSON.stringify({ anthropic: { type: 'api_key', key: 'test-key' } }))
  mkdirSync(repo, { recursive: true })
  writeSession(join(base, 'sessions'), new Date(Date.now() - 60_000).toISOString(), 'hub', repo, 'Live 관리')
  seedGroup(join(base, 'data'), join(base, 'sessions'), repo, 'hub')
  return { base, repo, stateFile: join(base, 'data', 'projects', 'e2e', 'group_bn', '.graph-pi', 'state.jsonl') }
}

async function launch(base: string): Promise<{ app: Awaited<ReturnType<typeof electron.launch>>; window: Awaited<ReturnType<Awaited<ReturnType<typeof electron.launch>>['firstWindow']>> }> {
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
  await showBoard(window)
  return { app, window }
}

test('하네스 상태가 없으면 배너와 4탭 안내 문구가 보인다', async () => {
  const { base } = groupFixture('graph-pi-harness-')
  const { app, window } = await launch(base)
  try {
    await expect(window.locator('.banner')).toContainText('하네스 상태 파일이 없습니다')
    await expect(window.locator('.insp-tabs')).toBeVisible()
    await expect(window.getByText('하네스 상태가 없어 Goal·List·Loop·Audit 을 표시할 수 없습니다.')).toBeVisible()
  } finally {
    await app.close()
    rmSync(base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('그룹이 하나도 없으면 하네스 배너가 뜨지 않는다', async () => {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-nogroup-'))
  mkdirSync(join(base, 'sessions'), { recursive: true })
  mkdirSync(join(base, 'data', 'pi'), { recursive: true })
  writeFileSync(join(base, 'data', 'pi', 'auth.json'), JSON.stringify({ anthropic: { type: 'api_key', key: 'test-key' } }))
  mkdirSync(join(base, 'repo'), { recursive: true })
  writeProjectGroups(join(base, 'data'), [])
  const { app, window } = await launch(base)
  try {
    await expect(window.locator('.app')).toBeVisible()
    await expect(window.locator('.tb-tag')).toHaveText('그룹 없음')
    await expect(window.locator('.banner')).toHaveCount(0)
    const status = await window.evaluate(async () => {
      const api = (globalThis as unknown as { api: { invoke: (channel: string) => Promise<{ harness: string; banner: unknown }> } }).api
      return api.invoke('app:status')
    })
    expect(status).toMatchObject({ harness: 'missing', banner: null })
  } finally {
    await app.close()
    rmSync(base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('하네스 상태 파일이 생기고 사라지면 닫았던 배너도 따라 바뀌고, 라이브 영역은 늘 있다', async () => {
  const { base, stateFile } = groupFixture('graph-pi-live-')
  const { app, window } = await launch(base)
  try {
    const live = window.locator('.banner-live[role="status"]')
    const banner = live.locator('.banner')
    const heightOf = (locator: typeof live): Promise<number> => locator.evaluate((element) => element.getBoundingClientRect().height)
    await expect(live).toHaveCount(1)
    await expect(banner).toContainText('하네스 상태 파일이 없습니다')
    expect(await heightOf(live)).toBe(await heightOf(banner))

    await window.getByRole('button', { name: '배너 닫기' }).click()
    await expect(banner).toHaveCount(0)
    await expect(live).toHaveCount(1)
    expect(await heightOf(live)).toBe(0)

    mkdirSync(join(stateFile, '..'), { recursive: true })
    writeFileSync(stateFile, '')
    await expect(window.getByText('하네스 상태가 없어 Goal·List·Loop·Audit 을 표시할 수 없습니다.')).toHaveCount(0, { timeout: 15_000 })
    await expect(banner).toHaveCount(0)

    rmSync(stateFile)
    await expect(banner).toContainText('하네스 상태 파일이 없습니다', { timeout: 15_000 })
    await expect(live).toContainText('하네스 상태 파일이 없습니다')
  } finally {
    await app.close()
    rmSync(base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('배너 닫기 요청의 kind 가 낯설거나 요청이 비면 아무것도 닫지 않는다', async () => {
  const { base } = groupFixture('graph-pi-kind-')
  const { app, window } = await launch(base)
  try {
    const live = window.locator('.banner-live[role="status"]')
    await expect(live).toContainText('하네스 상태 파일이 없습니다')
    const kinds = await window.evaluate(async () => {
      const api = (globalThis as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<{ banner: { kind: string } | null }> } }).api
      const answers = await Promise.all([undefined, {}, { kind: 'error' }, { kind: 'nope' }, { kind: 42 }, { kind: ['harness-missing'] }].map((request) => api.invoke('app:banner:dismiss', request)))
      return answers.map((status) => status.banner?.kind ?? null)
    })
    expect(kinds).toEqual(Array(6).fill('harness-missing'))
    await expect(live).toContainText('하네스 상태 파일이 없습니다')
  } finally {
    await app.close()
    rmSync(base, { recursive: true, force: true, maxRetries: 10 })
  }
})
