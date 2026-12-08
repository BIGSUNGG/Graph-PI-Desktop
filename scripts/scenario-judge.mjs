// scenario-hub·loop·manual 의 판정(수용기준 58~62·64). 파일·Orca·모델을 건드리지 않는 순수 함수만 둔다 —
// `scripts/scenario-project.mjs` 가 돌려준 결과(또는 `scripts/check-scenario-project.mjs` 의 가짜 레코드)를 받아 PASS/FAIL 을 낸다.
// 판정은 앱 함수가 만든 레코드·그룹 스토어 값으로만 한다. 모델 문장은 쓰지 않는다.
//
// 입력 모양(`runProjectScenario` 결과의 일부):
//   result.group     그룹 스토어 레코드 { worktreeIds, sessionNames, hubSessionId, … } (정리 전 값)
//   result.records   상태 파일의 원본 줄(append-only, 같은 id 가 여러 번 나올 수 있다)
//   result.commands  마지막 스냅샷의 command 레코드(상태·result 포함)
//   result.turns     허브 실행마다 { questions, createSessionCommands, worktrees, answered, … } (답하기 전 값)

/** 같은 id 의 마지막 레코드만 남긴다(상태 전이는 새 레코드 append 라서 마지막이 이긴다). */
export function latestById(records, type) {
  const latest = new Map()
  for (const record of records) if (record.type === type) latest.set(record.id, record)
  return [...latest.values()]
}

/** create-session 결과(`session=<id> name=<이름> worktree=<id>`)의 세션 id. 아니면 null. */
export function sessionIdOf(command) {
  if (command.action !== 'create-session' || command.status !== 'done') return null
  return /^session=(\S+)/u.exec(command.result ?? '')?.[1] ?? null
}

/** 완료된 create-session 이 만든 세션 id 목록(중복 없이). */
export function createdSessionIds(commands) {
  return [...new Set(commands.map(sessionIdOf).filter((id) => id !== null))]
}

/** Loop 프리셋 집계: 고유 loop 수, 하위 Goal 수(부모 Goal 이 있는 Goal), 하위 Goal 에 연결된 loop 수. */
export function summarizeLoop(records) {
  const loops = latestById(records, 'loop')
  const goals = latestById(records, 'goal')
  const subGoalIds = new Set(goals.filter((goal) => typeof goal.parentGoalId === 'string' && goal.parentGoalId !== '').map((goal) => goal.id))
  return {
    loops: loops.length,
    goals: goals.length,
    subGoals: subGoalIds.size,
    linkedLoops: loops.filter((loop) => subGoalIds.has(loop.goalId)).length,
    raw: {
      loop: records.filter((record) => record.type === 'loop').length,
      goal: records.filter((record) => record.type === 'goal').length,
    },
  }
}

/**
 * 행 61: 그룹 스토어의 워크트리가 6개 이상이고 고유 loop 가 6개 이상.
 * 행 64: 하위 Goal 이 6개 이상이고 그 하위 Goal 에 연결된 loop 가 6개 이상.
 */
export function judgeLoop(result) {
  const summary = summarizeLoop(result.records)
  const worktrees = result.group.worktreeIds.length
  return {
    ...summary,
    worktrees,
    row61: worktrees >= 6 && summary.loops >= 6,
    row64: summary.subGoals >= 6 && summary.linkedLoops >= 6,
  }
}

/**
 * Feature 프리셋.
 * 행 58: 첫 허브 실행이 끝났을 때(= 사용자가 답하기 전) 질문 레코드가 있고 create-session 명령이 0건, 그룹 워크트리가 0개.
 * 행 59: 답변이 한 번 이상 기록된 뒤 그룹 워크트리가 1개 이상이고 완료된 create-session 이 세션을 하나 이상 기록했다(세션 이름이 그룹 스토어에 있다).
 * 행 60: 허브가 이 그룹의 서로 다른 세션 둘 이상에게 보낸 message 레코드가 있다. 세션은 실제로 돌지 않아 '세션끼리' 메시지는 생기지 않으므로
 *        '허브 → 세션' 으로 판정한다(프론트엔드가 API 정보를 요청했다는 것은 시나리오가 허브에 알린다). 사용자·봇에게 보낸 message 는 세지 않는다.
 * `mockQuestion`·`strict59` 는 참고 값이다(이전 행 59 판정: 워크트리 2개 이상 + 목업 질문).
 */
export function judgeFeature(result) {
  const first = result.turns[0]
  const sessionIds = createdSessionIds(result.commands)
  const group = result.group
  const recordedSessions = sessionIds.filter((id) => group.sessionNames[id] !== undefined)
  const worktrees = group.worktreeIds.length
  const answeredRounds = result.turns.filter((turn) => turn.answered > 0).length
  const relayed = result.records.filter(
    (record) => record.type === 'message' && record.fromSessionId === group.hubSessionId && sessionIds.includes(record.toSessionId),
  )
  const relayTargets = new Set(relayed.map((record) => record.toSessionId))
  const mockQuestion = result.records.some((record) => record.type === 'question' && JSON.stringify(record).includes('목업'))
  return {
    questionsBeforeAnswer: first?.questions ?? 0,
    createSessionBeforeAnswer: first?.createSessionCommands ?? 0,
    worktreesBeforeAnswer: first?.worktrees ?? 0,
    answeredRounds,
    worktrees,
    sessions: recordedSessions.length,
    relayMessages: relayed.length,
    relayTargets: relayTargets.size,
    mockQuestion,
    row58: first !== undefined && first.questions > 0 && first.createSessionCommands === 0 && first.worktrees === 0,
    row59: answeredRounds >= 1 && worktrees >= 1 && recordedSessions.length >= 1,
    row60: relayTargets.size >= 2,
    strict59: answeredRounds >= 1 && worktrees >= 2 && mockQuestion,
  }
}

// Feature·Loop 단계 지시의 첫머리(`src/main/preset.ts` 의 PRESET_STEPS). Manual 프롬프트에는 없어야 한다.
const OTHER_PRESET_STEP_MARKERS = ['명세 질문:', '검토 축 분해:']

/**
 * 행 62(Manual): 허브 프롬프트에 첫 요청이 실리고 Feature·Loop 단계 지시가 없다. 그 첫 요청을 받은 허브가 단계 진행 전에 question 레코드를 만들고,
 * 승인(답변) 없이 create-session 을 하지 않는다. 첫 허브 실행이 끝난 시점의 값으로 본다(시나리오는 Manual 에서 답하지 않고 끝낸다).
 */
export function judgeManual(result) {
  const first = result.turns[0]
  const prompt = result.hub.firstPromptText
  const carriesFirstRequest = prompt.includes(`첫 요청: ${result.firstPrompt}`)
  const noPresetSteps = !OTHER_PRESET_STEP_MARKERS.some((marker) => prompt.includes(marker))
  return {
    carriesFirstRequest,
    noPresetSteps,
    questions: first?.questions ?? 0,
    createSessionCommands: first?.createSessionCommands ?? 0,
    worktrees: first?.worktrees ?? 0,
    row62:
      carriesFirstRequest && noPresetSteps && first !== undefined && first.questions > 0 && first.createSessionCommands === 0 && first.worktrees === 0,
  }
}
