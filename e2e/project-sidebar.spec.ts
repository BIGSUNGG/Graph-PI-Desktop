/**
 * 사이드바 프로젝트 트리·`프로젝트 없음` 구역·그룹 편집(옮기기)·그룹 삭제(결정 9·17·24, 단위 18).
 * 격리 데이터와 진짜 git 저장소를 쓴다(공용 시드: e2e/project-fixture.ts). Orca CLI 는 없는 파일이라 호출이 결정적으로 실패한다.
 */
import { expect, test } from '@playwright/test'
import { defaultOrca, readGroups, withProjectApp, type SeedOptions } from './project-fixture.ts'

const dialog = '#dialog .dialog'

const SEED: SeedOptions = {
  projects: (fx) => [
    { id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA], folderRepoId: 'rF' },
    { id: 'p2', name: 'Zeta', slug: 'zeta', repos: [fx.repoB] },
  ],
  groups: () => [
    { id: 'g1', name: '로그인', projectId: 'p1', worktreeIds: ['wtA1'] },
    { id: 'g2', name: '결제', projectId: 'p2', worktreeIds: ['wtB1'] },
    { id: 'g0', name: '메모', projectId: null, note: '임시' },
  ],
  // 앱이 만든 폴더 저장소(rF)는 사용자의 저장소가 아니라서 목록에 보이면 안 된다.
  orca: (fx) => {
    const base = defaultOrca(fx)
    return {
      projects: [...base.projects, { id: 'oF', displayName: 'nimbus-folder', path: `${fx.workspaces}/nimbus`, repoIds: ['rF'] }],
      worktrees: [
        ...base.worktrees,
        { id: 'wtF', displayName: 'nimbus', branch: 'main', path: `${fx.workspaces}/nimbus`, repoId: 'rF', parentWorktreeId: null, isMainWorktree: true },
      ],
    }
  },
  lastProjectId: 'p1',
}

test('사이드바는 프로젝트 ⊃ 그룹과 `프로젝트 없음` 구역을 보이고, 고른 프로젝트를 따라 Bots 방이 바뀐다', async () => {
  await withProjectApp(SEED, async (page) => {
    await expect(page.locator('.sidebar .side-head').first()).toContainText('프로젝트')
    await expect(page.getByRole('button', { name: '새 그룹', exact: true })).toHaveCount(0) // 사용자가 그룹을 만들지 않는다(결정 7).
    await expect(page.locator('.proj-head[data-proj="p1"] b')).toHaveText('1')
    await expect(page.locator('.proj[data-proj="p1"] .grp[data-group="g1"]')).toBeVisible()
    await expect(page.locator('.proj[data-proj="p2"] .grp[data-group="g2"]')).toBeVisible()
    const none = page.locator('.proj.proj-none')
    await expect(none.locator('.proj-head')).toContainText('프로젝트 없음')
    await expect(none.locator('.grp[data-group="g0"]')).toBeVisible()

    // 프로젝트 줄은 `aria-pressed` 로 선택을 알리고, 사이드바의 `aria-current` 는 선택한 그룹·워크트리·세션 하나뿐이다.
    await expect(page.locator('.proj-head[data-proj="p1"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#bots-who')).toHaveText('Nimbus')

    // 다른 프로젝트의 그룹을 고르면 그 프로젝트가 선택된다(방도 따라 바뀐다).
    await page.locator('.grp[data-group="g2"] .grp-head').click()
    await expect(page.locator('.proj-head[data-proj="p2"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.proj-head[data-proj="p1"]')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('#bots-who')).toHaveText('Zeta')
    await expect(page.locator('.sidebar [aria-current="true"]')).toHaveCount(1)

    // `프로젝트 없음` 그룹을 골라도 선택된 프로젝트는 그대로다.
    await page.locator('.grp[data-group="g0"] .grp-head').click()
    await expect(page.locator('.proj-head[data-proj="p2"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#bots-who')).toHaveText('Zeta')

    // 프로젝트 줄을 누르면 그 프로젝트가 선택된다.
    await page.locator('.proj-head[data-proj="p1"]').click()
    await expect(page.locator('#bots-who')).toHaveText('Nimbus')
  })
})

test('프로젝트 그룹은 자기 워크트리만, 프로젝트 없음 그룹은 나머지를 보이고, 앱이 만든 폴더 저장소는 보이지 않는다', async () => {
  await withProjectApp(SEED, async (page) => {
    await page.locator('.grp[data-group="g1"] .grp-head').click()
    const rows = page.locator('.grp[data-group="g1"] .wt-row')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('login · feat/login')

    await page.locator('.grp[data-group="g0"] .grp-head').click()
    const loose = page.locator('.grp[data-group="g0"] .wt-row')
    await expect(loose).toHaveCount(2)
    await expect(page.locator('.grp[data-group="g0"]')).toContainText('login · feat/login')
    await expect(page.locator('.grp[data-group="g0"]')).toContainText('pay · feat/pay')
    // 프로젝트 `Nimbus` 의 작업 폴더 저장소(rF)와 그 메인 워크트리는 어느 목록에도 없다.
    await expect(page.locator('.sidebar')).not.toContainText('nimbus · main')
    await expect(page.locator('.sidebar')).not.toContainText('nimbus-folder')
  })
})

test('그룹 편집: 프로젝트를 옮기고, 이름·옮기기 오류는 즉시 보이며 저장을 막는다(결정 17·24)', async () => {
  await withProjectApp(SEED, async (page, fx) => {
    const edit = page.getByRole('button', { name: '메모 그룹 편집' })
    await edit.click()
    await expect(page.locator('#dialog .dialog > h2')).toHaveText('그룹 편집')
    // `프로젝트 없음` 그룹에만 부모 저장소 입력이 있다.
    await expect(page.locator('#dlg-grepo')).toBeVisible()
    await expect(page.locator('#dlg-gfolder')).toHaveCount(0)
    await expect(page.locator('#dlg-gmove-note')).toHaveCount(0) // 프로젝트를 바꾸지 않으면 이동 안내가 없다.

    await page.locator('#dlg-gproject').selectOption('p1')
    await expect(page.locator('#dlg-gmove-note')).toHaveText('그룹 폴더 위치는 바뀌지 않습니다')
    await expect(page.locator('#dlg-grepo-wrap')).toHaveCount(0)
    await expect(page.locator('#dlg-gfolder')).toContainText('이름을 바꾸거나 옮겨도 폴더는 그대로입니다')

    // 옮겨 갈 프로젝트에 같은 이름의 그룹이 있으면 즉시 오류다.
    await page.locator('#dlg-gedit').fill('로그인')
    await expect(page.locator('#dlg-gname-err')).toHaveText('이미 있는 그룹 이름입니다.')
    await expect(page.locator('#dlg-gname-err')).toHaveAttribute('role', 'alert')
    await expect(page.locator('#dlg-ok')).toBeDisabled()
    await page.locator('#dlg-gedit').fill('메모')
    await expect(page.locator('#dlg-ok')).toBeEnabled()

    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(page.locator('.proj[data-proj="p1"] .grp[data-group="g0"]')).toBeVisible()
    await expect(page.locator('.proj.proj-none')).toHaveCount(0) // 비면 구역을 그리지 않는다.
    expect(readGroups(fx).find((group) => group.id === 'g0')?.projectId).toBe('p1')

    // 워크트리가 쓰는 저장소가 대상 프로젝트에 없으면 옮길 수 없다.
    await page.getByRole('button', { name: '로그인 그룹 편집' }).click()
    await page.locator('#dlg-gproject').selectOption('p2')
    await expect(page.locator('#dlg-gproject-err')).toContainText('이동할 수 없습니다: 워크트리가 쓰는 저장소(repo-a)가 Zeta 프로젝트에 없습니다. 프로젝트 편집에서 저장소를 먼저 추가하세요.')
    await expect(page.locator('#dlg-gproject-err')).toHaveAttribute('role', 'alert')
    await expect(page.locator('#dlg-ok')).toBeDisabled()
    await page.locator('#dlg-gproject').selectOption('p1')
    await expect(page.locator('#dlg-gproject-err')).toHaveText('')
    await expect(page.locator('#dlg-ok')).toBeEnabled()
    await page.getByRole('button', { name: '취소' }).click()
    expect(readGroups(fx).find((group) => group.id === 'g1')?.projectId).toBe('p1')
  })
})

test('그룹 편집: `프로젝트 없음` 으로 옮기고 이름을 바꿔도 그룹 폴더는 그대로다', async () => {
  await withProjectApp(SEED, async (page, fx) => {
    const before = readGroups(fx).find((group) => group.id === 'g2')
    await page.getByRole('button', { name: '결제 그룹 편집' }).click()
    await page.locator('#dlg-gproject').selectOption('')
    await expect(page.locator('#dlg-gproject-err')).toHaveText('')
    await page.locator('#dlg-gedit').fill('정산')
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(page.locator('.proj.proj-none .grp[data-group="g2"] .grp-name')).toHaveText('정산')
    await expect.poll(() => readGroups(fx).find((group) => group.id === 'g2')?.projectId).toBeNull()
    const after = readGroups(fx).find((group) => group.id === 'g2')
    expect(after?.name).toBe('정산')
    expect(after?.hubCwd).toBe(before?.hubCwd)
  })
})

test('그룹 삭제: 워크트리가 없으면 그룹이 지워지고, Orca 가 지우지 못하면 오류를 보이며 그룹을 남긴다', async () => {
  await withProjectApp(SEED, async (page, fx) => {
    await page.getByRole('button', { name: '메모 그룹 편집' }).click()
    await page.locator('#dlg-gedit-delete').click()
    await expect(page.locator('#dialog .dialog > h2')).toHaveText('그룹 삭제')
    await expect(page.locator(dialog)).toContainText('워크트리 없음')
    await expect(page.getByRole('button', { name: '취소' })).toBeFocused() // 파괴 동작이라 첫 포커스는 `취소`.
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(page.locator('.grp[data-group="g0"]')).toHaveCount(0)
    expect(readGroups(fx).map((group) => group.id)).not.toContain('g0')

    await page.getByRole('button', { name: '로그인 그룹 편집' }).click()
    await page.locator('#dlg-gedit-delete').click()
    await expect(page.locator(dialog)).toContainText('이 그룹의 워크트리 1개가 Orca에서 함께 삭제됩니다')
    await expect(page.locator(dialog)).toContainText('login')
    await page.locator('#dlg-ok').click()
    await expect(page.locator(dialog).getByRole('alert')).toBeVisible()
    await expect(page.locator('#dialog')).toBeVisible() // 실패하면 닫지 않는다.
    await page.getByRole('button', { name: '취소' }).click()
    expect(readGroups(fx).map((group) => group.id)).toContain('g1')
  })
})
