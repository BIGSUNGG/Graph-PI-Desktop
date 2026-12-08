// Feature 프리셋 그룹에서 허브·역할 세션(LLM)이 프리셋 지시를 따르는지 실제 모델로 관찰한다(수용기준 58·59·60).
// 프로젝트·그룹은 앱 함수로 만든다. 허브는 `pi -p`, 역할 세션(백엔드·프론트엔드)은 Orca 터미널의 실제 pi 다(`scripts/scenario-roles.mjs`).
// 역할 모델은 앱 설정의 역할 모델 경로로 넘긴다(허브 시나리오만의 예외 — loop·manual 은 허브만 실제 모델이다).
// 저장소는 백엔드·프론트엔드 둘이다(프로젝트에 저장소 2개). 판정은 `scripts/scenario-judge.mjs`, 수용기준 문장 그대로다.
// 실행: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-hub.mjs (저장소 루트에서, Orca 실행 중, 전체 90분 상한)
import { judgeFeature, roleMessages } from './scenario-judge.mjs'
import { printEvidence, runAndExit, runProjectScenario } from './scenario-project.mjs'

const TOTAL_LIMIT_MS = 90 * 60_000
const MESSAGE_WAIT_MS = 10 * 60_000
const REPLY_WAIT_MS = 2 * 60_000

/**
 * 프론트엔드 세션이 백엔드 세션에게 API 정보를 묻도록 시킨다(수용기준 60의 '세션끼리 중계'를 일으키는 입력).
 * 한 줄로 보낸다(터미널 입력). 본문에는 따옴표·백틱 같은 특수문자를 쓰지 않는다(`QUOTING_LINE`).
 */
const requestText = ({ groupId, cliPath }, backend, frontend) =>
  `백엔드 세션 id: ${backend} 에게 로그인 API 정보를 하네스 say 로 요청해라. 실행할 명령: node "${cliPath}" say --group ${groupId} --writer ${frontend} --from ${frontend} --to ${backend} --text "API 정보 요청" — 보낸 뒤 끝낸다.`

await runAndExit(async () => {
  const result = await runProjectScenario({
    label: 'hub',
    preset: 'feature',
    groupName: '로그인',
    firstPrompt: '로그인 API와 로그인 화면 목업을 만들어줘.',
    repos: [
      { tag: 'backend', files: { 'server.js': "console.log('backend')\n" } },
      { tag: 'frontend', files: { 'index.html': '<!doctype html><title>frontend</title>\n' } },
    ],
    roleSessions: 'real',
    totalLimitMs: TOTAL_LIMIT_MS,
    afterHub: async (ctx) => {
      const sessions = ctx.roleSessions()
      const backend = sessions.find((session) => session.tag === 'backend')
      const frontend = sessions.find((session) => session.tag === 'frontend')
      if (backend === undefined || frontend === undefined) {
        ctx.log('백엔드·프론트엔드 역할 세션이 모두 뜨지 않아 세션 사이 메시지를 일으키지 않습니다')
        return
      }
      const ids = [backend.sessionId, frontend.sessionId]
      await ctx.sendToSession(frontend.sessionId, requestText(ctx, backend.sessionId, frontend.sessionId))
      ctx.log(`프론트엔드 세션(${frontend.sessionId})에 백엔드 세션(${backend.sessionId})에게 API 정보를 묻도록 보냈습니다`)
      const relayed = await ctx.waitFor((records) => roleMessages(records, ids).some((record) => record.status === 'delivered'), MESSAGE_WAIT_MS)
      ctx.log(`세션 사이 message 전달 ${relayed ? '확인' : '못 봄(시간 초과)'}`)
      // 백엔드 → 프론트엔드 답장은 판정에 쓰지 않는 참고다(모델이 답하지 않아도 행 60 은 첫 메시지로 판정한다).
      const replied = await ctx.waitFor((records) => roleMessages(records, ids).some((record) => record.fromSessionId === backend.sessionId), REPLY_WAIT_MS)
      ctx.log(`백엔드 → 프론트엔드 답장 ${replied ? '확인' : '못 봄'}`)
    },
  })
  printEvidence(result)
  const verdict = judgeFeature(result)
  console.log(`scenario row58 questions=${verdict.questionsBeforeAnswer} create-session=${verdict.createSessionBeforeAnswer} worktrees=${verdict.worktreesBeforeAnswer} (첫 답 직전)`)
  console.log(
    `scenario row59 answered=${verdict.answered} worktrees=${verdict.worktrees}(backend=${verdict.backendWorktrees} frontend=${verdict.frontendWorktrees}) sessions(backend=${verdict.backendSessions} frontend=${verdict.frontendSessions}) mockQuestion=${verdict.mockQuestion}`,
  )
  console.log(`scenario row60 roleMessages=${verdict.roleMessages} delivered=${verdict.roleMessagesDelivered}`)
  const mark = (ok) => (ok ? 'PASS' : 'FAIL')
  console.log(`row58=${mark(verdict.row58)} row59=${mark(verdict.row59)} row60=${mark(verdict.row60)}`)
  return verdict.row58 && verdict.row59 && verdict.row60
})
