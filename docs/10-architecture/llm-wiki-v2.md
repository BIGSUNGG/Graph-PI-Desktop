---
type: architecture
status: active
updated: 2026-12-17
tags: [architecture, wiki, knowledge, search, guard, merge]
---

# llm-wiki-v2 — Root·Group 위키의 현재 구조

한 줄 요약: 프로젝트의 Root Wiki와 그룹의 Group Wiki를 파일 저장소로 두고, 하네스 `wiki` CLI가 페이지·지식 요청(KR)·lint·반영을 쓰며, 앱이 지식 관리자 세션을 작성자로 등록하고 모든 역할에 에이전트 런타임 가드 확장을 붙인다. 검색은 FTS5와 로컬 임베딩을 RRF로 합치고, stale은 메인 브랜치 git blob 앵커로 읽을 때 계산한다.

관련 문서: [[30-specs/SPEC-llm-wiki]], [[20-decisions/ADR-0019-llm-wiki-v2]], [[10-architecture/llm-wiki-v2-design]], [[10-architecture/projects-and-bots]], [[90-reference/agent-runtime-extension-api]]

## 책임

- Root Wiki(`<프로젝트 폴더>/root/wiki/`)는 프로젝트 전용 지식 관리자가, Group Wiki(`<그룹 폴더>/wiki/`)는 그룹 지식 관리자가 쓴다. 다른 세션은 읽기·검색·KR 요청만 한다.
- 위키 파일 저장소는 앱 상태·세션 실행을 모른다. 프로젝트 폴더 경로와 작성자 id만 받는다.
- 앱 메인은 세션 실행 전에 작성자를 등록하고, 병합·반영·그룹 삭제 이벤트를 위키 사건과 상태에 연결하며, 삭제 미리보기에 미반영 경고를 표시한다.
- 앱 안 위키 뷰어·편집기와 v1 데이터 마이그레이션은 이 범위가 아니다.

## 공개 API·시그니처

| 이름 | 시그니처 | 설명 |
| --- | --- | --- |
| `createWikiStore` | `(options: WikiStoreOptions) => WikiStore` | 파일 기반 위키 저장소. `search`·`read`·`write`·`archive`·`history`·`request`·`requests`·`resolve`·`lint`·`status`·`reflected` |
| `ensureV2` | `(dir: string) => Promise<{ ok: true; value: { renamedTo: string \| null } } \| WikiFailure>` | v2 폴더와 `.wiki`를 보장하고 v1 `.meta` 폴더는 옆으로 이름만 바꾼다 |
| `addWikiWriter` / `isWikiWriter` | `(wikiDir, sessionId) => Promise<void \| boolean>` | `.wiki/writers.json` 작성자 등록·검사. CLI 쓰기 권한의 기준 |
| `appendGroupEvent` / `groupReflectionInfo` | `(rootWikiDir, input) => Promise<void>`, `(rootWikiDir, groupId) => Promise<GroupReflectionInfo>` | Root의 `group` 사건으로 그룹 생성·병합·반영·삭제 상태를 접어 관리한다 |
| `guardDecision` | `(toolName, input, paths: GuardPaths, role?: string \| null) => { block: true; reason: string } \| undefined` | 에이전트 런타임 도구 호출을 막는 순수 판정 함수. 파일 저장소 없이 테스트한다 |
| `WikiSearchIndex` | `open(path, pages, modelKey)`·`upsert(page, vectors)`·`search(query, options)` | `node:sqlite` FTS5와 벡터를 RRF로 합치는 인덱스 |
| `freshness` | `(anchors, current: Map<string, CurrentEntry>) => Freshness` | 저장하지 않고 메인 브랜치 blob id와 비교해 `fresh`·`stale`·`unknown`을 계산한다 |
| `lintWiki` / `checkPage` | `lintWiki(pages, options)`·`checkPage(page, ctx)` | 28개 기계 검사. E는 쓰기 거절, W는 경고. `--file-requests`는 stale 페이지 KR을 만든다 |

## 저장 구조

```text
<프로젝트 폴더>/
├─ root/wiki/
│  ├─ pages/<slug>.md
│  ├─ index.md · log.md · SCHEMA.md · STATUS.md
│  └─ .wiki/events.jsonl · writers.json · history/ · search.sqlite · lock
└─ group_<이름>/wiki/                 # Merge 그룹은 없다
   ├─ pages/<slug>.md · index.md · log.md · SCHEMA.md
   └─ .wiki/events.jsonl · writers.json · history/ · search.sqlite · lock
```

- 페이지 앞머리는 `title`·`kind`·`summary`·`status`(`draft`·`verified`·`archived`)·`revision`·`anchors`·`supersedes`·`amends`·`updated`·`updated_by`다. 본문은 kind별 템플릿 절을 쓴다.
- kind 9종은 `structure`·`feature`·`plan`·`term`·`work`·`decision`·`issue`·`attempt`·`howto`다.
- 모든 쓰기는 `.wiki/lock`과 tmp+rename을 쓰며, 이전 판은 `history/`에 남는다. KR·그룹 상태·이력은 append-only `events.jsonl`을 접어 만든다.
- 검색은 `FTS5 trigram` 키워드와 로컬 ONNX 임베딩을 RRF로 합친다. 모델이 없거나 로드에 실패하면 키워드만으로 검색한다.

## 데이터 흐름

### 쓰기와 권한

1. 앱은 지식 관리자 세션을 띄우기 전에 `addWikiWriter`로 그 세션 id를 해당 위키에 등록한다. Group Wiki는 그룹 지식 관리자, Root Wiki는 프로젝트 전용 지식 관리자다.
2. 지식 관리자는 `wiki template`→`wiki write`/`archive`/`resolve`/`reflected`로 쓴다. CLI는 기록자(`--writer` ?? `PI_SESSION_ID` ?? `cli`)가 `writers.json`에 없으면 exit 1로 거부한다.
3. 앱은 모든 역할 세션에 `-e guard.ts`와 `GRAPH_PI_DATA_DIR`·`GRAPH_PI_PROJECT_DIR`·`GRAPH_PI_GROUP_DIR`·`GRAPH_PI_ROLE`을 넣는다. 가드는 위키 경로 직접 쓰기·편집과 위키 쓰기 bash 호출을 막고, 지식 관리자는 `<dataDir>/scratch`만 쓰기/편집한다. reviewer·auditor·querier는 쓰기/편집 불가, planner·architect는 그룹 산출물 폴더만 쓴다.
4. `wiki write`는 lint E 위반을 exit 2로 거절하고 W를 경고로 보인다. `--base-revision`이 현재 revision과 다르면 충돌로 거부한다.

### 검색·최신성

- `wiki search --group G`는 Group 결과 다음 Root 결과를 보여 준다. `wiki read`는 페이지와 `freshness`를 출력한다.
- 앵커는 `<repoKey>@<branch>:<path>#<blob>`이다. 읽을 때 메인 브랜치의 `ls-tree` blob id와 대조해 stale 여부를 계산한다.
- `wiki lint --file-requests`는 stale 페이지마다 Root KR을 만들고 지식 관리자 방에 한 번 알린다. 모델 다운로드가 필요하면 앱 배너로 진행·실패를 알린다.

### 병합·반영·삭제

1. 봇은 `create-group --preset merge --target <그룹>`으로 Merge 허브를 만든다. Merge 그룹에는 Group Wiki·지식 관리자가 없다.
2. Merge 허브가 병합자 세션으로 충돌 해결·검증을 마치면 본 체크아웃을 `git merge --ff-only`로 올리고 `wiki lint --file-requests`를 실행한다.
3. `reflect`는 Root에 그룹 `merged` 사건을 남기고 프로젝트 전용 지식 관리자에게 반영을 알린다. 지식 관리자가 `wiki status --pending`→Group 읽기→Root 쓰기→`wiki reflected`를 마치면 그룹은 `reflected`가 된다.
4. `remove-group`은 봇 소유 확인과 반영 상태 확인 뒤 워크트리와 그룹 폴더를 지운다. 삭제 미리보기는 `hasActiveWikiPages`와 `isReflected`로 미반영 Group Wiki가 함께 지워진다는 경고를 표시한다.
5. 그룹 생성·병합·삭제의 `group` 사건은 `create-wire`가 `appendGroupEvent`로 Root에 남긴다.

## 의존 관계

- 의존: `page.ts`·`kinds.ts`·`lint.ts`·`anchors.ts`·`events.ts`·`catalog.ts`·`lock.ts`·`embed.ts`·`search.ts`·`model-download.ts`, Node `node:sqlite`, 하네스 경로.
- 피의존: `packages/harness/src/cli.ts`의 `wiki` 명령, `src/main/harness/create-wire.ts`·`create-commands.ts`·`commands.ts`, `src/main/projects/knowledge.ts`, `src/main/projects/delete.ts`·`group-edit.ts`, `src/main/preset.ts`, `src/main/ipc.ts`, `packages/harness/src/wiki/guard.ts`.

## 관련 파일 경로

- `packages/harness/src/wiki/` — `kinds.ts`·`page.ts`·`lint.ts`·`anchors.ts`·`events.ts`·`catalog.ts`·`lock.ts`·`embed.ts`·`onnx-embedder.ts`·`model-spec.ts`·`model-download.ts`·`search.ts`·`store.ts`·`guard.ts`
- `packages/harness/src/cli.ts` — `wiki` 하위 명령 12개
- `src/main/harness/create-wire.ts` — 위키 사건·작성자·반향 상태 배선
- `src/main/harness/create-commands.ts` — 그룹·세션 생성, `reflect`, `remove-group`
- `src/main/projects/knowledge.ts` — 프로젝트 전용 지식 관리자 생성·재개·`reflect`
- `packages/launcher/src/main.mjs` — 런처가 모든 역할에 가드 확장을 붙이고 역할별 도구를 정한다
- `src/main/pi/launch.ts` — 역할 환경 변수·launch.json 작성
- `src/main/ipc.ts` — 삭제 미반영 경고, 모델 다운로드 알림
- `packages/harness/src/wiki/eval.test.ts` — S16 검색·지연·품질 픽스처
- `scripts/scenario-wiki.mjs` — S15 실제 모델 8단계 시나리오

## 변경 시 영향 범위

- 페이지 형식·kind를 바꾸면 `page.ts`·`kinds.ts`·`lint.ts`·`store.ts`·CLI·지시문·테스트를 함께 바꾼다.
- 작성자 검사·가드 규칙을 바꾸면 `store.ts`·`guard.ts`·`launch.ts`·`create-wire.ts`·지식 관리자 지시문·e2e를 확인한다.
- 반영·삭제 규칙을 바꾸면 `commands.ts`·`knowledge.ts`·삭제 미리보기·Root `group` 사건·S15 시나리오를 확인한다.
- 검색·모델을 바꾸면 `search.ts`·`embed.ts`·`model-*`·다운로드 배너·라이선스 문서·평가 픽스처를 확인한다.

관련 문서: [[30-specs/SPEC-llm-wiki]], [[20-decisions/ADR-0019-llm-wiki-v2]], [[10-architecture/llm-wiki-v2-design]], [[30-specs/SPEC-bots]], [[30-specs/SPEC-hub-orchestration]], [[00-meta/glossary]]
