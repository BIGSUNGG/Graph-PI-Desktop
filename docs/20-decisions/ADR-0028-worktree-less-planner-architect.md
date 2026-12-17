---
type: adr
status: active
updated: 2026-12-18
tags: [adr, planner, architect, worktree, session]
---

# ADR-0028 기획자·설계자 세션은 워크트리 없이 그룹 폴더에서 일한다

- 한 줄 요약: `planner`·`architect` 역할은 `create_session`에서 워크트리를 만들지 않고 그룹 허브 폴더를 cwd로 쓰며, 저장소는 읽을 경로만 받고 산출물 폴더에 산출물을 쓰며, 보드·사이드바에는 워크트리와 나란히 세션별 역할 카드로 표시한다.
- 상태: active
- 날짜: 2026-12-18

## 맥락 (Context)

[[ADR-0027-role-ask-scope-and-planning-route|ADR-0027]]로 Feature 흐름에 기획자·설계자 세션이 먼저 생긴다. 이들은 코드를 바꾸지 않고 PRD·DESIGN·TASKS 같은 산출물만 쓰므로 저장소 워크트리가 필요 없다. 이미 질의자 세션(`create-query`)이 워크트리 없이 그룹 폴더에서 도는 선례가 있고, 이를 같은 모양으로 재사용할 수 있다. 보드·사이드바는 워크트리 소속으로 세션을 그렸기 때문에 워크트리가 없는 기획자·설계자 세션이 보이지 않는 문제가 있었다.

## 결정 (Decision)

- 새 CLI 플래그나 별도 생성 명령을 만들지 않고 역할(`planner`·`architect`)로 무워크트리 모드를 정한다.
- `planCreateSession`(`src/main/harness/create-commands.ts`): `planner`·`architect`는 `repo`를 주지 않아도 되고(주면 프로젝트 저장소인지 검증), `target`을 주면 `'기획자·설계자는 워크트리를 쓰지 않습니다'`로 거부한다. `worktreeName` 계산은 생략한다. 결과에 `worktree: boolean`을 더해 `repo: ProjectRepo | null`, `target: null`이 될 수 있다.
- `executeCreateSession`: `worktree === false`이면 워크트리 생성·`linkWorktree`를 건너뛰고 `cwd = group.hubCwd`로 런치한 뒤 `setSessionRole`·`setSessionName`·`setSessionTerminal`만 기록한다(`setSessionWorktree`는 부르지 않는다). 결과 문자열은 `session=<id> name=<이름> worktree=none`이다. 나머지 항목 경로 검사·이름 번호·프롬프트 검사는 기존과 같다.
- 도구 스키마(`packages/harness/src/tools/commands.ts` `create_session`)와 CLI(`packages/harness/src/cli.ts`)에서 `repo` 필수 조건을 없애되, planner·architect가 아닌 역할은 기존처럼 앱(`planCreateSession`)이 `repo` 누락을 오류로 판정한다.
- 저장소 코드 읽기: `repo`로 받은 프로젝트 저장소 절대경로를 지시문에 적고 `read`/`grep`/`find`/`ls`로 읽는다. 편집은 기존 가드가 산출물 폴더만 허용한다. 산출물 폴더는 `<그룹 폴더>/.graph-pi/artifacts/<항목 id>/`이며 기획자·설계자가 같은 폴더를 공유한다(PRD → DESIGN/TASKS).
- 터미널은 기존 `launch` + `setSessionTerminal`을 쓰고 그룹 기록 `sessionTerminals`로 질의자와 같은 방식으로 연결한다. 세션 삭제(`remove-session`)와 자동 이어하기(`running-sessions.json`, `sessionId` 기준)는 그대로 동작한다.
- 보드: 워크트리가 없는 두 역할 세션은 워크트리 워크스페이스에 넣지 않고 `RoleCard`(세션 상태 점·굵은 세션 제목·`역할 · 그룹 폴더`·슬롯 점)로 그린다. 위치는 루트 워크트리 뒤에 시작 시각 순으로 역할 카드와 자식 워크트리를 섞어 놓고(`BoardRoleNode`, 높이 `roleCardH: 64`), 허브에서 각 역할 카드로 `group-worktree` 종류 연결선(`role-<sessionId>`)을 잇는다. 워크트리가 없는 그룹도 역할 카드를 허브 아래 한 줄에 둔다.
- 사이드바: 접이식 `그룹 폴더 (워크트리 없음)` 묶음 대신 역할 세션을 워크트리 항목과 같은 줄(`역할 · 제목`)로 하나씩 표시한다(워크트리·미분류 뒤, 질의 앞).

## 대안 (Alternatives)

| 대안 | 장점 | 단점 | 선택 여부 |
| --- | --- | --- | --- |
| 워크트리에서 일한다 | 코드 변경과 같은 공간에서 볼 수 있다 | 쓰지 않는 코드 사본과 브랜치가 생기고 정리 대상이 늘어난다 | 제외 |
| 별도 `--no-worktree` 플래그 | 다른 역할도 확장할 수 있다 | 지금은 두 역할만 필요해 CLI·스키마·호출자가 늘어난다 | 제외 |
| 질의자처럼 그룹 폴더에서 일하고 역할로 판정 | 기존 무워크트리 경로를 그대로 쓴다 | 역할별 분기가 `create-commands.ts`에 하나 늘어난다 | **선택** |
| 허브 카드 아래 칩으로 표시 | 보드가 작다 | 사용자가 세션별 카드·연결선을 원했고 칩은 폐기됐다(목업 A0b) | 제외 |
| 워크트리와 같은 카드·사이드바 한 줄 | 기존 보드·사이드바 규칙과 일관된다 | 레이아웃에 역할 카드 개념이 하나 늘어난다 | **선택** |

## 결과 (Consequences)

- 장점: 기획·설계 세션이 불필요한 워크트리 없이 돌고 보드·사이드바·터미널에서 워크트리와 같은 가시성을 갖는다. 산출물이 한 폴더에 모여 다음 역할이 읽기 쉽다.
- 단점: 워크트리 여부가 세션 데이터(`worktreeId` 없음과 그룹 폴더 cwd)로 표현되어 레이아웃·터미널 연결 코드가 역할/기록 유무를 함께 봐야 한다. `target`을 쓸 수 없다는 제약을 허브 지시문과 도구 설명에 유지해야 한다.
- 되돌리기 비용: `create-commands.ts`의 무워크트리 분기, 도구·CLI 스키마, `layout.ts`/`NodeCard.tsx`/`Sidebar.tsx`의 역할 카드, `PRESETS.feature` 흐름을 함께 되돌린다.

## 후속 작업

- 없음(2026-12-17 구현·검증 완료). 패키징 때 런처 파일 포함은 별도 작업이다.

## 관련 문서

- [[ADR-0027-role-ask-scope-and-planning-route|ADR-0027]]
- [[10-architecture/role-sessions-and-launcher]]
- [[30-specs/SPEC-hub-orchestration]]
- [[20-decisions/index|ADR 목록]]
