---
type: adr
status: active
updated: 2026-12-18
tags: [adr, harness, project, command, bot]
---

# ADR-0013 프로젝트 단위 하네스 상태와 명령 채널을 둔다

- 상태: active
- 날짜: 2026-12-06

## 맥락 (Context)

하네스는 그룹 단위다. 모든 명령이 `--group`을 요구하고(`packages/harness/src/cli.ts:382`) 상태는 `<dataDir>/groups/<groupId>/state.jsonl`에 쌓인다([[10-architecture/mvp-app-and-harness]]). 봇은 그룹 위에서 그룹과 허브를 만들고 허브와 사용자에게 말하고 질문해야 한다. 봇이 속할 그룹이 없다.

허브의 보드 조작은 이미 하네스 `command` 레코드를 앱이 실행하는 채널이다([[20-decisions/ADR-0009-hub-command-channel]]). 같은 채널을 봇에게도 열어야 한다. 봇·허브는 파일을 쓰지 못하므로(`--exclude-tools`) 앱이 그룹·세션을 만들어야 한다.

## 결정 (Decision)

1. **프로젝트 범위 상태**: `<dataDir>/projects/<projectId>/state.jsonl`을 둔다. 하네스 CLI는 공통 플래그 `--project <id>`를 받고, `--group`과 함께 줄 수 없다(둘 다면 usage 오류, exit 2, 아무것도 쓰지 않음). 봉투(`HarnessEnvelope`)는 `groupId`에 프로젝트 id를 넣지 않고 선택 필드 `projectId`를 더한다. 봉투는 `groupId`와 `projectId` 중 정확히 하나만 가진다. 프로젝트 범위 기록에는 `groupId`가 없다(빈 문자열을 쓰지 않는다: 그룹 id를 키로 쓰는 소비자, 예를 들어 `harness:answer`의 전 그룹 탐색이 빈 값을 그룹으로 오해하지 않게 한다).
2. **명령 액션 추가**: `AgentCommandAction`에 `create-group`(봇)·`create-session`(허브)을 더한다. 앱이 기존 command 실행기(`src/main/harness/commands.ts`)로 실행하고 같은 id로 결과(`done`/`failed` + `result`)를 append한다([[20-decisions/ADR-0009-hub-command-channel]] 그대로).
   - `create-group`: `--value <그룹 이름> --preset feature|loop|manual --prompt <첫 프롬프트>`. 앱이 그룹 폴더·허브를 만들고 첫 프롬프트를 위임한다.
   - `create-session`: `--role planner|implementer|reviewer --value <표시 이름> --repo <프로젝트 저장소> [--target <기존 워크트리 id>] --prompt <지시>`. 앱이 저장소 검증 → 워크트리 생성 → 번호 확정 → 세션 시작을 하고(`--target`은 같은 그룹의 워크트리이거나 프로젝트 저장소의 메인이 아닌 워크트리일 때만 받는다) 결과에 `session=<id> name=<표시 이름> worktree=<id>`를 남긴다.
   - 봇의 명령은 자기 프로젝트의 그룹에만 유효하다. 앱이 명령 레코드의 세션 id가 그 프로젝트의 봇인지 확인하고 다른 프로젝트의 그룹이면 실패로 기록한다. 프로젝트 그룹의 허브는 외부 터미널 관리 도구의 `worktree create`를 직접 부르지 않고 `create-session`만 쓴다(지시문).
3. **메시지 대상 이름**: `say --to`는 그룹 범위에서 세션 id 또는 `사용자`, 프로젝트 범위에서 참가자 이름(`Bot`, `<그룹>/허브`, `<그룹>/<이름>`, 공백→`-`) 또는 `사용자`를 받는다. 이름 해석은 앱이 한다. 프로젝트에 속하지 않은 그룹(`프로젝트 없음`)에는 방이 없으므로 그 그룹의 `say --to 사용자`는 지원하지 않고 기존대로 받는 세션이 없어 실패로 정리된다.
4. 허브가 봇에게 말할 때는 `--project <id> --session <허브 세션 id> --to Bot`를 쓴다(허브는 `--group`으로는 그룹 범위 명령을 쓴다).
5. 모든 새 명령·플래그는 `cli-help.ts`에 올리고 예시를 `cli-help.test.ts`가 실행한다.
6. 방은 별도 저장 없이 프로젝트 상태와 그룹 상태의 `say`·`ask` 기록을 시간순으로 합쳐 만든다.

## 대안 (Alternatives)

| 대안 | 장점 | 단점 | 선택 여부 |
| --- | --- | --- | --- |
| 봇을 '가상 그룹'에 속한 세션으로 취급 | CLI 변경이 없다 | 봇이 그룹을 만드는 순환이 생기고, 그룹 목록·사이드바·보드에 가짜 그룹이 섞인다 | 제외 |
| 봇 전용 별도 CLI | 범위가 분리된다 | 명령·도움말·검증을 두 벌 유지한다. 허브가 봇에게 말할 때 두 CLI를 오간다 | 제외 |
| 봇이 외부 터미널 관리 도구·git을 직접 호출해 그룹·세션을 만든다 | 앱 코드가 줄어든다 | 앱이 그룹·세션 id·번호·역할을 모른다. 저장소 검증·번호 고정을 강제할 수 없다 | 제외 |
| 봉투의 `groupId`에 프로젝트 id를 넣는다 | 스키마가 그대로다 | 그룹 id와 프로젝트 id가 섞여 재생·방 합성에서 오해한다 | 제외 |
| 앱이 `state.jsonl`을 직접 쓴다 | 구현이 빠르다 | 쓰기 주체가 둘이 되어 seq 충돌이 난다([[20-decisions/ADR-0009-hub-command-channel]]과 같은 이유) | 제외 |

## 결과 (Consequences)

- 장점: 봇·허브·세션이 하나의 CLI와 하나의 기록 형식으로 말한다. 명령 결과가 파일에 남아 사후 확인이 된다. 방이 같은 기록에서 만들어진다.
- 단점: CLI 표면이 늘어난다(`--project`, 두 액션, 새 플래그). 앱과 CLI의 `GRAPH_PI_DATA_DIR`이 같아야 한다(다르면 조용히 다른 폴더를 쓴다). 앱이 띄우는 봇·허브·세션의 명령줄에는 항상 `$env:GRAPH_PI_DATA_DIR='<앱 데이터 폴더>'; `를 앞에 붙여 같은 폴더를 쓰게 한다([[20-decisions/ADR-0012-role-session-launch-via-terminal-create]]).
- 되돌리기 비용: 프로젝트 상태 파일은 되돌릴 때 버려도 된다(그룹 상태는 그대로). 액션 두 개를 지우면 이전 CLI와 호환된다.

## 후속 작업

- 구현 단계에서 `AgentMessageRecord`의 받는 사람 필드 해석(세션 id vs 이름)을 [[10-architecture/projects-and-bots]] §메시지 흐름대로 확정한다.
- 허브 세션이 `pi:send`로 앱에서 프롬프트를 받는지 구현 단계에서 실측한다.

## 관련 문서

- [[30-specs/SPEC-bots]]
- [[10-architecture/projects-and-bots]]
- [[20-decisions/ADR-0009-hub-command-channel]]
- [[20-decisions/ADR-0007-electron-mock-parity-app]]
- [[20-decisions/ADR-0011-project-and-bot-coordinator]]
