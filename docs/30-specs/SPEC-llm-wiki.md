---
type: spec
status: active
updated: 2026-12-15
tags: [spec, wiki, knowledge, cli, stale]
---

# SPEC-llm-wiki

한 줄 요약: 프로젝트마다 마크다운 위키(`<프로젝트 폴더>/root/wiki/`)를 두고, 지식 관리자만 `wiki write`·`wiki resolve` 로 쓰며 모든 역할은 `wiki search`·`wiki read` 로 읽고, 소스가 바뀐 페이지는 읽을 때 `stale` 로 드러나며, 모르는 것은 지식 요청(KR)으로 남긴다.

관련 문서: [[30-specs/SPEC-bots]], [[30-specs/SPEC-hub-orchestration]], [[20-decisions/ADR-0016-llm-wiki]], [[20-decisions/ADR-0013-project-scope-harness-channel]], [[10-architecture/projects-and-bots]], [[00-meta/glossary]]

## 목적

역할 세션이 매번 같은 조사를 반복하지 않게, 프로젝트 지식(업무 규칙·구조·구현·결정·알려진 문제·실패한 시도)을 세션 수명과 무관하게 남긴다. 지식의 신선도를 소스 커밋과 묶어 `stale` 로 알리고, 지식이 없으면 요청(KR)으로 남겨 지식 관리자가 조사해 채운다.

## 대상 사용자

- 사람: 앱 설정에서 지식 관리자 모델을 고르고, 위키 폴더를 직접 열어 읽는다(Obsidian 포함).
- 에이전트: 허브(`create-session --role knowledge`), 지식 관리자(쓰기), 기획자·구현자·리뷰어·봇(읽기·검색·요청).

## 포함 범위

- 위키 폴더 구조·페이지 형식·경로 검증.
- 지식 관리자 역할과 모델 슬롯(6번째 행).
- 쓰기 권한: 작성자 목록(`.meta/writers.json`), CLI 검사, 비지식 역할의 pi 확장 가드.
- 읽기·검색(전수 검색, 가중 점수), stale 계산.
- 지식 요청(KR) 기록·조회·해결.
- 병합 뒤 동기화(`wiki sync`, 읽기 전용).
- CLI `wiki` 하위 명령 7개의 사용법·출력·종료 코드·오류 문구.

## 제외 범위

- 색인 파일·외부 검색기(QMD). 페이지가 수천 개가 되면 후속으로 검토한다.
- 앱 화면의 위키 뷰어·편집기. 이번에는 설정 표의 한 행과 CLI 만 있다.
- 지식 요청의 자동 배정·중계. 이번에는 허브 지시문과 `say` 경로로만 중계한다(Wiki-5 라우터가 대체할 지점).
- 위키 페이지의 자동 동기화(병합 시점을 앱이 모른다).
- 저장소 소스 코드 수정. 지식 관리자는 소스를 읽고 조사만 한다.

## 사용 흐름

### 1. 지식 관리자가 페이지를 쓴다

1. 허브가 `create-session --role knowledge` 로 세션을 만든다. 앱이 세션 id 를 `.meta/writers.json` 에 먼저 등록하고 세션을 띄운다.
2. 지식 관리자가 소스를 조사하고 본문을 임시 파일에 쓴다.
3. `wiki write --project <id> --page architecture/auth.md --title "인증 흐름" --module auth --level 2 --status verified --repo <저장소 경로> --source src/auth.ts --body-file <경로>` → `ok wiki architecture/auth.md`
4. 위키에 페이지 파일, `index.md`(페이지 목록), `log.md`(한 줄), 첫 쓰기면 `SCHEMA.md` 가 생긴다.
5. 지식 관리자가 허브에 페이지 경로·status·모르는 점을 `say` 로 보고한다.

### 2. 다른 역할이 읽고 검색한다

1. `wiki search --project <id> --query "<단어…>" [--limit 10]` → 한 줄씩 `<경로>\t<계산된 status>\t<제목>\t<본문 첫 일치 주변 80자>`. 맞는 페이지가 없으면 `ok search hits=0`.
2. `wiki read --project <id> --page <경로>` → `page:`·`status:`·(stale 이면)`reason:` 줄, `---`, 본문.

### 3. 지식 요청(KR)

1. 어느 역할이든 `wiki request --project <id> --question "<질문>" --reason "<이유>" [--scope "<파일·모듈>" …]` → `ok request KR-001`. 번호는 기록의 마지막 번호 + 1 이다.
2. 요청한 세션이 허브에 `say` 로 KR id 를 알리고, 허브가 지식 관리자에게 넘긴다(없으면 만든다).
3. 지식 관리자가 `wiki requests --project <id> --status open` 으로 목록을 본다 → 한 줄씩 `<id>\t<status>\t<페이지 또는 ->\t<요청자>\t<질문>`. `--id KR-001` 로 하나만 볼 수 있다.
4. 조사한 뒤 `wiki write` 로 페이지를 쓰고 `wiki resolve --project <id> --id KR-001 --page <경로> [--unknown "<모르는 점>" …]` → `ok resolve KR-001 page=<경로>`.

### 4. 병합 뒤 동기화

1. 허브가 병합한 뒤 `wiki sync --project <id>` 를 실행한다.
2. stale 페이지가 있으면 한 줄씩 `<경로>\t<바뀐 파일,…>` 를 출력하고, 없으면 `ok sync stale=0`.
3. 허브가 그 목록을 지식 관리자에게 `say` 로 보내고, 지식 관리자가 소스를 다시 확인해 새 `verified_commit` 으로 `wiki write` 한다.

## 상태·오류 처리

| 상황 | 기대 동작 | 사용자에게 보이는 메시지 |
| --- | --- | --- |
| 정상 쓰기 | 페이지·index.md·log.md 갱신 | `ok wiki <경로>` |
| 작성자 목록에 없는 세션이 쓰기·해결 | 아무것도 쓰지 않고 exit 1 | `위키는 지식 관리자만 쓸 수 있습니다` |
| 페이지 경로가 규칙 밖(`..`·절대 경로·역슬래시·모르는 폴더·`<slug>.md` 아님) | 쓰지 않고 exit 2 | `페이지 경로는 <폴더>/<이름>.md 형식이어야 합니다: <경로>` ( `..`·절대 경로는 `페이지 경로에 .. 또는 절대 경로를 쓸 수 없습니다: <경로>`) |
| `verified` 인데 `repo`·`commit`·`source` 가 빠짐 | 쓰지 않고 exit 2 | `verified 페이지에는 --repo, --commit, --source 가 필요합니다` |
| `--level` 이 1·2·3 이 아님 | 쓰지 않고 exit 2 | `--level 은 1\|2\|3 중 하나여야 합니다` |
| `--status` 가 verified·draft 가 아님 | 쓰지 않고 exit 2 | `--status 는 verified\|draft 중 하나여야 합니다` |
| `--body-file` 이 없거나 읽을 수 없음 | 쓰지 않고 exit 2 | `<경로> 를 읽을 수 없습니다` |
| 없는 페이지 읽기 | exit 1 | `없는 위키 페이지입니다: <경로>` |
| 없는 KR 해결 | 아무것도 쓰지 않고 exit 1 | `없는 지식 요청입니다: <id>` |
| 기준 커밋 확인 실패(git 오류) | status `stale` 로 계산 | `reason: 기준 커밋을 확인할 수 없습니다` |
| 기준 커밋 이후 소스 파일이 바뀜 | status `stale` 로 계산 | `reason: <바뀐 파일,…>` |
| `wiki` 를 `--group` 범위로 호출 | exit 2 | `wiki 는 --project 범위 전용입니다` |
| 모르는 하위 명령 | exit 2 | `알 수 없는 하위 명령: <이름>` + 제안 + 도움말 경로 |
| 하위 명령 없음(`wiki --project p1`) | exit 2 | `wiki 하위 명령이 필요합니다 (search, read, write, request, requests, resolve, sync)` |

종료 코드는 기존 CLI 규칙과 같다: 입력·사용법 오류 2, 권한·없는 대상·git 같은 상태 오류 1, 성공 0.

## 데이터

### 폴더

```text
<프로젝트 폴더>/root/wiki/
  SCHEMA.md          # 페이지 형식 설명(코드 상수에서 생성, 첫 쓰기 때)
  index.md           # 페이지 목록(쓰기마다 다시 만든다)
  log.md             # 쓰기 기록 한 줄씩
  business/ architecture/ implementation/ decisions/ known-issues/ failed-attempts/
  .meta/writers.json      # 위키를 쓸 수 있는 세션 id 목록(앱만 쓴다)
  .meta/requests.jsonl    # 지식 요청 기록(append-only)
```

### 페이지

```markdown
---
title: "인증 흐름"
module: "auth"
level: 2
status: "verified"
repo: "C:/work/app"
verified_commit: "3f2a…(40자)"
source_files: ["src/auth.ts"]
related_pages: ["architecture/session.md"]
updated: "2026-12-12T10:00:00.000Z"
updated_by: "<세션 id>"
---
본문…
```

- 앞머리 값은 줄마다 하나의 JSON 값이다. 키 순서는 위와 같고, 모르는 키는 읽을 때 버린다.
- `status` 저장값은 `verified`·`draft` 둘뿐이다. `stale` 은 저장하지 않고 읽을 때 계산한다.
- `level` 은 1·2·3(상세도). `source_files` 는 저장소 기준 상대 경로, 구분자 `/`.
- `updated`·`updated_by` 는 CLI 가 채운다(쓰는 세션 id).

### 지식 요청

```json
{"id":"KR-001","requestedBy":"<세션 id>","question":"…","reason":"…","scope":["src/auth.ts"],"status":"open","page":null,"unknowns":[],"createdAt":"…","resolvedAt":null}
```

같은 id 의 줄이 여럿이면 마지막 줄이 이긴다(해결하면 `status: "resolved"`, `page`, `unknowns`, `resolvedAt` 이 채워진 줄을 덧붙인다).

### 권한

- `.meta/writers.json` 은 `["<세션 id>", …]` 이다. 앱이 지식 관리자 세션을 띄우기 전에 추가한다(중복 없음, tmp+rename).
- CLI 는 기록자(`--writer` ?? `PI_SESSION_ID` ?? `cli`)가 이 목록에 없으면 `wiki write`·`wiki resolve` 를 거부한다.
- 앱이 띄우는 비지식 역할 세션은 pi 확장 가드로 위키 폴더 아래 `write`·`edit` 와 `wiki write`·`wiki resolve` bash 호출을 막는다. 가드는 세션 환경 변수 `GRAPH_PI_PROJECT_DIR`·`GRAPH_PI_GROUP_DIR` 으로 프로젝트 폴더·그룹 폴더를 알며, 값이 없으면 위키 쓰기를 막는다. 기획자·설계자의 쓰기는 그룹 산출물 폴더(`.graph-pi/artifacts/`)로 제한한다.

### 모델 등급 안내

지식 관리자는 소스를 읽고 종합하므로 상위 등급 모델을 권장한다(설계서의 Opus·Sonnet 등급 안내). 실제 모델은 앱 설정 `역할별 모델` 의 `지식 관리자` 슬롯이 정하고, 비우면 pi 기본값을 쓴다. 등급 필드는 두지 않는다.

### 시나리오 실행

`npm run scenario:wiki -- --model <모델 id> [--thinking <수준>] [--timeout-sec 600]` 로 실모델 흐름(지식 관리자 작성 → 구현자 조회 → stale)을 확인한다. 모델 기본값은 없다(없으면 exit 2).

## 완료 조건

- [ ] `wiki write` 를 작성자 세션으로 실행하면 페이지 파일·`index.md`·`log.md` 가 생기고 stdout 이 `ok wiki <경로>` 이며 exit 0 이다.
- [ ] 작성자가 아닌 세션의 `wiki write`·`wiki resolve` 는 exit 1 이고 아무 파일도 바뀌지 않는다.
- [ ] `wiki search` 가 제목이 맞는 페이지를 먼저 내고, 점수 0 인 페이지는 내지 않는다.
- [ ] `wiki read` 가 앞머리와 본문을 그대로 돌려주고, 소스가 바뀐 `verified` 페이지는 `status: stale` 과 바뀐 파일을 보여 준다.
- [ ] `wiki request` → `wiki requests` → `wiki resolve` 가 KR id 순서대로 동작하고, 마지막 줄이 이긴다.
- [ ] `wiki sync` 가 stale 페이지 목록을 내고, 없으면 `ok sync stale=0` 이다.
- [ ] `wiki` 를 `--group` 범위로 부르면 exit 2 이고 `wiki --help` 에 하위 명령 7개가 보인다.
- [ ] 앱 설정에 `지식 관리자` 모델 행이 보이고 저장한 값이 다시 열어도 남는다.
- [ ] 지식 관리자 세션을 만들면 앱이 실행 전에 그 세션 id 를 `.meta/writers.json` 에 넣는다.
- [ ] `npm test`·`npm run build`·`npm run e2e` 가 exit 0 이다.

## 관련 문서

- [[20-decisions/ADR-0016-llm-wiki]]
- [[30-specs/SPEC-bots]]
- [[30-specs/SPEC-hub-orchestration]]
- [[00-meta/glossary]]
