---
type: guide
status: active
updated: 2026-12-08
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
   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-hub.mjs     # Feature 프리셋: 질문 → 답변 → 워크트리 → say 중계
   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-loop.mjs    # Loop 프리셋: 6 loop·워크트리·하위 Goal
   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-manual.mjs  # Manual 프리셋: 단계 지시 없이 첫 요청만, 질문을 남긴다
   ```
   | 환경 변수 | 쓰임 | 기본값 |
   | --- | --- | --- |
   | `SCENARIO_MODEL`·`SCENARIO_THINKING` | 모든 역할 모델 슬롯과 허브 | `anthropic/claude-haiku-5-5`·`xhigh` |
   | `SCENARIO_PI_CLI` | pi 의 `cli.js` 경로(가짜 pi 로 바꿔 모델 없이 돌릴 때) | 이 PC 의 npm 전역 pi 번들 |
   | `SCENARIO_ORCA_BIN` | Orca CLI 실행 파일 | `%LOCALAPPDATA%/Programs/Orca/resources/bin/orca.exe` |

   `scenario-bots` 의 기본 모델은 따로 `opencode-go/deepseek-v4.1-flash`·`max` 다(같은 변수를 읽는다).
2. 결과 줄을 읽는다. 임시 데이터 폴더는 `scenario data=… repo=…` 줄에 있다.
   - 허브 실행마다 `scenario <label> 허브 N(first|after-answer|extra|nudge): exit=… questions=…(대기 …) create-session=… worktrees=…` 와 `scenario turnN(…) …` 줄, 앱 실행기가 처리한 `scenario commands <action:status,…>`, 마지막 출력 꼬리 `scenario note=…`.
   - 판정 줄: hub 는 `row58=… row59=… row60=…`, loop 는 `loop-scenario loops=… goals=… subGoals=… linkedLoops=… worktrees=…` 와 `row61(loop 6개·워크트리 6개)=… row64(하위 Goal 6개)=…`, manual 은 `scenario-manual <검사> PASS|FAIL …` 와 `row62=…`. 하나라도 FAIL 이면 종료 코드 1 이다.
3. 관찰 결과를 [[SPEC-mvp-acceptance]] 표와 원본 SPEC 같은 항목에 근거와 함께 체크한다.
4. 실패하면 **프리셋 지시를 보강**하고 다시 관찰한다(판정 규칙 2). 지시는 `src/main/preset.ts` 의 `PRESET_STEPS` 에 있다.

## 시나리오가 하는 일

- 임시 `GRAPH_PI_DATA_DIR`·`GRAPH_PI_WORKSPACES_DIR`·`PI_SESSIONS_DIR`(pi 용 `PI_CODING_AGENT_SESSION_DIR` 도 같은 임시 폴더)과 임시 git 저장소(`gpd-scn-repo-<태그>`)만 만진다. 저장소는 Orca 에 등록한다(등록하지 않으면 허브가 Orca 저장소가 아니라며 워크트리를 만들지 않고 등록부터 묻는다 [실측, 2026-12-06 haiku]).
- 앱 함수로 프로젝트(`projectService.create`)와 그룹(`planCreateGroup`·`executeCreateGroup`)을 만든다. 허브 인자(`--session-id`·`--append-system-prompt`·모델)는 앱이 만든 것을 그대로 쓰고, 이어 실행에서는 `@첫프롬프트` 만 뺀다.
- 허브는 한 번에 끝나는 `pi -p` 로 돈다. 허브가 남긴 `command`(create-session 등)는 도는 동안 3초마다 미니 펌프가 앱 실행기(`runCommands`)로 처리하고, 허브가 `ask` 로 남긴 질문은 시나리오가 첫 선택지(저장소를 고르는 질문은 이 시나리오의 저장소)로 답하고 같은 세션에서 이어 실행한다(최대 6번). Loop 는 명령 결과를 기다리다 `-p` 가 끝난 허브를 이어 가게 하는 한 줄(`nudge`)을 더 보낸다. Manual 은 이어 실행하지 않는다.
- 한계: 역할 세션은 실제로 띄우지 않는다(터미널은 기록만 한다). 그래서 "세션끼리 `say`" 는 보지 못하고, 행 60 은 "허브가 create-session 으로 만든 서로 다른 세션 둘 이상에 `say` 했는가" 로 판정한다. 단일 저장소 프로젝트에서 허브가 세션을 하나만 만들면 FAIL 이다.
- 끝나면(통과·실패 모두) 시나리오가 만든 워크트리(`orca worktree rm --delete-branch`, `--force` 없음)·터미널·저장소 등록(`repo hide`)·pi 세션 폴더와 임시 폴더만 치운다. 지우지 못한 워크트리는 `scenario cleanup 남김 worktree <경로>` 로 남기고, 실패했거나 임시 저장소 등록에 실패하면 임시 폴더를 남기고 경로를 출력한다. 폴더 이름은 실행마다 달라서 Orca 의 `<작업공간>/<저장소 폴더 이름>/` 이 사용자 폴더와 섞이지 않는다. Orca 에는 `repo rm` 이 없어 저장소 등록은 `hiddenAt` 이 붙은 채로 남는다.

## 모델 없이 기계 검증

```bash
npm run check:scenario-project            # 판정 순수 함수(Loop 3경우·Feature·Manual 경계)만, Orca·모델 불필요
npm run check:scenario-project -- --live  # 가짜 pi 로 시나리오 3개를 끝까지(실제 Orca 필요, 모델 호출 없음)
```

`--live` 는 `SCENARIO_PI_CLI=scripts/fake-pi.mjs` 와 `FAKE_PI_PRESET=feature|loop|manual` 로 시나리오 세 개를 돌린다. 가짜 pi 는 프리셋별 최소 하네스 기록만 남기므로 모든 `row` 가 PASS 여야 하고, 끝난 뒤 시나리오가 만든 워크트리가 남지 않았는지 확인한다. 이것은 시나리오 도우미(프로젝트·그룹 생성, 허브 인자, 미니 펌프, 이어 실행, 정리)와 판정의 배선을 보는 것이지 허브가 프리셋 지시를 따르는지는 보지 않는다.

## 구현 시 반드시 지킬 것

- Pi 는 `pi.cmd` 대신 `node …/@earendil-works/pi-coding-agent/dist/bundle/cli.js` 로 직접 실행한다. `cmd.exe /c` 는 인용이 깨지고 도구가 빠진다.
- 이어 실행은 같은 `--session-id` 와 `--append-system-prompt` 를 다시 준다(옛 `-c` 방식이 아니다). 첫 프롬프트 파일(`@…`)만 뺀다.
- 질문 답변은 앱과 동일하게 **같은 id 의 `question` 레코드를 `status:"answered"` + `answer` 로 `seq` 를 올려 덧붙인다.**
- 워크트리 개수는 경로 접두 비교가 아니라 그룹 레코드의 `worktreeIds` 로 센다. 정리는 `orca worktree list --json` 의 **실행 전후 id 차집합**으로 시나리오가 만든 것만 고른다.
- 메시지 레코드 필드는 `fromSessionId`/`toSessionId` 다. `from`/`to` 로 읽으면 성공을 실패로 오판한다.
- Loop 시나리오는 `state.jsonl` 줄 수가 아니라 id 별 마지막 레코드로 센다(덧붙이기 기록이라 갱신마다 줄이 늘어난다). row61 은 워크트리 6개 이상·고유 Loop 6개 이상, row64 는 `parentGoalId` 가 있는 하위 Goal 6개 이상이고 `goalId` 가 그 하위 Goal 인 Loop 6개 이상이다.
- 오래 걸리는 시나리오(Loop 는 허브가 세션을 여럿 만들어 30분 이상 걸릴 수 있다)는 `nohup` 으로 띄우고 로그 파일을 폴링한다. 전체 제한은 60분, 허브 1회 25분이다.

## 봇·허브·역할 세션 전체 흐름 (`scenario-bots`)

프로젝트 ⊃ 그룹 구조의 시나리오([[30-specs/SPEC-bots]] 판정 26·27)는 `scripts/scenario-bots.mjs` 하나가 0~8단계로 돌린다. 단계와 판정 근거는 [[10-architecture/projects-and-bots#시나리오]], 실행 결과는 [[10-architecture/projects-and-bots#단위 20~21 시나리오 실행과 판정 (작업 04f)]]에 있다.

```bash
# 설계 기본 모델(deepseek)을 쓸 수 있으면 변수 없이 실행한다.
SCENARIO_MODEL=anthropic/claude-haiku-5-5 SCENARIO_THINKING=xhigh nohup node scripts/scenario-bots.mjs > scenario-bots.log 2>&1 &
grep scenario scenario-bots.log     # 단계마다 `scenario phaseN=ok|fail …`, 끝에 `PASS|FAIL`
```

- 걸리는 시간은 6~11분이다. 오래 걸리면 백그라운드로 돌리고 로그 파일만 읽는다(한 번의 셸 호출에서 `sleep`으로 기다리면 호출이 중단된다).
- 앱 함수(`runCommands`·`launchRoleSession`·`BotsService.send`·`buildRoom`·`deleteProject`)를 직접 불러 쓰고, 임시 `GRAPH_PI_DATA_DIR`·`GRAPH_PI_WORKSPACES_DIR`·`PI_SESSIONS_DIR`과 임시 git 저장소만 만진다. pi 에는 `PI_CODING_AGENT_SESSION_DIR`도 같은 임시 폴더로 줘야 pi 세션 파일이 사용자 폴더(`~/.pi/agent/sessions`)에 생기지 않는다.
- 통과하면 임시 폴더를 지운다. 실패하면 마지막 줄에 임시 폴더 경로를 남기므로 거기서 `groups/<gid>/state.jsonl`·`projects/<pid>/state.jsonl`을 읽고 원인을 찾는다. 8단계(삭제)는 앞 단계가 실패해도 `finally`에서 돈다.
- Orca 에는 `repo rm`이 없어서 만든 폴더·임시 저장소 등록은 `hiddenAt`이 있는 채로 남는다. 워크트리·터미널은 남지 않는다(끝난 뒤 `orca worktree list --json`으로 확인한다).
- 시나리오 모델이 1·3단계에서 `ask`로 질문하면 스크립트가 첫 선택지를 `answered`로 덧붙이고 같은 `--session-id`로 이어 실행한다. 모델이 명령을 기록하지 않으면 최대 2회까지 다시 돌린다(재시도는 1·3·5단계만).

## 함정

- 오래 걸리는 실행을 한 번의 셸 호출 안에서 `sleep` 으로 기다리면 호출이 중단된다. 백그라운드로 띄우고 파일을 읽는다.
- `taskkill /F /IM node.exe` 는 Pi·Electron 까지 죽인다. PID 로 죽인다.
- python heredoc 으로 JS 를 쓰면 `\n`·`\\s` 가 조용히 깨진다. 스크립트는 `write` 도구로 쓰고 `node --check` 로 확인한다.
- 관찰 1회로 특정 행이 통과했다고 해서 다음 실행도 통과한다는 보장은 없다. 판정은 **관찰한 실행**을 근거로 남기고, 실패하면 지시를 보강한다.
