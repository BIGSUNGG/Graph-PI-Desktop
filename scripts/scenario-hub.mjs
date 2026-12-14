// Feature 프리셋 그룹에서 허브·역할 세션(LLM)이 프리셋 지시를 따르는지 실제 모델로 관찰한다(수용기준 58·59·60).
// 프로젝트·그룹은 앱 함수로 만든다. 허브도 역할 세션과 같이 Orca 터미널의 실제 pi 다(`hubSessions: 'real'`, `scripts/scenario-roles.mjs`).
// 허브가 터미널에 살아 있어야 세션이 보낸 보고를 앱과 같은 길로 받고, 받은 보고로 세션에 지시·계약을 돌려보낸다(행 60).
// 역할 모델은 앱 설정의 역할 모델 경로로 넘긴다(허브 시나리오만의 예외 — loop·manual 은 허브만 실제 모델이다).
// 저장소는 백엔드·프론트엔드 둘이다(프로젝트에 저장소 2개). 판정은 `scripts/scenario-judge.mjs`, 수용기준 문장 그대로다.
// 실행: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-hub.mjs (저장소 루트에서, Orca 실행 중, 전체 90분 상한)
import { featureDone, judgeFeature } from './scenario-judge.mjs'
import { printEvidence, runAndExit, runProjectScenario } from './scenario-project.mjs'

const TOTAL_LIMIT_MS = 90 * 60_000

/**
 * 프론트엔드 세션이 허브에게 로그인 API 정보를 묻도록 시킨다(수용기준 60의 허브가 보고를 받고 돌려보내는 입력).
 * 백엔드에 직접 묻지 않는다 — 허브가 계약을 정리해 두 세션에 돌려보내야 한(행 60).
 * 한 줄로 보낸다(터미널 입력). 본문에는 따옴표·백틱 같은 특수문자를 쓰지 않는다.
 */
const requestText = ({ groupId, cliPath }, hub, frontend) =>
  `허브 세션 id: ${hub} 에게 하네스 say 로 로그인 API 정보를 요청해라. 실행할 명령: node "${cliPath}" say --group ${groupId} --writer ${frontend} --from ${frontend} --to ${hub} --text "API 정보 요청" — 보낸 뒤 끝낸다.`

const repos = [
  { tag: 'backend', files: { 'server.js': "console.log('backend')\n" } },
  { tag: 'frontend', files: { 'index.html': '<!doctype html><title>frontend</title>\n' } },
]

await runAndExit(async () => {
  const result = await runProjectScenario({
    label: 'hub',
    preset: 'feature',
    groupName: '로그인',
    firstPrompt: '로그인 API와 로그인 화면 목업을 만들어줘.',
    repos,
    roleSessions: 'real',
    hubSessions: 'real',
    totalLimitMs: TOTAL_LIMIT_MS,
    // 터미널 허브는 끝나지 않으므로 행 59·60 근거(워크트리·세션·목업 질문·답, 허브가 두 세션에 delivered)가 기록에 남으면 멈춘다.
    isDone: (records, group, repoSpecs) => featureDone(records, group, repoSpecs),
    afterHub: async (ctx) => {
      const sessions = ctx.roleSessions()
      const backend = sessions.find((session) => session.tag === 'backend')
      const frontend = sessions.find((session) => session.tag === 'frontend')
      const hub = ctx.group().hubSessionId
      if (backend === undefined || frontend === undefined) {
        ctx.log('백엔드·프론트엔드 역할 세션이 모두 뜨지 않아 세션 사이 메시지를 일으키지 않습니다')
        return
      }
      await ctx.sendToSession(frontend.sessionId, requestText(ctx, hub, frontend.sessionId))
      ctx.log(`프론트엔드 세션(${frontend.sessionId})에 허브 세션(${hub})에게 API 정보를 묻도록 보냈습니다`)
      // 허브가 두 세션에 각각 delivered 로 보내면 `isDone`(featureDone)이 허브를 멈춘다. 세션 사이 message 수는 판정 출력이 센다.
    },
  })
  printEvidence(result)
  const verdict = judgeFeature(result)
  console.log(`scenario row58 questions=${verdict.questionsBeforeAnswer} create-session=${verdict.createSessionBeforeAnswer} worktrees=${verdict.worktreesBeforeAnswer} (첫 답 직전)`)
  console.log(
    `scenario row59 answered=${verdict.answered} worktrees=${verdict.worktrees}(backend=${verdict.backendWorktrees} frontend=${verdict.frontendWorktrees}) sessions(backend=${verdict.backendSessions} frontend=${verdict.frontendSessions}) mockQuestion=${verdict.mockQuestion}`,
  )
  console.log(
    `scenario row60 roleMessages=${verdict.roleMessages} delivered=${verdict.roleMessagesDelivered} hubMessages=${verdict.hubMessages} hubToFrontend=${verdict.hubToFrontend} hubToBackend=${verdict.hubToBackend}`,
  )
  const suspended = (result.suspended?.count ?? 0) > 0
  const mark = (ok) => (suspended ? 'INVALID' : ok ? 'PASS' : 'FAIL')
  console.log(`row58=${mark(verdict.row58)} row59=${mark(verdict.row59)} row60=${mark(verdict.row60)}`)
  return !suspended && verdict.row58 && verdict.row59 && verdict.row60
})
