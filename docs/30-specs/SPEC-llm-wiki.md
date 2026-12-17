---
type: spec
status: active
updated: 2026-12-18
tags: [spec, wiki, knowledge, cli, stale, embedding]
---

# SPEC-llm-wiki

한 줄 요약: 프로젝트 지식을 Root Wiki(`<프로젝트 폴더>/root/wiki`)와 그룹마다의 Group Wiki(`<프로젝트 폴더>/group_<이름>/wiki`) 두 겹으로 두고, 지식 관리자만 CLI `wiki` 의 쓰기 명령으로 쓰며 모든 역할은 `wiki search`·`wiki read` 로 읽는다. 페이지는 9가지 kind 템플릿·lint·git blob 앵커로 최신성을 판정하고, 검색은 FTS5와 로컬 임베딩을 RRF로 합치며, 모델은 첫 사용 때 한 번 내려받는다.

관련 문서: [[10-architecture/llm-wiki-v2-design]], [[20-decisions/ADR-0019-llm-wiki-v2]], [[30-specs/SPEC-bots]], [[30-specs/SPEC-hub-orchestration]], [[20-decisions/ADR-0017-hub-router]], [[20-decisions/ADR-0018-project-folder-layout-v2]], [[00-meta/glossary]]

## 목적

역할 세션이 매번 같은 조사를 반복하지 않게 프로젝트 지식을 세션 수명과 무관하게 남긴다. 그룹 작업 지식은 병합 전에는 Group Wiki 에, 병합 뒤에는 프로젝트 전용 지식 관리자가 Root Wiki 에 반영한다. 지식의 최신성을 메인 브랜치 코드와 묶어 `stale` 로 알리고, 지식이 없으면 지식 요청(KR)으로 남긴다.

## 대상 사용자

- 사람: 앱 설정에서 지식 관리자·병합자 모델을 고르고, 모델 다운로드 알림을 보고, 위키 폴더를 직접 열어 읽는다(Obsidian 포함).
- 에이전트: 지식 관리자(Group·Root 작성), 병합자·허브·봇·역할 세션(읽기·검색·요청·반영 요청).

## 포함 범위

- Root·Group 두 위키의 위치, 폴더 구조, 페이지 형식(`kind`·`summary`·`anchors` 등).
- 작성 권한(`writers.json`, CLI 검사, 런타임 확장 가드)과 프로젝트 전용 지식 관리자 세션(생성·재사용·정리).
- 검색(FTS5 + 로컬 임베딩 하이브리드, 키워드 대체)과 모델 다운로드 알림·진행·실패 표시.
- stale·앵커 판정, lint 검사와 KR 자동 생성, Group → Root 반영(`wiki status --pending`·`wiki reflected`).
- CLI `wiki` 하위 명령 12개(`search`·`read`·`template`·`write`·`archive`·`history`·`request`·`requests`·`resolve`·`lint`·`status`·`reflected`)의 입력·출력·종료 코드·오류.
- 그룹 삭제·Merge 흐름에서 위키가 지워지는 시점(경고는 [[30-specs/SPEC-bots]], Merge 그룹·병합자는 [[30-specs/SPEC-hub-orchestration]]).

## 제외 범위

- 앱 화면 안의 위키 뷰어·편집기, 라이선스 화면(다음 기능).
- 원격 동기화·팀 공유, 리랭커, 지식 그래프.
- 앱 밖에서 직접 한 git 병합의 자동 감지·반영.
- v1 위키 데이터의 마이그레이션(옛 폴더는 `wiki.v1-<날짜>` 로 이름만 바꾼다).
- 소스 코드 수정. 지식 관리자·병합자는 소스를 조사·검증만 한다(병합자의 병합·충돌 해결 제외).

## 사용 흐름

### 1. 지식 관리자가 페이지를 쓴다

1. Group Wiki 는 그룹 허브가 만든 그룹 지식 관리자가, Root Wiki 는 프로젝트를 만들 때 앱이 만든 프로젝트 전용 지식 관리자가 쓴다.
2. 지식 관리자는 템플릿(`wiki template --kind <kind>`)을 받아 본문을 임시 파일에 쓰고 `wiki write` 로 저장한다. 저장 시 lint 등급 E 위반은 거절되고 W 위반은 경고로 출력된다.
3. 쓰기는 `--base-revision` 으로 충돌을 막고, 이전 판은 전부 `history/` 에 보관한다. 페이지 앞머리와 `index.md`·`log.md`·`SCHEMA.md`·`STATUS.md`(Root)가 갱신된다.
4. 지식 관리자가 모르는 점은 `wiki request`(KR)로 남긴다.

### 2. 다른 역할이 읽고 검색한다

1. `wiki search --project <id> --query "<질문>" [--group <그룹 id>] [--kind <kind>] [--limit 10] [--all]`
   - `--group` 이 있으면 그 Group Wiki 결과 다음에 Root 결과를 각각 최대 `--limit` 개 보여 준다.
   - 정상 하이브리드 검색이면 마지막 줄이 `ok search hits=<n> mode=hybrid` 이다.
   - 모델 파일이 없거나 로드 실패면 키워드 검색만 하고 마지막 줄이 `ok search hits=<n> mode=keyword reason=model-missing|model-error` 이다. 검색 자체는 실패(exit≠0)하지 않는다.
2. `wiki read --project <id> --page <slug> [--group <그룹 id>]` → `page:`·`wiki:`·`kind:`·`status:`·`revision:`·`freshness:`(stale 이면 `stale:` 줄)·`backlinks:`·`amends:` 다음 `---` 와 본문.

### 3. 지식 요청(KR)

1. 어느 역할이든 `wiki request --project <id> --question "<질문>" --reason "<이유>" [--group <그룹 id>] [--scope <경로> …] [--page <slug>]` 를 쓸 수 있다. Root KR 을 새로 만들면 CLI 가 지식 관리자 방에 알림 `say` 를 남긴다(실패하면 `note: 지식 관리자에게 알리지 못했습니다` 줄).
2. 지식 관리자가 `wiki requests --status open` 으로 목록을 보고, 조사한 뒤 `wiki resolve --id KR-n --page <slug>` 또는 `--unknown <점>` 으로 닫는다.

### 4. 반영과 병합 뒤 정리

1. Merge 허브가 본 체크아웃을 `--ff-only` 로 올리고 `wiki lint --project <id> --file-requests` 를 실행한다. 이때 stale 페이지마다 Root KR 이 자동으로 생기고 지식 관리자 방에 알림 한 건이 간다.
2. 프로젝트 전용 지식 관리자가 `wiki status --pending` 으로 반영 대기 그룹을 찾아 `wiki read` 로 대상 Group Wiki 를 읽고 Root 페이지를 쓰거나 고친다. 끝나면 `wiki reflected --project <id> --group <그룹 id> --pages <Root slug> …` 로 `group` 사건을 `reflected` 로 바꾸고 Merge 허브 세션에 `반영 완료: <그룹>` 을 `say` 한다.
3. 반영된 그룹은 사용자 승인 뒤 `remove-group` 으로 지워지고, 그룹 폴더째 Group Wiki 도 함께 지워진다.

## CLI 입력·출력

모든 명령은 `--project <id>` 가 필수다. `--group <gid>` 가 있으면 그 그룹의 Group Wiki 가 대상이고 없으면 Root Wiki 가 대상이다(단 `search` 는 둘 다 찾는다). 출력은 탭 구분 텍스트이고 오류 문구는 한국어 한 줄이다.

| 명령 | 인자 | 성공 stdout | 주요 실패 |
| --- | --- | --- | --- |
| `wiki search` | `--query Q [--group G] [--kind K] [--limit 10] [--all]` | 줄마다 `<group\|root>\t<slug>\t<kind>\t<status>\t<fresh\|stale\|unknown>\t<title>\t<summary>`, 마지막 줄 `ok search hits=<n> mode=<hybrid\|keyword>[ reason=…]` | 2: 빈 query |
| `wiki read` | `--page <slug> [--group G]` | `page:`·`wiki:`·`kind:`·`status:`·`revision:`·`freshness:`(+`stale:` 줄)·`backlinks:`·`amends:` 다음 `---` 와 본문 | 1: 없는 페이지 |
| `wiki template` | `--kind K` | 그 kind 의 빈 본문(필수·선택 절 제목과 안내 주석) | 2: 모르는 kind |
| `wiki write` | `--page <slug> --base-revision N --title T --kind K --summary S --body-file F [--group G] [--status draft\|verified] [--anchor <repoKey>@[<branch>:]<path> …] [--supersedes <slug> …] [--amends <slug> …] [--kr KR-n] --reason R` | `ok wiki <slug> rev=<n>` + `warn\t…` 줄(등급 W) | 2: 등급 E 위반, `--base-revision` 없음. 1: 작성자 아님, `conflict rev=<현재>`, 앵커 경로·브랜치 없음 |
| `wiki archive` | `--page <slug> --base-revision N --reason R [--group G]` | `ok archive <slug> rev=<n>` | 1: 작성자 아님·충돌 |
| `wiki history` | `--page <slug> [--group G]` | 줄마다 `<rev>\t<at>\t<by>\t<reason>` | 1: 없는 페이지 |
| `wiki request` | `--question Q --reason R [--group G] [--scope <경로> …] [--page <slug>]` | `ok request KR-<n>` (같은 질문이 열려 있으면 `ok request KR-<기존> duplicate`) | 2: 빈 질문 |
| `wiki requests` | `[--group G] [--status open\|resolved] [--id KR-n]` | 줄마다 `<id>\t<status>\t<requestedBy>\t<question>` | — |
| `wiki resolve` | `--id KR-n (--page <slug> \| --unknown U …) [--group G]` | `ok resolve KR-<n> page=<slug>` | 1: 작성자 아님·없는 KR·이미 해결 |
| `wiki lint` | `[--group G] [--page <slug>] [--file-requests]` | 줄마다 `<규칙 id>\t<slug>\t<detail>`, 문제가 없으면 `ok lint issues=0`. `--file-requests` 면 마지막 줄 `ok lint requests=<n>` | 2: `--group` 과 `--file-requests` 를 함께 씀 |
| `wiki status` | (Root 전용) `[--pending]` | 줄마다 `<그룹 이름>\t<상태>\t<시작>\t<마지막 변화>\t<요약>`. `--pending` 이면 반영 대기 그룹만 `merged` 시각 순으로 `<그룹 id>\t<그룹 이름>\t<merged 시각>\t<Merge 허브 세션 id>`, 마지막 줄 `ok status pending=<n>` | 2: `--group` 을 씀 |
| `wiki reflected` | `--group G --pages <slug> …` (Root 대상) | `ok reflected <G> pages=<n>` | 1: 작성자 아님, 없는 Root slug, `반영 대기 상태가 아닙니다: <G>` |

### 종료 코드

| 코드 | 뜻 |
| --- | --- |
| 0 | 성공 |
| 1 | 권한 없음, 없는 대상(페이지·KR·그룹), `--base-revision` 충돌, `reflected` 대상 상태 아님, 파일 쓰기 실패 |
| 2 | 사용법·입력 오류(빈 query·질문, 모르는 kind, 등급 E lint 위반, `--base-revision` 없음, 조합 금지, 모르는 하위 명령, 하위 명령 없음) |

사용법 오류는 저장소·위키를 열기 전에 argv 만 보고 거른다.

## 상태·오류 처리

| 상황 | 기대 동작 | 사용자에게 보이는 메시지 |
| --- | --- | --- |
| 작성자 목록에 없는 세션이 쓰기·해결·반영 | 아무것도 쓰지 않고 exit 1 | `위키는 지식 관리자만 쓸 수 있습니다` |
| `--base-revision` 충돌 | 쓰지 않고 exit 1 | `conflict rev=<현재>` |
| `wiki write` 가 `--base-revision` 없이 호출됨 | exit 2 | 사용법 오류 한 줄(문구는 구현 때 확정) |
| 페이지 앞머리·본문이 등급 E lint 위반 | 쓰지 않고 exit 2 | lint 규칙 id 와 detail ([[10-architecture/llm-wiki-v2-design]] §4.8) |
| `verified` 페이지에 앵커가 없음 | exit 2 | `verified-no-anchor` lint 메시지 |
| `--body-file` 이 없거나 읽을 수 없음 | exit 2 | 사용법 오류 한 줄(문구는 구현 때 확정) |
| 없는 페이지 읽기 | exit 1 | 없는 페이지 오류 한 줄(문구는 구현 때 확정) |
| 없는 KR 해결·이미 해결 | 아무것도 쓰지 않고 exit 1 | 없는 KR `없는 지식 요청입니다: <id>`, 이미 해결 오류 한 줄(문구는 구현 때 확정) |
| `--group` 이 프로젝트 소속이 아님 | exit 1 | 그룹 없음 오류 한 줄(문구는 구현 때 확정) |
| `wiki lint --group G --file-requests` | exit 2 | 사용법 오류 한 줄(문구는 구현 때 확정) |
| `wiki reflected` 대상이 반영 대기 상태가 아님 | exit 1 | `반영 대기 상태가 아닙니다: <G>` |
| `wiki status` 에 `--group` 을 씀 | exit 2 | 사용법 오류 한 줄(문구는 구현 때 확정) |
| 모르는 kind | exit 2 | 사용법 오류 한 줄(문구는 구현 때 확정) |
| 모르는 하위 명령·하위 명령 없음 | exit 2 | `알 수 없는 하위 명령: <이름>` + 제안 + 도움말 경로 / `wiki 하위 명령이 필요합니다 (search, read, template, write, archive, history, request, requests, resolve, lint, status, reflected)` |
| 검색 중 모델 파일 없음 | 키워드 검색만, exit 0 | 마지막 줄 `ok search hits=<n> mode=keyword reason=model-missing` |
| 검색 중 모델 로드 실패 | 키워드 검색만, exit 0, stderr 한 줄 | 마지막 줄 `… mode=keyword reason=model-error` |
| obsidian·백신이 파일을 잠금 | 짧게 재시도, 끝내 실패하면 exit 1 | 페이지·사건 모두 쓰지 않고 쓰기 실패 |

종료 코드 외 상태·오류의 상세 규칙과 lint 28개 표는 [[10-architecture/llm-wiki-v2-design]] §4.8·§7.2 를 따른다.

## 데이터

### 위치

```text
<프로젝트 폴더>/
├─ root/wiki/
│  ├─ SCHEMA.md · index.md · log.md · STATUS.md   # 생성물
│  ├─ pages/<slug>.md                              # 원본 페이지
│  └─ .wiki/events.jsonl · writers.json · history/ · search.sqlite · lock
└─ group_<이름>/wiki/                              # Group Wiki. STATUS.md 만 없다

<dataDir>/models/<모델 id 의 / 를 -- 로>/<리비전>/    # 임베딩 모델(프로젝트 공유)
```

이 폴더 배치는 [[20-decisions/ADR-0018-project-folder-layout-v2]] 와 같다. 위키 폴더는 처음 쓰거나 처음 사건을 받을 때 지연 생성한다.

### 페이지

페이지는 `kind`(`structure`·`feature`·`term`·`work`·`decision`·`issue`·`attempt`·`howto`·`group`)와 `summary`(20~200자), `status`(`draft`·`verified`·`archived`), `revision`, 작성자, 시각, 선택적 `anchors`·`supersedes`·`amends` 를 앞머리로 가진다. kind 별 필수·선택 절과 템플릿은 [[10-architecture/llm-wiki-v2-design]] 부록 A 에 있다.

- `status` 는 `draft`(근거 부족)·`verified`(앵커와 근거 있음)·`archived`(검색 기본 제외)다.
- `freshness` 는 저장하지 않고 읽을 때 메인 브랜치 ref 의 blob id 와 앵커를 대조해 `fresh`·`stale`·`unknown` 으로 계산한다.

### 지식 요청(KR)

KR 은 `events.jsonl` 의 사건을 접어(fold) 만든다. 같은 id 의 마지막 사건이 이기고, 번호는 `KR-001` 형식이다. 상태는 `open`·`resolved` 다.

### 권한

- `.wiki/writers.json` 은 작성 허가된 세션 id 목록이다. 앱이 세션을 띄우기 전에 등록한다(Group Wiki: 그룹 지식 관리자, Root Wiki: 프로젝트 전용 지식 관리자).
- CLI 는 기록자(`--writer` ?? `PI_SESSION_ID` ?? `cli`)가 해당 위키의 `writers.json` 에 없으면 `wiki write`·`archive`·`resolve`·`reflected` 를 거부한다(exit 1).
- 앱이 띄우는 비지식 역할은 런타임 확장 가드로 위키 경로 직접 쓰기와 비지식 역할의 위키 쓰기 bash 호출을 막는다. 가드는 세션 환경 변수 `GRAPH_PI_PROJECT_DIR`·`GRAPH_PI_GROUP_DIR` 을 쓰고 값이 없으면 위키 쓰기를 막는다. 기획자·설계자 쓰기는 그룹 산출물 폴더로 제한한다.
- 권한은 협조적 장치다. 같은 셸의 에이전트가 우회할 수 있다(설계 §15).

### 모델 다운로드 알림

처음 지식 관리자 세션을 띄울 때 모델의 `ready.json` 이 없으면 앱이 Hugging Face 에서 한 번 내려받고 상단 배너로 알린다. 표시 위치는 기존 앱 배너다(새 화면·대화상자를 만들지 않는다).

| 상태 | 배너 문구 | 조작 |
| --- | --- | --- |
| 첫 알림(다운로드 시작 때 한 번) | `검색 모델을 내려받습니다: <모델 저장소> · 약 <크기> · <라이선스> · 출처 Hugging Face(huggingface.co)` | 라이선스 전문 링크 |
| 진행 | `검색 모델 내려받는 중 <받은 MB>/<전체 MB>` (1초 이상 간격으로 갱신) | — |
| 성공 | 배너를 닫는다 | — |
| 실패 | `검색 모델을 받지 못했습니다. 키워드 검색만 씁니다. 다음에 다시 시도합니다.` | 닫기 |
| 오프라인인데 모델이 이미 로컬에 있음 | 표시하지 않음(하이브리드 검색) | — |
| 오프라인이고 모델이 없음 | 실패와 같은 안내(키워드 검색만) | 닫기 |

- "한 번" 은 `<dataDir>/models/<모델>/<리비전>/ready.json` 이 없을 때만 첫 알림을 보인다는 뜻이다. 받는 도중 앱을 끄고 다시 켜면 처음부터 다시 받고 알림을 다시 보인다.
- 문구·배너 모양은 목업으로 확정한다.
- 실패 시 네트워크 오류·HTTP 429·5xx 는 지수 백오프로 최대 5회 재시도한다. 끝내 실패하면 앱을 다시 켜거나 다음 지식 관리자 세션을 띄울 때 다시 시도한다.

## 완료 조건

- [ ] Root Wiki 는 `<프로젝트 폴더>/root/wiki`, Group Wiki 는 `<그룹 폴더>/wiki` 에 생기고, 그룹을 지우면 그룹 폴더째 사라진다.
- [ ] 작성자 세션의 `wiki write` 가 `ok wiki <slug> rev=<n>` 을 출력하고 페이지·`index.md`·`log.md` 를 갱신한다. 작성자가 아닌 세션은 exit 1 이고 아무 파일도 바뀌지 않는다.
- [ ] `wiki search` 가 `--group` 이 있으면 Group 결과 다음 Root 결과를 보여 주고, 모델이 없으면 `mode=keyword reason=model-missing` 으로 exit 0 이다.
- [ ] `wiki read` 가 앞머리·본문과 `freshness`(stale 이면 바뀐 앵커)를 돌려준다.
- [ ] `wiki template --kind <kind>` 가 9가지 kind 템플릿을 내고 모르는 kind 는 exit 2 다.
- [ ] `wiki write` 가 등급 E lint 위반을 exit 2 로 거절하고 W 위반은 `warn` 줄로 보인다.
- [ ] `wiki request` → `wiki requests` → `wiki resolve` 가 동작하고, Root KR 생성 시 지식 관리자 방에 알림이 남는다.
- [ ] `wiki lint --project P --file-requests` 가 stale 페이지마다 Root KR 을 만들고 알림 한 건을 남긴다.
- [ ] `wiki status --pending` 이 반영 대기 그룹을 `merged` 순으로 보여 주고, `wiki reflected` 가 `reflected` 사건과 Root 페이지 연결을 남긴다.
- [ ] `wiki --help` 에 하위 명령 12개가 보이고 사용법 오류는 exit 2 다.
- [ ] 모델 다운로드 첫 알림·진행·성공·실패·오프라인 상태가 목업과 같고, 실패해도 키워드 검색이 동작한다.
- [ ] 앱 설정 역할별 모델 표에 `지식 관리자`·`병합자` 행이 있고 저장한 값이 다시 열어도 남는다.
- [ ] `npm test`·`npm run build`·`npm run e2e` 가 exit 0 이다.

## 관련 문서

- [[10-architecture/llm-wiki-v2-design]]
- [[20-decisions/ADR-0019-llm-wiki-v2]]
- [[30-specs/SPEC-bots]]
- [[30-specs/SPEC-hub-orchestration]]
- [[00-meta/glossary]]
