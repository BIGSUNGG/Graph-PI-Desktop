---
type: adr
status: active
updated: 2026-12-06
tags: [adr, launch, pi, orca, terminal]
---

# ADR-0012 봇·허브·역할 세션은 `orca terminal create --command pi …` 로 시작한다

- 상태: active
- 날짜: 2026-12-06

## 맥락 (Context)

지금 허브는 `orca agent launch --agent pi --worktree path:<cwd> --prompt …`로 시작한다(`src/main/orca/agents.ts:24`). 봇·허브에는 pi 실행 인자가 더 필요하다.

- 코디네이터 제한: `--exclude-tools read,edit,write`([[30-specs/SPEC-bots]] 결정 8)
- 지시문: `--append-system-prompt`
- 역할별 모델: `--model`, `--thinking`([[30-specs/SPEC-bots]] 결정 12)
- 세션 식별: `--session-id`(세션 파일 id를 앱이 미리 알아 별칭·질문·메시지를 연결), `--name`

2026-12-06에 Orca 1.4.282, pi 1.6.1에서 측정했다. 측정 폴더·산출물은 [[10-architecture/projects-and-bots]]의 실측 절에 있다.

- `orca agent launch --model --effort`는 이제 동작한다(과거 `invalid_argument`는 지금 버전에는 해당 없음). 그러나 Orca가 만드는 명령은 `pi '--model' '<id>' '--thinking' '<수준>' '<prompt>'`뿐이라 `--exclude-tools`·`--session-id`·`--append-system-prompt`·`--name`을 줄 수 없다. 세션 id는 Orca가 만든 uuid다.
- `orca terminal create --worktree path:<폴더> --title <이름> --command "<명령 한 줄>" --json`으로 임의 pi 인자를 줄 수 있고, 실제로 그 인자 그대로 pi가 시작됐다(`--session-id`가 세션 파일 헤더 id가 됨, `--name`이 `session_info`로 기록됨, `@파일`이 첫 메시지에 붙음, 기록된 도구 목록에 `bash`만 남음).
- 터미널은 어느 경로든 PTY라 `orca terminal send`로 이후 프롬프트를 보낼 수 있다.

## 결정 (Decision)

봇·허브·기획자·구현자·리뷰어 세션은 `orca terminal create --worktree path:<cwd> --title <표시 이름> --command "<pi …>" --json`로 시작한다. 명령 줄은 `src/main/pi/launch.ts`가 조립한다.

- 인자 조립(`buildPiArgs`): 봇·허브에만 `--exclude-tools read,edit,write`, 역할 모델이 있을 때만 `--model`·`--thinking`, 항상 `--session-id <새 id>`·`--name "<표시 이름>"`, `--append-system-prompt <지시문 파일>`, 첫 프롬프트는 `@<파일>`.
- 쉘 인용(`toShellCommand`): 시작 쉘에 맞춘다. 기본 쉘(PowerShell)은 작은따옴표로 인용하고 `'`는 `''`로 바꾼다. 쉘은 `--shell`로 명시한다. 그 밖의 쉘(WSL·bash)은 [미실측]이라 지원하지 않는다.
- 지시문·첫 프롬프트는 `<dataDir>/launch/<sessionId>/`에 파일로 쓰고 경로만 인자로 준다(길이·특수문자 문제를 피한다).
- 시작 전에 작업 폴더가 Orca 작업공간이어야 한다. 등록되지 않은 폴더는 `orca terminal create`도 `orca agent launch`도 `selector_not_found`로 거부했다. 프로젝트 폴더와 그룹 폴더는 시작 전에 `orca repo add --path <폴더> --kind folder`로 등록한다.
- 같은 `--session-id`로 같은 폴더에서 다시 시작하면 같은 세션 파일을 이어 쓴다(재개). 앱이 세션 id를 안다.
- 파일 경로·세션 표시 이름은 앱이 저장한 별칭(`sessionNames`)과 역할(`sessionRoles`)로 이어진다.

## 대안 (Alternatives)

| 대안 | 장점 | 단점 | 선택 여부 |
| --- | --- | --- | --- |
| `orca agent launch --model --effort` 유지 | 쉘 인용이 필요 없고 Orca가 인자를 구성한다 | `--exclude-tools`(결정 8)와 `--session-id`를 줄 수 없다. 세션 id를 미리 알 수 없다 | 제외 |
| 폴더의 `.pi/settings.json`에 도구 제한을 둔다 | 실행 인자가 필요 없다 | 프로젝트 설정은 신뢰 확인이 필요하고, 하위 폴더 적용은 [미실측]이다. 앱 설정이 아닌 파일이 늘어난다 | 제외 |
| 허브가 bash로 `orca worktree create --agent pi --model …`를 직접 실행 | 앱 코드가 줄어든다 | 세션 id를 모르고, 그룹·저장소 연결을 앱이 강제할 수 없다. 모델·역할 설정을 적용할 수 없다 | 제외 |
| pi를 앱이 자식 프로세스로 직접 띄운다 | 인용 문제가 없다 | Orca 터미널·보드 표시·`terminal send`와 어긋난다. [[20-decisions/ADR-0001-standalone-ade-over-orca-plugin]]의 'Orca를 엔진으로 쓴다'와 다르다 | 제외 |

## 결과 (Consequences)

- 장점: 모든 pi 인자를 줄 수 있다. 세션 id를 미리 알아 별칭·역할·질문을 연결한다. 터미널 PTY라 `terminal send`가 동작한다.
- 단점: 쉘별 인용 코드가 필요하다(PowerShell·cmd만 측정). 시작 전에 폴더 등록이 필요하다. 지금 `src/main/orca/agents.ts`의 허브 시작도 같은 등록이 없으면 이 Orca 버전에서 실패한다(측정: 등록되지 않은 폴더 → `selector_not_found`).
- 되돌리기 비용: `launch.ts`와 `createTerminal` 래퍼를 지우고 `launchAgent`로 돌리면 되지만 `--exclude-tools`·`--session-id` 기능은 잃는다.

## 후속 작업

- 구현 단계 실측: 확장·MCP 도구까지 `--exclude-tools`가 막는지, 실제 모델로 같은 `--session-id` 재개, `pi:send`가 허브에 동작하는지.
- Orca에 `repo rm`이 없다. 프로젝트 삭제 때 앱이 만든 폴더 작업공간은 `orca repo hide`로 숨긴다(폴더가 이미 지워진 상태에서의 동작은 [미실측]).

## 관련 문서

- [[30-specs/SPEC-bots]]
- [[10-architecture/projects-and-bots]]
- [[20-decisions/ADR-0011-project-and-bot-coordinator]]
- [[orca-cli-and-pi-sessions]]
- [[20-decisions/ADR-0001-standalone-ade-over-orca-plugin]]
