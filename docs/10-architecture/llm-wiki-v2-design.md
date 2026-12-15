---
type: architecture
status: draft
updated: 2026-12-15
tags: [architecture, wiki, knowledge, harness, search, freshness, draft]
---

# llm-wiki-v2-design — 프로젝트 LLM 위키 v2 설계 초안

한 줄 요약: 위키를 "평면 페이지 + 링크 그래프 + 사건 로그" 로 다시 짜고, 페이지가 참조한 소스 파일의 git blob id 를 앵커로 저장해 stale 을 내용 기준으로 판정하며, 검색은 추가 의존성 없이 `node:sqlite` FTS5(trigram) 파생 인덱스로 바꾸는 설계 초안이다. 쓰기는 지식 관리자 한 역할만, 나머지 역할은 지식 요청(KR)으로만 기여한다.

관련 문서: [[90-reference/llm-wiki-v2-research]], [[10-architecture/llm-wiki]], [[20-decisions/ADR-0016-llm-wiki]], [[30-specs/SPEC-llm-wiki]], [[10-architecture/hub-router]], [[20-decisions/ADR-0017-hub-router]], [[10-architecture/mvp-app-and-harness]]

> 이 문서는 **설계 초안(draft)** 이다. 코드는 바꾸지 않았다. 구현 전에 §14 의 미정 사항 결정, 목업(`mock/`), 설계 승인, 새 ADR 이 필요하다.

표기 규칙 — 각 주장 앞에 근거 종류를 붙인다.

| 표기 | 뜻 |
| --- | --- |
| **[사실]** | 이 저장소 코드·문서에서 확인했거나 이번에 직접 실행해 확인한 것 |
| **[근거]** | 조사 보고서 [[90-reference/llm-wiki-v2-research]] 의 외부 출처 |
| **[제안]** | 이 문서의 설계 제안. 사용자 승인 전이다 |
| **[미정]** | 사용자 결정이 필요하다. §14 에 모았다 |
| **미확인** | 확인하지 못했다. 사실로 쓰지 않는다 |

## 1. 목표와 비목표

### 1.1 현재 상태 [사실]

- 위치는 `<dataDir>/projects/<id>/wiki/` 다. `packages/harness/src/wiki/store.ts` 의 `wikiDir(dataDir, projectId)` 가 `join(dataDir, 'projects', projectId, 'wiki')` 를 돌려준다. 작업 지시서에 적힌 `<projectFolder>/root/wiki` 경로는 코드에서 찾지 못했다(`src/main`·`packages/harness` 검색 결과 없음). 그래서 코드 기준인 `<dataDir>/projects/<id>/wiki/` 를 현재 상태로 본다.
- 구조는 6개 고정 폴더(business, architecture, implementation, decisions, known-issues, failed-attempts)와 `SCHEMA.md`·`index.md`·`log.md`, `.meta/writers.json`, `.meta/requests.jsonl` 로 되어 있다.
- 앞머리(front matter)는 한 줄에 JSON 값 하나다. 필드는 `title`, `module`, `level`, `status`, `repo`, `verified_commit`, `source_files`, `related_pages`, `updated`, `updated_by` 다.
- stale 은 읽을 때 페이지마다 `git -C <repo> diff --name-only <commit> HEAD -- <files>` 로 계산한다. 그래서 파일이 바뀌었다는 것만 알 뿐, 커밋에 상관없는 파일 이동·되돌림은 구분하지 못한다.
- 검색은 전수 스캔 점수(제목×3, 모듈×2, 본문×1)다. 코드에 `shortcut` 주석이 남아 있다.
- 가드: `src/main/pi/launch.ts` 의 `buildPiArgs` 는 `guardExtension` 이 있으면 **모든 역할**에 `-e` 를 붙인다(코드 주석 "가드는 모든 역할에 넣는다"). [[10-architecture/llm-wiki]] 에는 "비지식 역할에만" 붙인다고 적혀 있어 문서와 코드가 다르다. 판단은 코드를 따른다. `guard.ts` 는 지식 관리자를 포함한 모든 역할의 위키 경로 직접 `write`/`edit` 를 막고, 위키 쓰기는 CLI 로만 허용한다.
- 작성자 식별: CLI 의 작성자 id 는 `--writer` ?? `PI_SESSION_ID` ?? `cli` 다. 스스로 밝히는 값이라 위조할 수 있다.

### 1.2 목표 [제안]

| # | 목표 | 판정 기준(§12) |
| --- | --- | --- |
| G1 | 에이전트가 일 시작 전에 프로젝트 지식을 싸고 빠르게 찾는다 | 한국어 부분어 질의 recall@5, 500 페이지에서 검색 시간 |
| G2 | 지식이 코드와 어긋나면 자동으로 드러난다 | 합성 변경에 대한 stale 탐지 정밀도·재현율 |
| G3 | 누가·왜·무엇을 근거로 썼는지 남고, 이전 판이 사라지지 않는다 | 모든 쓰기에 사건 기록·이전 판 스냅숏 존재 |
| G4 | 사람이 Obsidian 으로 그대로 읽는다 | 생성물이 일반 마크다운 + 위키링크 |
| G5 | 새 유료·원격 서비스 없이, 상용 사용이 가능한 라이선스만 쓴다 | §10 표 |
| G6 | 현재보다 코드가 단순하거나 같다 | 폴더 규칙·`sync` 제거, 모듈 책임 분리 |

### 1.3 비목표 [제안]

- 사실 단위 지식 그래프(Graphiti·GraphRAG 식 엔티티·관계 추출). 사유는 §2.4 에 있다.
- LLM 이 자동으로 모순을 판정하는 것. lint 는 구조 검사만 하고, 내용 판단은 지식 관리자 세션이 한다.
- 앱 UI 의 위키 뷰어·편집기. 필요한지는 [미정] §14-Q10.
- 위키의 팀 공유와 원격 동기화.
- 의미(임베딩) 검색을 1단계에 넣는 것. 2단계 선택지로만 둔다(§6.3, §14-Q5).

## 2. 지식 모델

### 2.1 단위: 페이지 [제안]

지식의 단위는 **주제 하나를 다루는 마크다운 페이지 한 장**이다. 사실 하나, 문장 하나가 단위가 아니다.

- [근거] Karpathy LLM Wiki 는 LLM 이 원천 자료를 읽고 주제 페이지를 쓰고 고친다. 원천 자료는 바꾸지 않고, 페이지 사이를 교차 참조로 잇는다([gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)).
- [근거] MemGPT/Letta 는 "항상 프롬프트에 있는 핵심 블록" 과 "도구로만 꺼내는 보관 기억" 을 나눈다([arXiv 2310.08560](https://arxiv.org/abs/2310.08560)). 이 설계에서 `index.md`(목록)는 앞쪽에, 페이지 본문은 뒤쪽에 대응한다.
- 페이지에는 `kind`(종류) 하나가 붙는다. 기본 후보는 `overview`(사업·제품 개요), `module`(모듈·구조), `decision`(결정과 이유), `issue`(알려진 문제), `attempt`(실패한 시도와 교훈), `howto`(절차) 다. 목록은 [미정] §14-Q7.

### 2.2 구조: 위계·그래프·시간

```text
위계  : kind (6종 평면 분류) ─ 폴더를 쓰지 않고 앞머리 값으로만 둔다
그래프: 본문 [[slug]] 위키링크 → 정방향 링크, 인덱스가 역링크 계산
        supersedes: 이전 결론을 대체한 페이지 → 대체 관계
시간  : revision(정수) + 사건 로그(events.jsonl) + 이전 판 스냅숏
        anchors: 근거 소스의 blob id → "이 판은 어떤 코드 상태를 보고 썼나"
```

- **위계를 폴더 대신 `kind` 값으로 둔다** [제안]. 현재는 종류가 바뀌면 파일 이동과 링크 깨짐이 따라온다. 평면 `pages/<slug>.md` 로 두면 slug 가 곧 안정된 id 가 되어 링크가 유지된다. Obsidian 은 평면 폴더에서도 위키링크와 역링크를 그대로 보여준다.
- **그래프는 위키링크만 쓴다** [제안]. [근거] A-MEM 은 Zettelkasten 식 노트 연결과 갱신을 쓴다([arXiv 2502.12110](https://arxiv.org/abs/2502.12110)). Karpathy 의 lint 도 고아 페이지와 빠진 교차 참조를 잡는다. 링크는 본문에서 추출하므로 앞머리의 `related_pages` 와 본문이 서로 어긋날 일이 없다.
- **시간은 지우지 않고 쌓는다** [제안]. [근거] Mem0 는 ADD/UPDATE/DELETE/NOOP 연산을 쓰는데, 하드 삭제로 이력이 사라진다는 비판이 있다([arXiv 2504.19413](https://arxiv.org/abs/2504.19413), [2차 분석](https://github.com/lhl/agentic-memory/blob/HEAD/ANALYSIS-arxiv-2504.19413-mem0.md)). Zep/Graphiti 는 사실의 유효 구간(valid/invalid)과 기록 시점(created/expired)을 따로 둔다([arXiv 2501.13956](https://arxiv.org/abs/2501.13956)). 이 설계는 그보다 단순하게 페이지 판(revision)과 `archived` 상태, `supersedes` 만으로 "과거에는 이렇게 알았다" 를 남긴다.

### 2.3 3층 구조 [근거 → 제안]

| 층 | Karpathy 원형 | 이 프로젝트 대응 |
| --- | --- | --- |
| 원천(불변) | raw sources | 프로젝트 저장소 코드·`docs/`·세션 산출물(`<dataDir>/groups/<id>/artifacts/`). 위키는 **복사하지 않고 앵커로 가리킨다** |
| 위키(LLM 작성) | wiki pages | `pages/<slug>.md` |
| 스키마(규칙) | AGENTS.md 등 | 앱이 생성하는 `SCHEMA.md` + 역할 지시문(`src/main/preset.ts`) |

연산도 Karpathy 의 ingest/query/lint 를 그대로 쓴다. 명령 이름은 각각 `write`·`search`/`read`·`lint` 다(§7).

### 2.4 버린 대안

| 대안 | 근거 | 버린 이유 |
| --- | --- | --- |
| 사실·관계 그래프(Graphiti, GraphRAG, LightRAG) | [arXiv 2501.13956](https://arxiv.org/abs/2501.13956), [2404.16130](https://arxiv.org/abs/2404.16130), [2410.05779](https://arxiv.org/abs/2410.05779) | 쓸 때마다 LLM 추출이 필요해 비용과 오류가 크다. Graphiti 에서 시간 무효화 버그가 보고됐다(조사 보고서 §2). 페이지 수백 장 규모에서는 이득을 보여준 근거가 없다 |
| 계층 요약 트리(RAPTOR) | [arXiv 2401.18059](https://arxiv.org/abs/2401.18059) | 요약을 다시 만드는 비용이 들고, 원천이 바뀌면 트리 전체가 낡는다. `index.md` 목록으로 충분하다 |
| 사실 단위 기억(Mem0) | 위와 같음 | 코드 지식은 문맥과 이유가 핵심이라 문장 조각으로 나누면 의미가 사라진다. 하드 삭제 문제도 있다 |
| 폴더 6개 유지(현행) | [[10-architecture/llm-wiki]] | 종류를 바꾸면 경로와 링크가 깨진다. 폴더 검사 코드도 필요하다 |
| 위키 디렉터리를 git 저장소로 관리 | — | 쓸 때마다 git 프로세스 호출과 저장소 상태 오류 처리가 필요하다. 이력은 스냅숏으로도 충분하다(§4.4) |

## 3. 저장 구조

### 3.1 위치

- **[제안]** 현재 위치인 `<dataDir>/projects/<id>/wiki/` 를 유지한다. [사실] 프로젝트를 지우면 `src/main/projects/delete.ts` 가 `<dataDir>/projects/<id>` 를 통째로 지우므로 정리 경로를 새로 만들 필요가 없다. 저장소에 파일이 생기지 않아 git 도 더럽혀지지 않는다(ADR-0016 의 기존 이유).
- **[미정]** 위키를 저장소 안에 두고 커밋할지(팀 공유·코드와 함께 버전 관리) §14-Q1 에서 묻는다.

### 3.2 디렉터리

```text
<dataDir>/projects/<id>/wiki/
├─ SCHEMA.md            # 생성물. 규칙·kind 목록·명령 안내 (사람·에이전트용)
├─ index.md             # 생성물. kind 별 목록: [[slug]] — summary · status · fresh/stale
├─ log.md               # 생성물. 사건 로그를 사람이 읽는 형식으로 렌더링 (최근 N건)
├─ pages/
│  └─ <slug>.md         # 원본. 유일한 진실 원천(본문·앞머리)
└─ .wiki/               # 기계용. Obsidian 은 점 폴더를 기본으로 숨긴다
   ├─ events.jsonl      # 원본. append-only 사건 로그 (쓰기·보관·요청·해결)
   ├─ writers.json      # 원본. 지식 관리자 세션 id (현행 .meta/writers.json 이전)
   ├─ history/<slug>/<rev>.md   # 원본. 덮어쓰기 직전 판 스냅숏
   ├─ search.sqlite     # 파생. 지워도 다시 만든다
   └─ lock              # 쓰기 직렬화 잠금 파일
```

- **원본은 `pages/`·`events.jsonl`·`writers.json`·`history/` 뿐이다** [제안]. `index.md`·`log.md`·`search.sqlite` 는 모두 원본에서 다시 만들 수 있다. KR 상태는 따로 파일을 두지 않고 `events.jsonl` 을 접어서(fold) 얻는다. 그래서 현행 `requests.jsonl` 의 "마지막 줄이 이긴다" 규칙을 사건 종류로 일반화한다.
- [근거] Karpathy 원형의 `index.md`(먼저 읽는 목록)와 `log.md`(`## [date] ingest | Title` 형식의 append-only 기록)를 따른다.

### 3.3 페이지 형식 [제안]

앞머리는 현행처럼 **한 줄에 JSON 값 하나** 로 쓴다. JSON 스칼라와 배열은 YAML 로도 유효하다. 그래서 Obsidian 속성 패널이 읽을 수 있고, YAML 라이브러리 없이 `JSON.parse` 로 줄마다 파싱할 수 있다(새 의존성 0). Obsidian 이 중첩 객체 속성을 어떻게 보여주는지는 **미확인**이다. 그래서 앵커는 문자열 배열로 둔다.

```markdown
---
title: "하네스 CLI 종료 코드 규칙"
kind: "module"
summary: "입력 오류 2, 상태·권한 오류 1, 성공 0. validateUsage 가 저장 전에 거른다"
status: "verified"
revision: 3
anchors: ["graph-pi@packages/harness/src/cli.ts#9f2c…(40hex)", "graph-pi@packages/harness/src/cli-help.ts#41ab…"]
supersedes: []
updated: "2026-12-15T08:00:00.000Z"
updated_by: "sess-abc (knowledge)"
---

본문 … [[wiki-write-permission]] 참고.
```

| 필드 | 뜻 | 검증 |
| --- | --- | --- |
| `title` | 제목 | 비어 있지 않음 |
| `kind` | §2.1 종류 | enum |
| `summary` | 한 줄 요약. `index.md`·검색 결과에 쓴다 | 1줄, 200자 이하(값은 제안) |
| `status` | `draft` \| `verified` \| `archived` | `verified` 는 앵커 1개 이상 필수 |
| `revision` | 판 번호. 쓸 때마다 +1 | CLI 가 매긴다 |
| `anchors` | `<repoKey>@<저장소 기준 경로>#<git blob id>` | blob id 는 쓸 때 CLI 가 계산한다. 에이전트가 적지 않는다 |
| `supersedes` | 이 페이지가 대체한 slug 목록 | 존재하는 slug |
| `updated`, `updated_by` | 마지막 쓰기 시각·작성자 | CLI 가 채운다 |

- slug 는 `[a-z0-9-]+` 다(현행 규칙 재사용). `repoKey` 는 프로젝트 저장소 목록(`projects.json` 의 `repos[].path`)에서 정한 짧은 이름이고, 정하는 방식은 §8 `anchors.ts` 에 적었다.
- 현행의 `module`, `level`, `repo`, `verified_commit`, `source_files`, `related_pages` 는 없앤다. 각각 `kind`·`summary`, `anchors`, 본문 링크가 대신한다.

## 4. 쓰기 모델

### 4.1 누가 어떤 경로로 [제안]

```mermaid
flowchart LR
  M[구현자·리뷰어·설계자·허브 등] -- wiki request --> E[(events.jsonl)]
  K[지식 관리자] -- wiki write / archive / resolve --> S[WikiStore]
  S --> P[pages/*.md]
  S --> E
  S --> H[history/]
  S --> I[(search.sqlite)]
  S --> G[index.md · log.md]
  M -. 파일 직접 쓰기 .-x G2[pi 가드가 차단]
  K -. 파일 직접 쓰기 .-x G2
```

- 쓰기 명령(`write`·`archive`·`resolve`)은 **지식 관리자만** 쓴다. 요청 명령(`request`)은 모든 역할이 쓸 수 있다. 현행 정책을 유지한다.
- 모든 역할은 위키 경로에 `write`/`edit` 도구로 직접 쓸 수 없다. 현행 `guard.ts` 동작을 유지한다.

### 4.2 권한 집행 [제안]

| 겹 | 무엇 | 현행 대비 |
| --- | --- | --- |
| 1. pi 도구 인자 | `src/main/pi/launch.ts` `ROLE_ARGS` | 변화 없음 |
| 2. pi 가드 확장 | 위키 경로 직접 쓰기 차단, 비지식 역할의 `wiki write\|archive\|resolve` bash 차단 | 정규식에 `archive` 추가 |
| 3. CLI 작성자 검사 | `GRAPH_PI_ROLE=knowledge` **이고** 세션 id 가 `writers.json` 에 있어야 함 | `--writer` 플래그를 없애고, 앱이 실행 시 넣는 환경변수 `GRAPH_PI_SESSION_ID` 로 바꾼다 |

- [사실] `toShellCommand` 는 지금 `GRAPH_PI_DATA_DIR`·`GRAPH_PI_ROLE` 만 넣는다. 여기에 `GRAPH_PI_SESSION_ID` 를 추가하면 지시문에서 `--writer <id>` 를 반복할 필요가 없어진다.
- 한계: 환경변수와 플래그는 같은 셸 안에서 바꿀 수 있다. 이 집행은 실수를 막는 협조적 장치이지 적대적 우회를 막는 보안 경계가 아니다(§15). 이 한계는 현행과 같다.

### 4.3 동시성 [제안]

- **잠금 파일 하나로 쓰기를 직렬화한다.** `fs.open('.wiki/lock', 'wx')` 로 만들고, 안에 pid·시각을 적는다. 이미 있으면 100ms 간격으로 최대 5초 재시도한다. 30초보다 오래된 잠금은 버려진 것으로 보고 지운다(시간 값은 제안). 잠금 안에서 페이지 쓰기 → 스냅숏 → 사건 append → 인덱스·`index.md`·`log.md` 갱신을 한 번에 한다.
- **판 번호로 낙관적 동시성 검사를 한다.** `wiki write --base-revision N` 의 N 이 현재 판과 다르면 exit 1 `conflict` 로 거절하고 덮어쓰지 않는다. 새 페이지는 `--base-revision 0` 이다. 플래그를 빠뜨리면 사용법 오류(exit 2)로 처리할지는 §14-Q6 와 묶여 있다.
- [근거] SQLite WAL 은 쓰기 1개만 허용하고 `BEGIN IMMEDIATE`·`busy_timeout` 으로 순서를 정한다([wal](https://www.sqlite.org/wal.html), [transaction](https://www.sqlite.org/lang_transaction.html)). 하지만 원본이 파일이므로 직렬화 지점은 잠금 파일에 둔다. `search.sqlite` 는 잠금 안에서만 쓴다.
- CRDT(Yjs/Automerge)는 쓰지 않는다. 작성자가 한 역할뿐이라 병합할 일이 거의 없고, 충돌은 거절한 뒤 다시 읽게 하는 편이 단순하다.

### 4.4 출처(provenance) [제안]

사건 한 줄에 다음을 남긴다. [근거] PROV-O 의 Entity / Activity / Agent 구분을 가볍게 따랐다([prov-o](https://www.w3.org/TR/prov-o/)).

```json
{"type":"write","at":"…","page":"cli-exit-codes","revision":3,"prevRevision":2,
 "by":{"sessionId":"sess-abc","role":"knowledge"},
 "reason":"KR-007 답변","kr":"KR-007","anchors":["graph-pi@packages/harness/src/cli.ts#9f2c…"],
 "context":{"groupId":"g1","listItemId":null}}
```

- 덮어쓰기 직전 판은 `history/<slug>/<rev>.md` 에 그대로 복사한다. 판 사이의 diff 와 되돌리기는 이 파일로 한다. 스냅숏을 얼마나 오래 보관할지는 [미정] §14-Q8.
- `archive` 는 파일을 지우지 않고 `status: archived` 로 바꾼다. 검색에서는 기본으로 뺀다.

### 4.5 제안·승인 흐름

- **[제안] 기본값으로 사람 승인 단계를 두지 않는다.** 지식 관리자가 바로 쓰고, 사건 로그와 스냅숏으로 사후에 추적하고 되돌린다. [근거] 에이전트 기억의 승인 큐가 효과 있다는 1차 문헌은 찾지 못했다(조사 보고서 §5, 미확인).
- 하지만 `verified` 판정에 사람 확인을 요구할지는 사용자의 선택이다. [미정] §14-Q4.

## 5. 신선도와 검증

### 5.1 앵커와 stale 판정 [제안]

```text
쓸 때 : 각 앵커 경로에 대해 git ls-tree <ref> -- <paths…>  → blob id 저장
판정 : 저장소마다 git ls-tree <ref> -- <모든 페이지의 앵커 경로>  1회
        같은 blob → fresh / 다른 blob → changed / 경로 없음 → missing
페이지 freshness = 앵커 중 하나라도 changed|missing 이면 stale (사유 목록 포함)
```

- **blob id 비교는 내용 기준이다** [제안]. 현행 `git diff <commit> HEAD` 는 커밋 범위에서 바뀐 적이 있는지를 묻는다. 그래서 바뀌었다가 되돌린 파일도 stale 로 나온다. blob id 는 지금 내용이 기록 시점과 같은지만 본다.
- **저장소마다 git 을 1회만 호출한다** [제안]. 현행은 페이지마다 git 을 불러 느리다는 위험이 [[10-architecture/llm-wiki]] 에 적혀 있다. `ls-tree` 한 번으로 모든 앵커를 확인한다.
- 판정 결과는 페이지 파일에 쓰지 않는다. `read`·`search` 를 할 때 계산하거나 `search.sqlite` 에 캐시한다. 비지식 역할이 읽기만 해도 원본이 바뀌는 일을 피하려는 것으로, 현행 원칙을 유지한다.
- 기준 ref 를 무엇으로 할지(저장소 경로의 `HEAD` 인지 메인 브랜치인지)는 [미정] §14-Q2. [사실] 현행은 `HEAD` 를 쓴다. 프로젝트 계약(`repos: [{ path, orcaRepoId }]`)에는 메인 브랜치 이름이 없다.
- [근거] 파일 단위 변경은 "바뀌었다" 만 알려줄 뿐 "틀렸다" 는 알려주지 않는다(조사 보고서 §3). 그래서 stale 의 뜻은 "다시 확인 필요" 이지 "오류" 가 아니다. 상위 1000개 GitHub 프로젝트 중 1/4 이상이 낡은 코드 참조를 1개 이상 가진다는 보고가 있다([arXiv 2307.04291](https://arxiv.org/abs/2307.04291)). 그만큼 자동 탐지가 필요하다.
- 심볼 단위 앵커(tree-sitter 로 함수 본문 해시)는 2단계 후보로만 둔다. 파일 단위보다 오탐이 적지만 파서 의존성과 언어별 문법이 필요하다. [근거] aider repomap 이 tree-sitter 를 쓴다([aider](https://aider.chat/docs/repomap.html)).

### 5.2 탐지와 갱신 흐름 [제안]

```mermaid
sequenceDiagram
  participant Hub as 허브
  participant CLI as wiki CLI
  participant K as 지식 관리자
  Hub->>CLI: (병합 후) wiki lint --file-requests
  CLI-->>Hub: stale\tcli-exit-codes\tchanged packages/harness/src/cli.ts
  CLI->>CLI: 열린 KR 이 없으면 KR-012 "stale: cli-exit-codes" 생성(중복 방지)
  K->>CLI: wiki requests --status open
  K->>K: 소스 다시 읽기
  K->>CLI: wiki write --page cli-exit-codes --base-revision 3 --kr KR-012 …
  CLI-->>K: ok wiki cli-exit-codes rev=4 (앵커 blob 재계산)
  K->>CLI: wiki resolve --id KR-012 --page cli-exit-codes
```

- 현행 `wiki sync`(읽기 전용 stale 목록)는 `wiki lint` 로 흡수한다.
- `--file-requests` 를 붙이면 lint 가 stale 과 깨진 링크 문제마다 KR 을 자동으로 만든다. 열린 KR 이 같은 페이지·같은 종류에 이미 있으면 새로 만들지 않는다. 허브가 이 옵션을 기본으로 쓸지는 [미정] §14-Q9.

### 5.3 모순 처리 [제안]

- [근거] Karpathy 는 모순을 지우지 말고 명시적으로 기록하라고 하고, Graphiti 는 새 사실로 이전 사실을 무효화한다.
- 규칙(지식 관리자 지시문과 `SCHEMA.md` 에 적는다):
  1. 새 근거가 기존 페이지와 어긋나면 기존 페이지를 고친다. 결론이 통째로 바뀌면 새 페이지를 만들고 `supersedes: [옛 slug]` 를 적은 뒤 옛 페이지를 `archive` 한다.
  2. 당장 판단할 수 없으면 본문에 Obsidian callout `> [!conflict]` 로 두 주장과 근거를 남긴다.
- lint 는 해소되지 않은 `[!conflict]` 블록과 `supersedes` 대상인데도 `archived` 가 아닌 페이지를 구조적으로 보고한다. 내용이 모순인지 LLM 으로 판정하지는 않는다(비목표).

## 6. 검색

### 6.1 1단계: FTS5 trigram, 새 의존성 0 [제안]

- 엔진은 `node:sqlite` `DatabaseSync` 와 FTS5 가상 테이블 하나다. 토크나이저는 `trigram` 이고, 열은 `slug UNINDEXED, title, summary, body` 다. 순위는 `bm25(pages_fts, 0, 5.0, 3.0, 1.0)` 로 매긴다(가중치는 제안 값, 현행 제목×3 규칙의 연장).
- **trigram 을 고른 이유 [사실, 2026-12-15 실측]:** 호스트 `node` v26.13.0(내장 SQLite 3.54.0)에서 본문 "지식관리자는 위키페이지를 갱신한다" 로 측정했다. `unicode61` 은 `위키` 질의에 0건이었다(공백 단위 토큰이라 한국어 부분어를 못 찾는다). `trigram` 은 `"위키페"` 질의에 1건을 찾았다. 같은 환경에서 `new DatabaseSync(':memory:', { allowExtension: true })` 와 `loadExtension` 함수가 있는 것도 확인했다.
- trigram 의 한계: 3글자 미만 질의는 FTS 에 걸리지 않는다. 그런 질의는 `title`·`summary`·`body` 의 `LIKE '%q%'` 로 대체한다. 페이지가 수백 장 규모라 충분하다고 보며, §12 에서 측정한다.
- 기본 결과에서 `archived` 는 뺀다. 각 결과에는 freshness 를 붙인다.
- [사실] 앱은 이미 `src/main/db/index.ts` 에서 `node:sqlite` + FTS5 를 히스토리 인덱스에 쓴다(Electron 메인). [사실] 하네스 CLI 는 에이전트가 `node "<cliPath>"` 로 호출하므로 Electron 이 아니라 **호스트 Node** 에서 돈다(`src/main/preset.ts` 의 `` const cli = `node "${ctx.cliPath}"` ``). 앱 메인에서 위키 인덱스를 직접 열 계획은 없다. Electron 45 에서 trigram 이 동작하는지는 **미확인**이다.

### 6.2 인덱스 갱신 시점 [제안]

- 쓰기 명령이 잠금 안에서 해당 페이지 행을 바로 고친다(동기, 쓰기 1건당 1행).
- 열 때 일관성을 검사한다. `meta` 테이블에 `schema_version` 과 `pages_signature`(페이지 파일 수 + 최대 mtime)를 저장해 두고, 다르면 전체를 다시 만든다. 사람이 Obsidian 에서 페이지를 고친 경우도 이 검사로 반영된다.
- 파일이 없거나 열 수 없으면 지우고 다시 만든다. 파생물이기 때문이다.

### 6.3 2단계 선택지: 로컬 임베딩 하이브리드 [제안, 미정 §14-Q5]

1단계 측정(§12)에서 recall 이 모자랄 때만 검토한다.

| 항목 | 후보 | 근거·라이선스 |
| --- | --- | --- |
| 런타임 | `@huggingface/transformers`(transformers.js) + onnxruntime | Apache-2.0([LICENSE](https://github.com/huggingface/transformers.js/blob/main/LICENSE)), onnxruntime MIT([LICENSE](https://github.com/microsoft/onnxruntime/blob/main/LICENSE)) |
| 모델 | Qwen3-Embedding-0.6B(다국어) 또는 bge-m3(다국어, 큼) | Apache-2.0([LICENSE](https://huggingface.co/Qwen/Qwen3-Embedding-8B/blob/main/LICENSE), 8B 카드 기준이라 0.6B 는 **미확인**), MIT([bge-m3](https://huggingface.co/BAAI/bge-m3)) |
| 벡터 저장 | `search.sqlite` 에 Float32 BLOB 를 넣고 JS 에서 전수 코사인 계산 | 새 의존성 없음. 페이지 수천 장 이하에서는 충분하다고 보지만 측정 전이다 |
| 결합 | RRF(k=60)로 FTS 순위와 벡터 순위를 합친다 | [근거] QMD 가 같은 방식을 쓴다(조사 보고서 §2) |

- 쓰지 않는 것: sqlite-vec(MIT. 아직 alpha 이고 Windows 에서 로드 실패 사례가 있다, [issue](https://github.com/openclaw/openclaw/issues/68892)), LanceDB(네이티브 의존성이 큼), QMD(기본 모델 embeddinggemma 가 Gemma ToU 이고 HF 에서 자동으로 내려받는다), jina-v3(CC-BY-NC, 상용 불가).
- 모델 파일을 처음 한 번 HF 에서 내려받는 것도 "원격 서비스" 에 해당하는지는 사용자가 판단해야 한다(§14-Q5).

## 7. 에이전트 통합

### 7.1 역할별 흐름 [제안]

| 역할 | 읽기 | 쓰기 | 요청 | 시점 |
| --- | --- | --- | --- | --- |
| 허브 | search·read | — | request, `lint --file-requests` | 경로 판단 전 search(ADR-0017 D1 유지), 병합 후 lint |
| 기획자·설계자 | search·read | — | request | 일 시작 전 search, 모르는 점은 request |
| 구현자·리뷰어 | search·read | — | request | 일 시작 전 search. 끝낸 뒤 남길 지식이 있으면 request(`--page` 로 제안 slug) |
| 감사자 | — | — | — | 현행 유지(`--no-extensions`, 위키 명령 안내 없음). 감사 원인이 `wiki` 면 앱이 KR 을 자동 생성(ADR-0017 D10 유지) |
| 지식 관리자 | 전부 | write·archive·resolve | — | 열린 KR 처리 → lint 결과 처리 → 원천 읽기 → 쓰기 → 해결 |
| 봇·질의자 | search·read | — | request | 현행 유지 |

### 7.2 CLI 인터페이스 [제안]

공통 규칙은 현행과 같다. 모든 명령은 `--project <id>` 범위 전용이고 `--group` 은 거절한다. 출력은 탭 구분 텍스트이고, 종료 코드는 성공 0, 상태·권한·충돌 1, 사용법 2 다. 사용법 오류는 저장소를 열기 전에 argv 만 보고 거른다(현행 `validateUsage` 구조).

| 명령 | 인자 | 성공 stdout | 주요 실패 |
| --- | --- | --- | --- |
| `wiki search` | `--query Q [--kind K] [--limit 10] [--all]`(`--all`=archived 포함) | 줄마다 `<slug>\t<kind>\t<status>\t<fresh\|stale>\t<title>\t<snippet>`, 0건이면 `ok search hits=0` | 2: 빈 query |
| `wiki read` | `--page <slug>` | `page:`·`kind:`·`status:`·`revision:`·`freshness:`(+`stale:` 사유 줄)·`backlinks:` 다음 `---` 와 본문 | 1: 없는 페이지 |
| `wiki write` | `--page <slug> --base-revision N --title T --kind K --summary S --body-file F [--status draft\|verified] [--anchor <repoKey>@<path> …] [--supersedes <slug> …] [--kr KR-n] --reason R` | `ok wiki <slug> rev=<n>` | 2: 형식 오류, `verified` 인데 앵커 없음. 1: 작성자 아님, `conflict rev=<현재>`, 앵커 경로가 ref 에 없음, 깨진 `supersedes` |
| `wiki archive` | `--page <slug> --base-revision N --reason R` | `ok archive <slug> rev=<n>` | 1: 작성자 아님·충돌 |
| `wiki history` | `--page <slug>` | 줄마다 `<rev>\t<at>\t<by>\t<reason>` | 1: 없는 페이지 |
| `wiki request` | `--question Q --reason R [--scope <path> …] [--page <slug>]` | `ok request KR-<n>`, 같은 질문이 열려 있으면 `ok request KR-<기존> duplicate` | 2: 빈 질문 |
| `wiki requests` | `[--status open\|resolved] [--id KR-n]` | 줄마다 `<id>\t<status>\t<requestedBy>\t<question>` | — |
| `wiki resolve` | `--id KR-n (--page <slug> \| --unknown U …)` | `ok resolve KR-<n> page=<slug>` | 1: 작성자 아님·없는 KR·이미 해결 |
| `wiki lint` | `[--file-requests]` | 줄마다 `<stale\|missing-anchor\|broken-link\|orphan\|conflict\|superseded-active>\t<slug>\t<detail>`, 문제가 없으면 `ok lint issues=0`. `--file-requests` 면 마지막 줄 `ok lint requests=<n>` | — |

- 바뀌는 점: `--writer` 는 없앤다(환경변수 사용). `--module`·`--level`·`--repo`·`--commit`·`--source`·`--related` 는 `--kind`·`--summary`·`--anchor` 와 본문 링크로 바꾼다. `sync` 는 `lint` 로 흡수한다. `archive`·`history` 를 새로 넣는다.
- `--json` 출력은 넣지 않는다. 현행 CLI 의 다른 명령도 텍스트만 쓰고, 에이전트는 탭 텍스트를 그대로 읽는다. 필요하면 나중에 추가한다.
- 오류 문구는 현행처럼 한국어 한 줄로 쓴다(예: `위키는 지식 관리자만 쓸 수 있습니다`, `다른 판이 먼저 저장됐습니다: rev=4. wiki read 로 다시 읽으세요`).

### 7.3 허브·라우터 통합 [제안]

- 유지: ADR-0017 D1(경로 판단 전 `wiki search`), D10(감사 원인 `wiki` → 같은 경로 + 지식 관리자 + 자동 KR, `route.krId`). [사실] `FailureCause` 는 `src/shared/contract/harness.ts:79` 에 있다.
- 추가: 허브 지시문의 병합 후 단계에서 `wiki sync` 를 `wiki lint --file-requests` 로 바꾼다. lint 가 KR 을 1개 이상 만들면 허브는 지식 관리자 세션이 처리하게 한다. 처리를 강제할지 안내만 할지는 §14-Q9 에 포함한다.

### 7.4 지시문 변경 [제안]

`src/main/preset.ts` 를 다음처럼 바꾼다.

- `wikiReadLines`: search/read 예시를 slug 기준으로 바꾸고 "먼저 `index.md` 대신 `wiki search`" 한 줄을 넣는다.
- `memberWikiLines`: `--writer` 를 지우고, `--page` 로 slug 를 제안하는 방법과 "작업 후 남길 지식이 있으면 request" 를 넣는다.
- `knowledgeWikiLines`: 처리 순서 5단계(§7.1), `--base-revision` 읽고 쓰기 규칙, 충돌 시 다시 읽기, 모순 규칙(§5.3), `verified` 는 앵커가 있어야 함을 넣는다.
- 허브 줄: `wiki sync` → `wiki lint --file-requests`.

## 8. 모듈 설계

의존 방향: `cli.ts → wiki/store.ts → {page, catalog, events, anchors, search, lint, lock}`. 순수 모듈(`page`, `catalog`, `events` 의 fold, `lint`)은 파일과 프로세스를 모른다. 하네스 패키지는 Electron 을 import 하지 않는다(현행 경계, [[10-architecture/mvp-app-and-harness]]). 클래스는 수명주기가 있는 DB 핸들에만 쓰고, 나머지는 함수와 `createX` 팩토리로 만든다. 저장소의 기존 관례(`createGroupStore`, `createProjectStore`)를 따른 것이다.

| 파일 | 책임 | 공개 API(시그니처 제안) | 이유 |
| --- | --- | --- | --- |
| `packages/harness/src/wiki/page.ts` (재작성) | 앞머리·본문 파싱/렌더, slug·kind·status 검증, 본문 위키링크와 `[!conflict]` 추출 | `type WikiPage = { slug; title; kind: WikiKind; summary; status: WikiStatus; revision: number; anchors: Anchor[]; supersedes: string[]; updated; updatedBy; body }`<br>`parsePage(slug: string, text: string): Result<WikiPage>`<br>`renderPage(p: WikiPage): string`<br>`validateSlug(s: string): string \| null`<br>`extractLinks(body: string): string[]`<br>`hasConflictCallout(body: string): boolean` | 형식 규칙을 한 곳에 둔다. 순수 함수라 단위 테스트가 쉽다 |
| `packages/harness/src/wiki/anchors.ts` (신규) | 앵커 문자열 ↔ 객체 변환, `repoKey` 해석, git `ls-tree` 로 blob id 일괄 조회, freshness 판정 | `type Anchor = { repoKey; path; blob }`<br>`parseAnchor(s): Result<Anchor>` / `formatAnchor(a): string`<br>`type GitRunner = (repo: string, args: string[]) => Promise<Result<string>>`<br>`readBlobs(git: GitRunner, repo: string, ref: string, paths: string[]): Promise<Result<Map<string, string>>>`<br>`freshness(anchors: Anchor[], current: Map<string, string \| null>): { state: 'fresh' \| 'stale'; reasons: string[] }` | git 호출을 주입해 테스트에서 가짜 runner 를 쓴다. 페이지마다가 아니라 저장소마다 1회 호출한다 |
| `packages/harness/src/wiki/events.ts` (신규) | `events.jsonl` append/read, 사건에서 KR 상태와 판 이력 접기 | `type WikiEvent = WriteEvent \| ArchiveEvent \| RequestEvent \| ResolveEvent`<br>`appendEvent(dir, e): Promise<void>` / `readEvents(dir): Promise<WikiEvent[]>`<br>`foldRequests(es): KnowledgeRequest[]`(순수)<br>`pageHistory(es, slug): WriteEvent[]`(순수) | 현행 `requests.jsonl` 과 `log.md` 를 하나의 원본으로 합친다 |
| `packages/harness/src/wiki/search.ts` (신규) | `search.sqlite` 열기/검사/재구축, 행 upsert, 질의(FTS + 짧은 질의 LIKE 대체) | `class WikiSearchIndex { static open(file: string, pages: () => Promise<WikiPage[]>, signature: string): Result<WikiSearchIndex>; upsert(p: WikiPage): void; search(q: string, o: { kind?; limit; includeArchived }): SearchHit[]; close(): void }` | DB 핸들의 수명주기가 있어 클래스로 둔다. 실패하면 던지지 않고 Result 를 돌려준다(현행 원칙) |
| `packages/harness/src/wiki/lint.ts` (신규) | 구조 검사: stale, 앵커 경로 없음, 깨진 링크, 고아, conflict callout, supersedes 된 활성 페이지 | `lint(pages: WikiPage[], fresh: Map<string, Freshness>): LintIssue[]`(순수) | 판정 로직을 IO 와 떼어 놓는다 |
| `packages/harness/src/wiki/catalog.ts` (신규) | `index.md`·`log.md`·`SCHEMA.md` 렌더링 | `renderIndex(pages, fresh): string` / `renderLog(events, limit): string` / `renderSchema(kinds): string`(순수) | 현행 store 안의 렌더링을 분리한다 |
| `packages/harness/src/wiki/lock.ts` (신규) | 잠금 파일 획득·해제·만료 처리 | `withLock<T>(dir: string, fn: () => Promise<T>, o?: { waitMs; staleMs }): Promise<Result<T>>` | 쓰기 직렬화 지점을 하나로 둔다 |
| `packages/harness/src/wiki/store.ts` (재작성) | 위 모듈을 엮는 진입점: 경로, 작성자 검사, 쓰기 트랜잭션(잠금 → 판 확인 → 스냅숏 → 페이지 → 사건 → 인덱스 → 카탈로그) | `createWikiStore(o: { dataDir; projectId; repos: { key; path }[]; ref: string; git: GitRunner }): WikiStore`<br>`WikiStore = { search; read; write; archive; history; request; requests; resolve; lint }` 각 `Promise<Result<…>>`<br>`addWikiWriter(dataDir, projectId, sessionId)`(유지, 경로만 `.wiki/writers.json`) | 현행 공개 함수 이름(`addWikiWriter`)은 앱이 쓰므로 유지한다 |
| `packages/harness/src/wiki/guard.ts` (수정) | 정규식에 `archive` 추가, 경로 상수 유지 | `guardDecision(...)` 시그니처 유지 | 집행 2겹째 |
| `packages/harness/src/cli.ts`, `cli-help.ts` (수정) | `wiki` 하위 명령 9개, 필수·반복 플래그 표, `GRAPH_PI_SESSION_ID`·`GRAPH_PI_ROLE` 을 읽어 작성자 판정 | `wikiCommand(dir, projectId, args, actor: { sessionId; role })` | 현행 구조 유지 |
| `src/main/pi/launch.ts` (수정) | `toShellCommand` 에 `$env:GRAPH_PI_SESSION_ID` 추가 | 시그니처에 `sessionId?` 추가 | `--writer` 제거 |
| `src/main/preset.ts` (수정) | §7.4 지시문 | 내부 함수만 | — |
| `src/main/harness/create-commands.ts` | 변화 없음(`addWikiWriter` 호출 유지) | — | — |
| `src/main/projects/*` | 저장소 목록에서 `repoKey` 를 넘기는 배선. `repoKey` 를 `repos[].path` 의 폴더 이름으로 만들지 `orcaRepoId` 로 만들지는 구현 설계에서 확정한다(목업 단계에서 확인) | — | 앵커 해석에 필요 |

`repoKey` 를 쓰는 이유: 앵커에 절대 경로를 넣으면 다른 PC 나 경로 이동에서 깨진다. CLI 는 프로젝트 저장소 목록을 이미 `project-view.ts` 로 읽을 수 있다. 실제로 읽는지는 구현 전 확인해야 하므로 **미확인**이다.

## 9. 외부 라이브러리 사용 설명서

### 9.1 `node:sqlite` (1단계 채택, 내장)

- 준비: 설치할 것이 없다. 호스트 Node 에 내장돼 있다. [사실] v26.13.0, SQLite 3.54.0 에서 FTS5 trigram 을 확인했다. 최소 지원 Node 버전은 **미확인**이다. trigram 토크나이저는 SQLite 3.34.0 이상이 필요하다는 것이 SQLite 문서 기준이고, 이번에는 실측 버전만 확인했다.
- 호출 순서: `new DatabaseSync(file)` → `db.exec(DDL)` → `db.prepare(sql)` → `.run(...)` / `.all(...)` / `.get(...)` → `db.close()`.
- 인자·반환: `prepare` 는 `StatementSync` 를 돌려준다. `run` 은 `{ changes, lastInsertRowid }`, `all` 은 행 객체 배열을 돌려준다. 행은 null-prototype 객체다(실측 출력 `[Object: null prototype]`).
- 오류: SQL 오류나 손상된 파일이면 **예외를 던진다**. 그래서 `search.ts` 는 모든 호출을 try/catch 로 감싸 `Result` 로 바꾸고, 열기 실패면 파일을 지운 뒤 한 번 다시 만든다.
- 최소 예시:

```ts
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(file);
db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(slug UNINDEXED, title, summary, body, tokenize='trigram')`);
db.prepare('INSERT INTO pages_fts(slug,title,summary,body) VALUES (?,?,?,?)').run(slug, title, summary, body);
const hits = db.prepare(`SELECT slug, snippet(pages_fts, 3, '', '', '…', 12) AS snip
  FROM pages_fts WHERE pages_fts MATCH ? ORDER BY bm25(pages_fts, 0, 5.0, 3.0, 1.0) LIMIT ?`).all(`"${q.replaceAll('"', '""')}"`, limit);
db.close();
```

- 주의: 사용자 질의는 FTS 문법을 피하려고 큰따옴표 구(phrase)로 감싼다. 위 예시의 `replaceAll` 이 그 처리다. 이 방식은 검증이 필요하고 단위 테스트에 넣는다.

### 9.2 git CLI (현행과 같은 외부 프로세스)

- 준비: 사용자 PC 의 `git` 이다. 현행 위키와 프로젝트 기능이 이미 쓰고 있다.
- 호출: `git -C <repo> ls-tree -z <ref> -- <path1> <path2> …`
- 반환: NUL 로 구분된 `<mode> SP <type> SP <object>\t<path>` 줄들이다. 없는 경로는 출력에 나오지 않는다. 그래서 `missing` 은 입력 목록에서 출력 목록을 뺀 차집합으로 구한다.
- 오류: ref 가 없거나 저장소가 아니면 exit≠0 이다. 그러면 Result 오류로 바꾸고, freshness 는 `unknown`(stale 아님)으로 보고한다.
- Windows: 경로 인자가 많으면 명령줄 길이 한도(약 32K 자)에 걸릴 수 있다. 그때는 경로를 나눠 여러 번 호출한다. 실제 한도에 닿는 페이지 수는 **미확인**이다.

### 9.3 transformers.js (2단계 선택지, 미채택)

- 준비: `npm i @huggingface/transformers`. onnxruntime 네이티브 바이너리가 함께 깔린다. Windows 와 호스트 Node 에서 설치·동작하는지는 **미확인**이다.
- 호출 순서: `pipeline('feature-extraction', <모델 id 또는 로컬 경로>)` 로 추출기를 만든 뒤 `extractor(texts, { pooling: 'mean', normalize: true })` 를 부르면 `Tensor` 가 나오고, 여기서 Float32Array 를 꺼낸다. 이 사용법은 README 기준이며 직접 실행하지 않았다(**미확인**).
- 원격 차단: 내려받은 모델을 로컬 경로로 지정하고 원격 다운로드를 끄는 설정(`env.allowRemoteModels = false`, `env.localModelPath`)이 문서에 있다. 실제 동작은 **미확인**이다.
- 오류: 모델 로드 실패나 메모리 부족은 예외로 던져진다. 실패하면 FTS 결과만 돌려주는 식으로 기능을 낮춘다.

## 10. 의존성·라이선스 표

1단계에서 새로 추가하는 npm 의존성은 **0개**다.

| 이름 | 버전 | 라이선스 | URL | 상태 |
| --- | --- | --- | --- | --- |
| Node.js (`node:sqlite` 포함) | 호스트 v26.13.0 실측 | MIT | [LICENSE](https://github.com/nodejs/node/blob/main/LICENSE) | 1단계 채택(기존 사용) |
| SQLite (FTS5, trigram) | 3.54.0 (Node 내장, 실측) | Public Domain | [copyright](https://www.sqlite.org/copyright.html) | 1단계 채택(기존 사용) |
| Git | 사용자 설치본(버전 미확인) | GPL-2.0, 외부 프로세스 호출만 | [about](https://git-scm.com/about/free-and-open-source) | 1단계 채택(기존 사용) |
| `@huggingface/transformers` | 미확인(도입 시 고정) | Apache-2.0 | [LICENSE](https://github.com/huggingface/transformers.js/blob/main/LICENSE) | 2단계 후보 |
| onnxruntime(Node 바인딩) | 미확인 | MIT | [LICENSE](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) | 2단계 후보 |
| Qwen3-Embedding-0.6B | 미확인 | Apache-2.0 (8B 카드로 확인, 0.6B 미확인) | [LICENSE](https://huggingface.co/Qwen/Qwen3-Embedding-8B/blob/main/LICENSE) | 2단계 후보 |
| bge-m3 | 미확인 | MIT | [model card](https://huggingface.co/BAAI/bge-m3) | 2단계 후보 |

버린 것과 그 사유는 §6.3 에 있다.

## 11. 기존 구현에서의 전환

### 11.1 없애거나 바꾸는 것 [제안]

| 대상 | 처리 |
| --- | --- |
| 6개 폴더 규칙, `validatePagePath`(`packages/harness/src/wiki/page.ts:56`) | 평면 slug 로 교체 |
| 앞머리 `module`·`level`·`repo`·`verified_commit`·`source_files`·`related_pages` | `kind`·`summary`·`anchors`·`revision`·`supersedes` 로 교체 |
| `.meta/requests.jsonl`, 생성 `log.md` 원본 역할 | `.wiki/events.jsonl` 로 합침 |
| `.meta/writers.json` | `.wiki/writers.json` 으로 이동(형식 유지) |
| `effectiveStatus`/`stalePages`(페이지마다 `git diff`) | `anchors.ts` 의 `ls-tree` 일괄 조회 |
| `searchPages` 전수 스캔 | `search.ts` FTS5 |
| CLI `wiki sync`, `--writer` 등 플래그 | §7.2 로 교체 |

### 11.2 영향 범위 [사실: 파일 존재 확인, 제안: 수정 내용]

- 테스트: `packages/harness/src/wiki/page.test.ts`, `store.test.ts` 는 다시 작성한다. `guard.test.ts` 는 `archive` 를 추가한다. `packages/harness/src/cli-wiki.test.ts` 는 다시 작성하고, `cli-help.test.ts` 는 명령 목록을 고친다. `src/main/pi/launch.test.ts` 에는 환경변수 검사를, `src/main/preset.test.ts` 에는 지시문 문구 검사를 추가한다. `create-commands.test.ts` 는 바뀌지 않을 것으로 본다.
- 시나리오: `scripts/scenario-wiki.mjs`(`npm run scenario:wiki`)는 새 명령으로 다시 작성한다.
- e2e: 지식 관리자 역할과 모델 슬롯을 유지하므로 `e2e/role-models.spec.ts` 는 영향이 없을 것으로 본다. 실행해서 확인해야 한다.
- 문서: [[10-architecture/llm-wiki]] 는 superseded, [[30-specs/SPEC-llm-wiki]] 는 다시 작성, [[20-decisions/ADR-0016-llm-wiki]] 는 새 ADR 로 superseded 처리한다. 용어집의 위키 항목(stale, KR 등)도 갱신한다.

### 11.3 기존 위키 데이터 이전 선택지 (결정하지 않음, §14-Q3)

| 선택지 | 방법 | 장점 | 단점 |
| --- | --- | --- | --- |
| A. 버림 | v2 첫 실행 때 옛 `wiki/` 를 `wiki.v1-<날짜>/` 로 이름만 바꾸고 빈 위키로 시작 | 변환 코드 0. 낡은 지식이 들어오지 않음 | 쌓인 지식이 사라짐. 지식 관리자가 다시 만들어야 함 |
| B. 일회성 변환 명령 | `wiki migrate`: 폴더 → kind, `source_files`+`verified_commit` → 그 커밋 기준 blob id 앵커, `related_pages` → 본문 끝 링크, `requests.jsonl` → 사건 | 지식과 KR 이력 보존. 옛 검증 시점이 앵커로 정확히 옮겨짐 | 변환 코드와 테스트가 필요. 일회용 코드를 언제 지울지 정해야 함 |
| C. 옛 위키를 읽기 전용으로 보존 | 옛 디렉터리를 그대로 두고, 지식 관리자 지시문에 "필요할 때 옛 페이지를 읽고 새로 써라" 를 추가 | 변환 코드 0. 필요한 것만 다시 검증됨 | 두 위치가 공존해 검색 범위가 갈림. 옛 형식 읽는 법을 지시문으로 설명해야 함 |

## 12. 평가 계획 [제안]

| 지표 | 측정 방법 | 목표(제안 값) |
| --- | --- | --- |
| 검색 recall@5, MRR | 이 저장소 `docs/` 에서 페이지 30~50장을 합성하고, 정답 페이지가 정해진 질문 50개(한국어 부분어·영어 식별자·짧은 질의 섞음)로 `node --test` 픽스처 | recall@5 ≥ 0.8. 미달이면 2단계 검토 근거로 씀 |
| 검색 지연 | 합성 500장, `wiki search` 100회 중앙값 | < 100ms(호스트 Node) |
| stale 탐지 | 임시 git 저장소에서 파일 수정·되돌림·삭제·이동 시나리오. 기대 판정 표와 비교 | 정밀도·재현율 1.0(결정적 테스트) |
| 쓰기 충돌 | 두 프로세스가 같은 `--base-revision` 으로 동시에 쓰기 | 정확히 1건 성공, 1건 `conflict`, 페이지·사건 손상 없음 |
| 구조 품질 | `wiki lint` 의 고아·깨진 링크·conflict 수 | 시나리오 종료 시 0 |
| 실제 모델 시나리오 | `scenario-wiki` 재작성: ① 구현자 request → ② 지식 관리자가 앵커 있는 verified 페이지 작성 → ③ 소스 변경 커밋 → 허브 `lint --file-requests` 가 KR 생성 → ④ 지식 관리자 갱신·resolve → ⑤ 리뷰어가 search/read 로 질문에 답함 → ⑥ 비지식 역할 쓰기 차단 확인 | 6/6 통과 |

- Ragas Faithfulness(Apache-2.0, Python, LLM 판정, [docs](https://docs.ragas.io/en/latest/concepts/metrics/available_metrics/faithfulness/))는 채택하지 않는다. 런타임이 다르고 판정 비용이 든다. 내용 정확성은 시나리오 ⑤의 답을 사람이 표본 점검한다.
- stale 비율은 표준 지표가 없어(조사 보고서 §3) 이 프로젝트에서 "verified 중 stale 페이지 비율" 로 정의하고, lint 출력에서 센다.

## 13. 단계별 구현 계획 [제안]

검증 명령의 기대 결과에서 "통과" 는 실패 0 을 뜻한다. 각 단계는 커밋 1개다.

| # | 내용 | 검증 명령 | 기대 결과 |
| --- | --- | --- | --- |
| S0 | 새 ADR(ADR-0016 대체), SPEC 재작성, CLI 대화 목업(`mock/`), 이 문서 active 전환 | 문서 검토, 사용자 승인 | 승인 기록 |
| S1 | `page.ts` 재작성 + `page.test.ts` | `node --test packages/harness/src/wiki/page.test.ts` | 통과 |
| S2 | `events.ts`·`lock.ts` + 테스트(fold, 동시 잠금, 만료 잠금) | `node --test packages/harness/src/wiki/events.test.ts packages/harness/src/wiki/lock.test.ts` | 통과 |
| S3 | `anchors.ts` + 임시 git 저장소 테스트 | `node --test packages/harness/src/wiki/anchors.test.ts` | 수정·되돌림·삭제 판정 표 일치 |
| S4 | `search.ts` + 테스트(한국어 부분어, 2글자 대체, 손상 파일 재구축, 서명 불일치 재구축) | `node --test packages/harness/src/wiki/search.test.ts` | 통과 |
| S5 | `catalog.ts`·`lint.ts` + 테스트 | `node --test packages/harness/src/wiki/lint.test.ts packages/harness/src/wiki/catalog.test.ts` | 통과 |
| S6 | `store.ts` 재작성 + 테스트(충돌, 스냅숏, 작성자 검사) | `node --test packages/harness/src/wiki/store.test.ts` | 통과 |
| S7 | CLI·도움말 + `cli-wiki.test.ts`·`cli-help.test.ts` | `node --test packages/harness/src/cli-wiki.test.ts packages/harness/src/cli-help.test.ts` | 통과, 종료 코드 0/1/2 표 일치 |
| S8 | 가드·`launch.ts` 환경변수·`preset.ts` 지시문 + 테스트 | `npm test` | typecheck 0, 전체 통과 |
| S9 | 데이터 이전(§14-Q3 결정에 따름) | 해당 테스트 | 통과 |
| S10 | `scenario-wiki.mjs` 재작성 + 실제 모델 실행 | `npm run scenario:wiki -- --model <id>` | 6/6 |
| S11 | 평가 픽스처(§12 검색·지연) | `node --test packages/harness/src/wiki/eval.test.ts` | recall@5·지연 수치 기록 |
| S12 | 문서: architecture 갱신, 옛 문서 superseded, 용어집, worklog | `npm run build`, `npm run e2e` | build 0, e2e 기존 결과 유지 |

## 14. 사용자 결정이 필요한 미정 사항

| # | 질문 | 선택지 | 장점 | 단점 |
| --- | --- | --- | --- | --- |
| Q1 | 위키를 어디에 둘까? | A. `<dataDir>/projects/<id>/wiki/`(현행) | 저장소 오염 없음, 삭제 경로 재사용 | 팀 공유·코드 리뷰 불가, PC 마다 따로 |
|  |  | B. 저장소 안(예: `<repo>/.graph-pi/wiki/`)에 두고 커밋 | 코드와 함께 버전 관리·공유, 앵커와 같은 이력 | 에이전트 커밋에 위키 변경이 섞임, 병합 충돌, 삭제 정책 새로 필요 |
| Q2 | stale 판정 기준 ref | A. 저장소 경로의 `HEAD`(현행) | 설정 불필요 | 기능 브랜치 작업 중에도 stale 로 보임 |
|  |  | B. 메인 브랜치 | "병합된 사실" 기준이라 의미가 맞음 | 메인 브랜치 이름을 알아내거나 설정해야 함(현재 계약에 없음) |
| Q3 | 기존 위키 데이터 이전 | §11.3 의 A / B / C | 표 참조 | 표 참조 |
| Q4 | 사람 승인 | A. 없음(사후 추적·되돌리기만) | 자동 흐름이 막히지 않음 | 틀린 verified 가 바로 퍼질 수 있음 |
|  |  | B. `verified` 승격만 사람 승인 | 신뢰 등급만 지킴 | 앱에 승인 UI 나 CLI 가 필요하고 대기가 생김 |
|  |  | C. 모든 쓰기 승인 | 가장 안전 | 지식 관리자가 사실상 멈춤 |
| Q5 | 의미 검색(2단계) | A. 도입 안 함 | 의존성 0 유지 | 동의어·의역 질의에 약함 |
|  |  | B. 1단계 측정 후 recall 미달이면 검토 | 근거 기반 | 판단이 뒤로 미뤄짐 |
|  |  | C. 지금 계획에 포함 | 검색 품질 기대 | 네이티브 의존성, 모델 파일 수백 MB~GB, HF 첫 다운로드가 "원격" 에 해당하는지 판단 필요 |
| Q6 | 지식 관리자 동시 실행 | A. 여러 세션 허용 + `--base-revision` 필수 | 그룹마다 지식 관리자 가능 | 충돌 재시도 지시가 필요 |
|  |  | B. 프로젝트당 1세션만 쓰기 허용 | 충돌 없음 | 한 세션이 병목, writers 등록 정책 변경 |
| Q7 | `kind` 목록 | A. §2.1 의 6종 | 현행 폴더와 대응 | 프로젝트마다 맞지 않을 수 있음 |
|  |  | B. 직접 지정 | 맞춤 | 결정 필요 |
| Q8 | 이전 판 스냅숏 보관 | A. 전부 보관 | 완전한 이력 | 용량 증가(텍스트라 작을 것으로 추정) |
|  |  | B. 페이지당 최근 N판 | 용량 제한 | 오래된 이력 손실 |
| Q9 | lint 로 KR 자동 생성 | A. 허브 병합 후 항상 `--file-requests` | stale 이 방치되지 않음 | KR 이 쏟아질 수 있음 |
|  |  | B. 허브는 목록만 보고 판단 | 통제 가능 | 놓칠 수 있음 |
| Q10 | 앱 UI 에 위키 보기 | A. 비목표 유지(Obsidian 사용) | 범위 작음 | 앱 안에서 못 봄 |
|  |  | B. 읽기 전용 뷰어를 다음 기능으로 기획 | 사용자 편의 | 별도 기획·목업 필요 |

## 15. 위험과 한계

- **권한은 협조적 장치다.** 환경변수, 플래그, 셸 명령 문자열 정규식(가드)은 같은 셸 안의 에이전트가 우회할 수 있다. 실수를 막는 것이지 공격을 막는 것은 아니다(현행과 같음).
- **파일 단위 앵커의 오탐·미탐.** 포맷만 바꿔도 stale 로 나오고(오탐), 앵커가 없는 다른 파일이 동작을 바꿔도 잡지 못한다(미탐). 심볼 앵커는 2단계 후보다.
- **trigram 인덱스 크기와 짧은 질의.** 인덱스가 본문보다 몇 배 커질 수 있다(정확한 배수는 미확인). 3글자 미만 질의는 `LIKE` 대체에 기대므로 순위 품질이 낮다.
- **Windows 파일 잠금.** Obsidian 이나 백신이 페이지를 열고 있으면 tmp→rename 이 `EPERM`/`EBUSY` 로 실패할 수 있다. 짧게 재시도하되, 끝내 실패하면 exit 1 로 보고하고 페이지·사건 어느 쪽도 쓰지 않는다. 사건 append 는 페이지 rename 뒤에 하므로 rename 이 실패하면 사건도 남지 않는다. 대신 사건 append 가 실패하면 페이지만 바뀐 상태가 남을 수 있어, 다음 lint 가 "사건 없는 판" 으로 보고하도록 한다(제안).
- **잠금 파일 만료 오판.** 30초보다 긴 정상 쓰기는 없을 것으로 보지만 측정 전이다. 너무 짧게 잡으면 동시 쓰기가 생길 수 있다.
- **호스트 Node 의존.** CLI 가 호스트 `node` 의 `node:sqlite` 에 의존한다. 사용자 PC 의 Node 버전이 낮으면 검색 인덱스를 열 수 없다. 이 경우 전수 스캔으로 내려갈지는 구현 설계에서 정한다. 최소 버전은 미확인이다.
- **LLM 품질.** 페이지의 내용 정확성은 지식 관리자 모델에 달렸다. 구조 검사(lint)와 앵커는 "다시 볼 때" 를 알려줄 뿐 내용을 보증하지 않는다.
- **근거 공백.** 승인 큐의 효과, A-MEM 라이선스, 리랭커 라이선스, sqlite-vec·LanceDB·QMD·transformers.js 의 Windows·Electron 실행은 조사 보고서에서도 미확인이다.
