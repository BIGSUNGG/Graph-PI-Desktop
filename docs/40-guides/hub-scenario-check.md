---
type: guide
status: active
updated: 2026-12-18
tags: [guide, scenario, harness, acceptance]
---

# 허브 시나리오를 실제 모델로 확인하기

- 한 줄 요약: `[시나리오]` 행은 앱 화면 없이 `scripts/scenario-*.mjs` 가 실제 앱 함수·내장 터미널·런처로 같은 경로를 재현해 관찰한다.
- 범위: 허브(기능·루프·수동), 봇 전체 흐름, 라우터 시나리오. 라우터·위키·봇의 런처 `--print` 실행과 가짜 런처 E2E 준비는 [[40-guides/build-and-verify]] 를 먼저 본다.

## 왜 이 방법인가

- `[시나리오]` 행은 허브가 프리셋 지시를 따르는지 확인한다(판정 규칙은 [[30-specs/SPEC-mvp-acceptance]]).
- 코드 존재나 수동 UI 확인 대신 앱 함수 순서(프로젝트 → 그룹 → 허브)를 밟고, 판정은 하네스 레코드·그룹 레코드·런처 실행 기록으로 한다.
- 그룹은 프로젝트 안에만 만들 수 있어 임시 프로젝트를 만든다([[20-decisions/ADR-0014-groups-require-project]]).
- 공통 흐름은 `scripts/scenario-project.mjs`, 판정은 `scripts/scenario-judge.mjs`, 프리셋별 차이는 `scripts/scenario-{hub,loop,manual}.mjs` 에 있다. 구조는 [[10-architecture/projects-and-bots#시나리오 스크립트]] 참고.

## 실행 전제

- Node 26 이상, 실제 모델·네트워크가 필요하다. 허브·역할 세션은 앱의 내장 터미널과 실제 런처(`launchRoleSession`)를 쓰거나, 허브 직접 실행 모드에서는 `runPi` 가 런타임 CLI 를 `-p` 로 실행한다. 별도 외부 터미널 도구는 필요 없다.
- 인증은 `seedScenarioAuth` 가 임시 데이터 폴더로 복사한다. 원본은 `SCENARIO_AUTH_FILE` 로 지정하거나, 없으면 사용자 홈의 런타임 자격 증명 파일을 쓴다.
- 라우터·위키·봇 시나리오는 앱이 만든 `launch.json` 을 런처 `--print` 로 실행한다. E2E 는 가짜 런처(`e2e/fake-launcher.cjs`)를 쓰는 기준선이 따로 있다([[40-guides/build-and-verify]]).

## 실행

저장소 루트에서:

```bash
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-hub.mjs
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-loop.mjs
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-manual.mjs
```

- `scenario-hub.mjs`: 기능 프리셋, 저장소 2개(백엔드·프론트엔드), 허브와 역할 세션을 모두 내장 터미널에서 실제 런처로 띄운다(`roleSessions: 'real'`, `hubSessions: 'real'`). 전체 제한 90분. 두 역할 세션이 뜨면 프론트엔드 세션에 허브 세션 id 로 API 정보를 요청하는 메시지를 보내고, `isDone=featureDone` 이 참이 될 때까지 펌프를 돌린다. 판정은 `row58`, `row59`, `row60`.
- `scenario-loop.mjs`: 루프 프리셋, 저장소 6개. 허브만 실제 모델이고 `runPi` 가 런타임 CLI 를 `-p` 로 직접 실행한다. 역할 세션은 띄우지 않고 `create-session` 명령 기록만 남긴다. 전체 60분, 허브 한 번 25분. 판정은 `row61`(루프·워크트리·세션 6개), `row64`(하위 Goal 6개).
- `scenario-manual.mjs`: 수동 프리셋 두 그룹을 차례로 돌린다. 허브는 런타임 CLI 직접 실행이다. (a) 첫 요청만 주고 답·이어 실행을 막는다(`answerQuestions:false`, `maxContinuations:0`). (b) 빈 지시 그룹에 `위 지시를 따라라.` 만 보내고, 허브 한 번 제한 8분·전체 12분으로 대기만 하는지 본다. 판정은 `row62a`, `row62b`, `row62`.

### 환경 변수

| 이름 | 하는 일 | 기본값 |
| --- | --- | --- |
| `SCENARIO_MODEL` | 허브·역할 세션 모델(봇 시나리오는 별도 기본값) | `anthropic/claude-haiku-5-5` (봇은 `opencode-go/deepseek-v4.1-flash`) |
| `SCENARIO_THINKING` | 사고 수준(봇 시나리오는 별도 기본값) | `xhigh` (봇은 `max`) |
| `SCENARIO_PI_CLI` | 직접 실행 허브와 가짜 런타임이 쓸 런타임 진입 파일 | 개발 PC의 npm 전역 런타임 번들 `cli.js` |
| `SCENARIO_ROLES` | `fake` 면 내장 터미널 역할 세션 대신 `scripts/fake-pi.mjs` 자식을 띄운다 | (없음: 실제 세션) |
| `SCENARIO_AUTH_FILE` | 임시 데이터 폴더로 복사할 인증 원본 | 사용자 홈 런타임 자격 증명 |

- `SCENARIO_ROLES=fake` 는 역할 세션을 띄우는 시나리오(허브의 터미널 모드, 봇의 역할 세션)에서만 쓰인다. 루프·수동처럼 역할 세션을 띄우지 않는 시나리오는 이 값을 쓰지 않는다.
- `npm run check:scenario-project -- --live` 는 `SCENARIO_PI_CLI=scripts/fake-pi.mjs`, `SCENARIO_ROLES=fake`, 프리셋별 `FAKE_PI_PRESET` 을 넣고 돌린다.
- `scenario-bots.mjs` 와 `scenario-router.mjs` 의 모델·제한 옵션은 각 스크립트 머리 주석과 인자 파싱부를 본다.

## 출력 읽기

- `scenario data=<임시 루트> repos=<저장소 폴더들>`: 관찰 대상.
- `scenario turnN(kind) exit=… questions=… pending=… create-session=… worktrees=… answered=…`: 허브 한 번 실행이 끝난 시점의 값. 직접 실행 허브에만 있다.
- `scenario before-first-answer questions=… pending=… create-session=… worktrees=…`: 첫 답 직전 값. 답한 적 없으면 `없음`.
- `scenario answers id(source),…`: 답 레코드 id 와 출처(`in-run`/`after-exit`).
- `scenario roles mode=real|fake|stub launches=role:repo:sessionId,…`: 역할 세션 실행 방식과 실제로 뜬 세션(`stub` 은 세션을 띄우지 않고 시작 인자만 기록한 경우).
- `scenario hub mode=terminal|… end=done|timeout|failure|없음`: 허브를 멈춘 이유. 내장 터미널 허브는 `done`/`timeout`/`failure` 중 하나이고, 직접 실행 허브는 `end` 가 `없음`이다.
- `scenario failure=…`, `scenario cleanup closed=N gone=G failed=M`, `scenario commands action:status,…`, `scenario note=…`.
- 판정 줄: `row58=… row59=… row60=…`, `loop-scenario loops=…`, `row61(loop·워크트리·세션 6개)=…`, `row64(하위 Goal 6개)=…`, `row62a=… row62b=… row62=…`.
- 종료 코드 1 은 하나라도 FAIL 이란 뜻이다. 절전 감지 시 허브 시나리오는 판정을 `INVALID` 로, 나머지는 `failure` 로 FAIL 시킨다.

## 시나리오가 하는 일

- 임시 데이터 폴더(`gpd-scn-<label>-`)와 그 안의 `data/`, `workspaces/`, `sessions/`, 임시 git 저장소 2~6개를 만든다.
- 앱 함수 `projectService.create`, `planCreateGroup`, `executeCreateGroup` 으로 프로젝트·그룹을 만든다. 워크트리는 기본 제공 `createWorktreeService`, 터미널은 `createTerminalManager` 를 쓴다.
- 역할 세션은 실제 `launchRoleSession` 으로 띄운다. 내장 터미널 + 실제 런처를 쓰고, `launch.json`·`system.md`·`first.md` 가 앱과 같은 경로로 만들어진다. `SCENARIO_ROLES=fake` 면 같은 인자로 `scripts/fake-pi.mjs` 를 띄운다.
- 직접 실행 허브는 `runPi` 가 `launch.json` 의 런처 인자를 복원해 `node [런타임 진입 파일, '-p', ...args, text]` 로 띄운다. 첫 실행에는 `@first.md` 를 붙이고, 답이 생기면 같은 세션으로 이어 실행한다. 루프는 정상 종료했는데 아직 덜 됐고 질문도 없으면 한 번 더 보낸다. 수동은 답도 이어 실행도 하지 않는다.
- 내장 터미널 허브는 프로세스가 끝나지 않으므로 `isDone` 이 참이 되거나 전체 제한에 닿을 때까지 펌프를 돌린다. `hubEnd` 에 `done`/`timeout`/`failure` 가 남는다.
- 3초마다 펌프가 돈다(겹쳐 불러도 한 번만): 대기 명령 처리(`runCommands`), 그룹·세션 생성 명령, 5초 이상 본 질문에 첫 선택지(저장소 힌트가 있으면 그 태그)로 답 레코드 추가, 역할 세션 메시지 전달·재개. 모든 기다림은 전체 제한 안에서만 한다.
- 직접 실행 허브가 시간초과이거나 종료 코드가 0 이 아니면 `afterHub` 훅을 건너뛴다. 이 자체는 FAIL 이 아니다. 남은 시간이 30초 미만이면 다음 허브 실행을 시작하지 못해 FAIL 이다.
- 마무리(`finally`)에서 역할 세션 터미널을 닫고 각 단계 2분 제한을 건다. `terminal_not_found` 는 `gone`, 오류·초과는 `failed` 로 센다. 이어 터미널·워크트리·런타임 서비스를 멈춘다. 임시 폴더와 저장소는 지우지 않고 경로를 출력하므로 끝난 뒤 직접 확인하고 정리한다.
- 절전 감지: 5초 틱 사이 간격이 60초를 넘으면 실행을 무효로 표시한다. 허브 스크립트는 판정을 `INVALID` 로, 나머지는 `failure` 로 FAIL 시킨다. Windows 실제 역할 세션 실행 중에는 유휴 절전만 막는 가드를 켜고 `finally` 에서 끈다. 전원 설정은 바꾸지 않는다.

## 판정 규칙

- 공통: `failure` 가 null 이고 `cleanup.failed` 가 0 이어야 한다(`clean`).
- `row58`: 첫 답 직전 질문이 1개 이상, 세션 생성·워크트리 생성이 0개.
- `row59`: 답이 1개 이상, 백엔드·프론트엔드 워크트리와 역할 세션 실행이 각 1개 이상, 프론트엔드 세션에 목업을 요구하는 질문이 있고 답했다.
- `row60`: 허브가 보낸 메시지(`fromSessionId`, `writer` 가 허브)가 프론트엔드·백엔드 세션에 각 1개 이상 배달됐다. 역할 세션끼리의 메시지는 참고로만 센다.
- `row61`: `clean` 이고 워크트리·만든 세션·루프 id 가 각 6개 이상.
- `row64`: `clean` 이고 `parentGoalId` 가 붙은 하위 Goal 이 6개 이상이며 그 루프 id 가 서로 다르다. 통합 레코드·다음 항목 배정은 보지 않는다.
- `row62a`: `clean` 이고 첫 요청 원문이 들어가며 프리셋 단계 문구(`명세 질문:`, `검토 축 분해:`)가 없다. 허브가 돌았고(종료 0 또는 시간초과) 첫 실행에서 질문 또는 세션 생성 명령이 1개 이상.
- `row62b`: `clean` 이고 수동 대기 문구가 들어가며 허브가 돌았다. 세션 생성·그룹 워크트리·새 워크트리(`listWorktrees` 전후 차이)가 모두 0. 차이 계산이 null 이면 FAIL.
- 화면 라벨 근거: `src/renderer/src/chat/live.test.ts` 와 `e2e/agent-message-label.spec.ts` 가 `에이전트 · 보냄`/`에이전트 · 받음` 라벨을 확인한다.

## 모델 없이 기계 검증

```bash
npm run check:scenario-project
npm run check:scenario-project -- --live
```

- 모델·네트워크·외부 터미널 도구 없이 판정 함수, 시간 제한, 허브 루프 건너뛰기, 터미널 정리 분류, 메시지 배달 규칙을 확인한다.
- `--live` 는 `scripts/fake-pi.mjs` 를 런타임 CLI 로 넣고 허브·루프·수동 스크립트를 각각 15분 제한으로 돌린다. 허브는 `row58/59/60=PASS`, `roles mode=fake`, 답이 `(in-run)`, `failed=0` 이어야 한다. 루프·수동도 판정 PASS 와 `failed=0` 이어야 한다.
- 통과하면 시나리오가 만든 임시 루트를 지우고, 실패하면 경로를 남긴다.
- 이 검증은 가짜 런타임이 앱 경로를 거치는지 보는 것이고, 실제 모델이 프리셋 지시를 따르는지는 보지 않는다.

## 구현 시 지킬 것

- 허브 직접 실행은 `runPi` 가 `node [런타임 진입 파일, '-p', ...args, text]` 로 띄운다. 인자는 `launch.json` 의 런처 인자에서 만든다.
- 질문 답은 앱과 같은 `answeredQuestion` 으로 같은 id 의 `answered` 레코드를 추가한다. 새 질문 id 를 만들지 않는다.
- 워크트리 수는 그룹 레코드의 `worktreeIds` 에서, 새 워크트리는 내장 `listWorktrees` 의 시작·끝 차이에서 센다.
- 메시지 방향은 `fromSessionId`/`toSessionId` 로 판단한다.
- 루프 수·하위 Goal 수는 id 별 마지막 레코드로 센다.
- 긴 실행은 앱을 띄울 필요 없다. 백그라운드로 돌려 출력 파일을 읽고, 전체 제한과 허브 한 번 제한을 넘기지 않는다.

## 봇 전체 흐름 (`scripts/scenario-bots.mjs`)

```bash
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-bots.mjs
```

- 실제 모델과 런처 `--print`, 내장 터미널, 기본 제공 워크트리 서비스로 봇 → 그룹 → 허브 → 세션 → 응답 → 방 → 삭제 흐름을 단계 0~8 로 확인한다. 전체 60분.
- 봇·허브·위키 호출은 `launchRoleSession` 이 만든 `launch.json` 을 런처 `--print` 로 실행한다. 역할 세션 단계는 내장 터미널에서 실제 런처로 띄운다.
- 임시 루트 `gpd-bots-scn-*` 를 쓰고, 통과하면 지우며 실패하면 경로를 출력한다. 단계별 `phaseN=ok|fail`, 마지막에 `elapsed=… model=…`, `PASS` 또는 `FAIL` 을 출력한다. 기대 흐름은 [[30-specs/SPEC-bots]].
- 전체 흐름은 10분 안팎에서 수십 분까지 걸릴 수 있어 백그라운드 실행을 권한다.

## 라우터 시나리오 (`scripts/scenario-router.mjs`)

```bash
npm run scenario:router -- --model <모델 id> [--timeout-sec 600]
```

- 실제 모델로 라우팅·감사·검증·토큰 집계를 확인한다. 앱의 `launchRoleSession` 이 만든 `launch.json` 과 실제 라우터/감사/검증/워크트리 함수를 쓰고, 내장 터미널 대신 같은 런처 `--print` 를 실행한다.
- 임시 라우터 루트에 저장소와 자료를 만들고, 단계는 `route`, `verify-fail`, `audit-simple`, `audit-complex`, `tokens` 다.
- 통과하면 `RESULT PASS (N/N)`, 실패하면 `RESULT FAIL (N/7) root=<임시 루트>` 를 출력한다(분모 7 은 옛 상수다). 실패하면 루트를 남기므로 `state.jsonl` 의 `route`·`audit` 레코드를 본다.
- 라우팅 규칙은 [[10-architecture/hub-router]] 참고. 위키 시나리오는 `npm run scenario:wiki -- --model <모델 id>` 로 돌리며 같은 `--print` 경로를 쓴다.

## 함정

- 직접 실행 허브는 터미널이 없어 앱과 달리 한 번의 실행으로 끝난다. 실패 원인은 `scenario note=` (마지막 300자)만으로 부족할 수 있으니 임시 루트의 세션 JSONL 과 그룹 레코드를 본다.
- `SCENARIO_ROLES=fake` 는 터미널 정리 성공 경로(`terminal_not_found`→`gone`)를 실제로 타지 않는다. 그 분류는 `closeTerminals` 단위 검사가 맡는다.
- 실제 모델 실행은 프리셋 지시 준수 여부에 따라 시간이 오래 걸리거나 실패할 수 있다. 타임아웃·비정상 종료는 직접 실행 허브에서는 판정 무효가 아니라 FAIL 이다.
- 라우터 시나리오 같은 임시 루트는 실패 시 증거로 남는다. 디스크를 정리하려면 경로를 확인한 뒤 직접 지운다.
