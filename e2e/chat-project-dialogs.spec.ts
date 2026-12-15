/**
 * 프로젝트 만들기·편집·삭제 대화상자(결정 10·11·16·21·33, 단위 18). 목업 `projectCreateDialog`·`projectEditDialog`·
 * `projectDeleteDialog` 와 같은 문구·동작을 격리 데이터로 확인한다(공용 시드: e2e/project-fixture.ts).
 *
 * 사용자의 Orca 를 건드리지 않는다. 첫 테스트는 검증 오류와, Orca 등록이 실패했을 때 폴더를 되돌리고 프로젝트를 만들지 않는 경로를
 * 본다(CLI 가 없는 파일이다). 만들기의 성공 경로(폴더 저장소 등록 → 봇 시작)는 가짜 Orca CLI(e2e/fake-orca.cjs)로 돌린다.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from '@playwright/test'
import {
  exists,
  launchProjectApp,
  makeProjectFixture,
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

test('새 프로젝트: 기본 경로·검증 오류·한글 경고를 보이고, Orca 등록이 실패하면 폴더도 프로젝트도 남기지 않는다', async () => {
  const fx = makeProjectFixture(SEED)
  const occupied = join(fx.base, 'occupied')
  mkdirSync(occupied)
  writeFileSync(join(occupied, 'notes.txt'), 'x')
  const { app, page } = await launchProjectApp(fx, {
    env: { GRAPH_PI_E2E_PICK_FOLDERS: JSON.stringify([fx.repoA]) },
  })
  try {
    // 사이드바 `+` 의 이름이 `새 프로젝트` 다(결정 9). 누르면 `새 프로젝트` 대화상자가 열리고 첫 입력에 포커스가 간다.
    await page.getByRole('button', { name: '새 프로젝트', exact: true }).click()
    await expect(page.locator('#dialog .dialog > h2')).toHaveText('새 프로젝트')
    await expect(page.locator('#dlg-pname')).toBeFocused()

    // 기본 경로: 데이터 폴더 아래 projects/<이름>. 이름을 바꾸면 따라 바뀐다.
    await expect(page.locator('#dlg-pfolder')).toHaveValue(fx.workspaces)
    await page.locator('#dlg-pname').fill('Fresh App')
    await expect(page.locator('#dlg-pfolder')).toHaveValue(join(fx.workspaces, 'Fresh App'))

    // 한글 이름은 경로 경고를 띄우지만 만들기를 막지 않는다.
    await page.locator('#dlg-pname').fill('한글 앱')
    await expect(page.locator(dialog)).toContainText('쓰기 적절하지 않은 문자가 있습니다')
    await page.locator('#dlg-pname').fill('Fresh App')
    await expect(page.locator(dialog)).not.toContainText('쓰기 적절하지 않은 문자가 있습니다')

    // 이름·저장소가 비면 만들 수 없다.
    await page.locator('#dlg-ok').click()
    await expect(page.locator(dialog).getByRole('alert').filter({ hasText: '저장소를 하나 이상 추가하세요.' })).toBeVisible()
    await page.locator('#dlg-pname').fill('')
    await page.locator('#dlg-ok').click()
    await expect(page.locator(dialog).getByRole('alert').filter({ hasText: '프로젝트 이름을 입력하세요.' })).toBeVisible()
    await page.locator('#dlg-pname').fill('Fresh App')

    // 비어 있지 않은 기존 폴더는 오류다.
    await page.locator('#dlg-pfolder').fill(occupied)
    await expect(page.locator(dialog).getByRole('alert').filter({ hasText: '이미 파일이 있는 폴더입니다. 빈 폴더나 새 경로를 고르세요.' })).toBeVisible()
    await expect(page.locator('#dlg-ok')).toBeDisabled()
    await page.locator('#dlg-pfolder').fill(join(fx.workspaces, 'Fresh App'))
    await expect(page.locator('#dlg-ok')).toBeEnabled()

    // 저장소 추가 → 폴더 찾아보기(환경변수 스텁) → 기존 폴더로 표에 들어온다.
    await page.getByRole('button', { name: '저장소 추가' }).click()
    await page.getByText('폴더 찾아보기...', { exact: true }).click()
    await expect(page.locator('tr[data-repo]')).toHaveCount(1)
    await expect(page.locator('tr[data-repo]')).toContainText('repo-a')
    await expect(page.locator('tr[data-repo]')).toContainText('기존 폴더')

    // 이미 있는 프로젝트 이름은 만들기가 거절한다.
    await page.locator('#dlg-pname').fill('Nimbus')
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dlg-pform-error')).toHaveText('이미 있는 프로젝트 이름입니다.')

    // Orca 를 부를 수 없으면(이 시드에서는 CLI 가 없다) 폴더를 되돌리고 프로젝트를 만들지 않는다.
    await page.locator('#dlg-pname').fill('Fresh App')
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dlg-pform-error')).toContainText('프로젝트 폴더를 Orca에 등록하지 못했습니다')
    await expect(page.locator(dialog)).toBeVisible()
    expect(exists(join(fx.workspaces, 'Fresh App'))).toBe(false)
    expect(readProjects(fx).map((project) => project.name)).toEqual(['Nimbus', 'Zeta'])

    // 취소하면 아무것도 만들지 않고 닫힌다.
    await page.getByRole('button', { name: '취소' }).click()
    await expect(page.locator('#dialog')).toBeHidden()
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('새 프로젝트: URL에서 복제·새 저장소 만들기로 만든 저장소가 <폴더>/root/repository/<x>/.git 에 남는다', async () => {
  const fx = makeProjectFixture(SEED)
  const { app, page } = await launchProjectApp(fx, { fakeOrca: true })
  try {
    await page.getByRole('button', { name: '새 프로젝트', exact: true }).click()
    await page.locator('#dlg-pname').fill('Fresh App')
    const parent = join(fx.workspaces, 'Fresh App', 'root', 'repository')

    // URL에서 복제: 기본 상위 폴더는 <프로젝트 경로>/root/repository, 폴더 이름은 URL 끝에서 채운다.
    await page.getByRole('button', { name: '저장소 추가' }).click()
    await page.getByText('URL에서 복제...', { exact: true }).click()
    const cloneDlg = page.getByRole('dialog', { name: 'URL에서 복제' })
    await expect(cloneDlg).toBeVisible()
    await expect(cloneDlg.locator('#dlg-repo-parent')).toHaveValue(parent)
    // URL 이 비면 [추가] 가 꺼진다.
    await expect(cloneDlg.locator('#dlg-clone-add')).toBeDisabled()
    await cloneDlg.locator('#dlg-clone-url').fill(pathToFileURL(fx.repoA).href)
    await expect(cloneDlg.locator('#dlg-clone-leaf')).toHaveValue('repo-a')
    await cloneDlg.locator('#dlg-clone-add').click()
    await expect(cloneDlg).toBeHidden()
    await expect(page.locator('tr[data-repo]')).toContainText('복제 예정')

    // 새 저장소 만들기: 상위 폴더 아래에 이름으로 폴더를 만든다.
    await page.getByRole('button', { name: '저장소 추가' }).click()
    await page.getByText('새 프로젝트 만들기...', { exact: true }).click()
    const newDlg = page.getByRole('dialog', { name: '새 프로젝트 만들기' })
    await expect(newDlg).toBeVisible()
    await expect(newDlg.locator('#dlg-repo-parent')).toHaveValue(parent)
    await expect(newDlg.locator('#dlg-newrepo-add')).toBeDisabled()
    await newDlg.locator('#dlg-newrepo-name').fill('ui')
    await newDlg.locator('#dlg-newrepo-add').click()
    await expect(newDlg).toBeHidden()
    await expect(page.locator('tr[data-repo]')).toHaveCount(2)
    await expect(page.locator('tr[data-repo]').nth(1)).toContainText('만들기 예정')

    // 만들면 표 순서대로 실행되고 두 저장소가 디스크에 남는다.
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden()
    expect(exists(join(parent, 'repo-a', '.git'))).toBe(true)
    expect(exists(join(parent, 'ui', '.git'))).toBe(true)

    // 프로젝트 기록: 작업 폴더·저장소 경로·봇 시작.
    const created = readProjects(fx).find((project) => project.name === 'Fresh App')
    expect(created).toBeDefined()
    const norm = (value: string): string => value.replaceAll('\\', '/')
    expect(created?.repos.map((repo) => norm(repo.path))).toEqual([norm(join(parent, 'repo-a')), norm(join(parent, 'ui'))])
    expect(created?.folderRepoId).toMatch(/^fake-repo-/)
    expect(created?.botSessionId).toMatch(/^[0-9a-f-]{36}$/)
    await expect(page.locator('.proj-head[aria-pressed="true"]')).toContainText('Fresh App')
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('새 프로젝트: 복제가 실패하면 오류를 보이고 이번에 만든 폴더를 되돌린다', async () => {
  const fx = makeProjectFixture(SEED)
  const missingUrl = pathToFileURL(join(fx.base, 'no-such-repo.git')).href
  const { app, page } = await launchProjectApp(fx, { fakeOrca: true })
  try {
    await page.getByRole('button', { name: '새 프로젝트', exact: true }).click()
    await page.locator('#dlg-pname').fill('Fresh App')
    await page.getByRole('button', { name: '저장소 추가' }).click()
    await page.getByText('URL에서 복제...', { exact: true }).click()
    const cloneDlg = page.getByRole('dialog', { name: 'URL에서 복제' })
    await cloneDlg.locator('#dlg-clone-url').fill(missingUrl)
    await cloneDlg.locator('#dlg-clone-add').click()
    await expect(cloneDlg).toBeHidden()
    await page.locator('#dlg-ok').click()

    // 오류가 보이고 대화상자는 닫히지 않는다. 실패한 항목은 다시 예정 상태로 돌아간다.
    await expect(page.locator('#dlg-pform-error')).toContainText('복제하지 못했습니다')
    await expect(page.locator(dialog)).toBeVisible()
    await expect(page.locator('tr[data-repo]')).toContainText('실패')
    // 프로젝트 폴더와 받던 저장소 폴더가 모두 없다.
    expect(exists(join(fx.workspaces, 'Fresh App'))).toBe(false)
    expect(readProjects(fx).map((project) => project.name)).toEqual(['Nimbus', 'Zeta'])

    await page.getByRole('button', { name: '취소' }).click()
    await expect(page.locator('#dialog')).toBeHidden()
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('프로젝트 편집: 경로는 읽기 전용이고, 저장소를 더하고 이름을 바꿔 저장한다', async () => {
  const fx = makeProjectFixture(SEED)
  const { app, page } = await launchProjectApp(fx, {
    env: { GRAPH_PI_E2E_PICK_FOLDERS: JSON.stringify([fx.repoB]) },
  })
  try {
    await page.getByRole('button', { name: 'Nimbus 편집' }).click()
    await expect(page.locator('#dialog .dialog > h2')).toHaveText('프로젝트 편집')
    await expect(page.locator('#dlg-pname')).toHaveValue('Nimbus')
    // 편집에서는 경로를 바꿀 수 없고 폴더 선택 버튼도 없다.
    await expect(page.locator('#dlg-pfolder')).toHaveValue(join(fx.workspaces, 'nimbus'))
    await expect(page.locator('#dlg-pfolder')).toHaveAttribute('readonly', '')
    await expect(page.locator('#dlg-pfolder-pick')).toHaveCount(0)

    // 워크트리가 쓰는 저장소는 `삭제` 가 꺼지고 이유가 보인다(결정 11).
    const used = page.locator('tr[data-repo]', { hasText: 'repo-a' })
    await expect(used).toContainText('워크트리 1개가 사용 중이라 제거할 수 없습니다')
    await expect(page.getByRole('button', { name: 'repo-a 삭제' })).toBeDisabled()

    // 저장소를 더한다(폴더 찾아보기).
    await page.getByRole('button', { name: '저장소 추가' }).click()
    await page.getByText('폴더 찾아보기...', { exact: true }).click()
    await expect(page.locator('tr[data-repo]')).toHaveCount(2)
    await expect(page.locator('tr[data-repo]', { hasText: 'repo-b' })).toContainText('기존 폴더')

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
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('프로젝트 편집: 마지막 저장소는 뺄 수 없다', async () => {
  await withProjectApp(SEED, async (page, fx) => {
    await page.getByRole('button', { name: 'Zeta 편집' }).click()
    await page.getByRole('button', { name: 'repo-b 삭제' }).click()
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

test('프로젝트 삭제: 프로젝트 폴더를 통째로 지우고 바깥 저장소는 남긴다', async () => {
  await withProjectApp(DELETE_SEED, async (page, fx) => {
    await page.getByRole('button', { name: 'Keep 편집' }).click()
    await page.locator('#dlg-pedit-delete').click()
    await expect(page.locator(dialog)).not.toContainText('notes.txt')
    await page.locator('#dlg-pdel-name').fill('Keep')
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden()
    expect(exists(`${fx.workspaces}/keep`)).toBe(false)
    expect(exists(fx.repoB)).toBe(true)
    await expect.poll(() => readProjects(fx).map((project) => project.id)).not.toContain('p-keep')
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
