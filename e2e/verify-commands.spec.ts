import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchProjectApp, makeProjectFixture } from './project-fixture.ts'

const AT = '2026-12-06T10:00:00.000Z'

test('verify commands: notice link opens panel, user adds prefix, delete applies immediately', async () => {
  const fx = makeProjectFixture({
    projects: () => [{ id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [] }],
    groups: () => [{ id: 'g1', name: '로그인', projectId: 'p1' }],
    lastProjectId: 'p1',
  })
  const projectsFile = join(fx.data, 'projects.json')
  const projects = JSON.parse(readFileSync(projectsFile, 'utf8')) as { projects: Record<string, unknown>[] }
  projects.projects[0]!['botSessionId'] = 'bot-1'
  writeFileSync(projectsFile, JSON.stringify(projects))

  const stateDir = join(fx.data, 'projects', 'nimbus', 'root', '.graph-pi')
  mkdirSync(stateDir, { recursive: true })
  writeFileSync(
    join(stateDir, 'state.jsonl'),
    `${JSON.stringify({
      type: 'message',
      id: 'm-notify',
      projectId: 'p1',
      seq: 1,
      at: AT,
      schemaVersion: 1,
      writer: 'fixture',
      fromSessionId: 'bot-1',
      toSessionId: '사용자',
      body: '검증 명령 `npm test`를 등록했습니다. [설정에서 보기]',
      status: 'delivered',
      createdAt: AT,
      deliveredAt: AT,
      failureReason: null,
      resumeAttempted: false,
    })}\n`,
  )

  const { app, page } = await launchProjectApp(fx, { startView: 'chat' })
  try {
    await expect(page.locator('#view-chat')).toBeVisible({ timeout: 15_000 })
    if (await page.locator('#chat-all').count()) await page.locator('#chat-all').click()

    const notice = page.locator('.bubble').filter({ hasText: '검증 명령 `npm test`를 등록했습니다. [설정에서 보기]' })
    await expect(notice).toHaveText('검증 명령 `npm test`를 등록했습니다. [설정에서 보기]')
    await notice.getByRole('button', { name: '설정에서 보기' }).click()

    await expect(page.getByRole('tab', { name: '검증 명령' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('[data-panel="verify-commands"]')).toBeVisible()
    await expect(page.getByText('프로젝트 설정 · 검증 명령 — Nimbus', { exact: true })).toBeVisible()
    await expect(page.getByText('등록된 검증 명령이 없습니다.')).toBeVisible()

    const input = page.getByRole('textbox', { name: '검증 명령' })
    await input.fill('npm test')
    await page.getByRole('button', { name: '추가' }).click()
    const exactRow = page.locator('tr[data-verify-command="npm test"]')
    await expect(exactRow).toBeVisible()
    await expect(exactRow).toContainText('정확히 일치')
    await expect(exactRow).toContainText('사용자')
    let saved = JSON.parse(readFileSync(join(fx.data, 'projects', 'p1', 'verify-allowlist.json'), 'utf8'))
    expect(saved.entries).toHaveLength(1)
    expect(saved.entries[0]).toMatchObject({
      command: 'npm test',
      kind: 'exact',
      addedBy: 'user',
      reason: '사용자 직접 추가',
    })

    await input.fill('npm run ')
    await page.getByLabel('일치 방식').selectOption('prefix')
    await input.press('Enter')
    const prefixRow = page.locator('tr[data-verify-command="npm run"]')
    await expect(prefixRow).toBeVisible()
    await expect(prefixRow).toContainText('접두어')
    saved = JSON.parse(readFileSync(join(fx.data, 'projects', 'p1', 'verify-allowlist.json'), 'utf8'))
    expect(saved.entries).toHaveLength(2)
    expect(saved.entries[1]).toMatchObject({ command: 'npm run', kind: 'prefix', addedBy: 'user' })

    await input.fill('npm test')
    await page.getByLabel('일치 방식').selectOption('exact')
    await page.getByRole('button', { name: '추가' }).click()
    await expect(page.getByRole('alert')).toContainText('이미 등록된 검증 명령입니다: npm test')
    await expect(input).toHaveValue('npm test')

    await input.fill('npm test && echo x')
    await page.getByRole('button', { name: '추가' }).click()
    await expect(page.getByRole('alert')).toContainText('셸 메타 문자')

    await exactRow.getByRole('button', { name: '삭제' }).click()
    await expect(exactRow).toHaveCount(0)
    saved = JSON.parse(readFileSync(join(fx.data, 'projects', 'p1', 'verify-allowlist.json'), 'utf8'))
    expect(saved.entries.map((entry: { command: string }) => entry.command)).toEqual(['npm run'])

    const outcomes = await page.evaluate(async () => {
      const api = (window as unknown as { api: { invoke(channel: string, request?: unknown): Promise<unknown> } }).api
      return {
        unknownProject: await api.invoke('verify:list', { projectId: 'p-missing' }),
        badKind: await api.invoke('verify:add', { projectId: 'p1', command: 'ls', kind: 'nope' }),
        badRequest: await api.invoke('verify:list', null),
      }
    })
    expect(outcomes.unknownProject).toEqual({ ok: false, error: '프로젝트를 찾을 수 없습니다' })
    expect(outcomes.badKind).toEqual({ ok: false, error: '일치 방식은 정확히 일치 또는 접두어여야 합니다' })
    expect(outcomes.badRequest).toEqual({ ok: false, error: '요청이 올바르지 않습니다' })
  } finally {
    await app.close()
  }
})
