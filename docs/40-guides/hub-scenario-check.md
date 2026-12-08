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
그래서 앱이 허브에게 보내는 **같은 프롬프트**(`src/main/preset.ts` 의 `hubInitialPrompt`)를 그대로 만들어 실제 Pi 세션에 넣고,
결과를 하네스 레코드와 Orca 워크트리 수로 판정한다.

## 절차

1. 시나리오 실행
   ```bash
   node scripts/scenario-hub.mjs     # Feature 프리셋: 질문 → 워크트리 → 목업 질문 → say 중계
   node scripts/scenario-loop.mjs    # Loop 프리셋: 6 loop·워크트리·하위 Goal
   node scripts/scenario-manual.mjs  # Manual 프리셋: 단계 지시 없이 허브가 구조를 스스로 정한다
   ```
   기본 모델 `opencode-go/deepseek-v4.1-flash`가 월 한도로 막히면 `SCENARIO_MODEL=anthropic/claude-haiku-5-5 SCENARIO_THINKING=xhigh`처럼 환경 변수로 바꾼다(세 스크립트와 `scenario-bots` 모두 같은 변수를 읽는다).
2. 스크립트가 만드는 임시 데이터 폴더를 확인한다. 출력 첫 줄 `scenario data=…` 가 경로다.
3. 관찰 결과를 [[SPEC-mvp-acceptance]] 표와 원본 SPEC 같은 항목에 근거와 함께 체크한다.
4. 실패하면 **프리셋 지시를 보강**하고 다시 관찰한다(판정 규칙 2). 지시는 `src/main/preset.ts` 의 `PRESET_STEPS` 에 있다.

## 구현 시 반드시 지킬 것

- Pi 는 `pi.cmd` 대신 `node …/@earendil-works/pi-coding-agent/dist/bundle/cli.js` 로 직접 실행한다. `cmd.exe /c` 는 인용이 깨지고 도구가 빠진다.
  ```js
  execFileSync(process.execPath, [PI_ENTRY, '-p', '--model', 'opencode-go/deepseek-v4.1-flash', '--tools', 'bash', prompt], { cwd, env })
  ```
- 세션 이어가기는 `-c` 다. 2단계·3단계 지시는 `-c` 로 같은 세션에 넣는다.
- 질문 답변은 앱과 동일하게 **같은 id 의 `question` 레코드를 `status:"answered"` + `answer` 로 `seq` 를 올려 덧붙인다.**
- 워크트리 개수는 경로 접두 비교가 아니라 `orca worktree list --json` 의 **실행 전후 id 차집합**으로 센다(허브 워크트리는 `orca/workspaces/…` 에 생긴다).
- 메시지 레코드 필드는 `fromSessionId`/`toSessionId` 다. `from`/`to` 로 읽으면 성공을 실패로 오판한다.
- Loop 시나리오는 워크트리마다 실제 Pi 세션을 띄우므로 30분 이상 걸린다. `nohup` 으로 띄우고 로그 파일을 폴링한다.
- Loop 시나리오는 `state.jsonl` 줄 수가 아니라 id 별 마지막 레코드로 센다(덧붙이기 기록이라 갱신마다 줄이 늘어난다). row61 은 신규 워크트리 6개 이상·고유 Loop 6개 이상, row64 는 `parentGoalId` 가 있는 하위 Goal 6개 이상이고 `goalId` 가 그 하위 Goal 인 Loop 6개 이상이다. 출력 `loop-scenario phase1=… loops=… goals=… subGoals=… linkedLoops=… worktrees=… records=loop:<줄 수>,goal:<줄 수>`(2026-12-08 후속 6 전의 `loops`·`goals` 는 줄 수 집계다).
- hub·loop 의 임시 저장소는 시작할 때 Orca 에 등록하고(`scripts/scenario-orca.mjs` `useOrcaRepo`), 끝나면(통과·실패 모두) 시나리오가 만든 워크트리·터미널·저장소 등록(`repo hide`)·pi 세션 폴더만 치운다. 등록에 실패하면(`registerRepo` 가 저장소 id 를 못 구함) 아무것도 지우지 않고 경고한 뒤 종료 코드 1 로 끝난다(검토 04g F1). 등록하지 않으면 모델이 Orca 저장소가 아니라며 워크트리를 만들지 않고 등록부터 물어 2단계가 실패한다 [실측, 2026-12-06 haiku]. 저장소 폴더 이름은 실행마다 달라서(Orca 가 `<작업공간>/<저장소 폴더 이름>/`에 워크트리를 만든다) 다른 실행·사용자 폴더와 섞이지 않는다. 실패하면 임시 폴더는 남기고 경로를 출력한다.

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
