/**
 * 대화 화면의 `전체` 방(결정 3·14·15·17). 목업 `mock/index.html` 의 대화 장면과 같은 구조를 확인한다.
 *
 * pi·Orca 를 부르지 않는다: 데이터·세션 폴더·Orca 스냅샷은 격리 폴더와 픽스처(`GRAPH_PI_DATA_DIR`·`PI_SESSIONS_DIR`·
 * `GP_ORCA_FIXTURE`)를 쓰고, `GP_ORCA_BIN` 은 없는 파일을 가리켜 전달이 결정적으로 실패하게 한다(실제 터미널에 쓰지 않는다).
 * 재개문처럼 전달 자체를 봐야 하는 검사만 가짜 Orca(`installFakeOrca`, `fakeOrcaLog`)를 쓴다.
 * 방 내용은 하네스 상태 파일(`projects/<id>/state.jsonl`, `groups/<id>/state.jsonl`)에 미리 심은 기록에서 계산된다.
 */
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fakeOrcaLog, installFakeOrca, readFakeOrcaCalls } from './project-fixture.ts'

type Fixture = { base: string; data: string; sessions: string; orcaFixture: string; missingOrca: string }

const AT = '2026-12-06T10:00:00.000Z'
const SLUG = '-C-Projects-chat-fixture'

function writeJsonl(file: string, records: unknown[]): void {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, `${records.map((record) => JSON.stringify(record)).join('\n')}\n`)
}

function writeSession(sessions: string, id: string, cwd: string, title: string, minutesAgo: number): void {
  const stamp = new Date(Date.now() - minutesAgo * 60_000).toISOString()
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: title } }),
  ]
  mkdirSync(join(sessions, SLUG), { recursive: true })
  writeFileSync(join(sessions, SLUG, `${stamp.replace(/[:.]/g, '-')}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

function envelope(scope: { groupId: string } | { projectId: string }, id: string, seq: number): Record<string, unknown> {
  return { id, ...scope, seq, at: AT, schemaVersion: 1, writer: 'fixture' }
}

function message(scope: { groupId: string } | { projectId: string }, id: string, seq: number, from: string, to: string, body: string): unknown {
  return {
    type: 'message',
    ...envelope(scope, id, seq),
    fromSessionId: from,
    toSessionId: to,
    body,
    status: 'delivered',
    createdAt: AT,
    deliveredAt: AT,
    failureReason: null,
    resumeAttempted: false,
  }
}

type QuestionOption = { label: string; description: string }

const DEFAULT_OPTIONS: QuestionOption[] = [
  { label: 'web', description: '프런트엔드' },
  { label: 'api', description: '백엔드' },
]

function question(
  scope: { groupId: string } | { projectId: string },
  id: string,
  seq: number,
  sessionId: string,
  options: QuestionOption[] = DEFAULT_OPTIONS,
  multiSelect = false,
): unknown {
  return {
    type: 'question',
    ...envelope(scope, id, seq),
    sessionId,
    sequence: 1,
    questions: [
      {
        header: '저장소',
        question: '어느 저장소에 만들까요?',
        multiSelect,
        options,
      },
    ],
    status: 'pending',
    answer: null,
    createdAt: AT,
    deliveredAt: null,
    answeredAt: null,
    answerAppliedAt: null,
  }
}

type SeedProject = { id: string; name: string; bot: string; botCwd: string; group: { id: string; name: string; hub: string; session: string; sessionTitle: string } }

function project(fx: Fixture, seed: SeedProject): Record<string, unknown> {
  return {
    id: seed.id,
    name: seed.name,
    slug: seed.name.toLowerCase(),
    folder: seed.botCwd,
    folderRepoId: null,
    repos: [{ path: join(fx.base, 'repo', seed.name), orcaRepoId: null }],
    botSessionId: seed.bot,
    botTerminalId: `t-${seed.bot}`,
    knowledgeSessionId: `knowledge-${seed.id}`,
    knowledgeTerminalId: null,
    deleting: null,
    createdAt: AT,
  }
}

function group(fx: Fixture, seed: SeedProject): Record<string, unknown> {
  const hubCwd = join(seed.botCwd, `group_${seed.group.id}`)
  const worktree = join(fx.base, 'wt', `${seed.name}-${seed.group.session}`)
  return {
    id: seed.group.id,
    name: seed.group.name,
    note: '',
    hubSessionId: seed.group.hub,
    parentRepo: '',
    createdAt: AT,
    worktreeIds: [`wt-${seed.group.id}`],
    worktreePaths: { [`wt-${seed.group.id}`]: worktree },
    worktreeTerminals: {},
    hubTerminalId: `t-${seed.group.hub}`,
    hubCwd,
    preset: 'manual',
    firstPrompt: '',
    worktreeNames: {},
    sessionNames: { [seed.group.session]: '구현자' },
    projectId: seed.id,
    sessionRoles: { [seed.group.session]: 'implementer' },
    sessionTerminals: {},
    hubRepoId: null,
  }
}

const NIMBUS: SeedProject = { id: 'p1', name: 'Nimbus', bot: 'bot-1', botCwd: '', group: { id: 'g1', name: '로그인', hub: 'hub-1', session: 'impl-1', sessionTitle: '로그인 폼 구현' } }
const ZETA: SeedProject = { id: 'p2', name: 'Zeta', bot: 'bot-2', botCwd: '', group: { id: 'g2', name: '결제', hub: 'hub-2', session: 'impl-2', sessionTitle: '결제 API 구현' } }

function makeFixture(): Fixture {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-chat-room-'))
  const fx: Fixture = {
    base,
    data: join(base, 'data'),
    sessions: join(base, 'sessions'),
    orcaFixture: join(base, 'data', 'orca.json'),
    missingOrca: join(base, 'no-such-orca.exe'),
  }
  for (const seed of [NIMBUS, ZETA]) {
    seed.botCwd = join(base, 'data', 'projects', seed.name)
    mkdirSync(join(seed.botCwd, 'root', '.graph-pi'), { recursive: true })
    mkdirSync(join(seed.botCwd, `group_${seed.group.id}`, '.graph-pi'), { recursive: true })
    mkdirSync(join(base, 'wt', `${seed.name}-${seed.group.session}`), { recursive: true })
  }
  mkdirSync(fx.sessions, { recursive: true })
  mkdirSync(fx.data, { recursive: true })
  writeFileSync(join(fx.data, 'layout-v2'), 'e2e\n')
  writeFileSync(fx.orcaFixture, JSON.stringify({ reachable: true, projects: [], worktrees: [] }))

  writeFileSync(join(fx.data, 'projects.json'), JSON.stringify({ version: 1, projects: [project(fx, NIMBUS), project(fx, ZETA)] }))
  writeFileSync(join(fx.data, 'groups.json'), JSON.stringify({ version: 1, groups: [group(fx, NIMBUS), group(fx, ZETA)] }))
  writeFileSync(
    join(fx.data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: null, lastProjectId: 'p1', view: 'chat', listFilter: 'all', inspectorTab: 'goal', inspectorHeight: 260 }),
  )

  for (const seed of [NIMBUS, ZETA]) {
    writeSession(fx.sessions, seed.bot, join(seed.botCwd, 'root'), `${seed.name} 봇`, 30)
    writeSession(fx.sessions, `knowledge-${seed.id}`, join(seed.botCwd, 'root'), `${seed.name} 지식 관리자`, 25)
    writeSession(fx.sessions, seed.group.hub, join(seed.botCwd, `group_${seed.group.id}`), `${seed.group.name} 허브`, 20)
    writeSession(fx.sessions, seed.group.session, join(base, 'wt', `${seed.name}-${seed.group.session}`), seed.group.sessionTitle, 10)
  }

  // 프로젝트 범위(봇): 사용자↔봇, 봇→허브(이름), 봇의 질문. 그룹 범위(허브·세션): 세션 id 로 기록된다.
  writeJsonl(join(fx.data, 'projects', 'Nimbus', 'root', '.graph-pi', 'state.jsonl'), [
    message({ projectId: 'p1' }, 'm1', 1, '사용자', 'Bot', '로그인 기능을 만들어줘'),
    message({ projectId: 'p1' }, 'm2', 2, 'bot-1', '로그인/허브', '로그인 그룹을 만들었으니 폼부터 시작하세요'),
    question({ projectId: 'p1' }, 'q1', 3, 'bot-1'),
  ])
  writeJsonl(join(fx.data, 'projects', 'Nimbus', 'group_g1', '.graph-pi', 'state.jsonl'), [
    message({ groupId: 'g1' }, 'm3', 1, 'hub-1', 'impl-1', '로그인 폼을 구현해 주세요'),
    message({ groupId: 'g1' }, 'm4', 2, 'impl-1', '사용자', '폼을 구현했습니다'),
  ])
  writeJsonl(join(fx.data, 'projects', 'Zeta', 'root', '.graph-pi', 'state.jsonl'), [message({ projectId: 'p2' }, 'm5', 1, '사용자', 'Bot', '결제 모듈을 시작하자')])
  return fx
}

async function launch(fx: Fixture, options: { fakeOrca?: boolean } = {}): Promise<{ app: ElectronApplication; page: Page }> {
  // 가짜 Orca 는 앱의 cwd 에 스텁을 둔다. 앱 경로는 cwd 와 상관없이 절대 경로로 준다(`launchProjectApp` 과 같은 방식).
  const fakeCwd = options.fakeOrca === true ? installFakeOrca(fx) : undefined
  const app = await electron.launch({
    args: [fakeCwd === undefined ? '.' : process.cwd()],
    ...(fakeCwd === undefined ? {} : { cwd: fakeCwd }),
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: fx.data,
      PI_SESSIONS_DIR: fx.sessions,
      GP_ORCA_FIXTURE: fx.orcaFixture,
      GP_ORCA_BIN: fakeCwd === undefined ? fx.missingOrca : process.execPath,
      GP_FAKE_ORCA_LOG: fakeOrcaLog(fx),
      NODE_ENV: 'production',
    },
  })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1240, height: 860 })
  return { app, page }
}

async function releaseGate(app: ElectronApplication, key: string): Promise<void> {
  await expect.poll(async () => await app.evaluate((_electron, name) => typeof Reflect.get(globalThis, name), key)).toBe('function')
  await app.evaluate((_electron, name) => {
    const resolve = Reflect.get(globalThis, name) as (() => void) | undefined
    Object.defineProperty(globalThis, name, { value: undefined, configurable: true })
    resolve?.()
  }, key)
}

async function withApp(
  run: (page: Page, fx: Fixture, app: ElectronApplication) => Promise<void>,
  seed?: (fx: Fixture) => void,
  options: { fakeOrca?: boolean } = {},
): Promise<void> {
  const fx = makeFixture()
  seed?.(fx)
  const { app, page } = await launch(fx, options)
  try {
    // 시작 선택이 그룹의 세션이면 대화 화면은 그 세션 대화를 보인다(결정 5·11). 이 파일의 방 검사는 `전체` 로 방을 연다.
    await page.locator('#chat-all').click()
    await run(page, fx, app)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
}

test('대화 탭에서 `전체` 가 목록 맨 위이고 프로젝트를 따라 방이 바뀌며 모든 층의 @ 대화가 같은 모양으로 보인다', async () => {
  await withApp(async (page, fx) => {
    const tabs = page.locator('#nav [role="tab"]')
    await expect(tabs).toHaveCount(2)
    await expect(tabs.first()).toHaveAttribute('aria-label', '보드')
    await expect(page.locator('.nav-item[data-view="chat"]')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('#view-chat')).toBeVisible()
    // 세션 목록 맨 위가 `전체` 이고, 그 줄의 배지는 지금 프로젝트의 답을 기다리는 질문 수다(Nimbus 는 봇의 질문 1개).
    const all = page.locator('#chat-all')
    await expect(all).toHaveClass(/is-active/)
    await expect(all.locator('.grp-q')).toHaveAttribute('data-question-count', '1')

    const log = page.locator('#room-log')
    await expect(log).toHaveAttribute('role', 'log')
    await expect(page.locator('#room-who')).toHaveText('Nimbus')
    // 사용자→봇, 봇→허브(프로젝트 범위, 이름), 허브→세션(그룹 범위, 세션 id → 이름), 세션→사용자.
    // 사용자 줄은 보낸이가 사용자뿐이라 받는이·본문만, 나머지는 `보낸이 : @받는이 본문` 이다(결정 7).
    await expect(log).toContainText('@Bot 로그인 기능을 만들어줘')
    await expect(log).toContainText('Bot : @로그인/허브')
    await expect(log).toContainText('로그인 그룹을 만들었으니 폼부터 시작하세요')
    await expect(log).toContainText('로그인/허브 : @로그인/구현자')
    await expect(log).toContainText('로그인 폼을 구현해 주세요')
    await expect(log).toContainText('로그인/구현자 : @사용자')
    await expect(log).toContainText('폼을 구현했습니다')
    await expect(log.locator('.room-line.from-user')).toHaveCount(1)
    await expect(log.locator('.room-line.to-user')).toHaveCount(2) // 세션→사용자 + 질문 머리줄
    await expect(page.locator('#room-parts [data-part]')).toHaveText(['Bot', 'Bot/지식-관리자', '로그인/허브', '로그인/구현자'])
    await expect(page.locator('#room-meta')).toHaveText('그룹 1 · 세션 1')

    // 다른 프로젝트의 방은 그 프로젝트 기록만 보인다.
    // 프로젝트는 사이드바에서 고른다(방 안에는 따로 고르는 상자가 없다).
    await expect(page.locator('#view-chat select')).toHaveCount(0)
    await expect(page.locator('.proj-head[data-proj="p1"]')).toHaveAttribute('aria-pressed', 'true')
    await page.locator('.proj-head[data-proj="p2"]').click()
    await expect(page.locator('.proj-head[data-proj="p2"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#room-who')).toHaveText('Zeta')
    await expect(log).toContainText('@Bot 결제 모듈을 시작하자')
    await expect(log).not.toContainText('로그인')
    await expect(page.locator('#room-parts [data-part]')).toHaveText(['Bot', 'Bot/지식-관리자', '결제/허브', '결제/구현자'])
    await expect(all.locator('.grp-q')).toHaveCount(0)

    // 고른 프로젝트는 다음 실행에도 열린다.
    await expect
      .poll(() => (JSON.parse(readFileSync(join(fx.data, 'app-settings.json'), 'utf8')) as { lastProjectId?: string }).lastProjectId)
      .toBe('p2')
  })
})

test('입력창의 @ 는 참가자 후보 메뉴를 열고 키보드로 고른다', async () => {
  await withApp(async (page) => {
    const input = page.locator('#room-input')
    const menu = page.locator('#room-menu')
    await expect(input).toHaveAttribute('role', 'combobox')
    await expect(input).toHaveAttribute('aria-expanded', 'false')

    await input.click()
    await input.pressSequentially('@')
    await expect(menu).toBeVisible()
    await expect(input).toHaveAttribute('aria-expanded', 'true')
    await expect(menu.getByRole('option')).toHaveText(['@Bot프로젝트 봇', '@Bot/지식-관리자지식 관리자', '@로그인/허브허브', '@로그인/구현자세션'])
    await expect(menu.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
    await expect(input).toHaveAttribute('aria-activedescendant', 'room-opt-0')

    // 입력하면 좁혀지고 ↓ 로 옮긴다. 사용자는 후보가 아니다.
    await input.pressSequentially('로그인')
    await expect(menu.getByRole('option')).toHaveCount(2)
    await page.keyboard.press('ArrowDown')
    await expect(input).toHaveAttribute('aria-activedescendant', 'room-opt-1')

    // Enter 는 고르기만 한다(보내지 않는다). 이름 뒤에 공백이 들어간다.
    await page.keyboard.press('Enter')
    await expect(input).toHaveValue('@로그인/구현자 ')
    await expect(menu).toBeHidden()
    await expect(page.locator('#room-log .room-line')).toHaveCount(5)

    // 일치하는 후보가 없으면 안내 행만 보이고, Esc 는 메뉴만 닫는다.
    await input.fill('@없는이름')
    await expect(menu.getByRole('option')).toHaveText(['일치하는 참가자가 없습니다'])
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(input).toHaveValue('@없는이름')

    // 참가자 목록의 이름을 누르면 맨 앞 @조각이 그 이름으로 바뀐다.
    await page.locator('#room-parts [data-part="로그인/허브"]').click()
    await expect(input).toHaveValue('@로그인/허브 ')
  })
})

test('@ 없이 보내면 @Bot 이 붙고 전달이 실패하면 줄 아래에 사유가 남는다', async () => {
  await withApp(async (page, fx) => {
    const input = page.locator('#room-input')
    await input.fill('화면 시안을 먼저 보여줘')
    await page.keyboard.press('Enter')

    const failed = page.locator('#room-log .room-line.failed')
    await expect(failed).toHaveCount(1)
    await expect(failed).toContainText('@Bot 화면 시안을 먼저 보여줘')
    await expect(failed.locator('.rl-err')).toContainText('전달하지 못했습니다:')
    await expect(page.locator('#room-status')).toContainText('전달하지 못했습니다:')
    // 전달 실패 줄은 방에 남았으므로 입력은 비운다.
    await expect(input).toHaveValue('')

    const saved = readFileSync(join(fx.data, 'projects', 'Nimbus', 'root', '.graph-pi', 'state.jsonl'), 'utf8')
    expect(saved).toContain('화면 시안을 먼저 보여줘')

    // 받는 이름을 찾지 못하면 보내지 않고 입력을 남겨 고치게 한다.
    await input.fill('@모르는사람 안녕')
    await page.keyboard.press('Enter')
    await expect(page.locator('#room-status')).toContainText('받는 이름을 찾을 수 없습니다')
    await expect(input).toHaveValue('@모르는사람 안녕')
    await input.fill('@사용자 안녕')
    await page.keyboard.press('Enter')
    await expect(page.locator('#room-status')).toContainText('사용자에게는 보낼 수 없습니다')
  })
})

test('방의 질문 카드에서 선택지를 누르면 답이 기록되고 카드는 답변함으로 바뀐다', async () => {
  await withApp(async (page, fx) => {
    const card = page.locator('#room-log .room-q [data-question-id="q1"]')
    await expect(card).toBeVisible()
    await expect(card).toContainText('? 에이전트 질문 · 저장소')
    await expect(card).toContainText('어느 저장소에 만들까요?')
    await expect(card.getByRole('button')).toHaveCount(2)
    const allBadge = page.locator('#chat-all .grp-q')
    await expect(allBadge).toHaveAttribute('data-question-count', '1')

    await card.getByRole('button', { name: /api/ }).click()

    const answered = page.locator('#room-log .chat-question.is-answered')
    await expect(answered).toHaveCount(1)
    await expect(answered).toContainText('답변함')
    await expect(answered).toContainText('답: api')
    await expect(allBadge).toHaveCount(0)
    expect(readFileSync(join(fx.data, 'projects', 'Nimbus', 'root', '.graph-pi', 'state.jsonl'), 'utf8')).toContain('"status":"answered"')
  })
})

/** 가짜 Orca 가 받은 `terminal send` 의 본문들(답을 기록한 뒤 나가는 재개문). */
function resumeTexts(fx: Fixture): string[] {
  return readFakeOrcaCalls(fx)
    .filter((args) => args[0] === 'terminal' && args[1] === 'send')
    .map((args) => args[args.indexOf('--text') + 1] ?? '')
}

test('답을 기록하면 재개문에 같은 세션의 남은 질문 수를 붙이고, 마지막 답에는 붙이지 않는다(AX-11)', async () => {
  await withApp(
    async (page, fx) => {
      await expect(page.locator('#room-log .room-q [data-question-id]')).toHaveCount(2)

      await page.locator('#room-log .room-q [data-question-id="q1"]').getByRole('button', { name: /api/ }).click()
      await expect.poll(() => resumeTexts(fx).length).toBe(1)
      expect(resumeTexts(fx)[0]).toContain('아직 답을 기다리는 질문이 1건 남았습니다 — 모두 답을 받은 뒤 진행하세요.')
      expect(resumeTexts(fx)[0]).not.toContain('이 답을 기준으로 계속 진행하세요.')

      await page.locator('#room-log .room-q [data-question-id="q2"]').getByRole('button', { name: /web/ }).click()
      await expect.poll(() => resumeTexts(fx).length).toBe(2)
      expect(resumeTexts(fx)[1]).toContain('이 답을 기준으로 계속 진행하세요.')
      expect(resumeTexts(fx)[1]).not.toContain('남았습니다')
    },
    (fx) => {
      // 같은 세션(bot-1)의 대기 질문을 하나 더 심는다. q1 에 답하면 남은 질문은 q2 하나다.
      appendFileSync(join(fx.data, 'projects', 'Nimbus', 'root', '.graph-pi', 'state.jsonl'), `${JSON.stringify(question({ projectId: 'p1' }, 'q2', 4, 'bot-1'))}
`)
    },
    { fakeOrca: true },
  )
})
test('설명이 없는 선택지는 라벨만 보이고 설명이 있는 선택지는 "라벨 — 설명" 그대로다(AI-02)', async () => {
  const options: QuestionOption[] = [
    { label: 'web', description: '프런트엔드' },
    { label: '공통', description: '' },
    { label: '공백', description: '   ' },
    // 손으로 고친 파일·옛 레코드처럼 description 필드 자체가 없는 선택지도 카드를 깨뜨리지 않는다(상태 파일은 봉투만 검증한다).
    { label: '필드없음' } as unknown as QuestionOption,
  ]
  await withApp(
    async (page) => {
      const card = page.locator('#room-log .room-q [data-question-id="q-empty"]')
      await expect(card).toBeVisible()
      await expect(card.getByRole('button')).toHaveCount(4)
      await expect(card.getByRole('button', { name: 'web — 프런트엔드', exact: true })).toBeVisible()
      // 설명이 비면(공백만 있어도·필드가 없어도) 접근 이름은 라벨뿐이고 ` —` 꼬리가 없다.
      for (const label of ['공통', '공백', '필드없음']) {
        const button = card.getByRole('button', { name: label, exact: true })
        await expect(button).toBeVisible()
        await expect(button).toHaveAccessibleName(label)
        await expect(button).not.toContainText('—')
      }
    },
    (fx) => appendFileSync(join(fx.data, 'projects', 'Nimbus', 'root', '.graph-pi', 'state.jsonl'), `${JSON.stringify(question({ projectId: 'p1' }, 'q-empty', 4, 'bot-1', options))}\n`),
  )
})

test('다중 선택 질문 카드는 여럿을 고른 뒤 답하기로 카드 순서대로 답한다(AI-06)', async () => {
  const options: QuestionOption[] = [
    { label: 'web', description: '프런트엔드' },
    { label: 'api', description: '백엔드' },
    { label: 'docs', description: '문서' },
  ]
  await withApp(
    async (page, fx) => {
      const card = page.locator('#room-log .room-q [data-question-id="q-multi"]')
      await expect(card).toBeVisible()
      await expect(card).toContainText('어느 저장소에 만들까요? (여러 개 선택)')
      // 선택지 3 + 답하기. 고른 것이 없으면 답하기는 잠겨 있다.
      await expect(card.getByRole('button')).toHaveCount(4)
      await expect(card.getByRole('button', { name: '답하기', exact: true })).toBeDisabled()
      for (const option of [card.getByRole('button', { name: /^web/ }), card.getByRole('button', { name: /^api/ }), card.getByRole('button', { name: /^docs/ })]) {
        await expect(option).toHaveAttribute('aria-pressed', 'false')
      }

      // 선택지는 누를 때마다 켜고 끈다. 한 번 눌렀다고 답이 기록되지 않는다(예전에는 첫 클릭이 곧 답이었다).
      await card.getByRole('button', { name: /^docs/ }).click()
      await expect(card.getByRole('button', { name: /^docs/ })).toHaveAttribute('aria-pressed', 'true')
      await expect(card.getByRole('button', { name: '답하기 (1)', exact: true })).toBeEnabled()
      await expect(card).toBeVisible()
      await expect(page.locator('#room-log .chat-question.is-answered')).toHaveCount(0)

      // 누른 순서(docs → web)가 아니라 카드에 보이는 순서(web → docs)로 보낸다.
      await card.getByRole('button', { name: /^web/ }).click()
      await expect(card.getByRole('button', { name: /^web/ })).toHaveAttribute('aria-pressed', 'true')
      await card.getByRole('button', { name: '답하기 (2)', exact: true }).click()

      const answered = page.locator('#room-log .chat-question.is-answered')
      await expect(answered).toHaveCount(1)
      await expect(answered).toContainText('답: web, docs')
      // 이 e2e 는 GP_ORCA_BIN 이 없는 파일이라 답은 기록되지만 세션 재개는 실패한다. 그 오류는
      // 방에서 카드가 답변함으로 바뀐 뒤에도 카드 안에서 보여야 한다(예전에는 방 배너에만 떴다).
      await expect(answered.getByRole('alert')).toContainText('답은 기록했지만 세션을 이어 가지 못했습니다')
      const latest = readFileSync(join(fx.data, 'projects', 'Nimbus', 'root', '.graph-pi', 'state.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { id?: string; status?: string; answer?: Record<string, string[]> })
        .filter((record) => record.id === 'q-multi')
        .at(-1)
      expect(latest?.status).toBe('answered')
      expect(latest?.answer).toEqual({ 저장소: ['web', 'docs'] })
    },
    (fx) =>
      appendFileSync(
        join(fx.data, 'projects', 'Nimbus', 'root', '.graph-pi', 'state.jsonl'),
        `${JSON.stringify(question({ projectId: 'p1' }, 'q-multi', 4, 'bot-1', options, true))}\n`,
      ),
  )
})

test('다중 선택 답을 보내지 못하면 고른 선택지를 남기고 잠금을 풀어 다시 보낼 수 있다(AI-06)', async () => {
  const options: QuestionOption[] = [
    { label: 'web', description: '프런트엔드' },
    { label: 'api', description: '백엔드' },
    { label: 'docs', description: '문서' },
  ]
  await withApp(
    async (page, fx, app) => {
      // 실제 파일에 답을 기록하는 대신, 첫 보내기는 붙잡아 두었다 실패하고 둘째 보내기는 성공하는 핸들러로 바꾼다.
      await app.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('harness:answer')
        ipcMain.handle('harness:answer', async () => {
          const calls = (Reflect.get(globalThis, 'ai06Calls') as number | undefined) ?? 0
          Object.defineProperty(globalThis, 'ai06Calls', { value: calls + 1, configurable: true })
          if (calls > 0) return { ok: true, error: null }
          await new Promise<void>((resolve) => {
            Object.defineProperty(globalThis, 'releaseAi06Answer', { value: resolve, configurable: true })
          })
          return { ok: false, error: '질문을 찾을 수 없습니다' }
        })
      })
      const card = page.locator('#room-log .room-q [data-question-id="q-multi"]')
      await card.getByRole('button', { name: /^web/ }).click()
      await card.getByRole('button', { name: /^docs/ }).click()
      await card.getByRole('button', { name: '답하기 (2)', exact: true }).click()

      // 보내는 동안에는 선택지와 답하기가 잠겨 두 번 보낼 수 없다.
      await expect(card.getByRole('button', { name: /^web/ })).toBeDisabled()
      await expect(card.getByRole('button', { name: /^docs/ })).toBeDisabled()
      await expect(card.getByRole('button', { name: '답하기 (2)', exact: true })).toBeDisabled()

      await app.evaluate(() => {
        const release = Reflect.get(globalThis, 'releaseAi06Answer')
        if (typeof release === 'function') release()
      })

      const errorLine = card.getByRole('alert').filter({ hasText: '질문을 찾을 수 없습니다' })
      await expect(errorLine).toBeVisible()
      // 실패하면 카드와 고른 것이 남고, 잠금만 풀려 다시 보낼 수 있다.
      await expect(card).toBeVisible()
      await expect(card.getByRole('button', { name: /^web/ })).toHaveAttribute('aria-pressed', 'true')
      await expect(card.getByRole('button', { name: /^docs/ })).toHaveAttribute('aria-pressed', 'true')
      await expect(card.getByRole('button', { name: /^web/ })).toBeEnabled()
      await expect(card.getByRole('button', { name: '답하기 (2)', exact: true })).toBeEnabled()
      // 잠금이 풀린 뒤 키보드 포커스가 그 질문의 답하기로 돌아온다(보내는 동안 잠긴 버튼은 포커스를 잃는다).
      await expect(card.getByRole('button', { name: '답하기 (2)', exact: true })).toBeFocused()
      expect(readFileSync(join(fx.data, 'projects', 'Nimbus', 'root', '.graph-pi', 'state.jsonl'), 'utf8')).not.toContain('"status":"answered"')

      // 다시 보내면 지난 오류는 지우고 새 응답(성공)을 받는다. 스텁은 기록을 바꾸지 않아 카드는 pending 그대로지만,
      // 성공했으니 그 레코드의 선택·잠금·오류는 지워져 있어야 한다.
      await card.getByRole('button', { name: '답하기 (2)', exact: true }).click()
      await expect(errorLine).toHaveCount(0)
      await expect(card.getByRole('button', { name: /^web/ })).toHaveAttribute('aria-pressed', 'false')
      await expect(card.getByRole('button', { name: /^docs/ })).toHaveAttribute('aria-pressed', 'false')
      await expect(card.getByRole('button', { name: '답하기', exact: true })).toBeDisabled()
    },
    (fx) =>
      appendFileSync(
        join(fx.data, 'projects', 'Nimbus', 'root', '.graph-pi', 'state.jsonl'),
        `${JSON.stringify(question({ projectId: 'p1' }, 'q-multi', 4, 'bot-1', options, true))}\n`,
      ),
  )
})

const MULTI_OPTIONS: QuestionOption[] = [
  { label: 'web', description: '프런트엔드' },
  { label: 'api', description: '백엔드' },
  { label: 'docs', description: '문서' },
]

/** 인스펙터 카드에 다중 선택 질문 하나를 세우고, 세션 줄이 보이도록 Orca 스냅샷에 그룹 워크트리를 둔다. */
function seedPanelMultiQuestion(fx: Fixture): void {
  appendFileSync(join(fx.data, 'projects', 'Nimbus', 'group_g1', '.graph-pi', 'state.jsonl'), `${JSON.stringify(question({ groupId: 'g1' }, 'q-multi', 3, 'impl-1', MULTI_OPTIONS, true))}\n`)
  writeFileSync(
    fx.orcaFixture,
    JSON.stringify({
      reachable: true,
      projects: [{ id: 'oA', displayName: 'nimbus', path: join(fx.base, 'repo', 'Nimbus'), repoIds: ['rA'] }],
      worktrees: [{ id: 'wt-g1', displayName: 'login', branch: 'feat/login', path: join(fx.base, 'wt', 'Nimbus-impl-1'), repoId: 'rA', parentWorktreeId: null }],
    }),
  )
}

/** 대화 화면에서 그룹 세션을 고른 뒤 보드로 가 인스펙터 카드를 띄운다(수용기준 22 와 같은 길). */
async function openPanelForImpl(page: Page): Promise<void> {
  await page.locator('#view-tab-chat').click()
  await page.locator('.wt-sess-row[data-session="impl-1"]').click()
  await page.locator('#view-tab-board').click()
}

test('다중 선택 답은 보내는 중 잠기고 성공하면 카드가 사라진다(AI-06)', async () => {
  const fx = makeFixture()
  seedPanelMultiQuestion(fx)
  const { app, page } = await launch(fx)
  try {
    // 성공을 돌려주되 보내는 순간을 붙잡아 두는 핸들러. 실제 기록 대신 요청 본문을 읽는다.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('harness:answer')
      ipcMain.handle('harness:answer', async (_event, request) => {
        Object.defineProperty(globalThis, 'ai06Answer', { value: request, configurable: true })
        await new Promise<void>((resolve) => {
          Object.defineProperty(globalThis, 'releaseAi06Answer', { value: resolve, configurable: true })
        })
        return { ok: true, error: null }
      })
    })
    await openPanelForImpl(page)
    const card = page.locator('.sup-question[data-question-id="q-multi"]')
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: /^docs/ }).click()
    await card.getByRole('button', { name: /^web/ }).click()
    await card.getByRole('button', { name: '답하기 (2)', exact: true }).click()

    // 성공 응답이 오기 전에는 카드가 그대로 있고 선택지와 답하기가 잠겨 있다.
    await expect(card.getByRole('button', { name: /^web/ })).toBeDisabled()
    await expect(card.getByRole('button', { name: /^docs/ })).toBeDisabled()
    await expect(card.getByRole('button', { name: '답하기 (2)', exact: true })).toBeDisabled()
    // 핸들러는 요청을 받은 뒤에야 globalThis 에 남기므로, 도착할 때까지 기다렸다 읽는다.
    await expect.poll(async () => (await app.evaluate(() => Reflect.get(globalThis, 'ai06Answer'))) !== undefined).toBe(true)
    const request = (await app.evaluate(() => Reflect.get(globalThis, 'ai06Answer'))) as {
      questionId: string
      answer: Record<string, string[]>
    }
    // 누른 순서(docs → web)가 아니라 카드 순서(web → docs)로 보낸다.
    expect(request.questionId).toBe('q-multi')
    expect(request.answer).toEqual({ 저장소: ['web', 'docs'] })

    await app.evaluate(() => {
      const release = Reflect.get(globalThis, 'releaseAi06Answer')
      if (typeof release === 'function') release()
    })
    await expect(card).toHaveCount(0)
    await expect(page.locator('#view-board .status.err')).toHaveCount(0)
    // 보내는 중 상태(선택·잠금·오류)는 성공하면 레코드에서 지운다. 스텁은 답을 기록하지 않아
    // 기록은 아직 pending 이므로, 화면을 옮겼다 돌아오면 카드가 다시 붙는다 — 그때 아무것도 남아 있으면 안 된다.
    await page.locator('#view-tab-chat').click()
    await page.locator('#view-tab-board').click()
    await expect(card).toBeVisible()
    await expect(card.getByRole('button', { name: /^web/ })).toHaveAttribute('aria-pressed', 'false')
    await expect(card.getByRole('button', { name: /^docs/ })).toHaveAttribute('aria-pressed', 'false')
    await expect(card.getByRole('button', { name: '답하기', exact: true })).toBeDisabled()
    await expect(card.getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('다중 선택 고른 것과 보내는 중 잠금은 화면을 옮겼다 돌아와도 남는다(AI-06)', async () => {
  await withApp(
    async (page, fx, app) => {
      const card = page.locator('#room-log .room-q [data-question-id="q-multi"]')
      const submit = card.getByRole('button', { name: '답하기 (2)', exact: true })
      await card.getByRole('button', { name: /^web/ }).click()
      await card.getByRole('button', { name: /^docs/ }).click()
      // 화면을 옮겼다 돌아와도 같은 질문은 같은 선택을 보인다(카드 컴포넌트 상태였다면 사라진다).
      await page.locator('#view-tab-board').click()
      await page.locator('#view-tab-chat').click()
      await expect(card.getByRole('button', { name: /^web/ })).toHaveAttribute('aria-pressed', 'true')
      await expect(card.getByRole('button', { name: /^docs/ })).toHaveAttribute('aria-pressed', 'true')
      await expect(submit).toBeEnabled()

      // 보내는 중에 옮겼다 돌아와도 잠금이 남는다.
      await app.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('harness:answer')
        ipcMain.handle('harness:answer', async () => {
          await new Promise<void>((resolve) => {
            Object.defineProperty(globalThis, 'releaseAi06Answer', { value: resolve, configurable: true })
          })
          return { ok: false, error: '질문을 찾을 수 없습니다' }
        })
      })
      await submit.click()
      await expect(submit).toBeDisabled()
      await page.locator('#view-tab-board').click()
      await page.locator('#view-tab-chat').click()
      await expect(submit).toBeDisabled()
      await expect(card.getByRole('button', { name: /^web/ })).toBeDisabled()
      await expect(card.getByRole('button', { name: /^docs/ })).toBeDisabled()

      // 실패하면 카드와 고른 것을 남기고 잠금만 푼다. 그리고 실패 오류는 새로 붙은 카드에서 보여 준다.
      await app.evaluate(() => {
        const release = Reflect.get(globalThis, 'releaseAi06Answer')
        if (typeof release === 'function') release()
      })
      await expect(submit).toBeEnabled()
      await expect(card.getByRole('button', { name: /^web/ })).toHaveAttribute('aria-pressed', 'true')
      await expect(card.getByRole('button', { name: /^docs/ })).toHaveAttribute('aria-pressed', 'true')
      await expect(card.getByRole('alert')).toHaveText('질문을 찾을 수 없습니다')
      expect(readFileSync(join(fx.data, 'projects', 'Nimbus', 'root', '.graph-pi', 'state.jsonl'), 'utf8')).not.toContain('"status":"answered"')

      // 화면을 또 옮겨 새로 붙은 카드도 같은 오류를 보여 준다(오류는 카드 인스턴스가 아니라 질문 레코드에 있다).
      await page.locator('#view-tab-board').click()
      await page.locator('#view-tab-chat').click()
      await expect(card.getByRole('alert')).toHaveText('질문을 찾을 수 없습니다')
      await expect(card.getByRole('button', { name: /^web/ })).toHaveAttribute('aria-pressed', 'true')
    },
    (fx) =>
      appendFileSync(
        join(fx.data, 'projects', 'Nimbus', 'root', '.graph-pi', 'state.jsonl'),
        `${JSON.stringify(question({ projectId: 'p1' }, 'q-multi', 4, 'bot-1', MULTI_OPTIONS, true))}\n`,
      ),
  )
})

test('인스펙터 카드에서 답을 보내지 못하면 오류를 alert 로 알리고 답하기로 포커스를 돌린다(AI-06)', async () => {
  const fx = makeFixture()
  seedPanelMultiQuestion(fx)
  const { app, page } = await launch(fx)
  try {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('harness:answer')
      ipcMain.handle('harness:answer', async () => ({ ok: false, error: '질문을 찾을 수 없습니다' }))
    })
    await openPanelForImpl(page)
    const card = page.locator('.sup-question[data-question-id="q-multi"]')
    await card.getByRole('button', { name: /^docs/ }).click()
    await card.getByRole('button', { name: /^web/ }).click()
    // 인스펙터에서 고른 선택지도 화면을 옮겼다 돌아와도 남는다(AI-06: 카드가 아니라 질문 레코드가 들고 있다).
    await page.locator('#view-tab-chat').click()
    await page.locator('#view-tab-board').click()
    await expect(card.getByRole('button', { name: /^docs/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(card.getByRole('button', { name: /^web/ })).toHaveAttribute('aria-pressed', 'true')
    const submit = card.getByRole('button', { name: '답하기 (2)', exact: true })
    await submit.click()

    const errorLine = card.getByRole('alert').filter({ hasText: '질문을 찾을 수 없습니다' })
    await expect(errorLine).toBeVisible()
    await expect(errorLine).toHaveAttribute('role', 'alert')
    // 실패하면 카드와 고른 것이 남고, 잠금이 풀린 뒤 포커스가 답하기로 돌아온다.
    await expect(card).toBeVisible()
    await expect(card.getByRole('button', { name: /^docs/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(submit).toBeEnabled()
    await expect(submit).toBeFocused()
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('단일 선택 답을 보내지 못하면 카드 안 alert 로 알리고 화면을 옮겼다 돌아와도 남는다(AI-06)', async () => {
  await withApp(async (page, _fx, app) => {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('harness:answer')
      ipcMain.handle('harness:answer', async () => ({ ok: false, error: '질문을 찾을 수 없습니다' }))
    })
    const card = page.locator('#room-log .room-q [data-question-id="q1"]')
    await card.getByRole('button', { name: /api/ }).click()
    await expect(card.getByRole('alert')).toHaveText('질문을 찾을 수 없습니다')
    await expect(card.getByRole('button', { name: /api/ })).toBeEnabled()
    // 오류는 카드 인스턴스가 아니라 질문 레코드에 있어, 화면을 옮겼다 돌아와도 같은 카드에 남는다.
    await page.locator('#view-tab-board').click()
    await page.locator('#view-tab-chat').click()
    await expect(card.getByRole('alert')).toHaveText('질문을 찾을 수 없습니다')
    // 다시 보내기 시작하면 지난 오류는 바로 사라지고(다중 선택과 같다), 실패하면 다시 남는다.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('harness:answer')
      ipcMain.handle('harness:answer', async () => {
        await new Promise<void>((resolve) => {
          Object.defineProperty(globalThis, 'releaseAi06Answer', { value: resolve, configurable: true })
        })
        return { ok: false, error: '질문을 찾을 수 없습니다' }
      })
    })
    await card.getByRole('button', { name: /api/ }).click()
    await expect(card.getByRole('alert')).toHaveCount(0)
    await app.evaluate(() => {
      const release = Reflect.get(globalThis, 'releaseAi06Answer')
      if (typeof release === 'function') release()
    })
    await expect(card.getByRole('alert')).toHaveText('질문을 찾을 수 없습니다')
  })
})

test('한 카드의 질문 둘 중 하나가 실패해도 다른 질문의 고른 선택은 남는다(AI-06)', async () => {
  const batch = {
    ...(question({ projectId: 'p1' }, 'q-batch', 5, 'bot-1') as Record<string, unknown>),
    questions: [
      { header: '저장소', question: '어느 저장소에 만들까요?', multiSelect: true, options: MULTI_OPTIONS },
      {
        header: '환경',
        question: '어느 환경부터 볼까요?',
        multiSelect: true,
        options: [
          { label: 'server', description: '서버' },
          { label: 'client', description: '화면' },
        ],
      },
    ],
  }
  await withApp(
    async (page, _fx, app) => {
      await app.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('harness:answer')
        ipcMain.handle('harness:answer', async () => ({ ok: false, error: '질문을 찾을 수 없습니다' }))
      })
      const card = page.locator('#room-log .room-q [data-question-id="q-batch"]')
      await expect(card).toBeVisible()
      await card.getByRole('button', { name: /^docs/ }).click()
      await card.getByRole('button', { name: /^client/ }).click()
      const submits = card.getByRole('button', { name: '답하기 (1)', exact: true })
      await expect(submits).toHaveCount(2)
      // 첫 질문만 보낸다. 같은 레코드의 둘째 질문이 고른 것은 지워지면 안 된다.
      await submits.nth(0).click()
      await expect(card.getByRole('alert')).toHaveText('질문을 찾을 수 없습니다')
      await expect(card.getByRole('button', { name: /^docs/ })).toHaveAttribute('aria-pressed', 'true')
      await expect(card.getByRole('button', { name: /^client/ })).toHaveAttribute('aria-pressed', 'true')
      await expect(submits.nth(0)).toBeEnabled()
      await expect(submits.nth(1)).toBeEnabled()
    },
    (fx) => appendFileSync(join(fx.data, 'projects', 'Nimbus', 'root', '.graph-pi', 'state.jsonl'), `${JSON.stringify(batch)}\n`),
  )
})

test('같은 질문 카드는 인스펙터·채팅 인라인·방에서 함께 갱신된다(수용기준 22)', async () => {
  const fx = makeFixture()
  // 세션(impl-1)이 답을 기다리는 질문 둘(q2·q3). 방·채팅 인라인·인스펙터가 같은 기록을 본다.
  const groupState = join(fx.data, 'projects', 'Nimbus', 'group_g1', '.graph-pi', 'state.jsonl')
  // q3 의 둘째 선택지는 설명이 비어 있다 — 세 곳 모두 라벨만 보여야 한다(AI-02).
  const q3Options: QuestionOption[] = [
    { label: 'web', description: '프런트엔드' },
    { label: '공통', description: '' },
  ]
  for (const [id, seq] of [['q2', 3], ['q3', 4]] as const) {
    appendFileSync(groupState, `${JSON.stringify(question({ groupId: 'g1' }, id, seq, 'impl-1', id === 'q3' ? q3Options : DEFAULT_OPTIONS))}\n`)
  }
  // 사이드바가 세션 줄을 그리려면 그 그룹의 워크트리가 Orca 스냅샷에 있어야 한다.
  writeFileSync(
    fx.orcaFixture,
    JSON.stringify({
      reachable: true,
      projects: [{ id: 'oA', displayName: 'nimbus', path: join(fx.base, 'repo', 'Nimbus'), repoIds: ['rA'] }],
      worktrees: [{ id: 'wt-g1', displayName: 'login', branch: 'feat/login', path: join(fx.base, 'wt', 'Nimbus-impl-1'), repoId: 'rA', parentWorktreeId: null }],
    }),
  )
  const { app, page } = await launch(fx)
  try {
    const inline = (id: string) => page.locator(`.chat-question[data-question-id="${id}"]`)
    const panel = (id: string) => page.locator(`.sup-question[data-question-id="${id}"]`)
    const roomCard = (id: string) => page.locator(`#room-log .room-q [data-question-id="${id}"]`)

    // 방: 프로젝트의 질문(q1)과 세션의 질문(q2·q3)이 모두 대기 카드다.
    await page.locator('#chat-all').click()
    await expect(roomCard('q2')).toBeVisible()
    await expect(roomCard('q3')).toBeVisible()
    await expect(roomCard('q3').getByRole('button', { name: '공통', exact: true })).toHaveAccessibleName('공통')
    await expect(roomCard('q3').getByRole('button', { name: 'web — 프런트엔드', exact: true })).toBeVisible()
    await expect(page.locator('#chat-all .grp-q')).toHaveAttribute('data-question-count', '3')

    // 대화 화면: 그 세션을 고르면 같은 질문이 채팅 인라인 카드로 보인다.
    await page.locator('#view-tab-chat').click()
    await page.locator('.wt-sess-row[data-session="impl-1"]').click()
    await expect(inline('q2')).toBeVisible()
    await expect(inline('q3')).toBeVisible()

    // 보드 화면: 선택한 세션의 인스펙터에도 같은 질문이 카드로 보인다(수용기준 22: 같은 질문이 두 곳에).
    await page.locator('#view-tab-board').click()
    await expect(panel('q2')).toBeVisible()
    await expect(panel('q3')).toBeVisible()

    await expect(panel('q3').getByRole('button', { name: '공통', exact: true })).toHaveAccessibleName('공통')
    await expect(panel('q3').getByRole('button', { name: 'web — 프런트엔드', exact: true })).toBeVisible()

    // 인스펙터 카드에서 q2 에 답하면 q3 는 그대로 남고, 대화 화면의 인라인 카드도 q2 만 사라진다.
    await panel('q2').getByRole('button', { name: /api/ }).click()
    await expect(panel('q2')).toHaveCount(0)
    await expect(panel('q3')).toBeVisible()
    await page.locator('#view-tab-chat').click()
    await expect(inline('q3')).toBeVisible()
    await expect(inline('q2')).toHaveCount(0)
    await expect(inline('q3').getByRole('button', { name: '공통', exact: true })).toHaveAccessibleName('공통')
    await expect(inline('q3').getByRole('button', { name: 'web — 프런트엔드', exact: true })).toBeVisible()

    // 방에서 보면 q2 는 답변함으로 바뀌었고 q3 는 아직 대기다. 세션을 고른 뒤에는 `전체` 로 돌아간다(결정 5).
    await page.locator('#view-tab-chat').click()
    await page.locator('#chat-all').click()
    await expect(roomCard('q2')).toHaveCount(0)
    await expect(page.locator('#room-log .chat-question.is-answered')).toHaveCount(1)
    await expect(page.locator('#chat-all .grp-q')).toHaveAttribute('data-question-count', '2')

    // 방에서 q3 에 답하면, 대화 화면의 인라인 카드와 보드 화면의 인스펙터 카드가 모두 사라진다.
    await roomCard('q3').getByRole('button', { name: /web/ }).click()
    await expect(page.locator('#room-log .chat-question.is-answered')).toHaveCount(2)
    await page.locator('#view-tab-chat').click()
    await expect(page.locator('.wt-sess-row[data-session="impl-1"]')).toBeVisible()
    await page.locator('.wt-sess-row[data-session="impl-1"]').click()
    await expect(page.locator('.chat-question')).toHaveCount(0)
    await page.locator('#view-tab-board').click()
    await expect(page.locator('.insp-tabs')).toBeVisible()
    await expect(page.locator('.sup-question')).toHaveCount(0)
    // 답은 레코드 id 로 확인한다: 질문 q2·q3 가 각각 answered 다(같은 id 는 뒤 기록이 이긴다).
    const latest = new Map<string, string>()
    for (const line of readFileSync(groupState, 'utf8').split('\n')) {
      if (line.trim() === '') continue
      const record = JSON.parse(line) as { type?: string; id?: string; status?: string }
      if (record.type === 'question' && record.id !== undefined) latest.set(record.id, record.status ?? '')
    }
    expect(latest.get('q2')).toBe('answered')
    expect(latest.get('q3')).toBe('answered')
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('프로젝트가 없으면 안내만 보이고 입력은 막힌다', async () => {
  const fx = makeFixture()
  writeFileSync(join(fx.data, 'projects.json'), JSON.stringify({ version: 1, projects: [] }))
  writeFileSync(join(fx.data, 'groups.json'), JSON.stringify({ version: 1, groups: [] }))
  const { app, page } = await launch(fx)
  try {
    await expect(page.locator('#room-who')).toHaveText('프로젝트 없음')
    await expect(page.locator('#room-log')).toContainText('프로젝트가 없습니다. 프로젝트를 만들면 봇이 시작됩니다.')
    await expect(page.locator('#room-input')).toBeDisabled()
    await expect(page.locator('#room-input')).toHaveAttribute('placeholder', '프로젝트가 없습니다')
    await expect(page.locator('#room-send')).toBeDisabled()
    // 빈 상태에는 방 안에 `새 프로젝트` 버튼이 있고(결정 10), 사이드바도 같은 안내를 보인다.
    await expect(page.locator('#view-chat select')).toHaveCount(0)
    await expect(page.locator('#room-project-new')).toHaveText('새 프로젝트')
    await expect(page.locator('.sidebar')).toContainText('프로젝트가 없습니다')
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('대화 화면의 `전체` 방도 보내는 중과 결과를 role=status 로 알리고 전송 버튼을 잠근다(AI-03)', async () => {
  const fx = makeFixture()
  const { app, page } = await launch(fx)
  try {
    // 첫 보내기는 성공, 둘째는 초안을 남기는 실패를 돌려주되 보내는 순간을 붙잡아 두는 핸들러로 바꾼다.
    await app.evaluate(({ ipcMain }) => {
      let calls = 0
      ipcMain.removeHandler('bots:send')
      ipcMain.handle('bots:send', async () => {
        calls += 1
        await new Promise<void>((resolve) => {
          Object.defineProperty(globalThis, 'releaseAi03Room', { value: resolve, configurable: true })
        })
        return calls === 1
          ? { ok: true }
          : { ok: false, error: '받는 이름을 찾을 수 없습니다. @ 뒤에서 참가자를 고르세요.' }
      })
    })
    const release = async (): Promise<void> => {
      await expect.poll(async () => await app.evaluate((_electron, name) => typeof Reflect.get(globalThis, name), 'releaseAi03Room')).toBe('function')
      await app.evaluate((_electron, name) => {
        const resolve = Reflect.get(globalThis, name) as (() => void) | undefined
        Object.defineProperty(globalThis, name, { value: undefined, configurable: true })
        resolve?.()
      }, 'releaseAi03Room')
    }
    const input = page.locator('#room-input')
    const status = page.locator('#room-status')
    const send = page.locator('#room-send')

    // 시작 선택이 세션이면 대화 화면은 그 세션을 보인다 — 방은 `전체` 로 연다(결정 11).
    await page.locator('#chat-all').click()
    // 방은 세션 목록이 읽히기 전에만 잠깐 그려지므로, `전체` 를 연 뒤에 검사한다.
    await expect(status).toHaveAttribute('role', 'status')
    await input.fill('@Bot 진행 상황 알려줘')
    await send.click()
    await expect(status).toHaveText('보내는 중…')
    await expect(status).toHaveClass('status')
    await expect(send).toBeDisabled()
    await release()
    await expect(status).toHaveText('')
    await expect(input).toHaveValue('')
    // 성공하면 입력이 비므로 버튼은 빈 입력 규칙으로 비활성이다. 다시 쓰면 잠금이 풀렸는지 보인다.
    await expect(send).toBeDisabled()
    await input.fill('@Bot 다시')
    await expect(send).toBeEnabled()

    await send.click()
    await expect(status).toHaveText('보내는 중…')
    await expect(send).toBeDisabled()
    await release()
    await expect(status).toHaveText('받는 이름을 찾을 수 없습니다. @ 뒤에서 참가자를 고르세요.')
    await expect(status).toHaveClass('status err')
    await expect(input).toHaveValue('@Bot 다시')
    await expect(send).toBeEnabled()
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('보내는 중에 다른 프로젝트로 옮겨도 그 방은 잠기지 않고 초안이 남는다(AI-03)', async () => {
  const fx = makeFixture()
  const { app, page } = await launch(fx)
  try {
    // 첫 보내기는 성공, 둘째는 실패를 돌려주되 각 보내는 순간을 붙잡아 둔다.
    await app.evaluate(({ ipcMain }) => {
      let calls = 0
      ipcMain.removeHandler('bots:send')
      ipcMain.handle('bots:send', async () => {
        calls += 1
        const call = calls
        await new Promise<void>((resolve) => {
          Object.defineProperty(globalThis, `releaseAi03Room${String(call)}`, { value: resolve, configurable: true })
        })
        return call === 1
          ? { ok: true }
          : { ok: false, error: '받는 이름을 찾을 수 없습니다. @ 뒤에서 참가자를 고르세요.' }
      })
    })
    const input = page.locator('#room-input')
    const status = page.locator('#room-status')
    const send = page.locator('#room-send')
    const p1 = page.locator('.proj-head[data-proj="p1"]')
    const p2 = page.locator('.proj-head[data-proj="p2"]')

    // 시작 선택이 세션이면 대화 화면은 그 세션을 보인다 — 방은 `전체` 로 연다(결정 11).
    await page.locator('#chat-all').click()

    // 성공: P1 이 보내는 중에 P2 로 옮겨 초안을 적는다.
    await input.fill('@Bot 첫 번째')
    await send.click()
    await expect(status).toHaveText('보내는 중…')
    await expect(send).toBeDisabled()
    await p2.click()
    await expect(page.locator('#room-who')).toHaveText('Zeta')
    await expect(status).toHaveText('')
    const draft = 'Zeta 에 남는 초안'
    await input.fill(draft)
    await expect(send).toBeEnabled()

    await releaseGate(app, 'releaseAi03Room1')
    // P2 는 보낸 프로젝트가 아니므로 성공 결과가 와도 잠금·문구가 붙지 않고 초안도 지워지지 않는다.
    // (옛 코드는 성공 즉시 입력을 비워 버튼이 비활성이 된다.)
    await expect(send).not.toBeDisabled({ timeout: 2_000 })
    await expect(input).toHaveValue(draft)
    await expect(status).toHaveText('')
    await p1.click()
    await expect(page.locator('#room-who')).toHaveText('Nimbus')
    await expect(status).toHaveText('')

    // 실패: P1 이 보내는 중에 P2 로 옮겼다가 P1 으로 돌아오면 오류가 보인다.
    await input.fill('@Bot 두 번째')
    await send.click()
    await expect(status).toHaveText('보내는 중…')
    await p2.click()
    await expect(status).toHaveText('')
    await input.fill('P2 실패 초안')
    await expect(send).toBeEnabled()
    await releaseGate(app, 'releaseAi03Room2')
    await p1.click()
    await expect(status).toHaveText('받는 이름을 찾을 수 없습니다. @ 뒤에서 참가자를 고르세요.')
    await expect(status).toHaveClass('status err')
  } finally {
    await app.close()
    rmSync(fx.base, { recursive: true, force: true, maxRetries: 10 })
  }
})
