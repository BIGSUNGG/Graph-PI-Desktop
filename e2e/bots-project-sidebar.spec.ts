/**
 * 사이드바 프로젝트 트리·`프로젝트 없음` 구역·그룹 편집(옮기기)·그룹 삭제(결정 9·17·24, 단위 18).
 * 격리 데이터와 진짜 git 저장소를 쓴다(공용 시드: e2e/project-fixture.ts). Orca CLI 는 없는 파일이라 호출이 결정적으로 실패한다.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { defaultOrca, launchProjectApp, makeProjectFixture, readGroups, withProjectApp, type SeedOptions } from './project-fixture.ts'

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

// AI-04: 질문 대기는 선택하지 않은 그룹·프로젝트의 머리에도 보인다. 상태 파일을 앱을 띄우기 전에 심고(그룹 g2·프로젝트 p2), 띄운 뒤 `프로젝트 없음` 그룹의 상태 파일을 새로 만든다.
const AT = '2026-12-06T10:00:00.000Z'

function writeJsonl(file: string, records: unknown[]): void {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, `${records.map((record) => JSON.stringify(record)).join('\n')}\n`)
}

function question(scope: { groupId: string } | { projectId: string }, id: string, seq: number, status: 'pending' | 'answered'): unknown {
  return {
    type: 'question',
    id,
    ...scope,
    seq,
    at: AT,
    schemaVersion: 1,
    writer: 'fixture',
    sessionId: 'sess-asker',
    sequence: 1,
    questions: [{ header: '저장소', question: '어느 저장소에 만들까요?', multiSelect: false, options: [{ label: 'web', description: '프런트엔드' }] }],
    status,
    answer: status === 'answered' ? { 0: ['web'] } : null,
    createdAt: AT,
    deliveredAt: null,
    answeredAt: status === 'answered' ? AT : null,
    answerAppliedAt: null,
  }
}

test('선택하지 않은 그룹·프로젝트 머리에도 질문 대기 수가 보이고, Bots 탭은 고른 프로젝트의 합을 센다(AI-04)', async () => {
  const fx = makeProjectFixture(SEED)
  // g2(프로젝트 p2): 대기 1 + 답한 질문 1(세지 않는다). p2 의 봇 질문 대기 1. g1(선택된 그룹, 프로젝트 p1)은 질문 없음.
  writeJsonl(join(fx.data, 'groups', 'g2', 'state.jsonl'), [question({ groupId: 'g2' }, 'q-g2-open', 1, 'pending'), question({ groupId: 'g2' }, 'q-g2-done', 2, 'answered')])
  writeJsonl(join(fx.data, 'projects', 'p2', 'state.jsonl'), [question({ projectId: 'p2' }, 'q-p2-bot', 1, 'pending')])
  const { app, page } = await launchProjectApp(fx)
  try {
    const wait = { timeout: 10_000 }
    const groupBadge = (id: string) => page.locator(`.grp[data-group="${id}"] .grp-head .grp-q`)
    const projectBadge = (id: string) => page.locator(`.proj-head[data-proj="${id}"] .grp-q`)
    const botsTab = page.locator('.nav-item[data-view="bots"] b')

    // 선택은 g1(p1)이다. 다른 프로젝트의 그룹 머리와 프로젝트 머리에 대기 수가 보인다.
    await expect(groupBadge('g2')).toHaveText('질문 1', wait)
    await expect(groupBadge('g2')).toHaveAttribute('title', '답을 기다리는 질문 1건')
    await expect(projectBadge('p2')).toHaveText('질문 2', wait) // 그룹 1 + 프로젝트 봇 질문 1
    await expect(groupBadge('g1')).toHaveCount(0)
    await expect(projectBadge('p1')).toHaveCount(0)
    await expect(page.locator('.proj.proj-none .proj-head .grp-q')).toHaveCount(0) // 구역 머리에는 붙이지 않는다.

    // Bots 탭 수는 방을 열지 않아도 고른 프로젝트의 합이다(p1 = 0, p2 = 2). 모든 프로젝트의 합이 아니다.
    await expect(botsTab).toHaveText('0')
    await page.locator('.proj-head[data-proj="p2"]').click()
    await expect(botsTab).toHaveText('2', wait)

    // 앱이 떠 있는 동안 `프로젝트 없음` 그룹에 질문이 생기면 주기 동기화가 그 그룹 머리에 보인다. 프로젝트 합에는 들어가지 않는다.
    writeJsonl(join(fx.data, 'groups', 'g0', 'state.jsonl'), [question({ groupId: 'g0' }, 'q-g0-open', 1, 'pending')])
    await expect(groupBadge('g0')).toHaveText('질문 1', { timeout: 15_000 })
    await expect(projectBadge('p1')).toHaveCount(0)
    await expect(botsTab).toHaveText('2')

    // 상태 파일이 앱 밖에서 지워지면 질문도 없다. 옛 수가 머리에 굳지 않는다.
    rmSync(join(fx.data, 'groups', 'g0', 'state.jsonl'))
    await expect(groupBadge('g0')).toHaveCount(0, { timeout: 15_000 })
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true })
  }
})

test('질문 카드에서 답하면 그룹·프로젝트 머리의 수와 Bots 탭 수가 따라 줄어든다(AI-04)', async () => {
  const fx = makeProjectFixture(SEED)
  writeJsonl(join(fx.data, 'groups', 'g2', 'state.jsonl'), [question({ groupId: 'g2' }, 'q-g2-open', 1, 'pending')])
  writeJsonl(join(fx.data, 'projects', 'p2', 'state.jsonl'), [question({ projectId: 'p2' }, 'q-p2-bot', 1, 'pending')])
  const { app, page } = await launchProjectApp(fx)
  try {
    const wait = { timeout: 10_000 }
    const groupBadge = page.locator('.grp[data-group="g2"] .grp-head .grp-q')
    const projectBadge = page.locator('.proj-head[data-proj="p2"] .grp-q')
    const botsTab = page.locator('.nav-item[data-view="bots"] b')

    // 방은 선택한 프로젝트(p2)의 그룹·봇 질문을 함께 보인다.
    await page.locator('.proj-head[data-proj="p2"]').click()
    await expect(botsTab).toHaveText('2', wait)
    await expect(projectBadge).toHaveText('질문 2', wait)

    // 그룹 질문에 답하면 그 그룹 머리의 배지가 사라지고 프로젝트 합과 Bots 탭이 1 로 준다.
    await page.locator('#bots-log [data-question-id="q-g2-open"]').getByRole('button', { name: /web/ }).click()
    await expect(groupBadge).toHaveCount(0, wait)
    await expect(projectBadge).toHaveText('질문 1', wait)
    await expect(botsTab).toHaveText('1', wait)

    // 봇 질문에 답하면 프로젝트 머리의 배지도 사라지고 Bots 탭이 0 이 된다.
    await page.locator('#bots-log [data-question-id="q-p2-bot"]').getByRole('button', { name: /web/ }).click()
    await expect(projectBadge).toHaveCount(0, wait)
    await expect(botsTab).toHaveText('0', wait)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true })
  }
})

// 긴 이름과 두 자리 수에서도 `질문 N` 은 머리 안에 온전히 보이고 ⋯·워크트리 수와 겹치지 않는다(사이드바 폭은 고정이다).
const LONG = '긴이름'.repeat(20)
const LONG_SEED: SeedOptions = {
  ...SEED,
  projects: (fx) => [
    { id: 'p1', name: `${LONG}1`, slug: 'nimbus', repos: [fx.repoA], folderRepoId: 'rF' },
    { id: 'p2', name: `${LONG}2`, slug: 'zeta', repos: [fx.repoB] },
  ],
  groups: () => [
    { id: 'g1', name: `${LONG}가`, projectId: 'p1', worktreeIds: ['wtA1'] },
    { id: 'g2', name: `${LONG}나`, projectId: 'p2', worktreeIds: ['wtB1'] },
    { id: 'g0', name: '메모', projectId: null, note: '임시' },
  ],
}

async function boxOf(locator: Locator): Promise<{ left: number; right: number }> {
  const box = await locator.boundingBox()
  if (box === null) throw new Error('화면에 그려지지 않았다')
  return { left: box.x, right: box.x + box.width }
}

test('긴 그룹·프로젝트 이름과 두 자리 수에서도 `질문 N` 배지가 머리 안에 보이고 다른 요소와 겹치지 않는다(AI-04)', async () => {
  const fx = makeProjectFixture(LONG_SEED)
  const many = (scope: { groupId: string } | { projectId: string }, prefix: string, count: number): unknown[] =>
    Array.from({ length: count }, (_, index) => question(scope, `${prefix}-${String(index)}`, index + 1, 'pending'))
  writeJsonl(join(fx.data, 'groups', 'g1', 'state.jsonl'), many({ groupId: 'g1' }, 'q-g1', 12))
  writeJsonl(join(fx.data, 'groups', 'g2', 'state.jsonl'), many({ groupId: 'g2' }, 'q-g2', 12))
  writeJsonl(join(fx.data, 'projects', 'p2', 'state.jsonl'), many({ projectId: 'p2' }, 'q-p2', 3))
  const { app, page } = await launchProjectApp(fx)
  try {
    const wait = { timeout: 10_000 }
    const sidebar = await (async () => {
      await expect(page.locator('.grp[data-group="g2"] .grp-head .grp-q')).toHaveText('질문 12', wait)
      return boxOf(page.locator('.sidebar'))
    })()
    // 선택한 그룹 g1(워크트리 수 `b` 가 있다)·선택하지 않은 g2, 프로젝트 p1(12)·p2(15).
    const heads: { head: Locator; badge: Locator; edit: Locator; count: Locator | null; text: string }[] = [
      { head: page.locator('.grp[data-group="g1"] .grp-head'), badge: page.locator('.grp[data-group="g1"] .grp-head .grp-q'), edit: page.locator('.grp[data-group="g1"] .grp-edit'), count: page.locator('.grp[data-group="g1"] .grp-head b'), text: '질문 12' },
      { head: page.locator('.grp[data-group="g2"] .grp-head'), badge: page.locator('.grp[data-group="g2"] .grp-head .grp-q'), edit: page.locator('.grp[data-group="g2"] .grp-edit'), count: null, text: '질문 12' },
      { head: page.locator('.proj-head[data-proj="p1"]'), badge: page.locator('.proj-head[data-proj="p1"] .grp-q'), edit: page.locator('.proj[data-proj="p1"] .proj-edit'), count: page.locator('.proj-head[data-proj="p1"] b'), text: '질문 12' },
      { head: page.locator('.proj-head[data-proj="p2"]'), badge: page.locator('.proj-head[data-proj="p2"] .grp-q'), edit: page.locator('.proj[data-proj="p2"] .proj-edit'), count: page.locator('.proj-head[data-proj="p2"] b'), text: '질문 15' },
    ]
    for (const { head, badge, edit, count, text } of heads) {
      await expect(badge).toHaveText(text, wait)
      await expect(badge).toBeVisible()
      const [h, q, e] = [await boxOf(head), await boxOf(badge), await boxOf(edit)]
      expect(q.left, `${text}: 머리 왼쪽 안`).toBeGreaterThanOrEqual(h.left)
      expect(q.right, `${text}: 머리 오른쪽 안`).toBeLessThanOrEqual(h.right + 0.5)
      expect(q.right, `${text}: 사이드바 안`).toBeLessThanOrEqual(sidebar.right + 0.5)
      expect(q.right, `${text}: ⋯ 버튼과 겹치지 않음`).toBeLessThanOrEqual(e.left + 0.5)
      if (count !== null) {
        await expect(count).toBeVisible()
        expect(q.right, `${text}: 수 \`b\` 와 겹치지 않음`).toBeLessThanOrEqual((await boxOf(count)).left + 0.5)
      }
    }
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true })
  }
})
