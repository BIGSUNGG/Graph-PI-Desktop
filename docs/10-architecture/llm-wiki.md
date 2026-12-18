---
type: architecture
status: superseded
updated: 2026-12-17
tags: [architecture, wiki, knowledge, harness, permission, stale]
---

# llm-wiki — 프로젝트 LLM 위키의 구조 (v1 기록)

> **superseded — [[10-architecture/llm-wiki-v2]]가 대체한다.** 이 문서는 v1 위키 구조의 기록이며 현재 구현 기준이 아니다.

한 줄 요약: 프로젝트마다 `<프로젝트 폴더>/root/wiki/` 마크다운 위키를 두고, 하네스 CLI `wiki` 7개 명령이 페이지·지식 요청(KR)·stale 계산을 맡으며, 앱은 지식 관리자 역할 세션의 id 를 실행 전에 작성자 목록에 넣고 다른 역할에는 pi 가드 확장을 붙인다.

관련 문서: [[30-specs/SPEC-llm-wiki]], [[20-decisions/ADR-0016-llm-wiki]], [[20-decisions/ADR-0013-project-scope-harness-channel]], [[10-architecture/projects-and-bots]], [[90-reference/agent-runtime-extension-api]]

## 역할 분담

| 층 | 하는 일 | 하지 않는 일 |
| --- | --- | --- |
| 하네스 `packages/harness/src/wiki/` | 페이지 파일·앞머리 검증, `index.md`·`log.md`·`SCHEMA.md` 유지, 작성자 검사, stale 계산, 전수 검색, KR 기록 | 앱 상태·세션 실행을 모른다. store 는 프로젝트 폴더 경로만 받는다 |
| 하네스 CLI `wiki` | 입력을 계약 값으로 좁히고 store 를 호출해 정해진 stdout·종료 코드를 낸다 | 페이지를 직접 조립하지 않는다(store 가 쓴다) |
| 앱 메인 | 지식 관리자 세션 id 를 **띄우기 전에** 작성자로 등록, 비지식 역할에 가드 `-e` 주입, 지시문에 명령 안내 | 위키 파일을 읽거나 쓰지 않는다 — 전부 CLI 로만 |
| 에이전트 세션 | 지식 관리자는 소스를 조사해 `wiki write`·`wiki resolve`, 나머지는 `wiki search`·`wiki read`·`wiki request` | 위키 폴더 직접 편집, 지식 관리자 아닌 세션의 쓰기 |

## 모듈

### 하네스(`packages/harness/src/wiki/`)

| 모듈 | 책임 | 공개 API |
| --- | --- | --- |
| `page.ts` | 페이지 앞머리 파서·직렬화, 경로·메타 검증, 폴더 목록·`SCHEMA.md` 문구 | `WIKI_DIRS`, `LEVELS`, `STATUSES`, `validatePagePath`, `validateMeta`, `serializePage`, `parsePage`, `SCHEMA_TEXT` |
| `store.ts` | 파일 저장·읽기, 작성자 목록, stale 계산, 검색, KR | `wikiDir`, `wikiWriters`, `isWikiWriter`, `addWikiWriter`, `listPages`, `writePage`, `readPage`, `effectiveStatus`, `stalePages`, `searchPages`, `addRequest`, `resolveRequest`, `listRequests`, `WIKI_WRITER_ONLY` |
| `guard.ts` | pi `tool_call` 확장. 비지식 세션의 위키 쓰기와 역할별 쓰기 범위를 도구 단계에서 막는다 | `guardDecision(toolName, input, paths)`, `WIKI_GUARD_REASON`, 기본 export 확장 |

`writePage` 의 순서는 고정이다: 경로 검증(exit 2) → 메타 검증(exit 2) → 작성자 검사(exit 1) → `SCHEMA.md`(없을 때만) → 페이지 tmp+rename → `index.md` 재생성 → `log.md` 한 줄. 검증·권한에서 실패하면 아무 파일도 바뀌지 않는다.

### CLI(`packages/harness/src/cli.ts`)

- `wiki` 는 `PROJECT_SCOPE_COMMANDS` 에만 있다(`cli.ts:504`). `--group` 으로 부르면 exit 2, `wiki 는 --project 범위 전용입니다`.
- 하위 명령 7개: `search`, `read`, `write`, `request`, `requests`, `resolve`, `sync`. `wikiCommand(dir, projectId, args, writer)` 가 분기한다(`cli.ts:1506`).
- 기록자 id 는 `--writer` ?? `PI_SESSION_ID` ?? `cli` 다. 이 값은 세션이 스스로 정할 수 있으므로 CLI 검사는 "정식 경로"의 검사이고, 도구 단계 차단은 `guard.ts` 가 맡는다(두 겹).
- `verified` 쓰기는 `--repo` 와 `--source` 가 필요하고, `--commit` 을 빼면 `git -C <repo> rev-parse HEAD` 로 채운다.

### 앱 메인(`src/main/`)

| 모듈 | 책임 | 위키 관련 지점 |
| --- | --- | --- |
| `shared/contract/bots.ts` | 역할·모델 슬롯 계약 | `SessionRole` 에 `knowledge` 추가, `ROLE_SLOTS` 6개(`bots.ts:8`, `:26`) |
| `harness/create-commands.ts` | `create-session` 실행 | 역할 검증 목록에 `knowledge`(`:35`), 세션 id 생성 뒤 **launch 전에** `addWikiWriter`(`:377`). launch 가 실패해도 작성자 id 는 남는다(다음 시도에서 재사용하지 않는 id) |
| `harness/create-wire.ts` | 명령 의존성 조립 | `launch` 에 `input.guardExtension`(앱은 `wikiGuardPath()`, 시나리오는 null)을, `addWikiWriter` 에 프로젝트 폴더를 넘긴다. `ipc.ts` 를 import 하지 않아 `electron` 없이도 불러온다 |
| `ipc.ts` | 경로 단일 출처 | `wikiGuardPath()` = `app.getAppPath()/packages/harness/src/wiki/guard.ts`(`:91`) |
| `pi/launch.ts` | pi 인자 조립 | `role !== 'knowledge'` 이고 `guardExtension` 이 있으면 `-e <guard>` 와 `GRAPH_PI_PROJECT_DIR`·`GRAPH_PI_GROUP_DIR` 환경 변수를 넣는다. 지식 관리자에는 `-e` 가 붙지 않는다 |
| `projects/wire.ts`, `index.ts` | 서비스 의존성 주입 | 프로젝트 서비스 경로에만 `guardExtension` 을 인자로 주입한다(`projects/wire.ts:61`, `index.ts:104`) — 이 파일은 `electron` 없이 도는 단위 테스트가 import 한다 |
| `preset.ts` | 지시문 | 공통 읽기 두 줄(`wikiReadLines`), 역할별 읽기·요청(`memberWikiLines`), 지식 관리자 쓰기·해결(`knowledgeWikiLines`, `:344`), 허브의 `create-session --role knowledge` 안내 |
| `state/groups.ts` | 역할 보존 | 저장 파일을 읽을 때 `knowledge` 를 역할로 인정한다(`:277`) |
| `renderer/src/dialogs/SettingsDialog.tsx` | 설정 표 | 역할별 모델 6번째 행 `지식 관리자`(`:31`) |

## 흐름

### 쓰기

1. 허브가 `command --action create-session --role knowledge` 로 지식 관리자를 만든다.
2. `executeCreateSession` 이 `newSessionId()` 로 id 를 먼저 얻고 `addWikiWriter(project.folder, sessionId)` 로 `.meta/writers.json` 에 넣는다.
3. `launchRoleSession` 이 지시문 파일과 `--session-id` 로 pi 를 띄운다. 이 역할에는 가드 `-e` 가 없다.
4. 지식 관리자가 소스를 조사해 본문을 임시 파일에 쓰고 `wiki write` 를 실행한다. CLI 가 프로젝트 범위·경로·메타·작성자를 차례로 검사하고 store 가 파일을 쓴다.
5. 보고는 기존 `say` 경로로 허브에 간다. KR 을 닫을 때는 `wiki resolve` 가 페이지 존재와 작성자를 다시 검사한다.

### 읽기와 stale

1. 어느 역할이든 `wiki search` → `searchPages` 가 페이지 파일을 전수로 읽어 제목 3·module 2·본문 1 점수로 자른다. 점수 0 은 내지 않는다.
2. `wiki read` → `readPage` 가 앞머리·본문과 함께 `effectiveStatus` 를 계산한다. `draft` 는 그대로, `verified` 는 `git -C <repo> diff --name-only <verified_commit> HEAD -- <source_files…>` 결과가 있으면 `stale` 과 바뀐 파일을, git 오류면 `stale` 과 `기준 커밋을 확인할 수 없습니다` 를 낸다.
3. `stale` 은 파일에 저장하지 않는다. 저장하면 "누가 stale 로 바꾸는가"라는 쓰기 주체가 생기고, 그 쓰기가 비지식 역할에서 일어나 권한 규칙이 깨진다.

### 지식 요청(KR)

- 누구나 `wiki request` 로 `.meta/requests.jsonl` 에 한 줄을 덧붙인다. 번호는 기존 마지막 번호 + 1(`KR-001`).
- 지식 관리자가 `wiki requests` 로 열린 요청을 보고, 조사한 뒤 `wiki resolve --id … --page …` 로 같은 id 의 새 줄을 덧붙인다. 마지막 줄이 이긴다.
- 중계는 앱이 하지 않는다. 요청자가 KR id 를 허브에 `say` 하고, 허브가 지식 관리자에게 넘기는 지시문 규칙만 있다.

## 권한

| 경로 | 강제 지점 | 실패 동작 |
| --- | --- | --- |
| 정식 쓰기 | `writePage`·`resolveRequest` 의 `isWikiWriter` | exit 1, `위키는 지식 관리자만 쓸 수 있습니다`, 파일 변화 없음 |
| 도구 단계 | `guard.ts` 의 `tool_call` → `{ block: true }` | 도구 실행 전 차단, `위키는 지식 관리자만 씁니다. 읽기는 wiki search, wiki read 를 쓰세요.` |
| 실행 단계 | `buildPiArgs` 가 지식 관리자 외 역할에만 `-e` 를 넣는다 | 가드 로드 실패는 세션 시작 실패로 드러난다(pi 가 exit 1) |

`guard.ts` 는 `write`·`edit` 의 `path` 가 위키 폴더(`<프로젝트 폴더>/root/wiki/`) 아래이거나, `bash` 명령이 `wiki write|resolve` 를 부르거나 위키 경로를 담으면 막는다. `wiki read`·`wiki search`·`wiki request` 와 위키 밖 경로는 통과한다. 세션 환경 변수 `GRAPH_PI_PROJECT_DIR`·`GRAPH_PI_GROUP_DIR` 로 프로젝트·그룹 폴더를 알며, 값이 없으면 위키 쓰기를 막는다. 기획자·설계자는 그룹 산출물 폴더(`.graph-pi/artifacts/`) 밖에 쓰지 못하고, 리뷰어·감사자·질의자는 쓰기 도구를 쓰지 못한다. Windows 대소문자·역슬래시·상대 경로를 정규화해 비교한다.

한계: bash 문자열 검사는 변수·인코딩·스크립트 파일로 우회할 수 있다. 완전한 도구 허용 목록이 아니며, 정식 차단은 CLI 작성자 검사다. 같은 페이지를 여러 지식 관리자가 동시에 쓰면 마지막이 이기고 `log.md` 에만 흔적이 남는다.

## 데이터

폴더 구조·페이지 형식·KR 형식은 [[30-specs/SPEC-llm-wiki#데이터]] 가 단일 기준이다. 구조상 알아 둘 점만 적는다.

- 위키는 프로젝트 폴더 안(`<프로젝트 폴더>/root/wiki/`)에 있어 프로젝트 삭제는 프로젝트 폴더를 통째로 지울 때 함께 지워진다(폴더 밖 저장소는 보존). 근거 [[20-decisions/ADR-0018-project-folder-layout-v2]].
- 페이지 폴더 6개는 `page.ts` 의 `WIKI_DIRS` 가 정한다. 페이지 경로는 `<폴더>/<slug>.md` 만 받는다.
- 작성자 목록은 `.meta/writers.json`(tmp+rename), KR 은 `.meta/requests.jsonl`(append-only)이다. 둘 다 페이지 폴더 밖이라 "페이지 목록"에 섞이지 않는다.

## 검증

| 테스트 | 확인하는 것 |
| --- | --- |
| `packages/harness/src/wiki/page.test.ts` | 앞머리 왕복, `draft` 허용, 잘못된 JSON·경로 거부, `verified` 필수값, `SCHEMA.md` 문구 |
| `packages/harness/src/wiki/store.test.ts` | 작성자만 쓰기·해결, 검색 순위·점수 0 제외, 읽기 왕복, 소스 변경 시 stale·무관 변경 유지, KR 번호·마지막 줄 우선 |
| `packages/harness/src/wiki/guard.test.ts` | `write`·`edit` 경로 차단, Windows 표기 정규화, `bash` 의 쓰기 차단·읽기 허용, 잘못된 입력 통과, 기본 export 등록 |
| `src/main/harness/create-commands.test.ts` | 지식 관리자 세션 id 를 launch 전에 등록하고 역할을 저장 |
| `src/main/pi/launch.test.ts` | 가드 `-e` 가 지식 관리자 외 역할에만 붙고 봇은 `--no-extensions` 와 함께 받음 |
| `src/main/preset.test.ts` | 지식 관리자는 write·resolve, 다른 역할·허브는 읽기·요청, 봇은 읽기만 받음 |
| `e2e/role-models.spec.ts` | 설정 화면 `지식 관리자 모델` 행과 조합 상자 12개 |
| `scripts/scenario-wiki.mjs` | 실모델로 작성 → 조회 → stale (수동 실행, `npm run scenario:wiki`) |

## 남은 위험

- 페이지마다 git 호출이 붙어 페이지가 많아지면 읽기·검색이 느려진다. 전수 검색과 함께 색인 도입 지점이다(ADR-0016 후속).
- 지식 관리자는 `edit`·`write` 도구를 여전히 가지며, 소스를 고치지 말라는 것은 지시뿐이다.
- KR 자동 배정·중계는 없다. 허브 지시문과 `say` 에 의존한다.
