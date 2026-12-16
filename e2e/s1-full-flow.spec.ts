/**
 * S1 수용기준 ②: 외부 IDE 없이 프로젝트 생성 → 그룹 생성(하네스 명령) → 역할 세션 실행 → 대화 왕복 → 워크트리 삭제.
 * 프로젝트는 UI 로, 그룹은 프로젝트 봇의 `create-group` 명령으로만 만든다(UI 없음). 세션·대화·워크트리는 내장 터미널과 가짜 pi 로 돈다.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  launchProjectApp,
  makeProjectFixture,
  readGroups,
  readProjects,
  showBoard,
  showChat,
  waitForFirstRunStart,
} from './project-fixture.ts'

const HARNESS_CLI = join(process.cwd(), 'packages', 'harness', 'src', 'cli.ts')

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

function lastGroupId(fx: { data: string }): string | null {
  return (JSON.parse(readFileSync(join(fx.data, 'app-settings.json'), 'utf8')) as { lastGroupId: string | null }).lastGroupId
}

test('외부 IDE 없이 프로젝트 생성부터 그룹·역할 세션·대화 왕복·워크트리 삭제까지 돈다', async () => {
  test.setTimeout(120_000)
  const fx = makeProjectFixture({ projects: () => [], groups: () => [] })
  const { app, page } = await launchProjectApp(fx, {
    startView: 'chat',
    env: { GRAPH_PI_E2E_PICK_FOLDERS: JSON.stringify([fx.repoA]) },
  })
  try {
    await waitForFirstRunStart(page)

    // 1) 프로젝트 생성 — 실제 폴더의 git 저장소를 골라 만든다.
    await page.locator('#project-new').click()
    await page.locator('#dlg-pname').fill('내장 흐름')
    await page.getByRole('button', { name: '저장소 추가' }).click()
    await page.getByText('폴더 찾아보기...', { exact: true }).click()
    await expect(page.locator('tr[data-repo]')).toContainText('repo-a')
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden({ timeout: 30_000 })
    await expect.poll(() => readProjects(fx).length, { timeout: 20_000 }).toBe(1)
    const project = readProjects(fx)[0]!

    // 2) 그룹 생성 — UI 가 아니라 프로젝트 봇의 하네스 명령으로 만들고 앱 동기화로 받는다.
    execFileSync(
      process.execPath,
      [
        HARNESS_CLI,
        'command',
        '--project',
        project.id,
        '--action',
        'create-group',
        '--value',
        '정산',
        '--preset',
        'manual',
        '--prompt',
        '새 그룹의 첫 프롬프트',
        '--folder',
        'jeongsan',
        '--session',
        's-bot',
        '--writer',
        's-bot',
      ],
      { env: { ...process.env, GRAPH_PI_DATA_DIR: fx.data }, windowsHide: true },
    )
    await expect(page.locator('.grp .grp-name', { hasText: '정산' })).toBeVisible({ timeout: 25_000 })
    await expect
      .poll(() => readGroups(fx).find((item) => item.name === '정산')?.hubSessionId ?? null, { timeout: 25_000 })
      .not.toBeNull()
    const group = readGroups(fx).find((item) => item.name === '정산')!
    await expect.poll(() => lastGroupId(fx), { timeout: 10_000 }).toBe(group.id)

    // 그룹 허브 세션 파일이 실제로 생긴 뒤에 기준을 잡아야 역할 세션이 목록 맨 끝(최신)에 온다.
    await expect
      .poll(() => sessionFiles(fx.sessions).some((file) => sessionIdOf(file) === group.hubSessionId), {
        timeout: 25_000,
      })
      .toBe(true)
    await showChat(page)
    await expect(page.locator('#view-chat .chat-list button.chat-item:not(.chat-all)').first()).toBeVisible({
      timeout: 25_000,
    })
    const before = new Set(sessionFiles(fx.sessions))

    // 3) 역할 세션 실행 — 보드의 `새 세션` 으로 내장 터미널을 띄운다.
    await showBoard(page)
    await page.getByRole('button', { name: '새 세션', exact: true }).click()
    await page.locator('#dlg-s-title').fill('역할 세션')
    await page.locator('#dlg-s-prompt').fill('역할 세션 시작')
    await page.getByRole('button', { name: '시작', exact: true }).click()
    await expect(page.locator('#dialog')).toBeHidden({ timeout: 30_000 })
    let roleFile = ''
    await expect
      .poll(
        () => {
          const added = sessionFiles(fx.sessions).filter(
            (file) => !before.has(file) && sessionIdOf(file) !== group!.hubSessionId,
          )
          roleFile = added.length === 1 ? added[0]! : ''
          return added.length
        },
        { timeout: 30_000 },
      )
      .toBe(1)
    const roleSessionId = sessionIdOf(roleFile)
    expect(roleSessionId).not.toBe('')

    // 4) 대화 창에서 메시지를 보내고 그 역할 세션의 터미널이 받았는지 확인한다.
    await showChat(page)
    const rows = page.locator('#view-chat .chat-list button.chat-item:not(.chat-all)')
    await expect(rows).toHaveCount(2, { timeout: 20_000 })
    await rows.last().click()
    const box = page.locator('#view-chat textarea')
    await expect(box).toBeEnabled({ timeout: 20_000 })
    await box.fill('flow-ping')
    await box.press('Enter')
    await expect(page.locator('#view-chat .composer .status')).toContainText('전달됨', { timeout: 20_000 })
    await expect
      .poll(
        async () => {
          const result = await page.evaluate(
            async (sessionId) => {
              const api = (window as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api
              return (await api.invoke('terminal:attach', { sessionId, cols: 120, rows: 40 })) as {
                ok: boolean
                snapshot?: string
              }
            },
            roleSessionId,
          )
          return result.ok ? (result.snapshot ?? '') : ''
        },
        { timeout: 20_000 },
      )
      .toContain('FAKE_PI_RECV:flow-ping')

    // 5) 워크트리 추가 → 확인을 거친 삭제.
    await showBoard(page)
    await page.getByRole('button', { name: '워크트리', exact: true }).click()
    const dialog = page.locator('#dialog')
    await dialog.getByLabel('이름', { exact: true }).fill('flow-wt')
    await dialog.getByRole('button', { name: '추가', exact: true }).click()
    await expect(dialog).toBeHidden({ timeout: 30_000 })
    await expect.poll(() => readGroups(fx).find((item) => item.id === group!.id)?.worktreeIds.length ?? 0).toBe(1)

    const del = page.locator('.wt-item .wt-del')
    await expect(del).toHaveCount(1, { timeout: 20_000 })
    await del.click()
    await expect(page.locator('.dialog')).toContainText('워크트리를 삭제합니다')
    await page.locator('.dialog .btn.danger').click()
    await expect(page.locator('.dialog')).toHaveCount(0, { timeout: 20_000 })
    await expect(del).toHaveCount(0, { timeout: 20_000 })
    await expect.poll(() => readGroups(fx).find((item) => item.id === group!.id)?.worktreeIds.length ?? 0).toBe(0)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})
