/**
 * 허브 질의자 1단계(SPEC-bots): 질의자는 워크트리 없이 허브 옆 질의 열에 서고,
 * 사이드바 묶음·인스펙터 읽기 전용 안내가 보이며, 허브의 create-query 명령이 실행되면 질의자가 하나 늘어난다.
 * 허브 폴더 세션 파일과 그룹 기록(sessionRoles·sessionNames)을 직접 심고 앱이 읽는 경로만 확인한다.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  E2E_PROJECT_ID,
  launchProjectApp,
  makeProjectFixture,
  readFakeOrcaCalls,
  type ProjectFixture,
} from './project-fixture.ts'

const SLUG = '-C-groups-Q'

function writeSession(dir: string, stamp: string, id: string, cwd: string, title: string): void {
  mkdirSync(join(dir, SLUG), { recursive: true })
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: title } }),
  ]
  writeFileSync(join(dir, SLUG, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

/** 그룹 q 의 명령 기록 한 줄(pending)을 심고 그 파일 경로를 준다. 나머지 필드는 기본값을 채운다. */
function seedCommand(fx: ProjectFixture, record: Record<string, unknown>): string {
  const dir = join(fx.workspaces, 'q', 'group_q', '.graph-pi')
  mkdirSync(dir, { recursive: true })
  const now = new Date().toISOString()
  const line = {
    type: 'command',
    groupId: 'q',
    seq: 1,
    at: now,
    schemaVersion: 1,
    writer: 'q-hub',
    fromSessionId: 'q-hub',
    target: '',
    value: '',
    args: {},
    status: 'pending',
    result: null,
    createdAt: now,
    executedAt: null,
    ...record,
  }
  const file = join(dir, 'state.jsonl')
  writeFileSync(file, `${JSON.stringify(line)}
`)
  return file
}

type StoredGroup = {
  id: string
  hubSessionId: string | null
  sessionRoles: Record<string, string>
  sessionNames: Record<string, string>
  sessionTerminals: Record<string, string>
}

function patchGroup(fx: ProjectFixture, change: (group: StoredGroup) => void): void {
  const file = join(fx.data, 'groups.json')
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { version: number; groups: StoredGroup[] }
  for (const group of parsed.groups) change(group)
  writeFileSync(file, JSON.stringify(parsed))
}

/** 허브와 질의자 하나가 있는 보드 픽스처. `view` 는 보드, 열려 있는 그룹은 Q 다. */
function querierFixture(): { fx: ProjectFixture; hubCwd: string } {
  const fx = makeProjectFixture({
    projects: () => [{ id: E2E_PROJECT_ID, name: 'E2E', slug: 'q', repos: [] }],
    groups: () => [{ id: 'q', name: 'Q', projectId: E2E_PROJECT_ID, worktreeIds: [] }],
    view: 'board',
    lastGroupId: 'q',
    lastProjectId: E2E_PROJECT_ID,
  })
  const hubCwd = join(fx.workspaces, 'q', 'group_q')
  mkdirSync(hubCwd, { recursive: true })
  const now = Date.now()
  writeSession(fx.sessions, new Date(now - 600_000).toISOString(), 'q-hub', hubCwd, 'Q 관리')
  writeSession(fx.sessions, new Date(now - 300_000).toISOString(), 'q-login', hubCwd, '로그인 조사')
  patchGroup(fx, (group) => {
    group.hubSessionId = 'q-hub'
    group.sessionRoles = { 'q-login': 'querier' }
    group.sessionNames = { 'q-login': '로그인 조사' }
    group.sessionTerminals = { 'q-login': 'term-q' }
  })
  return { fx, hubCwd }
}

test('질의자는 보드 질의 열·사이드바 묶음·인스펙터 읽기 전용 안내로 보인다', async () => {
  const { fx } = querierFixture()
  const { app, page } = await launchProjectApp(fx)
  try {
    await expect(page.locator('#view-board')).toBeVisible()
    await expect.poll(() => page.locator('[data-querier-column="true"]').count(), { timeout: 20_000 }).toBe(1)
    // 열 머리글은 SVG <title> 이라 화면에는 안 보이지만 텍스트는 남는다.
    await expect(page.locator('[data-querier-column="true"] title')).toHaveText('질의자 1개 · 워크트리 없음')
    await expect(page.getByText('로그인 조사').first()).toBeVisible()

    // 사이드바: 워크트리가 없어도 질의 묶음과 질의자 행이 보인다.
    await expect(page.getByRole('button', { name: '질의 (워크트리 없음)' })).toBeVisible()
    await expect(page.locator('.wt-sess').getByText('질의자')).toBeVisible()

    // 질의 카드를 고르면 인스펙터가 읽기 전용 한계를 알린다.
    await page.getByText('로그인 조사').first().click()
    const note = page.locator('[data-querier-note="true"]')
    await expect(note).toBeVisible()
    await expect(note).toContainText('읽기 전용')
    await expect(note).toContainText('워크트리 없음')
  } finally {
    await app.close()
  }
})

test('허브의 create-query 명령이 실행되면 질의자가 늘고 명령 결과가 남는다', async () => {
  const { fx } = querierFixture()
  const groupDir = join(fx.workspaces, 'q', 'group_q', '.graph-pi')
  mkdirSync(groupDir, { recursive: true })
  const record = {
    type: 'command',
    id: 'cmd-query-1',
    groupId: 'q',
    seq: 1,
    at: new Date().toISOString(),
    schemaVersion: 1,
    writer: 'q-hub',
    fromSessionId: 'q-hub',
    action: 'create-query',
    target: '',
    value: '결제 조사',
    args: { prompt: '결제 코드가 어디 있나?' },
    status: 'pending',
    result: null,
    createdAt: new Date().toISOString(),
    executedAt: null,
  }
  writeFileSync(join(groupDir, 'state.jsonl'), `${JSON.stringify(record)}\n`)

  const { app, page } = await launchProjectApp(fx, { fakeOrca: true })
  try {
    await expect(page.locator('#view-board')).toBeVisible()
    // 명령이 실행되면 state.jsonl 에 결과 줄이 붙는다(첫 턴 전이라 아직 세션 파일은 없다).
    await expect
      .poll(() => readFileSync(join(groupDir, 'state.jsonl'), 'utf8').trim().split(/\r?\n/u).length, {
        timeout: 20_000,
      })
      .toBe(2)
  } finally {
    await app.close()
  }

  const lines = readFileSync(join(groupDir, 'state.jsonl'), 'utf8').trim().split('\n')
  expect(lines.length).toBe(2)
  const settled = JSON.parse(lines[1] ?? '{}') as { id: string; status: string; result: string | null }
  expect(settled.id).toBe('cmd-query-1')
  expect(settled.status).toBe('done')
  expect(settled.result ?? '').toContain('name=Q/결제-조사')

  const stored = JSON.parse(readFileSync(join(fx.data, 'groups.json'), 'utf8')) as { groups: StoredGroup[] }
  const roles = Object.values(stored.groups[0]?.sessionRoles ?? {})
  expect(roles.filter((role) => role === 'querier').length).toBe(2)
})

test('remove-query 는 질의자를 보드·사이드바·참가자에서 지우고 터미널을 닫는다', async () => {
  const { fx } = querierFixture()
  const file = seedCommand(fx, { id: 'cmd-rm', action: 'remove-query', target: 'q-login' })
  const { app, page } = await launchProjectApp(fx, { fakeOrca: true })
  try {
    await expect
      .poll(() => readFileSync(file, 'utf8').trim().split(/\r?\n/u).length, { timeout: 20_000 })
      .toBe(2)
    // 질의자가 하나뿐이었으므로 열과 묶음이 함께 사라진다.
    await expect.poll(() => page.locator('[data-querier-column="true"]').count(), { timeout: 20_000 }).toBe(0)
    await expect(page.getByRole('button', { name: '질의 (워크트리 없음)' })).toHaveCount(0)
  } finally {
    await app.close()
  }

  const calls = readFakeOrcaCalls(fx)
  expect(calls.some((args) => args[0] === 'terminal' && args[1] === 'close' && args.includes('term-q'))).toBe(true)
})

test('이름이 겹치는 create-query 는 실패로 남고 새 질의자를 만들지 않는다', async () => {
  const { fx } = querierFixture()
  const file = seedCommand(fx, {
    id: 'cmd-dup',
    action: 'create-query',
    value: '로그인 조사',
    args: { prompt: '같은 이름으로 또 조사' },
  })
  const { app, page } = await launchProjectApp(fx, { fakeOrca: true })
  try {
    await expect(page.locator('#view-board')).toBeVisible()
    await expect
      .poll(() => readFileSync(file, 'utf8').trim().split(/\r?\n/u).length, { timeout: 20_000 })
      .toBe(2)
  } finally {
    await app.close()
  }

  const settled = JSON.parse(readFileSync(file, 'utf8').trim().split(/\r?\n/u)[1] ?? '{}') as {
    status: string
    result: string | null
  }
  expect(settled.status).not.toBe('done')
  expect(settled.result ?? '').toContain('이미 있는 질의자입니다')
})

test('create-session 으로 질의자를 만들려는 명령은 거부된다', async () => {
  const { fx } = querierFixture()
  const file = seedCommand(fx, {
    id: 'cmd-cs',
    action: 'create-session',
    value: '로그인 조사',
    args: { role: 'querier' },
  })
  const { app } = await launchProjectApp(fx, { fakeOrca: true })
  try {
    await expect
      .poll(() => readFileSync(file, 'utf8').trim().split(/\r?\n/u).length, { timeout: 20_000 })
      .toBe(2)
  } finally {
    await app.close()
  }

  const settled = JSON.parse(readFileSync(file, 'utf8').trim().split(/\r?\n/u)[1] ?? '{}') as {
    status: string
    result: string | null
  }
  expect(settled.status).not.toBe('done')
  expect(settled.result ?? '').toContain('create-query 를 쓰세요')
})
