/**
 * 사이드바 프로젝트 트리·그룹 편집(이름·메모만, 프로젝트 이동 없음)·그룹 삭제(결정 9·24, ADR-0014, 단위 18). 프로젝트에 속하지 않은 그룹은 시작할 때 지워지므로 시드하지 않는다(e2e/loose-groups.spec.ts).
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

test('사이드바는 프로젝트 ⊃ 그룹을 보이고(`프로젝트 없음` 구역은 없다), 고른 프로젝트를 따라 `전체` 방이 바뀐다', async () => {
  await withProjectApp(SEED, async (page) => {
    await expect(page.locator('.sidebar .side-head').first()).toContainText('프로젝트')
    await expect(page.getByRole('button', { name: '새 그룹', exact: true })).toHaveCount(0) // 사용자가 그룹을 만들지 않는다(결정 7).
    await expect(page.locator('.proj-head[data-proj="p1"] b')).toHaveText('1')
    await expect(page.locator('.proj[data-proj="p1"] .grp[data-group="g1"]')).toBeVisible()
    await expect(page.locator('.proj[data-proj="p2"] .grp[data-group="g2"]')).toBeVisible()
    // 이름 있는 프로젝트가 보인 뒤에 확인한다(사이드바가 아직 비어 있어서 통과하는 일을 막는다).
    await expect(page.locator('aside.sidebar')).not.toContainText('프로젝트 없음')

    // 프로젝트 줄은 `aria-pressed` 로 선택을 알리고, 사이드바의 `aria-current` 는 선택한 그룹·워크트리·세션 하나뿐이다.
    await expect(page.locator('.proj-head[data-proj="p1"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#room-who')).toHaveText('Nimbus')

    // 다른 프로젝트의 그룹을 고르면 그 프로젝트가 선택된다(방도 따라 바뀐다).
    await page.locator('.grp[data-group="g2"] .grp-head').click()
    await expect(page.locator('.proj-head[data-proj="p2"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.proj-head[data-proj="p1"]')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('#room-who')).toHaveText('Zeta')
    await expect(page.locator('.sidebar [aria-current="true"]')).toHaveCount(1)

    // 프로젝트 줄을 누르면 그 프로젝트가 선택된다.
    await page.locator('.proj-head[data-proj="p1"]').click()
    await expect(page.locator('#room-who')).toHaveText('Nimbus')
  })
})

test('프로젝트 그룹은 자기 워크트리만 보이고, 앱이 만든 폴더 저장소는 보이지 않는다', async () => {
  await withProjectApp(SEED, async (page) => {
    await page.locator('.grp[data-group="g1"] .grp-head').click()
    const rows = page.locator('.grp[data-group="g1"] .wt-row')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('login · feat/login')

    await expect(page.locator('.sidebar')).not.toContainText('pay · feat/pay') // 다른 프로젝트 그룹의 워크트리는 선택하지 않은 그룹에 펼치지 않는다.
    // 프로젝트 `Nimbus` 의 작업 폴더 저장소(rF)와 그 메인 워크트리는 어느 목록에도 없다.
    await expect(page.locator('.sidebar')).not.toContainText('nimbus · main')
    await expect(page.locator('.sidebar')).not.toContainText('nimbus-folder')
  })
})

test('그룹 편집에는 이름·메모만 있다: 프로젝트 선택과 부모 저장소 입력이 없고, 저장하면 소속 프로젝트는 그대로다', async () => {
  await withProjectApp(SEED, async (page, fx) => {
    const before = readGroups(fx).find((group) => group.id === 'g1')
    await page.getByRole('button', { name: '로그인 그룹 편집' }).click()
    const edit = page.locator(dialog)
    await expect(edit.locator('#dlg-gedit')).toHaveValue('로그인')
    await expect(edit.locator('#dlg-gnote')).toBeVisible()
    await expect(edit.locator('select')).toHaveCount(0)
    await expect(edit.getByRole('combobox')).toHaveCount(0)
    await expect(edit.locator('#dlg-gproject')).toHaveCount(0)
    await expect(edit.locator('#dlg-grepo')).toHaveCount(0)
    await expect(edit).not.toContainText('부모 저장소')
    await expect(edit).not.toContainText('프로젝트 없음')
    await expect(edit.locator('#dlg-gmove-note')).toHaveCount(0)

    await edit.locator('#dlg-gedit').fill('인증')
    await edit.locator('#dlg-gnote').fill('새 메모')
    await page.locator('#dlg-ok').click()
    await expect(page.locator('#dialog')).toBeHidden()
    await expect(page.locator('.proj[data-proj="p1"] .grp[data-group="g1"] .grp-name')).toHaveText('인증')
    await expect.poll(() => readGroups(fx).find((group) => group.id === 'g1')?.name).toBe('인증')
    const after = readGroups(fx).find((group) => group.id === 'g1')
    expect(after?.note).toBe('새 메모')
    expect(after?.projectId).toBe('p1')
    expect(after?.hubCwd).toBe(before?.hubCwd)
  })
})

test('그룹 삭제: 워크트리가 없으면 그룹이 지워지고, Orca 가 지우지 못하면 오류를 보이며 그룹을 남긴다', async () => {
  const seed: SeedOptions = { ...SEED, groups: (fx) => [...SEED.groups(fx), { id: 'g0', name: '메모', projectId: 'p1', note: '임시' }] }
  await withProjectApp(seed, async (page, fx) => {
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

// AI-04: 질문 대기는 선택하지 않은 그룹·프로젝트의 머리에도 보인다. 상태 파일을 앱을 띄우기 전에 심고(그룹 g2·프로젝트 p2), 띄운 뒤 다른 그룹(g1)의 상태 파일을 새로 만든다.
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

test('선택하지 않은 그룹·프로젝트 머리에도 질문 대기 수가 보이고, `전체` 줄은 고른 프로젝트의 합을 센다(AI-04)', async () => {
  const fx = makeProjectFixture(SEED)
  // g2(프로젝트 p2): 대기 1 + 답한 질문 1(세지 않는다). p2 의 봇 질문 대기 1. g1(선택된 그룹, 프로젝트 p1)은 질문 없음.
  writeJsonl(join(fx.workspaces, 'zeta', 'group_g2', '.graph-pi', 'state.jsonl'), [question({ groupId: 'g2' }, 'q-g2-open', 1, 'pending'), question({ groupId: 'g2' }, 'q-g2-done', 2, 'answered')])
  writeJsonl(join(fx.workspaces, 'zeta', 'root', '.graph-pi', 'state.jsonl'), [question({ projectId: 'p2' }, 'q-p2-bot', 1, 'pending')])
  const { app, page } = await launchProjectApp(fx)
  try {
    const wait = { timeout: 10_000 }
    const groupBadge = (id: string) => page.locator(`.grp[data-group="${id}"] .grp-head .grp-q`)
    const projectBadge = (id: string) => page.locator(`.proj-head[data-proj="${id}"] .grp-q`)
    const allBadge = page.locator('#chat-all .grp-q')
    await expect(groupBadge('g2')).toHaveText('질문 1', wait)
    await expect(groupBadge('g2')).toHaveAttribute('title', '답을 기다리는 질문 1건')
    await expect(projectBadge('p2')).toHaveText('질문 2', wait) // 그룹 1 + 프로젝트 봇 질문 1
    await expect(groupBadge('g1')).toHaveCount(0)
    await expect(projectBadge('p1')).toHaveCount(0)

    // `전체` 줄의 수는 방을 따로 열지 않아도 고른 프로젝트의 합이다(p1 = 0, p2 = 2). 모든 프로젝트의 합이 아니다.
    await expect(allBadge).toHaveCount(0)
    await page.locator('.proj-head[data-proj="p2"]').click()
    await expect(allBadge).toHaveAttribute('data-question-count', '2', wait)

    // 앱이 떠 있는 동안 다른 프로젝트(p1)의 그룹에 질문이 생기면 주기 동기화가 그 그룹 머리와 그 프로젝트 머리에 보인다. 고른 프로젝트(p2)의 합에는 들어가지 않는다.
    writeJsonl(join(fx.workspaces, 'nimbus', 'group_g1', '.graph-pi', 'state.jsonl'), [question({ groupId: 'g1' }, 'q-g1-open', 1, 'pending')])
    await expect(groupBadge('g1')).toHaveText('질문 1', { timeout: 15_000 })
    await expect(projectBadge('p1')).toHaveText('질문 1')
    await expect(allBadge).toHaveAttribute('data-question-count', '2')

    // 상태 파일이 앱 밖에서 지워지면 질문도 없다. 옛 수가 머리에 굳지 않는다.
    rmSync(join(fx.workspaces, 'nimbus', 'group_g1', '.graph-pi', 'state.jsonl'))
    await expect(groupBadge('g1')).toHaveCount(0, { timeout: 15_000 })
    await expect(projectBadge('p1')).toHaveCount(0)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('질문 카드에서 답하면 그룹·프로젝트 머리의 수와 `전체` 줄의 수가 따라 줄어든다(AI-04)', async () => {
  const fx = makeProjectFixture(SEED)
  writeJsonl(join(fx.workspaces, 'zeta', 'group_g2', '.graph-pi', 'state.jsonl'), [question({ groupId: 'g2' }, 'q-g2-open', 1, 'pending')])
  writeJsonl(join(fx.workspaces, 'zeta', 'root', '.graph-pi', 'state.jsonl'), [question({ projectId: 'p2' }, 'q-p2-bot', 1, 'pending')])
  const { app, page } = await launchProjectApp(fx)
  try {
    const wait = { timeout: 10_000 }
    const groupBadge = page.locator('.grp[data-group="g2"] .grp-head .grp-q')
    const projectBadge = page.locator('.proj-head[data-proj="p2"] .grp-q')
    const allBadge = page.locator('#chat-all .grp-q')

    // 방은 선택한 프로젝트(p2)의 그룹·봇 질문을 함께 보인다.
    await page.locator('.proj-head[data-proj="p2"]').click()
    await expect(allBadge).toHaveAttribute('data-question-count', '2', wait)
    await expect(projectBadge).toHaveText('질문 2', wait)

    // 그룹 질문에 답하면 그 그룹 머리의 배지가 사라지고 프로젝트 합과 `전체` 줄의 수가 1 로 준다.
    await page.locator('#room-log [data-question-id="q-g2-open"]').getByRole('button', { name: /web/ }).click()
    await expect(groupBadge).toHaveCount(0, wait)
    await expect(projectBadge).toHaveText('질문 1', wait)
    await expect(allBadge).toHaveAttribute('data-question-count', '1', wait)

    // 봇 질문에 답하면 프로젝트 머리의 배지도 사라지고 `전체` 줄의 수가 0 이 된다.
    await page.locator('#room-log [data-question-id="q-p2-bot"]').getByRole('button', { name: /web/ }).click()
    await expect(projectBadge).toHaveCount(0, wait)
    await expect(allBadge).toHaveCount(0, wait)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

// AI-04 후속: 상태 파일 스키마 버전이 앱과 다르면 그 그룹의 스냅샷은 카드용이 아니다(`availability === 'version-mismatch'`). 카드를 그리지 않으므로 그룹 머리·프로젝트 합·`전체` 줄의 수에도 넣지 않고, 방에도 질문 줄을 만들지 않는다. 같은 그룹의 메시지·명령은 남는다.
test('버전이 다른 그룹의 질문은 그룹·프로젝트 머리와 `전체` 줄·방에 들어가지 않는다(AI-04)', async () => {
  const fx = makeProjectFixture(SEED)
  // g2 레코드의 schemaVersion 2 는 앱이 아는 1 과 달라 카드가 없다. p2 의 봇 질문(프로젝트 범위)은 그대로 센다(D2).
  const mismatched = question({ groupId: 'g2' }, 'q-g2-v2', 1, 'pending') as Record<string, unknown>
  writeJsonl(join(fx.workspaces, 'zeta', 'group_g2', '.graph-pi', 'state.jsonl'), [{ ...mismatched, schemaVersion: 2 }])
  writeJsonl(join(fx.workspaces, 'zeta', 'root', '.graph-pi', 'state.jsonl'), [question({ projectId: 'p2' }, 'q-p2-bot', 1, 'pending')])
  const { app, page } = await launchProjectApp(fx)
  try {
    const wait = { timeout: 10_000 }
    const groupBadge = page.locator('.grp[data-group="g2"] .grp-head .grp-q')
    const projectBadge = page.locator('.proj-head[data-proj="p2"] .grp-q')
    const allBadge = page.locator('#chat-all .grp-q')

    // 그룹 줄이 그려진 것을 먼저 확인한다(빈 화면에서 0 단언이 통과하는 일을 막는다).
    await expect(page.locator('.grp[data-group="g2"] .grp-head')).toContainText('결제', wait)

    // 프로젝트를 고르면 그룹 상태 파일까지 읽는다. 수는 그 때 갱신되고 방에 질문 줄이 그려진다.
    await page.locator('.proj-head[data-proj="p2"]').click()
    await expect(projectBadge).toHaveText('질문 1', wait)
    await expect(groupBadge).toHaveCount(0)

    // 방에도 그 그룹의 질문 줄은 없고, `전체` 줄의 수도 프로젝트 합과 같다.
    await expect(page.locator('#room-log [data-question-id="q-p2-bot"]')).toBeVisible(wait)
    await expect(page.locator('#room-log [data-question-id="q-g2-v2"]')).toHaveCount(0)
    await expect(allBadge).toHaveAttribute('data-question-count', '1', wait)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

// 후속-삭제중질문수: 삭제 중이거나 삭제에 실패한 프로젝트(`deleting !== null`)의 질문은 세지 않는다. 그 그룹을 골라 `harness:snapshot` 이 상태 파일을 다시 읽어 질문 카드가 그려져도 그룹·프로젝트 머리와 `전체` 줄의 수에는 들어가지 않는다(정상 프로젝트는 그대로 센다).
const DELETING_SEED: SeedOptions = {
  ...SEED,
  projects: (fx) => [
    { id: 'p1', name: 'Nimbus', slug: 'nimbus', repos: [fx.repoA], folderRepoId: 'rF' },
    { id: 'p2', name: 'Zeta', slug: 'zeta', repos: [fx.repoB], deleting: { startedAt: AT, lastError: '삭제하지 못했습니다' } },
  ],
}

test('삭제 중·삭제 실패 프로젝트의 질문은 그룹·프로젝트 머리와 `전체` 줄의 수에 들어가지 않는다(후속-삭제중질문수)', async () => {
  const fx = makeProjectFixture(DELETING_SEED)
  writeJsonl(join(fx.workspaces, 'nimbus', 'group_g1', '.graph-pi', 'state.jsonl'), [question({ groupId: 'g1' }, 'q-g1-open', 1, 'pending')])
  writeJsonl(join(fx.workspaces, 'zeta', 'group_g2', '.graph-pi', 'state.jsonl'), [question({ groupId: 'g2' }, 'q-g2-open', 1, 'pending')])
  writeJsonl(join(fx.workspaces, 'zeta', 'root', '.graph-pi', 'state.jsonl'), [question({ projectId: 'p2' }, 'q-p2-bot', 1, 'pending')])
  const { app, page } = await launchProjectApp(fx)
  try {
    const wait = { timeout: 10_000 }
    const groupBadge = (id: string) => page.locator(`.grp[data-group="${id}"] .grp-head .grp-q`)
    const projectBadge = (id: string) => page.locator(`.proj-head[data-proj="${id}"] .grp-q`)
    const allBadge = page.locator('#chat-all .grp-q')

    // 정상 프로젝트 p1 과 그룹 g1 은 그대로 센다(뒤의 0 단언이 빈 화면에서 통과하지 않게 먼저 확인한다).
    await expect(groupBadge('g1')).toHaveText('질문 1', wait)
    await expect(projectBadge('p1')).toHaveText('질문 1')
    await expect(allBadge).toHaveAttribute('data-question-count', '1', wait)

    // 삭제 실패 프로젝트 p2 의 그룹 g2 를 고르면 `harness:snapshot` 이 그 상태 파일을 읽어 질문 카드가 그려진다.
    await page.locator('.grp[data-group="g2"] .grp-head').click()
    await expect(page.locator('#room-log [data-question-id="q-g2-open"]')).toBeVisible(wait)
    // 대기 중인 질문이 있고 카드도 그려지지만, 삭제 중인 프로젝트라 그룹·프로젝트 머리와 `전체` 수에는 넣지 않는다.
    await expect(groupBadge('g2')).toHaveCount(0)
    await expect(projectBadge('p2')).toHaveCount(0)
    await expect(allBadge).toHaveCount(0)
    // 정상 프로젝트의 수는 그대로다.
    await expect(groupBadge('g1')).toHaveText('질문 1')
    await expect(projectBadge('p1')).toHaveText('질문 1')
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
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
  writeJsonl(join(fx.workspaces, 'nimbus', 'group_g1', '.graph-pi', 'state.jsonl'), many({ groupId: 'g1' }, 'q-g1', 12))
  writeJsonl(join(fx.workspaces, 'zeta', 'group_g2', '.graph-pi', 'state.jsonl'), many({ groupId: 'g2' }, 'q-g2', 12))
  writeJsonl(join(fx.workspaces, 'zeta', 'root', '.graph-pi', 'state.jsonl'), many({ projectId: 'p2' }, 'q-p2', 3))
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
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})
