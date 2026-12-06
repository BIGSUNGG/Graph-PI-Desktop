/**
 * 대장 UX-08 "사이드바 접근성".
 *
 * ① 선택은 `aria-current` 하나로만 알린다 — 그룹 머리·워크트리·세션 중 어느 하나만 갖고, 사이드바 전체에서 하나뿐이다.
 * ② 그룹 머리 버튼이 실제 펼침·접힘을 `aria-expanded` 로 알린다. 비활성 그룹을 선택하면 그 목록도 함께 펼쳐진다.
 * ③ 상태 점은 색만이 아니라 `.visually-hidden` 문구로 읽힌다. 질문 대기의 숨김 문구는 행에 한 번 붙고 `?` 기호는 이름에 없다.
 * ④ `+` 버튼을 역할·이름으로 찾을 수 있다(`aria-label`).
 * ⑤ 워크트리 수를 모르는 상태(비활성 그룹·Orca 미연결)는 `0` 을 그리지 않는다.
 * ⑥ 장식 글자(`▾`/`⋯`)는 화면에 남되 접근 가능한 이름에서는 빠진다(`aria-hidden`).
 *
 * 시드는 다른 스펙과 같은 방식이다: 임시 `GRAPH_PI_DATA_DIR`/`PI_SESSIONS_DIR` + `groups.json`/`orca.json`.
 * 세션 상태는 `src/main/pi/session-file.ts:506-516` 규칙을 따른다(최근 120초 활동 → running).
 * 질문 레코드는 `e2e/live.spec.ts:121-138` 과 같은 모양으로 그룹 상태 파일에 심는다.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'

const SLUG = '-C-Projects-a11y-fixture'

function writeSession(dir: string, stamp: string, id: string, cwd: string, title: string): void {
  mkdirSync(join(dir, SLUG), { recursive: true })
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp, title }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: title } }),
  ]
  writeFileSync(join(dir, SLUG, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

/** 미답 질문 레코드(live.spec.ts:44-77 와 같은 스키마). */
function questionRecord(groupId: string, sessionId: string): string {
  return `${JSON.stringify({
    type: 'question',
    schemaVersion: 1,
    writer: 'hub',
    id: 'ask-a11y',
    groupId,
    seq: 1,
    at: new Date().toISOString(),
    sessionId,
    sequence: 1,
    questions: [
      {
        header: 'API 검증',
        question: '로그인 API 토큰 검증 방식을 골라 주세요.',
        multiSelect: false,
        options: [
          { label: 'JWT Bearer', description: '표준 헤더' },
          { label: '세션 쿠키', description: '서버 저장' },
        ],
      },
    ],
    status: 'pending',
    answer: null,
    createdAt: new Date().toISOString(),
    deliveredAt: null,
    answeredAt: null,
    answerAppliedAt: null,
  })}\n`
}

function group(
  id: string,
  name: string,
  hubSessionId: string,
  hubCwd: string,
  worktreePaths: Record<string, string>,
) {
  return {
    id,
    name,
    note: '',
    parentRepo: hubCwd,
    createdAt: new Date().toISOString(),
    worktreeIds: Object.keys(worktreePaths),
    worktreePaths,
    worktreeTerminals: {},
    worktreeNames: {},
    sessionNames: {},
    hubTerminalId: null,
    hubCwd,
    hubSessionId,
  }
}

test('사이드바가 선택·펼침·상태·이름을 접근성 속성으로 알린다', async () => {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-a11y-'))
  const sessions = join(base, 'sessions')
  const data = join(base, 'data')
  const alphaRepo = join(base, 'alpha-wt')
  const alphaRepo2 = join(base, 'alpha-wt-2')
  const alphaGroupDir = join(data, 'groups', 'alpha')
  const betaGroupDir = join(data, 'groups', 'beta')
  for (const dir of [alphaRepo, alphaRepo2, alphaGroupDir, betaGroupDir]) mkdirSync(dir, { recursive: true })

  // 알파: 워크트리에 붙은 세션 1건(최근 활동 → running) + 허브. 두 번째 워크트리에는 세션이 없다.
  writeSession(sessions, new Date(Date.now() - 5_000).toISOString(), 'alpha-1', alphaRepo, '알파 작업')
  writeSession(sessions, new Date(Date.now() - 600_000).toISOString(), 'alpha-hub', alphaGroupDir, 'Alpha 관리')
  // 베타: 선택하지 않은 그룹. 워크트리 목록을 읽지 않으므로 수를 모른다.
  writeSession(sessions, new Date(Date.now() - 600_000).toISOString(), 'beta-hub', betaGroupDir, 'Beta 관리')

  // 알파 세션에 미답 질문을 심는다(허브 상태 파일이 유일한 출처).
  writeFileSync(join(alphaGroupDir, 'state.jsonl'), questionRecord('alpha', 'alpha-1'))

  writeFileSync(
    join(data, 'groups.json'),
    JSON.stringify({
      version: 1,
      groups: [
        group('alpha', 'Alpha', 'alpha-hub', alphaGroupDir, {
          'wt-alpha-1': alphaRepo,
          'wt-alpha-2': alphaRepo2,
        }),
        group('beta', 'Beta', 'beta-hub', betaGroupDir, {}),
      ],
    }),
  )
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'alpha', view: 'board', listFilter: 'all', inspectorTab: 'goal' }),
  )
  writeFileSync(
    join(data, 'orca.json'),
    JSON.stringify({
      reachable: true,
      projects: [{ id: 'p-alpha', displayName: 'Alpha', path: alphaRepo }],
      worktrees: [
        {
          id: 'wt-alpha-1',
          displayName: 'alpha-1',
          branch: 'main',
          path: alphaRepo,
          repoId: 'p-alpha',
          parentWorktreeId: null,
        },
        {
          id: 'wt-alpha-2',
          displayName: 'alpha-2',
          branch: 'dev',
          path: alphaRepo2,
          repoId: 'p-alpha',
          parentWorktreeId: null,
        },
      ],
      orchestration: null,
    }),
  )

  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: data,
      PI_SESSIONS_DIR: sessions,
      GP_ORCA_FIXTURE: join(data, 'orca.json'),
      NODE_ENV: 'production',
    },
  })

  try {
    const page = await app.firstWindow()
    await page.setViewportSize({ width: 1240, height: 860 })

    const alphaGrp = page.locator('.grp[data-group="alpha"]')
    const alphaHead = alphaGrp.locator('.grp-head')
    const betaGrp = page.locator('.grp[data-group="beta"]')
    const betaHead = betaGrp.locator('.grp-head')
    await expect(alphaHead).toBeVisible({ timeout: 20_000 })

    // ① 첫 화면(선택 없음)에는 aria-current 가 없다.
    await expect(page.locator('.sidebar [aria-current="true"]')).toHaveCount(0)

    // ⑤ 수를 아는 그룹(활성)만 수를 그리고, 모르는 그룹(비활성)은 0 을 그리지 않는다.
    await expect(alphaHead.locator('b')).toHaveText('2')
    await expect(betaHead.locator('b')).toHaveCount(0)
    await expect(betaHead).not.toContainText('0')

    // ④ 사용자가 직접 만드는 `새 그룹` 버튼은 없다(결정 7).
    await expect(page.getByRole('button', { name: '새 그룹', exact: true })).toHaveCount(0)

    // ⑥ 장식 글자는 화면(DOM 텍스트)에는 남고, 접근 가능한 이름에서는 빠진다.
    await expect(alphaHead).toContainText('▾')
    await expect(alphaHead).not.toHaveAccessibleName(/[▾⋯]/u)
    // `⋯` 는 머리 버튼 안이 아니라 형제인 그룹 편집 버튼이다. 글자는 화면에 남고 이름은 `<그룹> 그룹 편집` 이다.
    const alphaEdit = page.locator('.grp[data-group="alpha"] .grp-edit')
    await expect(alphaEdit).toContainText('⋯')
    await expect(alphaEdit).toHaveAccessibleName('Alpha 그룹 편집')
    // 사이드바의 `+` 는 `새 프로젝트` 다.
    await expect(page.locator('.sidebar .side-add')).toHaveAccessibleName('새 프로젝트')

    // `.wt-name` 은 `프로젝트명 · 브랜치` 다(`state/hooks.ts` 의 WorktreeView.repo). 두 워크트리는 같은 프로젝트라 브랜치로 가른다.
    const wtRow = page.locator('.grp[data-group="alpha"] .wt-row', { hasText: '· main' })
    const emptyWtRow = page.locator('.grp[data-group="alpha"] .wt-row', { hasText: '· dev' })
    await expect(wtRow).toBeVisible()
    await expect(emptyWtRow).toBeVisible()
    await expect(wtRow).toContainText('▾')
    await expect(wtRow).not.toHaveAccessibleName(/▾/u)
    // ③ 세션이 없는 워크트리는 집계 상태가 없으므로 숨김 상태 문구도 없다.
    await expect(emptyWtRow.locator('.visually-hidden')).toHaveCount(0)

    // ② 그룹 머리는 실제 펼침 상태를 알린다. 선택이 없을 때 첫 클릭은 "그룹 선택"이라 접히지 않는다
    //    (`Sidebar.tsx` 의 isActive && selection.kind !== 'group' 분기). 두 번째 클릭이 접기다.
    await expect(alphaHead).toHaveAttribute('aria-expanded', 'true')
    await alphaHead.click()
    await expect(alphaHead).toHaveAttribute('aria-expanded', 'true')
    // ① 그룹 자체를 선택한 상태: 그룹 머리 하나만 aria-current 를 갖는다.
    await expect(page.locator('.sidebar [aria-current="true"]')).toHaveCount(1)
    await expect(alphaHead).toHaveAttribute('aria-current', 'true')
    await expect(betaHead).not.toHaveAttribute('aria-current')

    // ② 접기는 접힌 목록이 실제로 사라질 때만 그렇게 알린다(`.grp.is-closed .grp-body{display:none}`).
    await alphaHead.click()
    await expect(alphaHead).toHaveAttribute('aria-expanded', 'false')
    await expect(alphaGrp).toHaveClass(/is-closed/u)
    await expect(alphaGrp.locator('.grp-body')).toBeHidden()
    await alphaHead.click()
    await expect(alphaHead).toHaveAttribute('aria-expanded', 'true')
    await expect(alphaGrp).not.toHaveClass(/is-closed/u)
    await expect(alphaGrp.locator('.grp-body')).toBeVisible()

    const sessionRow = page.locator('.wt-sess-row[data-session="alpha-1"]')
    await expect(sessionRow).toBeVisible()

    // ③ 상태 점은 숨김 텍스트로 읽힌다(워크트리 집계·세션 모두 running).
    await expect(wtRow.locator('.visually-hidden')).toHaveText('실행 중')
    await expect(wtRow).toHaveAccessibleName(/실행 중/u)
    await expect(sessionRow.locator('.visually-hidden').first()).toHaveText('실행 중')
    await expect(sessionRow).toHaveAccessibleName(/실행 중/u)

    // ③ 질문 대기: 행 자체의 숨김 문구는 하나뿐이고(시계 앞), 장식 `?` 는 이름에 없다.
    //    배지의 `Goal · 질문 대기` 는 `SlotBadges` 의 aria-label(수용기준 13)이므로 행 문구와 다른 요소다.
    await expect(sessionRow.locator('.visually-hidden', { hasText: '질문 대기' })).toHaveCount(1)
    await expect(sessionRow).toHaveAccessibleName(/^실행 중 .+ 질문 대기 \d{2}:\d{2}(?: |$)/u)
    await expect(sessionRow).not.toHaveAccessibleName(/\?/u)
    await expect(sessionRow).toHaveAttribute('data-question', 'true')

    // ① 워크트리 행을 고르면 그 행만 aria-current 를 갖는다(펼침 상태를 뜻하는 속성은 없다).
    await wtRow.click()
    await expect(page.locator('.sidebar [aria-current="true"]')).toHaveCount(1)
    await expect(wtRow).toHaveAttribute('aria-current', 'true')
    await expect(alphaHead).not.toHaveAttribute('aria-current')
    await expect(wtRow).not.toHaveAttribute('aria-expanded', /.*/u)

    // ① 세션 행을 고르면 선택이 옮겨가고 이전 행(그룹 머리 포함)에서는 사라진다.
    await sessionRow.click()
    await expect(page.locator('.sidebar [aria-current="true"]')).toHaveCount(1)
    await expect(sessionRow).toHaveAttribute('aria-current', 'true')
    await expect(wtRow).not.toHaveAttribute('aria-current')
    await expect(alphaHead).not.toHaveAttribute('aria-current', 'true')

    // ② 비활성이면서 접힌 그룹: 접힌 상태는 활성 그룹 머리를 눌러 만든다.
    await betaHead.click()
    await expect(betaHead).toHaveAttribute('aria-expanded', 'true')
    await betaHead.click()
    await expect(betaHead).toHaveAttribute('aria-expanded', 'false')
    await expect(betaGrp.locator('.grp-body')).toBeHidden()
    // 알파로 돌아가면 베타는 "비활성 + 접힘" 이 된다.
    await alphaHead.click()
    await expect(betaHead).toHaveAttribute('aria-expanded', 'false')
    await expect(betaGrp.locator('.grp-body')).toBeHidden()

    // ② 비활성 그룹을 고르면 접혀 있던 목록도 함께 펼쳐진다(aria-expanded 버튼이 no-op 이 되지 않는다).
    await betaHead.click()
    await expect(betaHead).toHaveAttribute('aria-expanded', 'true')
    await expect(betaHead).toHaveAttribute('aria-current', 'true')
    await expect(betaGrp.locator('.grp-body')).toBeVisible()
    await expect(betaGrp).not.toHaveClass(/is-closed/u)
  } finally {
    await app.close()
  }
})

test('Orca 에 연결되지 않았으면 활성 그룹 머리에 워크트리 수를 그리지 않는다', async () => {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-a11y-off-'))
  const sessions = join(base, 'sessions')
  const data = join(base, 'data')
  const repo = join(base, 'off-wt')
  const offGroupDir = join(data, 'groups', 'off')
  for (const dir of [repo, offGroupDir]) mkdirSync(dir, { recursive: true })

  writeSession(sessions, new Date(Date.now() - 600_000).toISOString(), 'off-hub', offGroupDir, 'Off 관리')
  writeFileSync(
    join(data, 'groups.json'),
    JSON.stringify({ version: 1, groups: [group('off', 'Off', 'off-hub', offGroupDir, { 'wt-off-1': repo })] }),
  )
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: 'off', view: 'board', listFilter: 'all', inspectorTab: 'goal' }),
  )
  // e2e/banner.spec.ts:63 과 같은 오프라인 픽스처 — 워크트리 목록을 읽지 못한다.
  writeFileSync(
    join(data, 'orca.json'),
    JSON.stringify({ reachable: false, projects: [], worktrees: [], orchestration: null }),
  )

  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: data,
      PI_SESSIONS_DIR: sessions,
      GP_ORCA_FIXTURE: join(data, 'orca.json'),
      NODE_ENV: 'production',
    },
  })

  try {
    const page = await app.firstWindow()
    await page.setViewportSize({ width: 1240, height: 860 })

    const head = page.locator('.grp[data-group="off"] .grp-head')
    await expect(head).toBeVisible({ timeout: 20_000 })
    // ⑤ 활성 그룹이어도 Orca 미연결이면 수를 모른다. 모르는 수(0)는 그리지 않는다.
    await expect(head.locator('b')).toHaveCount(0)
  } finally {
    await app.close()
  }
})
