/**
 * 수용기준 14 — 실제 pi PTY:
 * 1) 새 역할 세션을 실제 `pi` 로 띄워 첫 응답이 세션 JSONL 에 남는지 본다.
 * 2) 대화 화면에서 보낸 메시지가 같은 PTY 에 들어가 실제 응답이 JSONL 에 쌓이는지 본다.
 * 3) 앱을 다시 띄우면 (이전 PTY 는 없다) `세션 터미널 없음` → `[재개]` 로 빈 프롬프트 재개 뒤
 *    터미널에 직접 입력한 메시지에 실제 pi 가 답하는지 본다.
 *
 * 기본 실행에서는 실제 API 를 부르지 않는다: `GP_LIVE=1 npx playwright test e2e/live-terminal.spec.ts`.
 * 비용을 줄이려고 목록에서 `opencode-go/deepseek-v4.1-flash` 를 고르고 짧은 지시만 보낸다.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import {
  fixtureWorktreeId,
  launchProjectApp,
  makeProjectFixture,
  showChat,
} from './project-fixture.ts'
import { chooseOption } from './selector.ts'

const LIVE_MODEL = 'opencode-go/deepseek-v4.1-flash'

function sessionFiles(root: string, out: string[] = []): string[] {
  if (!existsSync(root)) return out
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name)
    if (entry.isDirectory()) sessionFiles(full, out)
    else if (entry.isFile() && entry.name.endsWith('.jsonl')) out.push(full)
  }
  return out
}

function sessionIdOf(file: string): string {
  return file.slice(file.lastIndexOf('_') + 1, -'.jsonl'.length)
}

/** 세션 JSONL 에서 assistant 메시지 본문만 이어 붙인다. 사용자 프롬프트와 구분하기 위해서다. */
function assistantTexts(file: string): string {
  if (!existsSync(file)) return ''
  const out: string[] = []
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.trim() === '') continue
    try {
      const record = JSON.parse(line) as { type?: unknown; message?: { role?: unknown; content?: unknown } }
      if (record.type !== 'message' || record.message?.role !== 'assistant') continue
      const content = record.message.content
      if (typeof content === 'string') out.push(content)
      else if (Array.isArray(content)) {
        for (const part of content) {
          if (typeof part === 'object' && part !== null && 'text' in part && typeof part.text === 'string') out.push(part.text)
        }
      }
    } catch {
      // 쓰는 중인 반 줄은 다음 폴링에 다시 읽는다.
    }
  }
  return out.join('\n')
}

/** 자동 허브 실행을 막으려고 앱이 살아 있다고 볼 허브 세션 파일을 심는다. */
function writeHubSession(dir: string, id: string, cwd: string): void {
  const stamp = new Date(Date.now() - 60_000).toISOString()
  const root = join(dir, cwd.replace(/[/:\\]/g, '-'))
  mkdirSync(root, { recursive: true })
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp, title: 'Live 관리' }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: 'Live 관리' } }),
    JSON.stringify({
      type: 'message',
      message: { role: 'assistant', at: new Date(Date.parse(stamp) + 1_000).toISOString(), content: '응답', model: 'm' },
    }),
  ]
  writeFileSync(join(root, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

/** 프로젝트 Bot 도 실제 API 를 부르지 않고 대기 중이라고 보이게 세션 파일을 심는다. */
function seedProjectBotSession(fx: ReturnType<typeof makeProjectFixture>, id: string): void {
  const folder = join(fx.workspaces, 'live')
  writeHubSession(fx.sessions, id, folder)
  const file = join(fx.data, 'projects.json')
  const store = JSON.parse(readFileSync(file, 'utf8')) as { projects: { botSessionId: string | null }[] }
  store.projects[0]!.botSessionId = id
  writeFileSync(file, JSON.stringify(store))
}

/** Windows 에서는 닫힌 실제 pi 자식이 cwd 핸들을 놓을 때까지 잠깐 걸린다. 정리 실패가 본문 실패를 가리지 않게 따로 기다린다. */
async function removeLiveDir(dir: string): Promise<void> {
  let last: unknown
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      last = error
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
  throw last
}

function groupSessionTerminal(fx: ReturnType<typeof makeProjectFixture>, groupId: string, sessionId: string): string | null {
  const file = join(fx.data, 'groups.json')
  if (!existsSync(file)) return null
  const store = JSON.parse(readFileSync(file, 'utf8')) as {
    groups: { id: string; sessionTerminals?: Record<string, string> }[]
  }
  return store.groups.find((group) => group.id === groupId)?.sessionTerminals?.[sessionId] ?? null
}

function realPathWithoutFakePi(): string {
  return (process.env['PATH'] ?? '')
    .split(delimiter)
    .filter((entry) => {
      if (entry === '' || entry.includes('graph-pi-e2e-pi-')) return false
      try {
        return !readFileSync(join(entry, 'pi.cmd'), 'utf8').includes('fake-terminal-pi.cjs')
      } catch {
        return true
      }
    })
    .join(delimiter)
}

/**
 * 앱을 실제 pi 로 띄운다. 이 테스트를 돌리는 작업자 자체가 pi 안에서 돌면 `PI_MODEL`·`PI_SESSION_FILE` 등이
 * 앱과 그 PTY 자식에게 물려 내려가므로, 앱 프로세스에만 그 변수를 지우고 띄운 뒤 작업자 환경은 복원한다.
 * 모델 목록은 `GP_PI_BIN=''` 이면 `findPiCli` 가 `%APPDATA%` 의 진짜 cli.js 로 떨어져 실제 목록을 읽는다.
 */
async function launchLiveApp(fx: ReturnType<typeof makeProjectFixture>) {
  const saved = new Map<string, string | undefined>()
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('PI_')) {
      saved.set(key, process.env[key])
      delete process.env[key]
    }
  }
  try {
    return await launchProjectApp(fx, {
      env: {
        GP_PI_BIN: '',
        PATH: realPathWithoutFakePi(),
        PI_CODING_AGENT_SESSION_DIR: fx.sessions,
        GRAPH_PI_HEADLESS: '1',
      },
    })
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

async function attachSnapshot(page: Page, sessionId: string): Promise<string> {
  const result = await page.evaluate(
    async (id) => {
      const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
      return (await api.invoke('terminal:attach', { sessionId: id, cols: 120, rows: 40 })) as {
        ok: boolean
        snapshot?: string
      }
    },
    sessionId,
  )
  return result.ok ? (result.snapshot ?? '') : ''
}

test.skip(process.env['GP_LIVE'] !== '1', 'GP_LIVE=1 일 때만 실제 pi 로 확인한다')

test('실제 pi: 새 세션 전송 → JSONL 응답, 재시작 뒤 [재개] 빈 프롬프트로 이어서 대화', async () => {
  test.setTimeout(360_000)
  const fx = makeProjectFixture({
    projects: (f) => [{ id: 'p1', name: 'Live', slug: 'live', repos: [f.repoA] }],
    groups: () => [
      {
        id: 'live',
        name: 'Live',
        projectId: 'p1',
        worktreeIds: ['live-wt'],
        hubSessionId: 'live-hub',
      },
    ],
    lastGroupId: 'live',
    view: 'board',
  })
  // 앱 시작 시 허브·프로젝트 Bot 이 진짜 pi 를 더 띄우지 않게 산 세션 파일과 기록을 둔다.
  writeHubSession(fx.sessions, 'live-hub', join(fx.workspaces, 'live', 'group_live'))
  seedProjectBotSession(fx, 'live-bot')
  const wtId = fixtureWorktreeId(fx, 'live-wt')

  let app: Awaited<ReturnType<typeof launchProjectApp>>['app'] | undefined
  let failure: unknown
  try {
    const first = await launchLiveApp(fx)
    let page = first.page
    app = first.app

    // 역할 세션은 선택된 워크트리에서 띄운다 — 그래야 세션-터미널 기록이 그룹에 남아 재시작 뒤 `no-terminal` 로 잡힌다.
    const col = page.locator(`#view-board [data-wt="${wtId}"]`)
    await expect(col).toBeVisible({ timeout: 20_000 })
    await col.locator('rect.wt-card').click()
    await expect(col.locator('rect.wt-card')).toHaveClass(/is-sel/)

    const seeded = new Set(sessionFiles(fx.sessions).map(sessionIdOf))
    await page.getByRole('button', { name: '새 세션', exact: true }).click()
    await page.locator('#dlg-s-title').fill('실측 세션')
    await page.locator('#dlg-s-prompt').fill('Reply with exactly LIVE_READY and nothing else.')
    const select = page.locator('#dlg-s-model')
    // 앱이 시작할 때 실제 `pi --list-models` 를 읽는다. 읽을 때까지 기다린 뒤 저렴한 모델을 고른다.
    await expect(page.locator('#dlg-s-models-status')).toHaveText('', { timeout: 60_000 })
    await expect(page.locator('#dlg-s-models-error')).toHaveCount(0)
    await chooseOption(select, LIVE_MODEL)
    await page.getByRole('button', { name: '시작', exact: true }).click()
    await expect(page.locator('#dialog')).toBeHidden({ timeout: 30_000 })

    // 실제 pi 가 만든 역할 세션 파일 중 시작 전에 없던 것 하나를 찾는다.
    await expect
      .poll(() => sessionFiles(fx.sessions).find((file) => !seeded.has(sessionIdOf(file))) ?? null, {
        timeout: 120_000,
      })
      .not.toBeNull()
    const roleFile = sessionFiles(fx.sessions).find((file) => !seeded.has(sessionIdOf(file)))!
    const roleId = sessionIdOf(roleFile)
    await expect.poll(() => assistantTexts(roleFile), { timeout: 120_000 }).toContain('LIVE_READY')

    // 대화 화면에서 보낸 메시지가 같은 실제 PTY 로 들어가고 응답이 같은 JSONL 에 남는다.
    await showChat(page)
    const row = page.locator('#view-chat .chat-list button.chat-item[title="live-wt"]')
    await expect(row).toBeVisible({ timeout: 30_000 })
    await row.click()
    await expect(row).toHaveClass(/is-active/)
    const box = page.locator('#view-chat textarea')
    await expect(box).toBeEnabled({ timeout: 20_000 })
    await box.fill('Reply with exactly LIVE_PONG and nothing else.')
    await box.press('Enter')
    await expect(page.locator('#view-chat .composer .status')).toContainText('전달됨', { timeout: 20_000 })
    await expect.poll(() => assistantTexts(roleFile), { timeout: 120_000 }).toContain('LIVE_PONG')

    // 다시 띄우기 전에 세션→터미널 짝이 그룹 파일에 남았는지 확인한다.
    await expect.poll(() => groupSessionTerminal(fx, 'live', roleId), { timeout: 30_000 }).not.toBeNull()
    await app.close()
    app = undefined

    const second = await launchLiveApp(fx)
    app = second.app
    page = second.page
    await showChat(page)
    const againRow = page.locator('#view-chat .chat-list button.chat-item[title="live-wt"]')
    await expect(againRow).toBeVisible({ timeout: 30_000 })
    await againRow.click()
    await page.locator('#view-chat .chat-head [data-act="open-terminal"] button').click()
    const term = page.locator(`.term[data-term="${roleId}"]`)
    await expect(term).toHaveAttribute('data-term-state', 'no-terminal', { timeout: 20_000 })

    await term.getByRole('button', { name: '재개', exact: true }).click()
    await expect(term).toHaveAttribute('data-term-state', 'connected', { timeout: 60_000 })
    await expect.poll(() => attachSnapshot(page, roleId), { timeout: 30_000 }).not.toBe('')

    const liveTerminal = await page.evaluate(
      async (id) => {
        const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
        return (await api.invoke('terminal:attach', { sessionId: id, cols: 120, rows: 40 })) as {
          ok: boolean
          terminalId?: string
        }
      },
      roleId,
    )
    expect(liveTerminal.ok).toBe(true)
    expect(liveTerminal.terminalId).toBeTruthy()
    const sendPrompt = async (data: string): Promise<void> => {
      await page.evaluate(
        async ({ terminalId, data }) => {
          const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
          await api.invoke('terminal:input', { terminalId, data })
        },
        { terminalId: liveTerminal.terminalId, data },
      )
    }

    // 새 PTY 의 PowerShell 이 pi TUI 로 넘어가기 전에 친 입력은 사라질 수 있다. JSONL 에 사용자 줄이 보일 때만 받았다고 본다.
    let received = false
    for (let attempt = 0; attempt < 4 && !received; attempt++) {
      if (attempt > 0) await page.waitForTimeout(4_000)
      await sendPrompt('Reply with exactly LIVE_RESUMED and nothing else.\r')
      for (let tick = 0; tick < 80 && !received; tick++) {
        received = readFileSync(roleFile, 'utf8').includes('LIVE_RESUMED')
        if (!received) await page.waitForTimeout(250)
      }
    }
    expect(received, `재개된 pi TUI 가 입력을 받지 못했다. 현재 화면:\n${await attachSnapshot(page, roleId)}`).toBe(true)
    await expect.poll(() => assistantTexts(roleFile), { timeout: 120_000 }).toContain('LIVE_RESUMED')
  } catch (error) {
    failure = error
  } finally {
    await app?.close().catch(() => undefined)
    try {
      await removeLiveDir(fx.base)
    } catch (error) {
      if (failure === undefined) failure = error
      else console.error('e2e cleanup failed', error)
    }
  }
  if (failure !== undefined) throw failure
})
