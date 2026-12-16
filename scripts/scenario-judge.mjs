// scenario-hub·loop·manual 의 판정(수용기준 58~62·64). 파일·터미널·모델을 건드리지 않는 순수 함수만 둔다 —
// `scripts/scenario-project.mjs` 가 돌려준 결과(또는 `scripts/check-scenario-project.mjs` 의 가짜 레코드)를 받아 PASS/FAIL 을 낸다.
// 판정은 앱 함수가 만든 레코드·그룹 스토어 값으로만 한다. 모델 문장은 쓰지 않는다.
//
// 입력 모양(`runProjectScenario` 결과의 일부):
//   result.group     그룹 스토어 레코드 { worktreeIds, sessionNames, hubSessionId, … } (정리 전 값)
//   result.records   상태 파일의 원본 줄(append-only, 같은 id 가 여러 번 나올 수 있다)
//   result.commands  마지막 스냅샷의 command 레코드(상태·result 포함)
//   result.turns     허브 실행마다 { questions, createSessionCommands, worktrees, answered, … } (그 실행이 끝난 시점의 값)
//   result.beforeFirstAnswer  첫 답을 기록하기 직전 { questions, pendingQuestions, createSessionCommands, worktrees }. 답한 적이 없으면 null
//   result.answers   시나리오가 적은 질문 답 [{ id, sessionId, source }]
//   result.repos     시나리오 저장소 [{ tag, name, dir }]. 워크트리 경로 `<작업공간>/<저장소 폴더>/<이름>` 의 저장소 폴더가 `name` 이다
//   result.roleLaunches  처음 띄운 역할 세션 [{ role, sessionId, cwd, repo }]. `repo` 는 `repos[].tag` 또는 null
//   result.failure   펌프·가짜 역할 세션이 실패한 사유. 없으면 null(없어도 된다) — 있으면 모든 행이 FAIL 이다
//   result.cleanup   역할 세션 터미널 정리 결과 { closed, failed }. 없어도 된다 — failed 가 0 이 아니면 모든 행이 FAIL 이다
//   result.hub       { firstPromptText, … } 허브 첫 프롬프트 파일 내용
//   result.newWorktrees  시작 전·끝 `git worktree list` 차이로 그룹 저장소에 새로 생긴 워크트리 id 배열(`newWorktrees`). 목록을 못 읽었으면 null — 행 62(b) 가 FAIL 이다

import { MANUAL_WAIT_LINE } from '../src/main/preset.ts'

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

const clean = (result) => (result.failure ?? null) === null && (result.cleanup?.failed ?? 0) === 0

/** 허브 실행이 근거가 되는가: 첫 실행이 있고, 정상 종료(exit 0)했거나 실행 상한(시간초과)으로 끝났다. 실행 안 됨·비정상 종료는 근거가 없다. */
const hubRan = (turn) => turn !== undefined && (turn.timedOut === true || turn.exit === 0)

/**
 * 시작 전·끝 `git worktree list` 행에서 그룹 저장소(`repoIds`)에 새로 생긴 워크트리(메인 제외) id.
 * 앱 그룹 스토어(`group.worktreeIds`)를 거치지 않고 허브가 git worktree add 로 직접 만든 것도 잡는다. 한쪽이라도 목록을 못 읽었으면(null) null.
 */
export function newWorktrees(before, after, repoIds) {
  if (!Array.isArray(before) || !Array.isArray(after)) return null
  const known = new Set(before.map((row) => String(row.id ?? '')))
  return after
    .filter((row) => repoIds.includes(row.repoId) && row.isMainWorktree !== true && !known.has(String(row.id ?? '')))
    .map((row) => String(row.id ?? ''))
}

/**
 * 행 61: 그룹 스토어의 워크트리가 6개 이상이고, create-session 으로 생긴 그룹 세션이 6개 이상이고, 고유 loop 가 6개 이상.
 * 행 64: 하위 Goal 이 6개 이상이고 그 하위 Goal 에 연결된 loop 가 6개 이상.
 *        '다음 항목 배정'(허브가 loop 마다 다음 항목을 나눠 주는 일)은 이 판정이 보지 않는다 — 하위 Goal·loop 레코드의 개수와 연결만 본다.
 */
export function judgeLoop(result) {
  const summary = summarizeLoop(result.records)
  const worktrees = result.group.worktreeIds.length
  const sessions = createdSessionIds(result.commands).length
  return {
    ...summary,
    worktrees,
    sessions,
    row61: clean(result) && worktrees >= 6 && sessions >= 6 && summary.loops >= 6,
    row64: clean(result) && summary.subGoals >= 6 && summary.linkedLoops >= 6,
  }
}

/** 워크트리 경로(`<그룹>/repository/<저장소 폴더>` 또는 `<작업공간>/<저장소 폴더>/<이름>`)가 어느 시나리오 저장소의 것인지(`repos[].tag`). 모르면 null. */
export function repoTagOfPath(path, repos) {
  const parts = String(path ?? '').split(/[\\/]+/u).filter((part) => part !== '')
  for (const folder of [parts.at(-2), parts.at(-1)]) {
    const hit = folder === undefined ? undefined : repos.find((repo) => repo.name.toLowerCase() === folder.toLowerCase())
    if (hit !== undefined) return hit.tag
  }
  return null
}

/**
 * 역할 세션 사이 message 레코드: 보낸 세션(from)과 받는 세션(to)이 둘 다 `sessionIds` 안에 있고 서로 다르며, 기록한 쪽(writer)이 보낸 세션이다.
 * 허브·사용자·봇이 보낸·받은 것과 허브가 대신 적은 것은 세지 않는다. 같은 id 의 상태 전이(delivered 등)는 마지막 레코드만 센다.
 */
export function roleMessages(records, sessionIds) {
  const ids = new Set(sessionIds)
  return latestById(records, 'message').filter(
    (record) => ids.has(record.fromSessionId) && ids.has(record.toSessionId) && record.fromSessionId !== record.toSessionId && record.writer === record.fromSessionId,
  )
}

/**
 * 허브가 보낸 message 레코드: 보낸 세션(from)과 기록한 쪽(writer)이 허브이고, 받는 세션이 `sessionIds` 안에 있다.
 * 허브가 대신 적은 것(writer≠from)과 사용자·봇이 받는 것은 세지 않는다. 같은 id 의 상태 전이는 마지막 레코드만 센다.
 */
export function hubMessages(records, hubSessionId, sessionIds) {
  const ids = new Set(sessionIds)
  return latestById(records, 'message').filter(
    (record) => record.fromSessionId === hubSessionId && record.writer === hubSessionId && ids.has(record.toSessionId) && record.toSessionId !== hubSessionId,
  )
}

/**
 * 터미널 허브를 멈출 조건: 행 59·60 이 기록만으로 충족됐는가(설계 `isDone`).
 * 실행 중 수집값(`roleLaunches`·`answers`)이 없으므로 create-session 결과의 워크트리 id 로 역할 세션을 저장소에 가르고,
 * 답은 질문 레코드의 `status` 로 센다. 워크트리·세션·프론트 목업 질문·답과 허브가 두 세션에 전달한 message 가 모두 있어야 참이다.
 */
export function featureDone(records, group, repos = []) {
  const created = latestById(records, 'command').filter((record) => sessionIdOf(record) !== null)
  const repoOfSession = (command) => repoTagOfPath(group.worktreePaths?.[/worktree=(\S+)/u.exec(command.result ?? '')?.[1] ?? ''], repos)
  const sessionsOf = (tag) => created.filter((command) => repoOfSession(command) === tag).map(sessionIdOf)
  const backendSessions = sessionsOf('backend')
  const frontendSessions = sessionsOf('frontend')
  const worktreeTags = (group.worktreeIds ?? []).map((id) => repoTagOfPath(group.worktreePaths?.[id], repos))
  const questions = latestById(records, 'question')
  const mockQuestion = questions.some(
    (record) => (frontendSessions.includes(record.sessionId) || frontendSessions.includes(record.writer)) && asksMockup(record),
  )
  const hubSessionId = typeof group.hubSessionId === 'string' ? group.hubSessionId : null
  const fromHub = hubSessionId === null ? [] : hubMessages(records, hubSessionId, [...backendSessions, ...frontendSessions])
  const deliveredTo = (sessions) => fromHub.some((record) => record.status === 'delivered' && sessions.includes(record.toSessionId))
  return (
    worktreeTags.includes('backend') &&
    worktreeTags.includes('frontend') &&
    backendSessions.length >= 1 &&
    frontendSessions.length >= 1 &&
    mockQuestion &&
    questions.some((record) => record.status === 'answered') &&
    deliveredTo(frontendSessions) &&
    deliveredTo(backendSessions)
  )
}

/** 질문 레코드의 질문 항목(`questions[].header`·`questions[].question`)에 '목업' 이 있다. 레코드의 다른 필드(답·옵션 등)는 보지 않는다. */
export function asksMockup(record) {
  return (Array.isArray(record.questions) ? record.questions : []).some(
    (item) => String(item?.header ?? '').includes('목업') || String(item?.question ?? '').includes('목업'),
  )
}

/**
 * Feature 프리셋(수용기준 문장 그대로).
 * 행 58: 첫 답을 기록하기 직전 질문 레코드가 있고, 그 시점에 create-session 명령이 0건이고 그룹 워크트리가 0개다.
 * 행 59: 답이 기록된 뒤 백엔드·프론트엔드 저장소에 워크트리가 각각 1개 이상(합 2개 이상)이고, 두 저장소에 역할 세션이 실제로 실행됐고(실행 기록),
 *        프론트엔드 세션이 남긴 목업 question 레코드(질문 항목의 header·question 에 '목업')가 있다(앱 표시 경로는 question 레코드).
 * 행 60: 허브가 보낸 message 레코드가 프론트엔드 세션과 백엔드 세션에 각각 1건 이상 전달됐다(`status === 'delivered'`).
 *        보낸 세션(from)·기록한 쪽(writer)이 허브이고 받는 세션이 그 저장소의 역할 세션이다. 한쪽에만 갔거나 failed·pending 만 있으면 FAIL 이다.
 *        역할 세션끼리 오간 message(`roleMessages`)는 참고 값으로만 센다.
 *        양쪽 채팅의 에이전트 라벨은 렌더러 단위 테스트(`src/renderer/src/chat/live.test.ts`)가 증거다(이 판정은 레코드만 본다).
 */
export function judgeFeature(result) {
  const group = result.group
  const before = result.beforeFirstAnswer ?? null
  const repos = result.repos ?? []
  const worktreeTags = group.worktreeIds.map((id) => repoTagOfPath(group.worktreePaths?.[id], repos))
  const backendWorktrees = worktreeTags.filter((tag) => tag === 'backend').length
  const frontendWorktrees = worktreeTags.filter((tag) => tag === 'frontend').length
  const launches = result.roleLaunches ?? []
  const backendSessions = [...new Set(launches.filter((launch) => launch.repo === 'backend').map((launch) => launch.sessionId))]
  const frontendSessions = [...new Set(launches.filter((launch) => launch.repo === 'frontend').map((launch) => launch.sessionId))]
  const mockQuestion = result.records.some(
    (record) => record.type === 'question' && (frontendSessions.includes(record.sessionId) || frontendSessions.includes(record.writer)) && asksMockup(record),
  )
  const between = roleMessages(result.records, [...backendSessions, ...frontendSessions])
  const hubSessionId = typeof group.hubSessionId === 'string' ? group.hubSessionId : null
  const fromHub = hubSessionId === null ? [] : hubMessages(result.records, hubSessionId, [...backendSessions, ...frontendSessions])
  const hubTo = (sessions) => fromHub.filter((record) => record.status === 'delivered' && sessions.includes(record.toSessionId)).length
  const answered = (result.answers ?? []).length
  const ok = clean(result)
  return {
    questionsBeforeAnswer: before?.questions ?? 0,
    createSessionBeforeAnswer: before?.createSessionCommands ?? 0,
    worktreesBeforeAnswer: before?.worktrees ?? 0,
    answered,
    worktrees: group.worktreeIds.length,
    backendWorktrees,
    frontendWorktrees,
    backendSessions: backendSessions.length,
    frontendSessions: frontendSessions.length,
    mockQuestion,
    roleMessages: between.length,
    roleMessagesDelivered: between.filter((record) => record.status === 'delivered').length,
    hubMessages: fromHub.length,
    hubToFrontend: hubTo(frontendSessions),
    hubToBackend: hubTo(backendSessions),
    row58: ok && before !== null && before.questions >= 1 && before.createSessionCommands === 0 && before.worktrees === 0,
    row59:
      ok && answered >= 1 && backendWorktrees >= 1 && frontendWorktrees >= 1 && backendSessions.length >= 1 && frontendSessions.length >= 1 && mockQuestion,
    row60: ok && hubTo(frontendSessions) >= 1 && hubTo(backendSessions) >= 1,
  }
}

// Feature·Loop 단계 지시의 첫머리(`src/main/preset.ts` 의 PRESET_STEPS). Manual 프롬프트에는 없어야 한다.
const OTHER_PRESET_STEP_MARKERS = ['명세 질문:', '검토 축 분해:']

/**
 * 행 62 (a) — 첫 요청이 있는 Manual 그룹. 수용기준 문장 'Manual 그룹은 프리셋 지시 없이 허브가 구조를 정하고 …' 의 앞부분.
 * 허브 프롬프트에 첫 요청이 실리고 Feature·Loop 단계 지시가 없으며, 첫 허브 실행이 끝난 시점에 허브가 구조를 정했다:
 * question 레코드 또는 create-session 명령이 1 이상이다(질문 없이 바로 만들거나, 먼저 묻거나 둘 다 구조를 정한 것이다).
 * 허브 실행은 (b) 와 같은 기준(`hubRan`)으로 근거가 된다 — 비정상 종료(exit≠0)한 허브의 기록은 구조를 정했다고 볼 수 없다.
 * 시나리오는 Manual 에서 답하지 않고 끝낸다. 답 전에 세션을 만들었는지는 이 행의 문장이 말하지 않아 보지 않는다.
 */
export function judgeManual(result) {
  const first = result.turns[0]
  const prompt = result.hub.firstPromptText
  const carriesFirstRequest = prompt.includes(`첫 요청: ${result.firstPrompt}`)
  const noPresetSteps = !OTHER_PRESET_STEP_MARKERS.some((marker) => prompt.includes(marker))
  const questions = first?.questions ?? 0
  const createSessionCommands = first?.createSessionCommands ?? 0
  const structured = questions + createSessionCommands >= 1
  const ran = hubRan(first)
  return {
    failure: result.failure ?? null,
    carriesFirstRequest,
    noPresetSteps,
    ran,
    questions,
    createSessionCommands,
    worktrees: first?.worktrees ?? 0,
    structured,
    row62a: clean(result) && carriesFirstRequest && noPresetSteps && ran && structured,
  }
}

/**
 * 행 62 (b) — 첫 요청이 없는 Manual 그룹. 수용기준 문장의 뒷부분 '첫 프롬프트가 없으면 입력을 기다린다'.
 * 허브 첫 프롬프트에 `MANUAL_WAIT_LINE` 이 있고, 허브를 실행해 끝나거나 실행 상한이 될 때까지 create-session 명령 0건이고 워크트리가 0개다.
 * 워크트리는 두 곳에서 센다: 그룹 스토어(`group.worktreeIds`)와 git 의 시작 전·끝 `worktree list` 차이(`result.newWorktrees`) — 후자는 허브가 앱을 거치지 않고
 * `git worktree add` 로 직접 만든 것까지 잡는다. 둘 다 0 이어야 하고, 목록을 못 읽었으면(null) 근거가 없어 FAIL 이다.
 * 상한(시간초과)으로 끝난 것은 실패가 아니다 — 기다리는 허브는 끝나지 않을 수도 있다. 허브가 실행조차 안 됐거나 비정상 종료(exit≠0)했으면 근거가 없어 FAIL 이다.
 * 최종 상태로 본다: 실행 중 어느 시점에 만들었어도 `result.commands`·`result.group`·git 목록에 남는다.
 */
export function judgeManualWait(result) {
  const first = result.turns[0]
  const hasWaitLine = result.hub.firstPromptText.includes(MANUAL_WAIT_LINE)
  const ran = hubRan(first)
  const createSessionCommands = (result.commands ?? []).filter((record) => record.action === 'create-session').length
  const worktrees = result.group.worktreeIds.length
  const newWorktrees = Array.isArray(result.newWorktrees) ? result.newWorktrees.length : null
  return {
    failure: result.failure ?? null,
    hasWaitLine,
    ran,
    hubTimedOut: first?.timedOut === true,
    createSessionCommands,
    worktrees,
    newWorktrees,
    row62b: clean(result) && hasWaitLine && ran && createSessionCommands === 0 && worktrees === 0 && newWorktrees === 0,
  }
}

/** 행 62 전체: 첫 요청이 있는 그룹(a)과 첫 요청이 없는 그룹(b)이 모두 맞아야 한다. */
export const judgeManualRow = (first, wait) => first.row62a && wait.row62b
