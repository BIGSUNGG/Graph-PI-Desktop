---
type: guide
status: active
updated: 2026-12-15
tags: [guide, harness, scenario, acceptance]
---

# 허브 시나리오를 실제 모델로 확인하기

- 한 줄 요약: 판정표의 `[시나리오]` 행은 앱을 띄우지 않고 `scripts/scenario-*.mjs` 로 같은 경로를 재현해 관찰한다.

## 왜 이 방법인가

`[시나리오]` 행은 "허브(LLM)가 프리셋 지시를 따르는가"를 묻는다([[SPEC-mvp-acceptance]] 판정 규칙 2).
코드 존재로는 판정할 수 없고, 앱 UI 로 확인하려면 매번 손으로 클릭해야 한다.
그래서 앱이 하는 순서(프로젝트 생성 → 그룹 생성 → 허브 첫 프롬프트)를 앱 함수로 그대로 밟아 허브를 만들고, 그 허브를 실제 Pi 세션으로 돌려
결과를 하네스 레코드와 Orca 워크트리 수로 판정한다. 그룹은 항상 프로젝트 안에 있으므로([[20-decisions/ADR-0014-groups-require-project]]) 시나리오도 임시 프로젝트를 먼저 만든다.
공통 흐름은 `scripts/scenario-project.mjs`, 판정은 `scripts/scenario-judge.mjs`(순수 함수)에 있고 세 시나리오는 프리셋별 첫 요청과 이어 말하기만 갖는다. 구조는 [[10-architecture/projects-and-bots#시나리오 스크립트]].

## 절차

1. 시나리오 실행(실제 Orca 와 모델 호출이 필요하다)

   ```bash
   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-hub.mjs     # Feature 프리셋: 질문 → 답변 → 워크트리 → 실제 역할 세션 → 허브에 보고 → 허브가 계약 회신 (전체 90분, 허브도 터미널))
   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-loop.mjs    # Loop 프리셋: 6 loop·워크트리·하위 Goal
   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-manual.mjs  # Manual 프리셋: 그룹 둘(첫 요청 있음·없음)을 차례로, 허브 1회 25분 + 둘째 8분 상한
   ```

   | 환경 변수 | 쓰임 | 기본값 |
   | --- | --- | --- |
   | `SCENARIO_MODEL`·`SCENARIO_THINKING` | 모든 역할 모델 슬롯과 허브(허브 시나리오의 역할 세션도 앱 설정의 역할 모델 경로로 같은 모델) | `anthropic/claude-haiku-5-5`·`xhigh` |
   | `SCENARIO_ROLES` | `fake` 면 허브 시나리오의 역할 세션을 실제 pi 대신 가짜 pi 자식 프로세스로 띄운다(`check:scenario-project --live` 전용, 실제 실행에는 쓰지 않는다) | 없음(실제 pi) |
   | `SCENARIO_PI_CLI` | pi 의 `cli.js` 경로(가짜 pi 로 바꿔 모델 없이 돌릴 때) | 이 PC 의 npm 전역 pi 번들 |
   | `SCENARIO_ORCA_BIN` | Orca CLI 실행 파일 | `%LOCALAPPDATA%/Programs/Orca/resources/bin/orca.exe` |

   ```bash
   # 다른 모델로 돌릴 때(허브·역할 세션이 모두 이 모델이다)
   SCENARIO_MODEL=opencode-go/deepseek-v4.1-flash SCENARIO_THINKING=max node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-hub.mjs
   ```

   `scenario-bots` 의 기본 모델은 따로 `opencode-go/deepseek-v4.1-flash`·`max` 다(같은 변수를 읽는다).
2. 결과 줄을 읽는다. 임시 데이터 폴더는 `scenario data=… repo=…` 줄에 있다.
   - 허브 실행마다 `scenario <label> 허브 N(first|after-answer|extra|nudge): exit=… questions=…(대기 …) create-session=… worktrees=…` 와 `scenario turnN(…) …` 줄, 앱 실행기가 처리한 `scenario commands <action:status,…>`, 마지막 출력 꼬리 `scenario note=…`.
   - 답변마다 `scenario answers <질문 id>(in-run|after-exit),…`(허브가 도는 중에 답했는지, 끝난 뒤에 답했는지), 첫 답 직전 스냅숏 `scenario before-first-answer questions=… create-session=… worktrees=…`, 허브 시나리오는 역할 세션 `scenario roles mode=real|fake …` 줄도 낸다.
   - 허브 줄: `scenario hub mode=terminal|pi-p end=done|timeout|failure|없음` — 허브를 어디서 돌렸는지(terminal=역할 세션과 같은 Orca 터미널, pi-p=한 번에 끝나는 실행)와 멈췄는지(isDone 충족·전체 마감·실패 사유).
   - 판정 줄: hub 는 `scenario row58 …`·`scenario row59 …`·`scenario row60 …` 근거 줄과 `row58=… row59=… row60=…`, loop 는 `loop-scenario loops=… goals=… subGoals=… linkedLoops=… worktrees=…` 와 `row61(loop·워크트리·세션 6개)=… row64(하위 Goal 6개)=…`, manual 은 `scenario-manual <검사> PASS|FAIL …` 와 `row62a=…`(첫 요청 있음)·`row62b=…`(첫 요청 없음)·`row62=…`. 허브 시나리오가 띄운 역할 세션 터미널을 닫은 결과는 `scenario cleanup closed=N gone=G failed=M` 이고(`gone` 은 이미 닫힌 핸들) `failed` 가 0 이 아니면 모든 행이 FAIL 이다. 하나라도 FAIL 이면 종료 코드 1 이다.
3. 관찰 결과를 [[SPEC-mvp-acceptance]] 표와 원본 SPEC 같은 항목에 근거와 함께 체크한다.
4. 실패하면 **프리셋 지시를 보강**하고 다시 관찰한다(판정 규칙 2). 지시는 `src/main/preset.ts` 의 `PRESET_STEPS` 에 있다.

## 시나리오가 하는 일

- 임시 `GRAPH_PI_DATA_DIR`·`PI_SESSIONS_DIR`(pi 용 `PI_CODING_AGENT_SESSION_DIR` 도 같은 임시 폴더)과 임시 git 저장소(`gpd-scn-repo-<태그>`)만 만진다. 프로젝트 폴더는 기본값인 임시 데이터 폴더 아래 `projects/<이름>`에 생기고, 그룹 폴더는 그 안 `group_<폴더 이름>`이다([[20-decisions/ADR-0018-project-folder-layout-v2]]). 저장소는 Orca 에 등록한다(등록하지 않으면 허브가 Orca 저장소가 아니라며 워크트리를 만들지 않고 등록부터 묻는다 [실측, 2026-12-06 haiku]).
- 앱 함수로 프로젝트(`projectService.create`)와 그룹(`planCreateGroup`·`executeCreateGroup`)을 만든다. 허브 인자(`--session-id`·`--append-system-prompt`·모델)는 앱이 만든 것을 그대로 쓰고, 이어 실행에서는 `@첫프롬프트` 만 뺀다.
- - 허브 시나리오의 허브도 역할 세션과 같은 Orca 터미널에서 실제 pi 로 돈다(`hubSessions: 'real'`). 앱과 같은 `launchRoleSession` 이라 터미널 id 가 그룹 레코드(`hubTerminalId`)에 남고, 세션이 보낸 보고가 앱과 같은 전달 경로로 허브 터미널에 들어간다. 허브 질문의 답은 같은 터미널에 재개 지시(아직 대기 중인 다른 질문 수 포함)로 보낸다. 그래서 허브 프로세스는 끝나지 않고, 시나리오는 판정 조건(`isDone`: 행 59·60 충족)이나 전체 마감에서 멈추며 그 이유를 `scenario hub mode=terminal end=` 줄에 남긴다.
- `pi -p` 허브(Loop·Manual, 그리고 허브 시나리오의 예전 경로)는 한 번에 끝나는 실행이고, 그 허브가 도는 동안 3초마다 미니 펌프가 돌며 다음을 한다. 펌프는 한 번에 하나만 돈다(겹쳐 부르면 진행 중인 것을 기다린다). (1) 허브가 남긴 `command`(create-session 등)를 앱 실행기(`runCommands`)로 처리한다. 한 번의 호출이 남은 전체 시간을 넘기면 끊고 시나리오를 FAIL 로 보고한다. 허브의 워크트리 삭제 명령은 앱과 같은 경로(`force`)를 쓴다. 명령 읽기·Orca 새로고침·메시지 전달·세션 입력도 같은 남은 시간 안에서만 기다린다. (2) 허브가 `ask` 로 남긴 대기 질문을 본 지 5초 뒤 앱 `answerQuestion` 과 같은 `answeredQuestion`(`src/main/harness/question-records.ts`)으로 만든 답을 `appendAnswer` 로 남긴다. 첫 선택지(저장소를 고르는 질문은 이 시나리오의 저장소)로 답한다. 앱에서 사용자가 허브가 도는 중에 답하는 것과 같다. (3) 역할 세션이 있으면 세션 사이 `message` 를 앱과 같은 전달 경로로 보낸다. 허브가 끝난 뒤에 남은 질문에 답하고 같은 세션에서 이어 실행하는 경로(최대 6번)는 대비책이다. Loop 는 명령 결과를 기다리다 `-p` 가 끝난 허브를 이어 가게 하는 한 줄(`nudge`)을 더 보낸다. Manual 은 답하지도 이어 실행하지도 않는다. 허브의 마지막 실행이 실행 상한을 넘겼거나 비정상 종료(exit≠0)했으면 허브 시나리오의 API 정보 요청(`afterHub`)은 건너뛰고 로그에 남긴다(그것만으로 FAIL 은 아니다). 터미널 허브는 끝나지 않으므로 이 조건 대신 두 역할 세션이 모두 뜬 뒤에 넣는다.
- 허브 시나리오만 역할 세션도 실제 모델이다. 프로젝트에 저장소 2개(`backend`·`frontend`)를 등록하고, 허브가 `create-session` 으로 만든 세션을 앱과 같은 `launchRoleSession` 으로 Orca 터미널에 실제 pi 로 띄운다(`scripts/scenario-roles.mjs`). 두 역할 세션이 모두 뜨면(터미널 허브는 도는 중) 프론트엔드 세션에게 허브에 로그인 API 정보를 `say` 로 요청하라고 터미널로 시킨다. 보고를 받은 허브가 계약을 프론트엔드·백엔드에 `say` 로 돌려보내는 것이 row60 의 근거다. 시나리오가 띄운 터미널은 끝날 때 닫는다. Loop·Manual 은 역할 세션을 띄우지 않고 기록만 한다(허브만 실제 모델).
- 판정은 수용기준 문장 그대로다. row58 은 첫 답을 적기 직전 상태(질문 ≥ 1, create-session 0, 그룹 워크트리 0). row59 는 답변 뒤 백엔드·프론트엔드 워크트리 각 1개 이상, 두 역할 세션 실행 기록, 프론트엔드 세션이 남긴 목업 `question` 레코드(앱 표시 경로는 question 레코드). row60 은 허브가 쓴 `message` 레코드(`fromSessionId`·`writer` 가 허브)가 프론트엔드와 백엔드에 각각 1건 이상 전달됐다(`status: delivered`. 한쪽만 왔거나 pending·failed 만 있으면 FAIL). 세션 사이 메시지는 참고 숫자(`roleMessages`)로만 센다. 목업 질문은 `question` 레코드의 질문 항목(`questions[].header`·`question`)에 '목업' 이 있는 것만 인정한다(답·옵션의 글자는 보지 않는다). 양쪽 채팅의 `에이전트` 라벨은 렌더러 단위 테스트(`src/renderer/src/chat/live.test.ts`)와 화면 e2e(`e2e/agent-message-label.spec.ts`: 같은 message 1건이 보낸 세션 채팅에 `에이전트 · 보냄`, 받은 세션 채팅에 `에이전트 · 받음`)가 증거다. row61 은 loop·워크트리에 그룹 세션(create-session 으로 생긴 세션) 6개 이상을 더한다. row61 의 '허브 통합 기록'과 row64 의 '다음 항목 배정'은 시나리오가 보지 않는다(부분 판정). row62 는 그룹 둘이다. (a) 첫 요청이 있는 그룹은 허브 첫 프롬프트에 `첫 요청: …` 이 있고 Feature·Loop 단계 지시(`명세 질문:`·`검토 축 분해:`)가 없으며, 허브가 구조를 정했다(첫 허브 실행의 question 레코드 또는 create-session 명령이 1 이상). 그리고 허브 첫 실행이 정상 종료(종료 코드 0)했거나 실행 상한으로 끝났어야 한다(실행 안 됨·비정상 종료는 FAIL). (b) 첫 요청이 없는 그룹은 허브 첫 프롬프트에 대기 문구(`MANUAL_WAIT_LINE`)가 있고, 허브가 끝나거나 실행 상한(8분)이 될 때까지 create-session 명령 0건·그룹 워크트리 0개다. 상한으로 끝난 것은 실패가 아니고, 허브가 실행조차 안 됐거나 비정상 종료했으면 FAIL 이다. 또한 시나리오 실행 전후 Orca `worktree list` 를 비교해 그 그룹의 저장소에 새 워크트리(주 워크트리 제외)가 하나라도 생겼으면 FAIL 이고, 목록을 읽지 못해도(`orcaWorktrees` 가 null) FAIL 이다. (b)의 첫 사용자 메시지는 `위 지시를 따라라.` 다(기본 `지시를 시작해라.` 는 대기 문구와 모순이다). 행 62 는 (a)와 (b)가 모두 맞아야 PASS 다.
- 한계: 허브·역할 세션이 모두 실제 모델이라 한 번의 관찰이 매번 같다는 보장은 없다. 허브가 도는 중 답을 5초 뒤에 하므로 질문이 여러 번 나오면 시간이 더 걸린다.
- 끝나면(통과·실패 모두) 시나리오가 만든 워크트리(`orca worktree rm --delete-branch`, `--force` 없음)·터미널·저장소 등록(`repo hide`)·pi 세션 폴더와 임시 폴더만 치운다. 지우지 못한 워크트리는 `scenario cleanup 남김 worktree <경로>` 로 남기고, 실패했거나 임시 저장소 등록에 실패하면 임시 폴더를 남기고 경로를 출력한다. 폴더 이름은 실행마다 달라서 Orca 의 `<작업공간>/<저장소 폴더 이름>/` 이 사용자 폴더와 섞이지 않는다. Orca 에는 `repo rm` 이 없어 저장소 등록은 `hiddenAt` 이 붙은 채로 남는다. 펌프의 허브 워크트리 삭제는 앱과 같은 경로(`force`)를 쓰고, 정리 단계는 `--force` 를 쓰지 않는다. 역할 세션 터미널은 `orca terminal close` 로 닫고, 이미 닫힌 핸들(`terminal_handle_stale`)은 `gone` 으로 세고, 그 밖의 닫기 실패만 `failed` 로 세어 시나리오를 FAIL 로 만든다. 폴더 작업공간 등록 해제·역할 터미널 정리는 각각 2분을 넘기면 멈춘 것으로 보고 `failed` 로 센 뒤 다음 정리로 넘어간다(동기 `orca` 호출 자체에는 제한이 없다). 실제 역할 세션이 만든 워크트리를 정리가 지우지 못하면 `scenario cleanup 남김 worktree <경로>` 로 남으니 그 경로를 Orca 에서 직접 지운다.

## 경로 판정·절전

- 경로 판정(`create-session --item`)은 스냅샷에서 읽는다: `scenario-project.mjs` 의 `createCommands.routesOf` 는 앱과 같이 `async (groupId) => (await readSnapshot(groupId)).routes` 다. `--live` 가짜 허브는 List 항목과 route(normal)를 먼저 기록한 뒤 기본 항목으로 `create-session --item` 을 내 그 명령이 `done` 인지 본다.
- 절전·정지 감지: 실행 동안 5초 주기 타이머가 벽시계 간격을 재서 예상보다 한 번에 60초 넘게 건너뛰면 결과의 `suspended: { count, ms }` 에 기록하고 `failure` 를 `시스템 절전으로 실행이 N분 멈췄습니다 — 이 실행의 판정은 무효` 로 남긴다. 허브 시나리오는 이 경우 행 출력을 `row58=INVALID row59=INVALID row60=INVALID` 로 내고 종료 코드 1 로 끝난다(판정 규칙은 그대로라 다른 시나리오는 `failure` 로 FAIL 이다).
- Windows 에서 `roleMode === 'real'` 인 실행 동안만 PowerShell 자식 하나가 `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)` 를 걸고 부모 node 가 끝날 때까지 기다리며, `finally` 에서 자식을 정리한다. 유휴 절전만 막고 명시적 절전 요청은 막지 못하므로 절전 감지와 함께 쓰며, 시스템 전원 설정은 바꾸지 않는다.

## 모델 없이 기계 검증

```bash
npm run check:scenario-project            # 터미널 허브 메시지 전달·행 60 입력 조건·판정 순수 함수(Loop 3경우·Feature·Manual 두 그룹 경계·터미널 정리 실패)·허브 실행 루프(마감으로 건너뛴 이어 실행 → failure)·가짜 시계 마감 도우미(STUCK·failure, 실제 1~2초 상한)·절전 감지(90초 건너뛰기 기록, 정상 간격 미기록)만, Orca·모델 불필요
npm run check:scenario-project -- --live  # 가짜 pi(허브·역할 세션)로 시나리오 3개를 끝까지(실제 Orca 필요, 모델 호출 없음)
```

`--live` 는 `SCENARIO_PI_CLI=scripts/fake-pi.mjs`·`FAKE_PI_PRESET=feature|loop|manual`·`SCENARIO_ROLES=fake` 로 시나리오 세 개를 돌린다. 가짜 pi 는 허브 역할(질문 → 실행 중 답변 → 저장소마다 create-session → 프론트 목업 질문 → 전달받은 보고에 계약을 두 세션에 회신)과 역할 세션 역할(허브에 API 정보 요청을 `say` 로 보내는 `message`)을 모두 하고 프리셋별 최소 하네스 기록만 남기므로 모든 `row` 가 PASS 여야 하며, 허브는 답변이 `in-run`(허브가 도는 중)이어야 한다. Manual 은 가짜 허브가 첫 요청이 있으면 질문 하나, 대기 문구가 있으면 아무것도 하지 않는 두 그룹을 돌린다. 세 시나리오 모두 `scenario cleanup … failed=0` 이어야 한다. 터미널 허브 경로(허브 앞 `message` 전달, 두 역할 세션이 뜰 때까지 입력 미루기)도 `--live` 가 지난다. 다만 역할이 가짜 자식 프로세스라 `orca terminal close` 는 불리지 않는다 — 이 숫자는 터미널 닫기 경로의 증거가 아니고, 닫기 결과 분류(`gone`·`failed`)는 `closeTerminals` 오프라인 사례로만 확인된다. 끝난 뒤 시나리오가 만든 워크트리가 남지 않았는지도 확인한다. 어느 검사든 실패하면 임시 폴더를 지우지 않고 경로를 출력한다. 이것은 시나리오 도우미(프로젝트·그룹 생성, 허브 인자, 미니 펌프, 이어 실행, 정리)와 판정의 배선을 보는 것이지 허브가 프리셋 지시를 따르는지는 보지 않는다.

## 구현 시 반드시 지킬 것

- Pi 는 `pi.cmd` 대신 `node …/@earendil-works/pi-coding-agent/dist/bundle/cli.js` 로 직접 실행한다. `cmd.exe /c` 는 인용이 깨지고 도구가 빠진다.
- 이어 실행은 같은 `--session-id` 와 `--append-system-prompt` 를 다시 준다(옛 `-c` 방식이 아니다). 첫 프롬프트 파일(`@…`)만 뺀다.
- 질문 답변은 앱과 동일하게 **같은 id 의 `question` 레코드를 `status:"answered"` + `answer` 로 `seq` 를 올려 덧붙인다.**
- 워크트리 개수는 경로 접두 비교가 아니라 그룹 레코드의 `worktreeIds` 로 센다. 정리는 `orca worktree list --json` 의 **실행 전후 id 차집합**으로 시나리오가 만든 것만 고른다.
- 메시지 레코드 필드는 `fromSessionId`/`toSessionId` 다. `from`/`to` 로 읽으면 성공을 실패로 오판한다.
- Loop 시나리오는 `state.jsonl` 줄 수가 아니라 id 별 마지막 레코드로 센다(덧붙이기 기록이라 갱신마다 줄이 늘어난다). row61 은 워크트리 6개 이상·고유 Loop 6개 이상, row64 는 `parentGoalId` 가 있는 하위 Goal 6개 이상이고 `goalId` 가 그 하위 Goal 인 Loop 6개 이상이다.
- 오래 걸리는 시나리오(Loop 는 허브가 세션을 여럿 만들어 30분 이상 걸릴 수 있다)는 `nohup` 으로 띄우고 로그 파일을 폴링한다. 전체 제한은 60분, 허브 1회 25분이며 허브 1회 상한은 남은 시간을 넘지 않는다. 남은 시간이 30초보다 적어 허브 실행(첫 실행이든 이어 실행이든)을 건너뛰면 그 시나리오는 끝까지 가지 못한 것이라 항상 FAIL 이다(사유에 몇 번째 실행인지 남는다). 허브가 상한 안에서 스스로 끝난 경우(`isDone`·이어 실행 한도·종료 코드≠0·허브 자체 시간초과)는 이 규칙이 아니라 판정이 기록으로 본다.

## 봇·허브·역할 세션 전체 흐름 (`scenario-bots`)

프로젝트 ⊃ 그룹 구조의 시나리오([[30-specs/SPEC-bots]] 판정 26·27)는 `scripts/scenario-bots.mjs` 하나가 0~8단계로 돌린다. 단계와 판정 근거는 [[10-architecture/projects-and-bots#시나리오]], 실행 결과는 [[10-architecture/projects-and-bots#단위 20~21 시나리오 실행과 판정 (작업 04f)]]에 있다.

```bash
# 설계 기본 모델(deepseek)을 쓸 수 있으면 변수 없이 실행한다.
SCENARIO_MODEL=anthropic/claude-haiku-5-5 SCENARIO_THINKING=xhigh nohup node scripts/scenario-bots.mjs > scenario-bots.log 2>&1 &
grep scenario scenario-bots.log     # 단계마다 `scenario phaseN=ok|fail …`, 끝에 `PASS|FAIL`
```

- 걸리는 시간은 6~11분이다. 오래 걸리면 백그라운드로 돌리고 로그 파일만 읽는다(한 번의 셸 호출에서 `sleep`으로 기다리면 호출이 중단된다).
- 앱 함수(`runCommands`·`launchRoleSession`·`BotsService.send`·`buildRoom`·`deleteProject`)를 직접 불러 쓰고, 임시 `GRAPH_PI_DATA_DIR`·`PI_SESSIONS_DIR`과 임시 git 저장소만 만진다. pi 에는 `PI_CODING_AGENT_SESSION_DIR`도 같은 임시 폴더로 줘야 pi 세션 파일이 사용자 폴더(`~/.pi/agent/sessions`)에 생기지 않는다.
- 통과하면 임시 폴더를 지운다. 실패하면 마지막 줄에 임시 폴더 경로를 남기므로 거기서 프로젝트 폴더의 `root/.graph-pi/state.jsonl`과 그룹 폴더(`group_<폴더 이름>`)의 `.graph-pi/state.jsonl`을 읽고 원인을 찾는다. 8단계(삭제)는 앞 단계가 실패해도 `finally`에서 돈다.
- Orca 에는 `repo rm`이 없어서 만든 폴더·임시 저장소 등록은 `hiddenAt`이 있는 채로 남는다. 워크트리·터미널은 남지 않는다(끝난 뒤 `orca worktree list --json`으로 확인한다).
- 시나리오 모델이 1·3단계에서 `ask`로 질문하면 스크립트가 첫 선택지를 `answered`로 덧붙이고 같은 `--session-id`로 이어 실행한다. 모델이 명령을 기록하지 않으면 최대 2회까지 다시 돌린다(재시도는 1·3·5단계만).

## 라우터 시나리오 (`scenario:router`)

Router 전환([[10-architecture/hub-router]])의 경로 판정 → `create-session --item` → 검증 실패 재라우팅 → 단순·복잡 경로 감사를 실제 모델로 한 번에 밟는다. Orca 는 필요 없고(앱과 같은 `launchRoleSession` 을 가짜 터미널로 불러 명령만 캐치한다) 모델 호출만 한다.

```bash
npm run scenario:router -- --model <모델 id> --timeout-sec 600
```

| 인자 | 뜻 |
| --- | --- |
| `--model <id>` | 필수. 허브·리뷰어·감사자 세션이 모두 이 모델을 쓴다(리뷰어 `low`·감사자 `high` 사고 수준으로 슬롯 구분을 본다). 없으면 종료 2. |
| `--timeout-sec <n>` | 에이전트 1회 제한(기본 600). 전체 감시 시간은 3× 이 값이다. |

- 출력은 `PASS step=…`/`FAIL step=…` 줄과 마지막 `RESULT PASS (n/n)` 이다. 실패면 `RESULT FAIL (n/7) root=…` 와 종료 1 이고, 단계는 route 2건 → `create-session --item` → 검증 실패 재라우팅(`trigger=retry`) → 단순·복잡 감사 → 토큰 집계다.
- 임시 폴더(`graph-pi-router-*`)에 저장소 둘·워크트리 둘·`groups.json`/`projects.json` 최소본을 만들고 자식 pi 에 `GRAPH_PI_DATA_DIR`·`PI_CODING_AGENT_SESSION_DIR`·`GRAPH_PI_ROLE` 을 준다. 통과하면 임시 폴더를 지우고 실패하면 `root=` 경로를 남긴다.
- 실패하면 모델 대답이 아니라 판정 근거를 본다: `state.jsonl` 의 `route` 레코드(`path`·`attempt`·`trigger`·`reason`)와 감사 레코드(`verdict`·`cause`·`commitHash`).

## 함정

- 오래 걸리는 실행을 한 번의 셸 호출 안에서 `sleep` 으로 기다리면 호출이 중단된다. 백그라운드로 띄우고 파일을 읽는다.
- `taskkill /F /IM node.exe` 는 Pi·Electron 까지 죽인다. PID 로 죽인다.
- python heredoc 으로 JS 를 쓰면 `\n`·`\\s` 가 조용히 깨진다. 스크립트는 `write` 도구로 쓰고 `node --check` 로 확인한다.
- `orca worktree list` 는 `--limit` 없이 부르면 200행에서 잘린다. 워크트리가 200개를 넘으면 앱이 새 저장소를 못 찾아 시나리오 `create-session` 이 `저장소를 Orca에서 찾을 수 없습니다` 로 실패한다(Orca 에 `repo rm` 이 없어 시나리오 임시 저장소 등록이 쌓이면 이 상태가 된다). 앱은 `--limit 5000` 으로 읽는다(`src/main/orca/worktree-list.ts`). 실측 수치와 `terminal close` 결과는 [[90-reference/orca-cli-and-pi-sessions]] 에 있다.
- 관찰 1회로 특정 행이 통과했다고 해서 다음 실행도 통과한다는 보장은 없다. 판정은 **관찰한 실행**을 근거로 남기고, 실패하면 지시를 보강한다.
