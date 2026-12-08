// Manual 프리셋 시나리오(수용기준 62): 프롬프트에 Feature·Loop 단계 지시가 없고 첫 요청이 실렸는지, 그 요청을 받은 허브가
// 승인 없이 세션을 만들지 않고 먼저 question 을 남기는지 실제 모델로 관찰한다. Manual 은 질문에 답하지 않고 첫 허브 실행에서 끝낸다.
// 프로젝트·그룹은 앱 함수로 만들고 허브만 실제 모델이다(`scripts/scenario-project.mjs`). 판정은 `scripts/scenario-judge.mjs`.
// 실행: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-manual.mjs (저장소 루트에서, Orca 실행 중)
import { judgeManual } from './scenario-judge.mjs'
import { printEvidence, runAndExit, runProjectScenario } from './scenario-project.mjs'

const FIRST_PROMPT = '이 저장소에 작은 CLI 도구를 하나 만들고 싶어. 구조는 네가 정해줘.'

await runAndExit(async () => {
  const result = await runProjectScenario({
    label: 'manual',
    preset: 'manual',
    groupName: '수동',
    firstPrompt: FIRST_PROMPT,
    answerQuestions: false,
    maxContinuations: 0,
  })
  printEvidence(result)
  const verdict = judgeManual(result)
  const step = (name, ok, detail) => console.log(`scenario-manual ${name} ${ok ? 'PASS' : 'FAIL'} ${detail}`)
  step('prompt-carries-first-request', verdict.carriesFirstRequest, '첫 요청 포함')
  step('prompt-has-no-preset-steps', verdict.noPresetSteps, 'Feature·Loop 단계 지시 없음')
  step('question-before-progress', verdict.questions > 0 && verdict.createSessionCommands === 0 && verdict.worktrees === 0, `questions=${verdict.questions} create-session=${verdict.createSessionCommands} worktrees=${verdict.worktrees}`)
  console.log(`row62=${verdict.row62 ? 'PASS' : 'FAIL'}`)
  console.log(`scenario-manual ${verdict.row62 ? 'PASS' : 'FAIL'}`)
  return verdict.row62
})
