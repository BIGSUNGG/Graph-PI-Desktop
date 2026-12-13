/**
 * 프로젝트 만들기·편집·삭제 대화상자(결정 10·11·16·21·33, 단위 18). 목업 `projectCreateDialog`·`projectEditDialog`·
 * `projectDeleteDialog` 와 같은 문구·동작을 격리 데이터로 확인한다(공용 시드: e2e/project-fixture.ts).
 *
 * 사용자의 Orca 를 건드리지 않는다. 첫 테스트는 검증 오류와, Orca 등록이 실패했을 때 폴더를 되돌리고 프로젝트를 만들지 않는 경로를
 * 본다(CLI 가 없는 파일이다). 만들기의 성공 경로(폴더 저장소 등록 → 봇 시작)는 가짜 Orca CLI(e2e/fake-orca.cjs)로 돌린다.
 */
import { readFileSync, rmSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import {
  exists,
  launchProjectApp,
  makeProjectFixture,
  readFakeOrcaCalls,
  readProjects,
  withProjectApp,
  type SeedOptions,
} from './project-fixture.ts'

const dialog = '#dialog .dialog'

const SEED: SeedOptions = {
  projects: (fx) => [
    { id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA] },
    { id: 'p2', name: 'Zeta', slug: 'zeta', repos: [fx.repoB] },
  ],
  groups: () => [{ id: 'g1', name: '로그인', projectId: 'p1', worktreeIds: ['wtA1'] }],
  lastProjectId: 'p1',
}

test('새 프로젝트: 검증 오류를 보이고, Orca 등록이 실패하면 폴더도 프로젝트도 남기지 않는다', async () => {
  await withProjectApp(SEED, async (page, fx) => {
    // 사이드바 `+` 의 이름이 `새 프로젝트` 다(결정 9). 누르면 `새 프로젝트` 대화상자가 열리고 첫 입력에 포커스가 간다.
    await page.getByRole('button', { name: '새 프로젝트', exact: true }).click()
    await expect(page.locator('#dialog .dialog > h2')).toHaveText('새 프로젝트')
    await expect(page.locator('#dlg-pname')).toBeFocused()

    // 이름·저장소가 비면 만들 수 없다.
    await page.locator('#dlg-ok').click()
    await expect(page.locator(dialog).getByRole('alert').filter({ hasText: '프로젝트 이름을 입력하세요.' })).toBeVisible()
    await expect(page.locator(dialog).getByRole('alert').filter({ hasText: '저장소를 하나 이상 추가하세요.' })).toBeVisible()

    // 저장소는 하나씩 추가한다: 빈 경로 · git 이 아닌 폴더 · 이미 추가한 저장소.
    await page.locator('#dlg-prepo-add').click()
    await expect(page.locator(dialog).getByRole('alert').filter({ hasText: '저장소 경로를 입력하세요.' })).toBeVisible()
    await page.locator('#dlg-prepo').fill('repos/repo-a') // 결정 46: 상대 경로는 받지 않는다.
    await page.locator('#dlg-prepo-add').click()
    await expect(page.locator(dialog).getByRole('alert').filter({ hasText: '저장소 경로는 절대 경로로 입력하세요.' })).toBeVisible()
    await page.locator('#dlg-prepo').fill(fx.plain)
    await page.locator('#dlg-prepo-add').click()
    await expect(page.locator(dialog).getByRole('alert').filter({ hasText: 'git 저장소가 아닙니다.' })).toBeVisible()
    await page.locator('#dlg-prepo').fill(fx.repoA)
    await page.locator('#dlg-prepo').press('Enter') // Enter 도 추가다.
    await expect(page.locator('.del-item[data-repo]')).toHaveCount(1)
    await page.locator('#dlg-prepo').fill(fx.repoA)
    await page.locator('#dlg-prepo-add').click()
    await expect(page.locator(dialog).getByRole('alert').filter({ hasText: '이미 추가한 저장소입니다.' })).toBeVisible()

    // 추가한 저장소는 하나씩 뺄 수 있다.
    await page.getByRole('button', { name: 'repo-a 제거' }).click()
    await expect(page.locator('.del-item[data-repo]')).toHaveCount(0)
    await page.locator('#dlg-prepo').fill(fx.repoA)
    await page.locator('#dlg-prepo-add').click()
    await expect(page.locator('.del-item[data-repo]')).toHaveCount(1)

    // 이미 있는 프로젝트 이름은 만들기가 거절한다.
    await page.locator('#dlg-pname').fill('Nimbus')
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dlg-pform-error')).toHaveText('이미 있는 프로젝트 이름입니다.')

    // 미리보기는 작업 폴더를 이름에서 만든 슬러그로 보인다.
    await page.locator('#dlg-pname').fill('Fresh App')
    await expect(page.locator('#dlg-pfolder')).toContainText('fresh-app')

    // Orca 를 부를 수 없으면(이 시드에서는 CLI 가 없다) 폴더를 되돌리고 프로젝트를 만들지 않는다.
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dlg-pform-error')).toContainText('프로젝트 폴더를 Orca에 등록하지 못했습니다')
    await expect(page.locator('#dialog .dialog')).toBeVisible()
    expect(exists(`${fx.workspaces}/fresh-app`)).toBe(false)
    expect(readProjects(fx).map((project) => project.name)).toEqual(['Nimbus', 'Zeta'])

    // 취소하면 아무것도 만들지 않고 닫힌다.
    await page.getByRole('button', { name: '취소' }).click()
    await expect(page.locator('#dialog')).toBeHidden()
  })
})

test('새 프로젝트: 만들기에 성공하면 폴더·Orca 등록·프로젝트 기록·봇 시작이 모두 남고 사이드바에 보인다', async () => {
  await withProjectApp(
    SEED,
    async (page, fx) => {
      await page.getByRole('button', { name: '새 프로젝트', exact: true }).click()
      await page.locator('#dlg-pname').fill('Fresh App')
      await page.locator('#dlg-prepo').fill(fx.repoA)
      await page.locator('#dlg-prepo-add').click()
      await expect(page.locator('.del-item[data-repo]')).toHaveCount(1)
      await page.locator('#dlg-ok').click()
      await expect(page.locator('#dialog')).toBeHidden()

      // 사이드바에 새 프로젝트가 보이고 선택된다(Bots 방이 그 프로젝트를 가리킨다).
      await expect(page.locator('.proj-head[aria-pressed="true"]')).toContainText('Fresh App')
      await expect(page.locator('#room-who')).toHaveText('Fresh App')

      // 프로젝트 기록: 작업 폴더(이름에서 만든 슬러그)·저장소·폴더 저장소 id·봇 세션과 터미널.
      const created = readProjects(fx).find((project) => project.name === 'Fresh App')
      expect(created).toBeDefined()
      const norm = (value: string): string => value.replaceAll('\\', '/')
      const folder = norm(`${fx.workspaces}/fresh-app`)
      expect(created?.slug).toBe('fresh-app')
      expect(norm(created?.folder ?? '')).toBe(folder)
      expect(created?.repos.map((repo) => norm(repo.path))).toEqual([norm(fx.repoA)])
      expect(created?.folderRepoId).toMatch(/^fake-repo-/)
      expect(created?.botSessionId).toMatch(/^[0-9a-f-]{36}$/)
      expect(created?.botTerminalId).toMatch(/^fake-term-/)
      expect(exists(folder)).toBe(true)

      // 봇 시작 지시문은 앱이 `launch/<세션 id>/` 에 쓴다. 시스템 프롬프트에 프로젝트 이름이 들어간다.
      const system = readFileSync(`${fx.data}/launch/${created?.botSessionId}/system.md`, 'utf8')
      expect(system).toContain('Fresh App')
      expect(exists(`${fx.data}/launch/${created?.botSessionId}/first.md`)).toBe(true)

      // 가짜 Orca 가 받은 호출: 작업 폴더를 폴더 저장소로 등록하고, 그 폴더에서 봇 터미널을 만든다(둘 다 하나 이상).
      const calls = readFakeOrcaCalls(fx)
      const added = calls.filter((args) => args[0] === 'repo' && args[1] === 'add')
      expect(added.map((args) => norm(args[args.indexOf('--path') + 1] ?? ''))).toContain(folder)
      expect(added.every((args) => args.includes('--kind') && args[args.indexOf('--kind') + 1] === 'folder')).toBe(true)
      // 터미널 생성은 봇 하나가 아니다: 시드한 프로젝트 그룹의 꺼진 허브도 펌프가 다시 띄운다(결정 43). 새 프로젝트 폴더(`--worktree path:<folder>`)에서 만든 것만 봇으로 본다.
      const bot = calls.find((args) => args[0] === 'terminal' && args[1] === 'create' && norm(args[args.indexOf('--worktree') + 1] ?? '') === `path:${folder}`)
      expect(bot).toBeDefined()
      const command = bot?.[(bot?.indexOf('--command') ?? -2) + 1] ?? ''
      expect(command).toContain("'--exclude-tools' 'read,edit,write' '--no-extensions' '--no-mcp'") // 봇은 파일을 건드리지 못한다(결정 14).
      expect(command).toContain(`'--session-id' '${created?.botSessionId}'`)
    },
    { fakeOrca: true },
  )
})

test('프로젝트 편집: 이름을 바꾸고 저장소를 더하며, 워크트리가 쓰는 저장소는 뺄 수 없다', async () => {
  await withProjectApp(SEED, async (page, fx) => {
    await page.getByRole('button', { name: 'Nimbus 편집' }).click()
    await expect(page.locator('#dialog .dialog > h2')).toHaveText('프로젝트 편집')
    await expect(page.locator('#dlg-pname')).toHaveValue('Nimbus')

    // 워크트리가 쓰는 저장소는 `제거` 가 꺼지고 이유가 보인다(결정 11).
    const used = page.locator('.del-item[data-repo]', { hasText: 'repo-a' })
    await expect(used).toContainText('워크트리 1개가 사용 중이라 제거할 수 없습니다')
    await expect(page.getByRole('button', { name: 'repo-a 제거' })).toBeDisabled()

    // 저장소를 더한다(git 이 아니면 거절).
    await page.locator('#dlg-prepo').fill(fx.plain)
    await page.locator('#dlg-prepo-add').click()
    await expect(page.locator(dialog).getByRole('alert').filter({ hasText: 'git 저장소가 아닙니다.' })).toBeVisible()
    await page.locator('#dlg-prepo').fill(fx.repoB)
    await page.locator('#dlg-prepo-add').click()
    await expect(page.locator('.del-item[data-repo]')).toHaveCount(2)

    // 이름 바꾸기: 겹치면 거절, 아니면 저장. 작업 폴더·슬러그는 그대로다.
    await page.locator('#dlg-pname').fill('Zeta')
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dlg-pform-error')).toHaveText('이미 있는 프로젝트 이름입니다.')
    await page.locator('#dlg-pname').fill('Nimbus 웹')
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(page.locator('.proj-head[data-proj="p1"] .proj-name')).toHaveText('Nimbus 웹')
    await expect.poll(() => readProjects(fx).find((project) => project.id === 'p1')?.name).toBe('Nimbus 웹')
    const saved = readProjects(fx).find((project) => project.id === 'p1')
    expect(saved?.slug).toBe('nimbus')
    expect(saved?.repos).toHaveLength(2)
  })
})

test('프로젝트 편집: 마지막 저장소는 뺄 수 없다', async () => {
  await withProjectApp(SEED, async (page, fx) => {
    await page.getByRole('button', { name: 'Zeta 편집' }).click()
    await page.getByRole('button', { name: 'repo-b 제거' }).click()
    await page.locator('#dlg-ok').click()
    await expect(page.locator(dialog).getByRole('alert').filter({ hasText: '저장소를 하나 이상 남기세요.' })).toBeVisible()
    await page.getByRole('button', { name: '취소' }).click()
    expect(readProjects(fx).find((project) => project.id === 'p2')?.repos).toHaveLength(1)
  })
})

const DELETE_SEED: SeedOptions = {
  projects: (fx) => [
    { id: 'p-temp', name: 'Temp', slug: 'temp', repos: [fx.repoA] },
    { id: 'p-keep', name: 'Keep', slug: 'keep', repos: [fx.repoB], foreign: ['notes.txt'] },
    { id: 'p-gone', name: 'Gone', slug: 'gone', repos: [fx.repoB], deleting: { startedAt: '2026-12-06T10:00:00.000Z', lastError: '삭제하지 못했습니다: 세션 파일을 지우지 못했습니다' } },
  ],
  groups: () => [],
  lastProjectId: 'p-temp',
}

test('프로젝트 삭제: 이름을 그대로 쳐야 삭제되고, 취소하면 아무것도 지우지 않는다', async () => {
  await withProjectApp(DELETE_SEED, async (page, fx) => {
    await page.getByRole('button', { name: 'Temp 편집' }).click()
    await page.locator('#dlg-pedit-delete').click()
    await expect(page.locator('#dialog .dialog > h2')).toHaveText('프로젝트 삭제')
    // 파괴 동작이라 첫 포커스는 `취소` 다.
    await expect(page.getByRole('button', { name: '취소' })).toBeFocused()
    await expect(page.locator(dialog)).toContainText('그룹 0개와 워크트리 0개가 Orca에서 함께 삭제되고')
    await expect(page.locator('#dlg-pdel-recheck')).toContainText('먼저 멈추고 목록을 다시 확인합니다')
    await expect(page.locator('#dlg-pdel-excluded')).toBeVisible()

    const ok = page.locator('#dlg-ok')
    await expect(ok).toBeDisabled()
    await page.locator('#dlg-pdel-name').fill('temp') // 대소문자까지 같아야 한다.
    await expect(ok).toBeDisabled()

    // 취소(Esc)하면 프로젝트와 폴더가 그대로다.
    await page.keyboard.press('Escape')
    await expect(page.locator('#dialog')).toBeHidden()
    expect(readProjects(fx).map((project) => project.id)).toContain('p-temp')
    expect(exists(`${fx.workspaces}/temp`)).toBe(true)

    await page.getByRole('button', { name: 'Temp 편집' }).click()
    await page.locator('#dlg-pedit-delete').click()
    await page.locator('#dlg-pdel-name').fill('Temp')
    await expect(ok).toBeEnabled()
    await ok.click()
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(page.locator('.proj-head[data-proj="p-temp"]')).toHaveCount(0)
    await expect.poll(() => readProjects(fx).map((project) => project.id)).not.toContain('p-temp')
    expect(exists(`${fx.workspaces}/temp`)).toBe(false)
  })
})

test('프로젝트 삭제: 앱이 만들지 않은 항목은 남기고 성공으로 끝나며 남긴 경로를 알린다(결정 33)', async () => {
  await withProjectApp(DELETE_SEED, async (page, fx) => {
    await page.getByRole('button', { name: 'Keep 편집' }).click()
    await page.locator('#dlg-pedit-delete').click()
    await expect(page.locator('#dlg-pdel-kept')).toContainText('남겨 둘 항목')
    await expect(page.locator(dialog)).toContainText('notes.txt')
    await page.locator('#dlg-pdel-name').fill('Keep')
    await page.locator('#dlg-ok').click()

    const result = page.locator('#dlg-pdel-result')
    await expect(result).toHaveAttribute('role', 'status')
    await expect(result).toContainText('Keep 프로젝트를 삭제했습니다. 앱이 만들지 않은 항목은 지우지 않고 남겼습니다')
    await expect(result).toContainText('notes.txt')
    await expect(page.locator('#dialog .dialog > h2')).toHaveText('프로젝트 삭제 완료')
    await expect(page.locator('#dlg-ok')).toHaveCount(0)
    await expect(page.locator(dialog).getByRole('button', { name: '닫기', exact: true })).toBeFocused()
    expect(exists(`${fx.workspaces}/keep/notes.txt`)).toBe(true)
    await expect.poll(() => readProjects(fx).map((project) => project.id)).not.toContain('p-keep')

    await page.locator(dialog).getByRole('button', { name: '닫기', exact: true }).click()
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(page.locator('.proj-head[data-proj="p-keep"]')).toHaveCount(0)
  })
})

test('삭제 중이던 프로젝트는 `삭제 실패 · 다시 시도` 로 보이고 같은 삭제 대화상자를 연다', async () => {
  await withProjectApp(DELETE_SEED, async (page) => {
    const retry = page.locator('.proj[data-proj="p-gone"] .proj-retry')
    await expect(retry).toHaveText('삭제 실패 · 다시 시도')
    await expect(retry).toHaveAttribute('title', '삭제하지 못했습니다: 세션 파일을 지우지 못했습니다')
    await expect(page.locator('.proj-head[data-proj="p-gone"] .proj-flag')).toHaveAccessibleName('삭제 실패')
    await retry.click()
    await expect(page.locator('#dialog .dialog > h2')).toHaveText('프로젝트 삭제')
    await expect(page.locator('#dlg-pdel-last')).toContainText('남은 항목만 다시 지웁니다.')
    await page.keyboard.press('Escape')
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(retry).toBeVisible()
  })
})

test('삭제 대상이 바뀌면 대화상자를 닫지 않고 새 목록과 알림으로 다시 그리며 이름 입력을 비운다(결정 21)', async () => {
  // 메인 프로세스의 `project:delete` 처리기를 `changed` 결과를 돌려주는 것으로 바꾼다(삭제 자체는 단위 테스트가 확인한다).
  const fx = makeProjectFixture(DELETE_SEED)
  const { app, page } = await launchProjectApp(fx)
  try {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('project:delete')
      ipcMain.handle('project:delete', () => ({
        ok: false,
        changed: true,
        error: '삭제 대상이 바뀌었습니다. 새 목록을 확인하고 이름을 다시 입력하세요.',
        preview: {
          groups: 0,
          worktrees: 1,
          groupIds: [],
          worktreeIds: ['wt-new'],
          dirty: [{ name: 'login', branch: 'feat/login', path: 'C:/wt/login' }],
          unmerged: [],
          excluded: [],
          unchecked: [],
          kept: [],
          runningSessions: 0,
        },
      }))
    })
    await page.getByRole('button', { name: 'Temp 편집' }).click()
    await page.locator('#dlg-pedit-delete').click()
    await expect(page.locator('#dlg-pdel-excluded')).toBeVisible()
    await page.locator('#dlg-pdel-name').fill('Temp')
    await page.locator('#dlg-ok').click()

    await expect(page.locator('#dlg-pdel-changed')).toHaveAttribute('role', 'alert')
    await expect(page.locator('#dlg-pdel-changed')).toHaveText('삭제 대상이 바뀌었습니다. 새 목록을 확인하고 이름을 다시 입력하세요.')
    await expect(page.locator('#dlg-pdel-name')).toHaveValue('')
    await expect(page.locator('#dlg-ok')).toBeDisabled()
    await expect(page.locator(dialog)).toContainText('미커밋 변경이 있는 워크트리 1개')
    await expect(page.locator(dialog)).toContainText('login')
    await expect(page.locator('#dialog')).toBeVisible() // 닫지 않는다.
    // 아무것도 지우지 않았다.
    expect(readProjects(fx).map((project) => project.id)).toContain('p-temp')
    await page.getByRole('button', { name: '취소' }).click()
    await expect(page.locator('#dialog')).toBeHidden()
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('프로젝트·그룹 대화상자: 첫 입력 포커스, Tab 순환, Esc 로 닫고 연 버튼으로 포커스가 돌아온다', async () => {
  await withProjectApp(SEED, async (page) => {
    const cases: { open: string; initial: string }[] = [
      { open: '새 프로젝트', initial: '#dlg-pname' },
      { open: 'Nimbus 편집', initial: '#dlg-pname' },
      { open: '로그인 그룹 편집', initial: '#dlg-gedit' },
    ]
    for (const { open, initial } of cases) {
      const opener = page.getByRole('button', { name: open, exact: true })
      await opener.focus()
      await opener.press('Enter')
      await expect(page.locator('#dialog')).toBeVisible()
      await expect(page.locator(initial)).toBeFocused()
      // Tab 은 대화상자 안에서만 돈다.
      for (let i = 0; i < 12; i += 1) {
        await page.keyboard.press('Tab')
        expect(await page.evaluate(() => document.activeElement?.closest('#dialog') !== null)).toBe(true)
      }
      await page.keyboard.press('Escape')
      await expect(page.locator('#dialog')).toBeHidden()
      await expect(opener).toBeFocused()
    }

    // 삭제 대화상자는 파괴 동작이라 첫 포커스가 `취소` 다.
    await page.getByRole('button', { name: 'Nimbus 편집', exact: true }).click()
    await page.locator('#dlg-pedit-delete').click()
    await expect(page.locator('#dlg-pdel-name')).toBeVisible()
    await expect(page.getByRole('button', { name: '취소' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('#dialog')).toBeHidden()
  })
})
