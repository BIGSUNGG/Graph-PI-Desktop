// Manual 프리셋 시나리오(수용기준 62): 'Manual 그룹은 프리셋 지시 없이 허브가 구조를 정하고 첫 프롬프트가 없으면 입력을 기다린다'를 실제 모델로 관찰한다.
// 그룹을 둘 만든다(둘 다 앱 경로 `planCreateGroup`·`executeCreateGroup` 이다). 허브만 실제 모델이고 Manual 은 질문에 답하지 않고 첫 허브 실행에서 끝낸다.
//   (a) 첫 요청이 있는 그룹: 허브 프롬프트에 첫 요청이 실리고 Feature·Loop 단계 지시가 없고, 허브가 구조를 정했다(question 또는 create-session ≥ 1).
//   (b) 첫 요청이 없는 그룹: 허브 프롬프트에 대기 문구가 있고, 허브가 끝나거나 실행 상한(8분)이 될 때까지 create-session 0건·워크트리 0개다.
// 그룹마다 임시 프로젝트·저장소를 따로 쓰며 차례로 돈다. 판정은 `scripts/scenario-judge.mjs`(`judgeManual`·`judgeManualWait`).
// 실행: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-manual.mjs (저장소 루트에서, Orca 실행 중)
import { judgeManual, judgeManualRow, judgeManualWait } from './scenario-judge.mjs'
import { printEvidence, runAndExit, runProjectScenario } from './scenario-project.mjs'

const FIRST_PROMPT = '이 저장소에 작은 CLI 도구를 하나 만들고 싶어. 구조는 네가 정해줘.'
/** (b) 허브 실행 한 번의 상한. 기다리는 허브는 스스로 끝나지 않을 수 있다. */
const WAIT_RUN_LIMIT_MS = 8 * 60_000
/**
 * (b) 첫 허브 실행의 사용자 메시지. 기본 메시지('지시를 시작해라.')는 대기 문구('기다려라')와 모순이라 쓰지 않는다.
 * 앱은 첫 요청이 없는 허브를 첫 프롬프트 파일만으로 띄우므로, 시나리오(`pi -p` 는 메시지가 필요하다)는 새 지시를 더하지 않는 문장을 쓴다.
 */
const WAIT_FIRST_TEXT = '위 지시를 따라라.'

await runAndExit(async () => {
  const withRequest = await runProjectScenario({
    label: 'manual',
    preset: 'manual',
    groupName: '수동',
    firstPrompt: FIRST_PROMPT,
    answerQuestions: false,
    maxContinuations: 0,
  })
  printEvidence(withRequest)
  const first = judgeManual(withRequest)
  const step = (name, ok, detail) => console.log(`scenario-manual ${name} ${ok ? 'PASS' : 'FAIL'} ${detail}`)
  step('prompt-carries-first-request', first.carriesFirstRequest, '첫 요청 포함')
  step('prompt-has-no-preset-steps', first.noPresetSteps, 'Feature·Loop 단계 지시 없음')
  step('hub-decided-structure', first.structured, `questions=${first.questions} create-session=${first.createSessionCommands}`)
  console.log(`row62a=${first.row62a ? 'PASS' : 'FAIL'} (첫 요청 있음)`)

  const empty = await runProjectScenario({
    label: 'manual-empty',
    preset: 'manual',
    groupName: '수동대기',
    firstPrompt: '',
    firstText: WAIT_FIRST_TEXT,
    answerQuestions: false,
    maxContinuations: 0,
    runLimitMs: WAIT_RUN_LIMIT_MS,
    totalLimitMs: WAIT_RUN_LIMIT_MS + 4 * 60_000,
  })
  printEvidence(empty)
  const wait = judgeManualWait(empty)
  step('prompt-has-wait-line', wait.hasWaitLine, '허브 첫 프롬프트에 대기 문구')
  step('hub-ran', wait.ran, `exit=${empty.turns[0]?.exit ?? '없음'} timedOut=${wait.hubTimedOut}`)
  step('waits-without-sessions', wait.createSessionCommands === 0 && wait.worktrees === 0, `create-session=${wait.createSessionCommands} worktrees=${wait.worktrees}`)
  console.log(`row62b=${wait.row62b ? 'PASS' : 'FAIL'} (첫 요청 없음)`)

  const ok = judgeManualRow(first, wait)
  console.log(`row62=${ok ? 'PASS' : 'FAIL'}`)
  console.log(`scenario-manual ${ok ? 'PASS' : 'FAIL'}`)
  return ok
})
