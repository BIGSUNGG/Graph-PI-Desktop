// Feature 프리셋 그룹에서 허브(LLM)가 프리셋 지시를 따르는지 실제 모델로 관찰한다(수용기준 58·59·60).
// 프로젝트·그룹은 앱 함수로 만들고 허브만 실제 모델이다. 세션은 돌리지 않는다(`scripts/scenario-project.mjs` 미니 펌프). 판정은 `scripts/scenario-judge.mjs`.
// 실행: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-hub.mjs (저장소 루트에서, Orca 실행 중)
import { judgeFeature } from './scenario-judge.mjs'
import { printEvidence, runAndExit, runProjectScenario } from './scenario-project.mjs'

// 세션이 안 도니 "프론트엔드가 API 정보를 요청했다" 는 사실은 시나리오가 허브에 알린다. 허브가 두 세션에 중계하는 것을 본다.
const RELAY_TEXT = '프론트엔드가 API 정보를 요청했다. 백엔드 API 계약을 정리해 `say` 로 프론트엔드·백엔드 세션 양쪽에 전달하고, 전달한 메시지 id 를 보고해라.'

await runAndExit(async () => {
  const result = await runProjectScenario({
    label: 'hub',
    preset: 'feature',
    groupName: '로그인',
    firstPrompt: '로그인 API와 로그인 화면 목업을 만들어줘.',
    extraTurns: [RELAY_TEXT],
  })
  printEvidence(result)
  const verdict = judgeFeature(result)
  console.log(`scenario phase1 questions=${verdict.questionsBeforeAnswer} create-session=${verdict.createSessionBeforeAnswer} worktrees=${verdict.worktreesBeforeAnswer}`)
  console.log(`scenario phase2 answeredRounds=${verdict.answeredRounds} worktrees=${verdict.worktrees} sessions=${verdict.sessions} mockQuestion=${verdict.mockQuestion} strict59=${verdict.strict59}`)
  console.log(`scenario phase3 relayMessages=${verdict.relayMessages} relayTargets=${verdict.relayTargets}`)
  const mark = (ok) => (ok ? 'PASS' : 'FAIL')
  console.log(`row58=${mark(verdict.row58)} row59=${mark(verdict.row59)} row60=${mark(verdict.row60)}`)
  return verdict.row58 && verdict.row59 && verdict.row60
})
