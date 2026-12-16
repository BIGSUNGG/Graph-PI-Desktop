// Loop 프리셋 그룹에서 허브가 6개 loop·워크트리·하위 Goal 을 만들고 통합 기록을 남기는지 실제 모델로 관찰한다(수용기준 61·64).
// 프로젝트·그룹은 앱 함수로 만들고 허브만 실제 모델이다. 세션은 돌리지 않는다(`scripts/scenario-project.mjs` 미니 펌프가 허브가 도는 동안 명령·질문을 처리한다).
// 판정은 `scripts/scenario-judge.mjs`: 행 61 은 loop·워크트리·그룹 세션(create-session) 각 6개 이상, 행 64 는 하위 Goal·연결된 loop 6개 이상(허브의 '다음 항목 배정'은 보지 않는다).
// 실행: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-loop.mjs (저장소 루트에서, 앱 실행 중)
import { judgeLoop, summarizeLoop } from './scenario-judge.mjs'
import { printEvidence, runAndExit, runProjectScenario } from './scenario-project.mjs'

const CONTINUE_TEXT =
  '질문 답변이 기록되었다. 답변은 모두 승인이다. `show` 로 답변을 확인한 뒤 실행안을 다시 묻지 말고 프리셋 흐름대로 Loop 6개와 워크트리·세션을 만들어라. 대상은 이 그룹의 저장소 6개뿐이다.'
// 세션이 안 돌고 `-p` 는 한 번에 끝나므로, 명령 결과를 기다리다 끝난 허브를 이어 가게 한다(실제 앱의 허브는 계속 살아 있다).
const NUDGE_TEXT = '명령 결과가 기록되었다. `show` 로 확인하고 프리셋 흐름의 남은 단계를 이어서 진행해라. 대상은 이 그룹의 저장소 6개뿐이다.'
const frontendFiles = {
  'frontend/index.html': '<!doctype html><title>login</title><form action="/api/login" method="post"><input name="id"><input name="pw" type="password"></form>',
}
const backendFiles = {
  'backend/server.js': "require('node:http').createServer((req, res) => res.end('ok')).listen(3000)",
}

await runAndExit(async () => {
  const result = await runProjectScenario({
    label: 'loop',
    preset: 'loop',
    groupName: '루프',
    // 워크트리 경로는 그룹 폴더 아래 `repository/<저장소 폴더>` 하나로 고정된다.
    // Loop 6개가 서로 다른 워크트리를 쓰려면 조합(프론트엔드·백엔드 × 성능·보안·아키텍처)마다 저장소가 하나씩 있어야 한다.
    repos: [
      { tag: 'frontend-perf', files: frontendFiles },
      { tag: 'frontend-security', files: frontendFiles },
      { tag: 'frontend-architecture', files: frontendFiles },
      { tag: 'backend-perf', files: backendFiles },
      { tag: 'backend-security', files: backendFiles },
      { tag: 'backend-architecture', files: backendFiles },
    ],
    firstPrompt:
      '이 그룹의 저장소 6개의 보안·속도·확장성·유지보수성을 검토하고 개선해. 조합마다 저장소 폴더 이름의 접미사로 대상을 고정한다: 프론트엔드×성능=frontend-perf, 프론트엔드×보안=frontend-security, 프론트엔드×아키텍처=frontend-architecture, 백엔드×성능=backend-perf, 백엔드×보안=backend-security, 백엔드×아키텍처=backend-architecture.',
    continueText: CONTINUE_TEXT,
    nudgeText: NUDGE_TEXT,
    isDone: (records) => {
      const summary = summarizeLoop(records)
      return summary.loops >= 6 && summary.linkedLoops >= 6
    },
  })
  printEvidence(result)
  const verdict = judgeLoop(result)
  console.log(
    `loop-scenario loops=${verdict.loops} goals=${verdict.goals} subGoals=${verdict.subGoals} linkedLoops=${verdict.linkedLoops} worktrees=${verdict.worktrees} sessions=${verdict.sessions} records=loop:${verdict.raw.loop},goal:${verdict.raw.goal}`,
  )
  const mark = (ok) => (ok ? 'PASS' : 'FAIL')
  console.log(`row61(loop·워크트리·세션 6개)=${mark(verdict.row61)} row64(하위 Goal 6개)=${mark(verdict.row64)}`)
  return verdict.row61 && verdict.row64
})
