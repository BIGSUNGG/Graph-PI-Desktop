/**
 * 수용기준 60 의 화면 증거: 한 역할 세션이 다른 역할 세션에게 보낸 에이전트 메시지가 보낸 세션 채팅과 받은 세션 채팅 모두에 `에이전트` 라벨로 그려진다.
 * 라벨 문구·방향 판정은 `src/renderer/src/chat/live.test.ts` 가 함수 단위로 보고, 여기서는 앱 화면(MessageStream 의 AgentMessageRow)이 실제로 그리는지 본다.
 * 같은 그룹 상태 파일의 message 레코드 1건을 두 세션 채팅에서 차례로 열어 라벨이 `에이전트 · 보냄`·`에이전트 · 받음` 으로 갈리는지 단언한다.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import { writeProjectGroups } from './project-fixture.ts'

const SLUG = '-C-Projects-agent-message-fixture'
const GROUP_ID = 'agent-msg'
const SENDER = 'sess-sender'
const RECEIVER = 'sess-receiver'
const BODY = '백엔드 세션이 프론트엔드 세션에게: API 응답 형태를 알려 주세요.'

/** 세션 제목은 파일명 `<ISO>_<이름>_<id>.jsonl` 의 이름 조각에서 온다(src/main/pi/lineage.ts titleForFile). */
function writeSession(dir: string, id: string, cwd: string, title: string, startedAt: number): void {
  mkdirSync(join(dir, SLUG), { recursive: true })
  const stamp = new Date(startedAt).toISOString()
  const lines = [
    JSON.stringify({ type: 'session', version: 3, id, cwd, timestamp: stamp }),
    JSON.stringify({ type: 'message', message: { role: 'user', at: stamp, content: title } }),
  ]
  writeFileSync(join(dir, SLUG, `${stamp.replace(/[:.]/g, '-')}_${title}_${id}.jsonl`), `${lines.join('\n')}\n`)
}

test('에이전트 메시지는 보낸 세션 채팅과 받은 세션 채팅에 모두 에이전트 라벨로 그려진다', async () => {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-agent-message-'))
  const sessions = join(base, 'sessions')
  const data = join(base, 'data')
  const repo = join(base, 'repo')
  mkdirSync(repo, { recursive: true })
  mkdirSync(join(data, 'projects', 'e2e', `group_${GROUP_ID}`, '.graph-pi'), { recursive: true })
  const now = Date.now()
  writeSession(sessions, SENDER, repo, 'SENDER', now - 120_000)
  writeSession(sessions, RECEIVER, repo, 'RECEIVER', now - 60_000)

  writeProjectGroups(data, [
    {
      id: GROUP_ID,
      name: '에이전트메시지',
      note: '',
      preset: 'manual',
      firstPrompt: '',
      hubSessionId: SENDER,
      parentRepo: repo,
      createdAt: new Date(now - 180_000).toISOString(),
      worktreeIds: ['wt-1'],
      worktreePaths: { 'wt-1': repo },
      worktreeNames: {},
      sessionNames: {},
      worktreeTerminals: {},
      hubTerminalId: null,
      hubCwd: repo,
    },
  ])
  const at = new Date(now - 30_000).toISOString()
  const record = {
    type: 'message',
    id: 'msg-1',
    groupId: GROUP_ID,
    seq: 1,
    at,
    schemaVersion: 1,
    writer: SENDER,
    fromSessionId: SENDER,
    toSessionId: RECEIVER,
    body: BODY,
    status: 'delivered',
    createdAt: at,
    deliveredAt: at,
    failureReason: null,
    resumeAttempted: false,
  }
  writeFileSync(join(data, 'projects', 'e2e', `group_${GROUP_ID}`, '.graph-pi', 'state.jsonl'), `${JSON.stringify(record)}\n`)
  writeFileSync(
    join(data, 'app-settings.json'),
    JSON.stringify({ lastGroupId: GROUP_ID, view: 'chat', listFilter: 'all', inspectorTab: 'goal', inspectorHeight: 260 }),
  )
  writeFileSync(
    join(data, 'orca.json'),
    JSON.stringify({
      reachable: true,
      projects: [{ id: 'p-1', displayName: '에이전트메시지', path: repo, repoIds: ['r-1'] }],
      worktrees: [{ id: 'wt-1', displayName: 'agent-msg', branch: 'main', path: repo, repoId: 'p-1', parentWorktreeId: null }],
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
    const window = await app.firstWindow()
    await window.setViewportSize({ width: 1240, height: 860 })
    await expect(window.locator('.app')).toBeVisible()

    const label = window.locator('.chat-main .chat-log .agent-msg .head span').first()
    const bubble = window.locator('.chat-main .chat-log .agent-msg .bubble')

    // 보낸 세션 채팅
    await window.locator('.chat-item', { hasText: 'SENDER' }).click()
    await expect(label).toHaveText('에이전트 · 보냄')
    await expect(bubble).toHaveText(BODY)

    // 받은 세션 채팅: 같은 레코드가 방향만 바뀌어 그려진다.
    await window.locator('.chat-item', { hasText: 'RECEIVER' }).click()
    await expect(label).toHaveText('에이전트 · 받음')
    await expect(bubble).toHaveText(BODY)
  } finally {
    await app.close()
  }
})
