---
type: adr
status: superseded
updated: 2026-12-18
tags: [adr, launch, 에이전트 런타임, external-terminal-tool, terminal]
---

# ADR-0012 봇·허브·역할 세션은 외부 터미널 관리 도구의 `terminal create --command 에이전트 런타임 …` 로 시작한다

- 상태: superseded
- 날짜: 2026-12-06
- 대체: [[ADR-0021-embedded-terminal-and-tab-layout|ADR-0021]](내장 터미널 실행), [[ADR-0022-agent-runtime-dependency-with-launcher|ADR-0022]](런처)

## 맥락 (Context)

지금 허브는 외부 터미널 관리 도구의 `agent launch --agent 에이전트 런타임 --worktree path:<cwd> --prompt …`로 시작한다(이전 외부 연동 모듈 `agents.ts:24`). 봇·허브에는 에이전트 런타임 실행 인자가 더 필요하다.

- 코디네이터 제한: `--exclude-tools read,edit,write --no-extensions --no-mcp`([[30-specs/SPEC-bots]] 결정 8·20)
- 지시문: `--append-system-prompt`
- 역할별 모델: `--model`, `--thinking`([[30-specs/SPEC-bots]] 결정 12)
- 세션 식별: `--session-id`(세션 파일 id를 앱이 미리 알아 별칭·질문·메시지를 연결). `--name`은 쓰지 않는다(앱이 `session_info`를 읽지 않고, 이름이 명령줄에 들어가면 쉘 인용 위험만 커진다)

2026-12-06에 외부 터미널 관리 도구 1.4.282, 에이전트 런타임 1.6.1에서 측정했다. 측정 폴더·산출물은 [[10-architecture/projects-and-bots]]의 실측 절에 있다.

- 외부 터미널 관리 도구의 `agent launch --model --effort`는 이제 동작한다(과거 `invalid_argument`는 지금 버전에는 해당 없음). 그러나 외부 터미널 관리 도구가 만드는 명령은 `에이전트 런타임 '--model' '<id>' '--thinking' '<수준>' '<prompt>'`뿐이라 `--exclude-tools`·`--session-id`·`--append-system-prompt`·`--name`을 줄 수 없다. 세션 id는 외부 터미널 관리 도구가 만든 uuid다.
- 외부 터미널 관리 도구의 `terminal create --worktree path:<폴더> --title <이름> --command "<명령 한 줄>" --json`으로 임의 에이전트 런타임 인자를 줄 수 있고, 실제로 그 인자 그대로 에이전트 런타임이 시작됐다(`--session-id`가 세션 파일 헤더 id가 됨, `--name`이 `session_info`로 기록됨, `@파일`이 첫 메시지에 붙음, 기록된 도구 목록에 `bash`만 남음).
- 터미널은 어느 경로든 PTY라 외부 터미널 관리 도구의 `terminal send`로 이후 프롬프트를 보낼 수 있다.

## 결정 (Decision)

봇·허브·기획자·구현자·리뷰어 세션은 외부 터미널 관리 도구의 `terminal create --worktree path:<cwd> --title <표시 이름> --command "<에이전트 런타임 …>" --json`로 시작한다. 명령 줄은 `src/main/pi/launch.ts`가 조립한다.

- 인자 조립(`buildPiArgs`): 봇·허브에만 `--exclude-tools read,edit,write --no-extensions --no-mcp`, 역할 모델이 있을 때만 `--model`·`--thinking`, 항상 `--session-id <새 id>`, `--append-system-prompt <지시문 파일>`, 첫 프롬프트는 `@<파일>`. 빈 인자와 `"`가 든 인자는 만들지 않고(이름 검사도 `"`를 거부한다), 사용자·에이전트가 지은 이름은 명령줄에 넣지 않는다(탭 제목 `--title`은 쉘을 지나지 않는 argv다).
- 쉘 인용(`toShellCommand`): PowerShell 전용이다. 모든 인자를 작은따옴표로 감싸고 `'`·`‘`·`’`·`‚`·`‛`(PowerShell은 이 다섯 문자를 모두 작은따옴표로 취급한다)를 두 번 겹쳐 쓴다. 줄바꿈·제어 문자가 든 인자는 시작 전에 오류로 돌려준다. 명령 앞에 `$env:GRAPH_PI_DATA_DIR='<앱 데이터 폴더>'; `를 붙여 하네스 CLI가 앱과 같은 폴더를 쓰게 한다(폴더 경로도 같은 5자 이스케이프로 인용한다). 쉘은 `--shell powershell.exe`로 명시한다. `cmd`·WSL·bash는 지원하지 않는다.
- 지시문·첫 프롬프트는 `<dataDir>/launch/<sessionId>/`에 파일로 쓰고 경로만 인자로 준다(길이·특수문자 문제를 피한다).
- 시작 전에 작업 폴더가 외부 터미널 관리 도구 작업공간이어야 한다. 등록되지 않은 폴더는 외부 터미널 관리 도구의 `terminal create`도 외부 터미널 관리 도구의 `agent launch`도 `selector_not_found`로 거부했다. 프로젝트 폴더와 그룹 폴더는 시작 전에 외부 터미널 관리 도구의 `repo add --path <폴더> --kind folder`로 등록한다.
- 같은 `--session-id`로 같은 폴더에서 다시 시작하면 같은 세션 파일을 이어 쓴다(재개). 앱이 세션 id를 안다.
- 앱이 기록한 모든 역할 세션(봇·허브·기획자·구현자·리뷰어)의 재개는 `launchRoleSession({ resume: true, prompt })` 한 곳을 지난다: 같은 `--session-id`, 같은 제한·모델 인자, 시스템 프롬프트 파일을 다시 주고, 이어 보낼 프롬프트는 `@<launch/<세션 id>/resume-<n>.md>`로 준다. 외부 터미널 관리 도구의 `agent launch`로 재개하면 제한·모델이 사라진다. 역할이 없는 수동 세션만 `launchPi`를 쓴다. 감사 세션도 이 방식으로 시작한다(같은 `launchRoleSession`·터미널, [[20-decisions/ADR-0017-hub-router]]).
- 파일 경로·세션 표시 이름은 앱이 저장한 별칭(`sessionNames`)과 역할(`sessionRoles`)로 이어진다.

## 대안 (Alternatives)

| 대안 | 장점 | 단점 | 선택 여부 |
| --- | --- | --- | --- |
| 외부 터미널 관리 도구의 `agent launch --model --effort` 유지 | 쉘 인용이 필요 없고 외부 터미널 관리 도구가 인자를 구성한다 | `--exclude-tools`(결정 8)와 `--session-id`를 줄 수 없다. 세션 id를 미리 알 수 없다 | 제외 |
| 폴더의 `.pi/settings.json`에 도구 제한을 둔다 | 실행 인자가 필요 없다 | 프로젝트 설정은 신뢰 확인이 필요하고, 하위 폴더 적용은 [미실측]이다. 앱 설정이 아닌 파일이 늘어난다 | 제외 |
| 허브가 bash로 외부 터미널 관리 도구의 `worktree create --agent 에이전트 런타임 --model …`를 직접 실행 | 앱 코드가 줄어든다 | 세션 id를 모르고, 그룹·저장소 연결을 앱이 강제할 수 없다. 모델·역할 설정을 적용할 수 없다 | 제외 |
| 이름·지시문을 명령줄에 직접 넣는다 | 파일을 안 만든다 | 에이전트가 지은 이름의 `’` 하나로 인용이 끝나 뒤의 명령이 실행된다(pwsh 7 실측 재현), 줄바꿈이 한 줄 명령을 깨뜨린다 | 제외 |
| 에이전트 런타임을 앱이 자식 프로세스로 직접 띄운다 | 인용 문제가 없다 | 외부 터미널 관리 도구 터미널·보드 표시·`terminal send`와 어긋난다. [[20-decisions/ADR-0001-standalone-ade-over-external-terminal-manager-plugin]]의 '외부 터미널 관리 도구를 엔진으로 쓴다'와 다르다 | 제외 |

## 결과 (Consequences)

- 장점: 모든 에이전트 런타임 인자를 줄 수 있다. 세션 id를 미리 알아 별칭·역할·질문을 연결한다. 터미널 PTY라 `terminal send`가 동작한다.
- 단점: PowerShell 인용 코드가 필요하다(pwsh 7과 Windows PowerShell 5.1에서 측정: 5.1은 인자 안의 `"`와 빈 인자를 지우므로 만들지 않는다). 시작 전에 폴더 등록이 필요하다. 지금 이전 외부 연동 모듈 `agents.ts`의 허브 시작도 같은 등록이 없으면 이 외부 터미널 관리 도구 버전에서 실패한다(측정: 등록되지 않은 폴더 → `selector_not_found`).
- 되돌리기 비용: `launch.ts`와 `createTerminal` 래퍼를 지우고 `launchAgent`로 돌리면 되지만 `--exclude-tools`·`--session-id` 기능은 잃는다.

## 후속 작업

- 구현 단계 실측: 같은 `--session-id` 재개는 시나리오 1b·3b에서 실제 모델로 확인했고(2026-12-06, [[10-architecture/projects-and-bots#단위 20~21 시나리오 실행과 판정 (작업 04f)]]), `createTerminal`로 띄운 에이전트 런타임이 실제로 시작해 지정 폴더에 세션 파일을 남기는 것도 4단계에서 확인했다. `pi:send`가 **허브**에 동작하는지는 [미실측]이다(역할 세션 터미널로는 5단계가 전달했다). 에이전트 런타임의 세션 폴더는 `PI_CODING_AGENT_SESSION_DIR`로 바꾸고 외부 터미널 관리 도구 터미널은 환경 변수를 물려받지 않아 명령 앞에 `$env:…`를 붙여야 한다(시나리오가 그렇게 한다). Windows PowerShell 5.1은 `Restricted` 실행 정책에서 `PowerShell 래퍼(.ps1)`이 막히고 `cmd 래퍼(.cmd)`는 된다(실측). `cmd 래퍼(.cmd)`는 cmd.exe가 인자를 다시 해석해 인용 보장이 깨질 수 있어 에이전트 런타임을 그대로 쓰고 Restricted PC는 알려진 제한으로 둔다(SPEC-bots 결정 26). 확장·MCP 도구는 결정 20의 `--no-extensions --no-mcp`로 끈다.
- 외부 터미널 관리 도구에 `repo rm`이 없다. 프로젝트 삭제 때 앱이 만든 폴더 작업공간은 외부 터미널 관리 도구의 `repo hide`로 숨긴다(숨긴 뒤 폴더를 지우는 순서는 시나리오 8단계에서 끝까지 갔다. 폴더가 이미 지워진 상태에서의 동작은 [미실측]).

## 관련 문서

- [[30-specs/SPEC-bots]]
- [[10-architecture/projects-and-bots]]
- [[20-decisions/ADR-0011-project-and-bot-coordinator]]
- [[external-terminal-manager-and-agent-sessions]]
- [[20-decisions/ADR-0001-standalone-ade-over-external-terminal-manager-plugin]]
