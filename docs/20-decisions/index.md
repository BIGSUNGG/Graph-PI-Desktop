---
type: index
status: active
updated: 2026-12-18
tags: []
---

# 20-decisions

되돌리기 어려운 결정과 그 대안을 ADR 로 남긴다.

## 문서 목록

| 문서 | 상태 | 한 줄 요약 |
| --- | --- | --- |
| [[20-decisions/ADR-0001-standalone-ade-over-external-terminal-manager-plugin]] | active | ADE를 플러그인이 아닌 별도 데스크톱 앱으로 만든다 |
| [[20-decisions/ADR-0002-agent-session-jsonl-data-source]] | active | 대화는 에이전트 런타임 JSONL, 제어는 외부 터미널 관리 도구 CLI를 함께 쓴다 |
| [[20-decisions/ADR-0003-electron-and-sqlite-index]] | active | Electron + React + TS, 검색 인덱스는 SQLite FTS5 (2026-12-15 인덱스 제거) |
| [[20-decisions/ADR-0004-external-terminal-manager-removal-then-agent-runtime-fork]] | superseded by [[20-decisions/ADR-0020-external-terminal-manager-removal]], [[20-decisions/ADR-0022-agent-runtime-dependency-with-launcher]] | MVP는 SPEC-ade 범위, 이후 외부 터미널 관리 도구 전면 제거, 그 다음 업스트림 에이전트 런타임 포크(어댑터 도입 확정, 포크는 업데이트를 계속 받는 형태) |
| [[20-decisions/ADR-0005-mvp-scope-both-specs-and-remote-access]] | active | MVP 범위를 두 SPEC 전체(목업 47장면)로 넓히고, 원격 접속은 MVP에서 구현하지 않고 구조만 열어둔다. ADR-0004의 MVP 범위 문장만 대체 |
| [[20-decisions/ADR-0006-electron-vite-single-app-with-contract]] | active | electron-vite 단일 앱. 데이터 접근은 main 어댑터, 렌더러는 preload 계약만. 원격은 계약 뒤 transport 교체 |
| [[20-decisions/ADR-0007-electron-mock-parity-app]] | accepted (제약 1 일부 대체: ADR-0015) | Electron 단일 앱(루트) + `packages/harness`. 계약·데이터 디렉터리 공유, 에이전트 쓰기는 CLI 하나 |
| [[20-decisions/ADR-0008-mock-first-design]] | active (목업 CSS 재사용 부분 일부 대체: ADR-0015) | 디자인 기준은 `mock/index.html` 단일 소스. SPEC 과 충돌하면 목업을 따르고, 목업에 없는 UI 만 외부 터미널 관리 도구 디자인 언어로 설계 |
| [[20-decisions/ADR-0009-hub-command-channel]] | active | 허브의 보드 조작(삭제·이름 변경)을 하네스 command 레코드로 전달하고 앱이 실행 |
| [[20-decisions/ADR-0010-board-background-gradient]] | active | 보드 배경은 CSS 그라디언트로 칠하고 `.graph-wrap` 에만 적용, 설정 토글로 켜고 끈다 |
| [[20-decisions/ADR-0011-project-and-bot-coordinator]] | active | 프로젝트(저장소 묶음) ⊃ 그룹 구조와 프로젝트당 봇 코디네이터, 그룹은 봇이 만들고 사용자 그룹 생성 경로는 없앤다 |
| [[20-decisions/ADR-0012-role-session-launch-via-terminal-create]] | superseded by [[20-decisions/ADR-0021-embedded-terminal-and-tab-layout]], [[20-decisions/ADR-0022-agent-runtime-dependency-with-launcher]] | 봇·허브·역할 세션을 외부 터미널 관리 도구의 `agent launch` 가 아니라 외부 터미널 관리 도구의 `terminal create --command 에이전트 런타임 …` 로 띄워 도구 제한(`--exclude-tools`·`--no-extensions --no-mcp`)·세션 id·지시문을 인자로 준다 |
| [[20-decisions/ADR-0013-project-scope-harness-channel]] | active | 하네스에 프로젝트 범위(`--project`)와 `create-group`·`create-session` 명령을 더해 봇↔허브↔세션 메시지와 생성 요청을 같은 채널로 처리한다 |
| [[20-decisions/ADR-0014-groups-require-project]] | active | 모든 그룹은 프로젝트에 속하고, `프로젝트 없음` 그룹은 시작 시 확인 없이 자동 삭제하며 그룹 이동을 없앤다(ADR-0011 결정 4의 `프로젝트 없음` 문장을 대체) |
| [[20-decisions/ADR-0015-astryx-ui]] | active (P1~P12 완료) | 화면 요소는 Astryx, 레이아웃·색은 StyleX·토큰으로. 목업 DOM·표식 클래스 유지, 옮긴 `mock.css` 규칙은 같은 단계에서 삭제(ADR-0007 제약 1·ADR-0008 목업 CSS 재사용 부분을 대체) |
| [[20-decisions/ADR-0016-llm-wiki]] | superseded by [[20-decisions/ADR-0019-llm-wiki-v2]] | 프로젝트 단위 위키를 지식 관리자(역할 슬롯+가드)만 쓰고 stale을 읽을 때 git으로 계산한다 (ADR-0019로 대체) |
| [[20-decisions/ADR-0017-hub-router]] | active | 허브는 List 항목마다 경로(단순·일반·복잡)를 `route` 레코드로 판정하고, 그 경로의 역할만 세션으로 만들며, 감사 거부는 원인에 따라 재시도·승격·차단으로 다시 정한다 |
| [[20-decisions/ADR-0018-project-folder-layout-v2]] | active | 프로젝트 폴더 배치 v2: 기본 `<dataDir>/projects/<이름>`(팝업에서 수정), `root/`=봇 cwd·위키·`group_<폴더>`=허브 cwd, 워크트리는 그룹 폴더 아래, 삭제는 폴더 통째·옛 데이터는 기록만 삭제 |
| [[20-decisions/ADR-0019-llm-wiki-v2]] | active | LLM Wiki v2: Root·Group 두 겹 위키, Merge 프리셋·병합자·프로젝트 전용 지식 관리자·`remove-group`, 9 kind 템플릿·lint·앵커 stale·FTS5+로컬 임베딩 하이브리드 검색(ADR-0016 대체) |
| [[20-decisions/ADR-0020-external-terminal-manager-removal]] | active | 외부 터미널 관리 도구 전제를 폐기하고 앱이 프로세스·워크트리를 직접 관리한다 |
| [[20-decisions/ADR-0021-embedded-terminal-and-tab-layout]] | active | 세션은 앱 내장 터미널에서 실행하고, 탭·분할 배치는 세션과 독립으로 저장한다 |
| [[20-decisions/ADR-0022-agent-runtime-dependency-with-launcher]] | active | 업스트림 런타임은 의존성으로 두고 SDK 래퍼 자체 런처로 세션을 띄운다 |
| [[20-decisions/ADR-0023-runtime-config-isolation-and-login]] | active | 런타임 설정은 `dataDir` 아래 격리하고 로그인은 앱 설정 화면에서 한다 |
| [[20-decisions/ADR-0024-tray-residency-and-auto-resume]] | active | 트레이에 상주하고, 중지된 세션은 앱 시작 때 자동으로 이어간다 |
| [[20-decisions/ADR-0025-first-run-reset-marker]] | active | 새 버전 첫 실행 때 앱 기록을 한 번 초기화한다(표식 파일 방식) |
| [[20-decisions/ADR-0026-auto-resume-two-paths]] | active | 자동 이어하기는 역할 세션과 직접 세션을 두 경로로 나눠 이어간다 |
| [[20-decisions/ADR-0027-role-ask-scope-and-planning-route]] | active | `ask` 질문 도구는 봇·허브·기획자·설계자만 쓰고, 나머지 역할은 허브에 초안을 보낸다 |
| [[20-decisions/ADR-0028-worktree-less-planner-architect]] | active | 기획자·설계자 세션은 워크트리 없이 그룹 허브 폴더에서 시작해 산출물 폴더에 문서를 쓴다 |
| [[20-decisions/ADR-0029-verify-command-allowlist]] | active | 리뷰어·감사자는 프로젝트별 검증 명령 허용 목록에 있는 명령만 실행한다 |

## 작성 규칙

- `_templates/adr.md` 로 시작하고 파일명은 `ADR-0001-<slug>.md`. 번호는 4자리, 순서대로 발급한다.
- ADR 수명주기는 [[conventions#문서 생애주기]] 를 따른다.
- 대안을 최소 1개 이상 표로 남긴다. 근거 없이 "결정했다"만 쓰지 않는다.

상위: [[INDEX]]
