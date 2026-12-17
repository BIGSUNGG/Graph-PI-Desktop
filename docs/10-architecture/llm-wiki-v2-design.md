---
type: architecture
status: active
updated: 2026-12-18
tags: [architecture, wiki, knowledge, harness, search, freshness, embedding]
---

# llm-wiki-v2-design — 프로젝트 LLM 위키 v2 설계안

한 줄 요약: 위키를 프로젝트의 Root Wiki(메인 브랜치 기준 지식)와 그룹마다의 Group Wiki(그룹 작업 지식) 두 겹으로 나눈다. 사용자가 병합을 요청하면 봇이 새 Merge 프리셋으로 병합 전용 그룹을 만들고, 그 허브가 새 고정 역할 병합자에게 병합·충돌 해결·검증을 맡긴 뒤 프로젝트 전용 지식 관리자 세션(프로젝트를 만들 때 앱이 만들고 재사용) 하나에 Root 반영을 요청한다. 페이지는 9가지 종류(kind)별 템플릿과 기계 검사(lint)로 품질을 맞추고, stale 은 메인 브랜치의 git blob id 로 판정하며, 검색은 `node:sqlite` FTS5 와 로컬 임베딩(`snowflake-arctic-embed-m-v2.0`, `onnxruntime-node` + `@huggingface/tokenizers`)을 RRF 로 합친 하이브리드다.

관련 문서: [[90-reference/llm-wiki-v2-research]], [[90-reference/llm-wiki-v2-embedding-licenses]], [[20-decisions/ADR-0019-llm-wiki-v2]], [[20-decisions/ADR-0016-llm-wiki]], [[30-specs/SPEC-llm-wiki]], [[10-architecture/hub-router]], [[20-decisions/ADR-0017-hub-router]], [[10-architecture/projects-and-bots]], [[30-specs/SPEC-bots]], [[30-specs/SPEC-hub-orchestration]]

> 이 문서는 2026-12-15 사용자 **승인**을 받은 설계서다(결정 ADR: [[20-decisions/ADR-0019-llm-wiki-v2]]). 코드는 이 문서 작업에서 바꾸지 않았다. 2026-12-15 사용자 결정(이하 "사용자 결정")을 반영해 초안(커밋 8d72eff)을 고쳤고(커밋 ef8a61c), 같은 날 2차 결정(U1~U6)을 반영했고(커밋 d513d2f), 3차 결정(N1~N5 → D22~D26)에 이어 N6 → D27 을 반영했다. 구현은 목업(`mock/`) 확인 뒤 별도로 승인한다.

표기 규칙 — 각 주장 앞에 근거 종류를 붙인다.

| 표기 | 뜻 |
| --- | --- |
| **[사실]** | 이 저장소 코드·문서에서 확인했거나 직접 실행해 확인한 것 |
| **[결정]** | 사용자가 확정한 것. §14.1 에 모았다 |
| **[근거]** | 조사 보고서 [[90-reference/llm-wiki-v2-research]]·[[90-reference/llm-wiki-v2-embedding-licenses]] 의 외부 출처 |
| **[제안]** | 이 문서의 설계 제안. 사용자 승인 전이다 |
| **[미정]** | 사용자 결정이 필요하다. §14.2 에 모았다 |
| **미확인** | 확인하지 못했다. 사실로 쓰지 않는다 |

## 1. 목표와 비목표

### 1.1 현재 상태 [사실]

- 이 워크트리(커밋된 main 기준)의 옛 위키 위치는 `<dataDir>/projects/<id>/wiki/` 였다. 현재 구조는 프로젝트 폴더 규칙 v2([[20-decisions/ADR-0018-project-folder-layout-v2]], 커밋 f2bfe48)와 현재 코드를 따른다: `packages/harness/src/paths.ts`·`src/main/paths.ts` 에 `rootDir(projectFolder) = <projectFolder>/root`(봇·질의 세션 cwd, 프로젝트 저장소 루트), `wikiDir(projectFolder) = <projectFolder>/root/wiki`, 그룹 상태 `stateFile(dir) = <dir>/.graph-pi/state.jsonl` 이 정의돼 있다. 그룹 폴더는 `src/main/harness/create-commands.ts` 에서 `join(project.folder, \`group_${folderName}\`)` 로 만든다. 그룹 삭제(`src/main/projects/group-edit.ts` `remove`)는 그룹 폴더가 프로젝트 폴더 안이면 `removeFolder(group.hubCwd)` 로 통째로 지운다. 이 문서는 이 새 구조를 전제로 한다.
- 구조는 6개 고정 폴더(business, architecture, implementation, decisions, known-issues, failed-attempts)와 `SCHEMA.md`·`index.md`·`log.md`, `.meta/writers.json`, `.meta/requests.jsonl` 이다. 앞머리(front matter)는 한 줄에 JSON 값 하나다.
- stale 은 읽을 때 페이지마다 `git -C <repo> diff --name-only <commit> HEAD -- <files>` 로 계산한다. 바뀌었다가 되돌린 파일도 stale 로 나온다.
- 검색은 전수 스캔 점수(제목×3, 모듈×2, 본문×1)다.
- 가드: `src/main/pi/launch.ts` 의 `buildPiArgs` 는 `guardExtension` 이 있으면 모든 역할에 `-e` 를 붙인다. `guard.ts` 는 모든 역할의 위키 경로 직접 `write`/`edit` 를 막고, 위키 쓰기는 CLI 로만 허용한다.
- 작성자 식별: CLI 의 작성자 id 는 `--writer` ?? `PI_SESSION_ID` ?? `cli` 다.
- 지식 관리자는 지금 허브만 만든다. 허브 지시문(`src/main/preset.ts`)에 `create-session --role knowledge` 가 있고, 앱은 `create-commands.ts` 에서 `plan.role === 'knowledge'` 이면 `addWikiWriter(project.id, sessionId)` 로 작성자를 등록한다. 봇이 쓸 수 있는 action 은 `create-group`·`create-query`·`remove-query` 뿐이라 **프로젝트 범위의 지식 관리자를 만드는 경로는 없다**.
- 병합은 봇이 한다. 사용자가 요청하면 봇이 저장소에서 `git merge` 를 하고, 충돌하면 `git merge --abort` 한 뒤 허브에 넘긴다([[30-specs/SPEC-bots]] §6, 결정 6). 이 규칙은 `MERGE_RULE_LINES`(`src/main/preset.ts`)로 봇과 허브 지시문에 함께 들어간다. 앱은 병합을 관찰하지 않는다. **[결정] 이 규칙은 §4.5 의 Merge 프리셋으로 바뀐다.**
- 프리셋 [사실]: `PresetKind = 'feature' | 'loop' | 'manual'`, `PRESET_KINDS`(`src/shared/contract/app.ts:135-137`), 메타 `PRESETS`(`src/shared/contract/index.ts:256`, `required` = 첫 프롬프트 필수). 렌더러는 `PRESETS` 를 쓰지 않는다. 그룹은 봇의 `create-group` 명령으로만 만든다. `planCreateGroup`(`create-commands.ts`)은 Manual 이 아니면 첫 프롬프트를 요구하고, `create-group` 은 명령 기록의 `target` 을 쓰지 않는다(`src/shared/contract/harness.ts:383` 주석). 그룹 기록은 `preset` 을 저장한다(`src/main/state/groups.ts:124`).
- 역할과 모델 슬롯 [사실]: `SessionRole`·`SESSION_ROLE_LABELS`·`RoleSlot`·`ROLE_SLOTS`·`emptyRoleModels`(`src/shared/contract/bots.ts`), 역할별 에이전트 런타임 인자 `ROLE_ARGS`(`src/main/pi/launch.ts:20`), 역할 화이트리스트(`src/main/state/groups.ts:323`, `create-commands.ts:38` `SESSION_ROLE_LIST`), 설정 화면 라벨(`src/renderer/src/dialogs/SettingsDialog.tsx:33`). 설정 파일을 읽을 때 `sanitizeRoleModels`(`src/main/state/store.ts:120`)가 `ROLE_SLOTS` 를 돌며 빠진 슬롯을 기본값으로 채운다. `e2e/role-models.spec.ts` 는 슬롯 목록을 값으로 적어 비교한다.
- 그룹 삭제 미리보기 [사실]: `GroupDeletePreviewResult = { ok: true; runningSessions; totalSessions } | { ok: false; error }`(`src/shared/contract/index.ts:155`), 계산은 `src/main/projects/group-delete-preview.ts`. 앱 배너는 `BannerKind`(`src/shared/contract/app.ts:48`)와 `{ kind; message; actionLabel }` 이다.
- 세션 사이 메시지 [사실]: 에이전트는 `say --to <세션 id>` 로 다른 세션에 보낸다(`src/main/preset.ts:93`).
- 메인 브랜치: 앱은 새 워크트리의 기준 브랜치를 "그 저장소의 메인 워크트리가 체크아웃한 브랜치" 로 정한다(`src/main/harness/create-wire.ts` `baseBranchOf` 가 앱 worktree 목록의 `isMainWorktree` 행에서 읽고 `refs/heads/` 접두어를 뗀다, 없으면 `DEFAULT_BASE_BRANCH = 'main'`, `create-commands.ts:472`). 프로젝트 삭제 미리보기도 같은 규칙으로 "현재 브랜치" 를 제외한다(`src/main/projects/delete.ts:141`). 프로젝트 기록(`repos: { path }[]`)에는 브랜치 이름 필드가 없다.

### 1.2 목표 [제안]

| # | 목표 | 판정 기준(§12) |
| --- | --- | --- |
| G1 | 에이전트가 일 시작 전에 프로젝트 지식을 싸고 빠르게 찾는다. 뜻이 비슷한 질의도 찾는다 | 한국어 질의 recall@5(키워드·하이브리드), 검색 시간 |
| G2 | Root Wiki 만 읽어도 프로젝트의 구조·기능·기획과 진행 중·완료 작업을 안다 | `STATUS.md` 와 그룹 사건 일치, 병합 후 반영 완료 표시 |
| G3 | 지식이 메인 브랜치 코드와 어긋나면 자동으로 드러나고 KR 이 생긴다 | stale 탐지 정밀도·재현율, 병합 후 KR 자동 생성 |
| G4 | 약한 모델이 써도 페이지 형식·근거·완결성이 강한 모델과 비슷하다 | 모델별 lint 위반 수, 체크리스트 통과율 |
| G5 | 누가·왜·무엇을 근거로 썼는지 남고, 이전 판이 사라지지 않는다 | 모든 쓰기에 사건·스냅숏 존재 |
| G6 | 사람이 Obsidian 으로 그대로 읽는다 | 생성물이 일반 마크다운 + 위키링크 |
| G7 | 유료·원격 서비스 없이 상용 가능한 라이선스만 쓴다. 모델 파일 첫 다운로드만 예외다 | §10 표 |

### 1.3 비목표

- **[결정] 앱 UI 안의 위키 뷰어·편집기.** 다음 기능으로 따로 기획한다. 이번에는 Obsidian 으로 읽는다.
- [제안] 사실 단위 지식 그래프(Graphiti·GraphRAG 식 엔티티·관계 추출). 사유는 §2.6.
- [제안] LLM 이 모순을 자동 판정하는 것. lint 는 기계 검사만 하고 내용 판단은 지식 관리자가 한다.
- [제안] 위키의 팀 공유·원격 동기화, 리랭커(LLM 재순위). 리랭커는 상용 가능 후보만 기록해 둔다(조사 보고서 [[90-reference/llm-wiki-v2-embedding-licenses]] §2.4).
- [제안] 메인 브랜치 이름을 사용자가 따로 설정하는 기능(§5.1 의 감지 규칙만 쓴다).
- [제안] 앱 밖에서(사용자가 직접 git 으로) 한 병합을 감지해 반영하는 것. 반영은 Merge 프리셋으로 한 병합에서만 시작한다(§4.5).
- [결정] 사람 승인 단계. 모든 변경은 기록되고 되돌릴 수 있으면 된다.

## 2. 지식 모델

### 2.1 단위: 페이지 [제안]

지식의 단위는 **주제 하나를 다루는 마크다운 페이지 한 장**이다.

- [근거] Karpathy LLM Wiki 는 LLM 이 원천 자료를 읽고 주제 페이지를 쓰고 고치며, 원천은 바꾸지 않고 교차 참조로 잇는다([gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)).
- [근거] MemGPT/Letta 는 항상 프롬프트에 있는 핵심 블록과 도구로 꺼내는 보관 기억을 나눈다([arXiv 2310.08560](https://arxiv.org/abs/2310.08560)). 이 설계에서 `index.md`·`STATUS.md` 가 앞쪽, 페이지 본문이 뒤쪽이다.
- 페이지에는 `kind`(종류)가 하나 붙는다(§2.4).

### 2.2 두 겹 위키: Root Wiki 와 Group Wiki [결정 + 제안]

| | Root Wiki | Group Wiki |
| --- | --- | --- |
| 위치 [결정] | `<프로젝트 작업 폴더>/root/wiki` | `<그룹 폴더>/wiki`. 그룹 폴더는 `<프로젝트 작업 폴더>/group_<이름>`([사실] ADR-0018·현재 코드) |
| 기준 [결정] | 메인 브랜치에 들어간 것 | 그 그룹의 작업 브랜치에서 한 것 |
| 내용 [결정] | 구조·기능·기획·용어·결정·문제·실패 시도 대부분. 진행 중·완료 작업 현황 | 그룹에서 한 작업, 그 작업으로 바뀐 구조·기획·용어, 그룹에서 내린 결정 |
| 작성자 [결정] | 프로젝트 전용 지식 관리자 세션 하나(프로젝트를 만들 때 앱이 만들고 프로젝트가 끝날 때까지 재사용, §4.5.3) | 그 그룹의 지식 관리자(들) |
| 나머지 역할 | KR(`wiki request`)만 | KR 만 |
| 수명 | 프로젝트와 같다 | 그룹과 같다. 그룹을 지우면 그룹 폴더와 함께 지워진다 |
| 생성물 | `SCHEMA.md`, `index.md`, `log.md`, `STATUS.md` | `SCHEMA.md`, `index.md`, `log.md` |

- **Merge 그룹에는 Group Wiki 가 생기지 않는다** [제안]. Merge 그룹(§4.5.1)은 지식 관리자를 두지 않고, 병합자는 대상 그룹의 Group Wiki 를 읽고 남길 지식은 Root 로 KR 을 보낸다(§4.5.2). 병합 뒤의 지식은 메인 브랜치 기준이므로 Root 에 속하기 때문이다. 그래서 Merge 그룹은 `STATUS.md` 행도 만들지 않는다(§2.5).

- **Root Wiki 는 혼자 읽혀야 한다** [결정]. 그래서 Root 페이지는 Group Wiki 를 링크하지 않는다(lint `root-links-group`, §4.8). 진행 중인 그룹은 `STATUS.md` 가 알려준다(§2.5).
- **Group Wiki 는 Root 와의 차이만 적는다** [제안]. 그룹 페이지가 Root 페이지의 내용을 바꾸는 것이면 앞머리 `amends: ["<root slug>"]` 에 대상을 적는다. 새 주제면 `amends: []` 다. 반영할 때 프로젝트 전용 지식 관리자는 이 값을 보고 어느 Root 페이지를 고칠지 정한다(§4.5).
- **위키 사이 링크** [제안]:
  - 같은 위키 안: `[[<slug>]]`.
  - Group → Root: `[[root/wiki/pages/<slug>|<slug>]]`. Obsidian 에서 프로젝트 작업 폴더를 vault 로 열면 경로 링크로 풀리는 형식이다. Obsidian 이 이 경로를 실제로 해석하는지는 **미확인**이다(목업 단계에서 확인). CLI 와 lint 는 접두어 `root/wiki/pages/` 로 Root 링크를 알아본다.
  - Root → Group: 금지.
  - Group → 다른 Group: 금지(그룹은 독립적으로 지워진다).
- **검색 순서** [결정]: 그룹 세션은 Group Wiki 다음 Root Wiki 순서로 찾는다. 프로젝트 범위 세션(봇, 질의자, 프로젝트 전용 지식 관리자)은 Root Wiki 만 찾는다(§6.4).

### 2.3 구조: 위계·그래프·시간 [제안]

```text
위계  : kind (평면 분류) ─ 폴더가 아니라 앞머리 값
그래프: 본문 [[slug]] 위키링크 → 정방향 링크, 인덱스가 역링크 계산
        supersedes: 이전 결론을 대체한 페이지
        amends(Group 만): 이 그룹 페이지가 바꾸는 Root 페이지
시간  : revision(정수) + 사건 로그(events.jsonl) + 모든 이전 판 스냅숏
        anchors: 근거 소스의 blob id → "이 판은 어떤 코드 상태를 보고 썼나"
```

- **위계를 폴더 대신 `kind` 값으로 둔다.** 종류를 바꿔도 경로와 링크가 깨지지 않는다. slug 가 곧 안정된 id 다.
- **그래프는 위키링크만 쓴다.** [근거] A-MEM 은 Zettelkasten 식 노트 연결과 갱신을 쓴다([arXiv 2502.12110](https://arxiv.org/abs/2502.12110)). Karpathy 의 lint 도 고아 페이지와 빠진 교차 참조를 잡는다.
- **시간은 지우지 않고 쌓는다.** [근거] Mem0 의 하드 삭제는 이력을 잃는다는 비판이 있다([arXiv 2504.19413](https://arxiv.org/abs/2504.19413), [2차 분석](https://github.com/lhl/agentic-memory/blob/HEAD/ANALYSIS-arxiv-2504.19413-mem0.md)). Zep/Graphiti 는 유효 구간을 따로 둔다([arXiv 2501.13956](https://arxiv.org/abs/2501.13956)). 이 설계는 판 번호·`archived`·`supersedes` 와 [결정] 전부 보관하는 스냅숏으로 충분하다고 본다.

### 2.4 종류(kind) 목록 [결정 D16: 9종]

사용자가 요청한 분류(구조, 기능, 기획, 용어, 작업 현황)와 기존 분류(결정, 문제, 실패 시도)에 절차(`howto`)를 더한 9종이다.

| kind | 이름 | 담는 것 | 담지 않는 것 | Root | Group |
| --- | --- | --- | --- | --- | --- |
| `structure` | 구조 | 모듈·폴더·데이터 흐름·의존 방향, 각 부분의 책임 | 사용자에게 보이는 동작(→ `feature`) | O | O(바뀐 구조) |
| `feature` | 기능 | 사용자에게 보이는 동작, 입력·결과, 오류 정책, 구현 위치 | 내부 모듈 관계(→ `structure`) | O | O |
| `plan` | 기획 | 목표·범위·제외·완료 조건·미정, 누가 정했는지 | 이미 구현된 동작(→ `feature`) | O | O |
| `term` | 용어 | 프로젝트 용어 하나의 정의와 쓰는 곳 | 일반 IT 용어 | O | O |
| `work` | 작업 현황 | 그룹 하나의 목적·상태·한 일·남은 일·바뀐 지식 | 코드 설명(→ 다른 kind 로 링크) | O(그룹별 완료 기록) | O(그룹당 1장, slug `work`) |
| `decision` | 결정 | 결정·배경·선택지·이유·영향 | 결정 전의 논의 기록 | O | O |
| `issue` | 문제 | 증상(정확한 오류 문구)·재현·원인·해결 또는 우회·상태 | 해결된 기능 설명 | O | O |
| `attempt` | 실패 시도 | 시도한 것·실패 이유·교훈 | 성공한 방법(→ `feature`/`structure`) | O | O |
| `howto` | 절차 | 반복해서 실행하는 절차(셋업·빌드·검증·복구 명령), 전제와 성공 판정 | 한 번뿐인 작업 기록(→ `work`), 동작 설명(→ `feature`), 실패한 방법(→ `attempt`) | O | O |

- 종류마다의 템플릿·필수 절은 부록 A, 검사 규칙은 §4.8 에 있다. 템플릿과 검사는 같은 상수 하나(`kinds.ts`)에서 나온다(§8).

### 2.5 작업 현황 문서 [결정 + 제안]

[결정] Root Wiki 만 읽어도 진행 중·완료 작업을 알 수 있어야 한다. [제안] 이를 두 가지로 나눈다.

| 문서 | 누가 만드나 | 무엇 |
| --- | --- | --- |
| `root/wiki/STATUS.md` (생성물) | CLI·앱이 사건에서 렌더링한다. LLM 이 쓰지 않는다 | 모든 그룹의 한 줄 현황 표 |
| `root/wiki/pages/work-<그룹 키>.md` (`kind: work`) | 프로젝트 전용 지식 관리자가 반영 때 쓴다 | 완료된 그룹의 기록(목적·한 일·바뀐 지식 링크) |
| `<그룹 폴더>/wiki/pages/work.md` (`kind: work`) | 그룹 지식 관리자 | 진행 중인 그룹의 현황 |

`<그룹 키>` 는 그룹 id 를 slug 규칙(`[a-z0-9-]+`)으로 바꾼 값이다(그룹 이름은 바뀔 수 있으므로 id 를 쓴다).

`STATUS.md` 형식:

```markdown
# 작업 현황
| 그룹 | 상태 | 시작 | 마지막 변화 | 요약 | 기록 |
| --- | --- | --- | --- | --- | --- |
| 로그인 | 진행 중 | 2026-12-10 | 2026-12-14 그룹 위키 갱신 | 이메일 로그인 구현 중, 리뷰 대기 | group_로그인/wiki/pages/work.md |
| 검색 개선 | 반영 완료 | 2026-12-01 | 2026-12-09 반영 완료 | FTS5 검색으로 교체 | [[work-g-7f3a]] |
```

상태 전이와 갱신 시점:

| 사건 | 누가 | 언제 | `STATUS.md` 상태 |
| --- | --- | --- | --- |
| `group-created` | 앱 | 그룹 생성 명령(`create-group`)을 실행한 직후 | 진행 중 |
| (Group `work` 페이지 쓰기) | 그룹 지식 관리자 | 허브가 시킬 때(하위 Goal 승인 뒤마다, §7.3) | 진행 중(요약 갱신) |
| `group-merged` | 앱(Merge 허브의 `reflect` 명령을 실행할 때, §4.5) | 병합·검증이 끝나고 메인 브랜치가 갱신된 뒤 | 병합됨·반영 대기 |
| `group-reflected` | 프로젝트 전용 지식 관리자(`wiki reflected`) | Root 반영을 마쳤을 때 | 반영 완료 |
| `group-deleted` | 앱 | 그룹 삭제 직후 | 반영 완료였으면 "반영 완료(삭제됨)", 아니면 "삭제됨·미반영" |

- 요약 칸은 진행 중이면 Group `work` 페이지의 `summary`, 반영 완료면 Root `work-<그룹 키>` 페이지의 `summary` 다. 없으면 `-` 다.
- `STATUS.md` 는 Root 사건 append 와 Root 쓰기마다, 그리고 Group `work` 페이지 쓰기 때 다시 렌더링한다(§4.3 잠금 순서).
- 삭제된 그룹의 행은 남긴다. 완료 기록은 Root `work-*` 페이지가 들고 있다.
- Merge 그룹은 행을 만들지 않는다. 앱은 `preset: 'merge'` 그룹의 생성·삭제에는 `group` 사건을 남기지 않는다 [제안]. 병합 진행은 대상 그룹의 행이 "진행 중 → 병합됨·반영 대기 → 반영 완료" 로 보여 준다.
- 병합이 실패하면(충돌을 풀지 못했거나 검증 실패) `reflect` 가 없으므로 대상 그룹은 "진행 중" 으로 남는다. 실패는 Merge 허브가 사용자에게 알린다(§4.5.4).

### 2.6 3층 구조와 버린 대안

[근거 → 제안] Karpathy 원형의 3층을 따른다.

| 층 | Karpathy 원형 | 이 프로젝트 대응 |
| --- | --- | --- |
| 원천(불변) | raw sources | 프로젝트 저장소 코드·`docs/`·세션 산출물. 위키는 복사하지 않고 앵커로 가리킨다 |
| 위키(LLM 작성) | wiki pages | Root·Group 의 `pages/<slug>.md` |
| 스키마(규칙) | AGENTS.md 등 | 생성 `SCHEMA.md`(kind·템플릿·체크리스트·금지 패턴) + 역할 지시문(`src/main/preset.ts`) |

| 버린 대안 | 근거 | 버린 이유 |
| --- | --- | --- |
| 사실·관계 그래프(Graphiti, GraphRAG, LightRAG) | [arXiv 2501.13956](https://arxiv.org/abs/2501.13956), [2404.16130](https://arxiv.org/abs/2404.16130), [2410.05779](https://arxiv.org/abs/2410.05779) | 쓸 때마다 LLM 추출이 필요해 비용·오류가 크다. 수백 페이지 규모에서 이득 근거가 없다 |
| 계층 요약 트리(RAPTOR) | [arXiv 2401.18059](https://arxiv.org/abs/2401.18059) | 원천이 바뀌면 트리 전체가 낡는다. `index.md` 로 충분하다 |
| 사실 단위 기억(Mem0) | 위와 같음 | 코드 지식은 문맥과 이유가 핵심이다. 하드 삭제 문제도 있다 |
| 위키 하나에 그룹별 폴더 | — | [결정] 두 겹 구조와 다르다. 그룹 삭제 때 정리 경로를 따로 만들어야 한다 |
| 위키를 git 저장소로 관리 | — | 쓸 때마다 git 호출과 저장소 상태 오류 처리가 필요하다. 스냅숏으로 충분하다 |

## 3. 저장 구조

### 3.1 위치 [결정]

- Root Wiki: `<프로젝트 작업 폴더>/root/wiki`. [사실] 현재 코드의 `wikiDir(projectFolder)` 와 같다(ADR-0018).
- Group Wiki: `<그룹 폴더>/wiki`. [제안] 하네스 패키지에 `groupWikiDir(groupFolder) = join(groupFolder, 'wiki')` 를 더한다. 그룹 폴더는 그룹 기록의 `hubCwd` 다.
- 두 위키는 저장소 밖(프로젝트 작업 폴더)에 있다. 저장소를 git 으로 더럽히지 않는다.
- 프로젝트를 지우면 프로젝트 작업 폴더째 지워지고(SPEC-bots 결정 16), 그룹을 지우면 그룹 폴더째 지워진다([사실] 현재 `group-edit.ts`, ADR-0018). 위키 정리 경로를 새로 만들 필요가 없다.

### 3.2 디렉터리 [제안]

```text
<프로젝트 작업 폴더>/
├─ root/
│  └─ wiki/                    # Root Wiki
│     ├─ SCHEMA.md             # 생성물. kind·템플릿·체크리스트·금지 패턴·명령 안내
│     ├─ index.md              # 생성물. kind 별 목록: [[slug]] — summary · status · fresh/stale
│     ├─ log.md                # 생성물. 최근 사건 N건
│     ├─ STATUS.md             # 생성물. 작업 현황(§2.5). Root 에만 있다
│     ├─ pages/<slug>.md       # 원본
│     └─ .wiki/
│        ├─ events.jsonl       # 원본. append-only 사건 로그
│        ├─ writers.json       # 원본. 작성 허가된 세션 id
│        ├─ history/<slug>/<rev>.md  # 원본. 덮어쓰기 직전 판(전부 보관)
│        ├─ search.sqlite      # 파생. FTS + 벡터. 지워도 다시 만든다
│        └─ lock               # 쓰기 직렬화 잠금
├─ root/wiki.v1-<YYYYMMDD>/    # v1 데이터(이름만 바꿔 둔 것, §11.3)
└─ group_<이름>/
   ├─ .graph-pi/               # 그룹 상태(ADR-0018)
   └─ wiki/                    # Group Wiki. 구조는 Root 와 같고 STATUS.md 만 없다

<dataDir>/models/<모델 id>/<리비전>/   # 임베딩 모델 파일(프로젝트 공유, §6.3)
```

- 원본은 `pages/`·`events.jsonl`·`writers.json`·`history/` 뿐이다. 나머지는 다시 만들 수 있다. KR 상태는 `events.jsonl` 을 접어서(fold) 얻는다.
- [근거] Karpathy 원형의 `index.md`(먼저 읽는 목록)와 `log.md`(`## [date] ingest | Title` 형식)를 따른다.
- 위키 폴더는 처음 쓰거나 처음 사건을 받을 때 만든다(지연 생성). 빈 프로젝트에 빈 위키 폴더를 미리 만들지 않는다.

### 3.3 페이지 형식 [제안]

앞머리는 **한 줄에 JSON 값 하나** 로 쓴다(현행과 같다). JSON 스칼라와 배열은 YAML 로도 유효해 Obsidian 속성 패널이 읽을 수 있고, YAML 라이브러리 없이 `JSON.parse` 로 줄마다 파싱한다(새 의존성 0). Obsidian 이 중첩 객체를 어떻게 보여주는지는 **미확인**이라 앵커는 문자열 배열로 둔다.

```markdown
---
title: "하네스 CLI 종료 코드 규칙"
kind: "structure"
summary: "입력 오류는 2, 상태·권한·충돌 오류는 1, 성공은 0 으로 끝난다. validateUsage 가 저장소를 열기 전에 입력을 거른다"
status: "verified"
revision: 3
anchors: ["graph-pi@main:packages/harness/src/cli.ts#9f2c…(40hex)", "graph-pi@main:packages/harness/src/cli-help.ts#41ab…"]
supersedes: []
amends: []
updated: "2026-12-15T08:00:00.000Z"
updated_by: "sess-abc (knowledge)"
---

## 책임
…
```

| 필드 | 뜻 | 검증 |
| --- | --- | --- |
| `title` | 제목 | 비어 있지 않음, 같은 위키 안에서 정규화 제목 중복 없음 |
| `kind` | §2.4 종류 | enum |
| `summary` | 한 문장 요약. `index.md`·`STATUS.md`·검색 결과에 쓴다 | 1줄, 20~200자(값은 제안), 금지 시작어 없음(§4.8) |
| `status` | `draft` \| `verified` \| `archived` | `verified` 는 앵커 1개 이상 |
| `revision` | 판 번호. 쓸 때마다 +1 | CLI 가 매긴다 |
| `anchors` | `<repoKey>@<브랜치>:<저장소 기준 경로>#<git blob id>` | blob id·브랜치는 CLI 가 채운다. Root 는 브랜치가 메인 브랜치여야 한다 |
| `supersedes` | 이 페이지가 대체한 slug | 같은 위키에 존재 |
| `amends` | (Group 만) 이 페이지가 바꾸는 Root slug | Root 에 존재. Root 페이지에서는 빈 배열이어야 한다 |
| `updated`, `updated_by` | 마지막 쓰기 시각·작성자 | CLI 가 채운다 |

- slug 는 `[a-z0-9-]+` 다(현행 규칙 재사용). 예약 slug: Group 의 `work`.
- `repoKey` [제안]: 프로젝트 기록 `repos[].path` 의 폴더 이름(basename)을 소문자로 쓴다. 같은 이름이 둘 이상이면 프로젝트 기록 순서대로 `-2`, `-3` 을 붙인다. 절대 경로를 앵커에 넣으면 PC 나 경로가 바뀔 때 깨지기 때문이다. 저장소를 프로젝트에서 빼면 그 repoKey 의 앵커는 lint `anchor-repo-missing` 이 된다.
- 앵커 파싱: git 브랜치 이름에는 `:` 가 들어갈 수 없다(`git check-ref-format` 규칙). 그래서 첫 `@` 뒤 첫 `:` 까지가 브랜치다. blob id 는 마지막 `#` 뒤 40(또는 SHA-256 저장소면 64) 자리 16진수다.
- 현행의 `module`, `level`, `repo`, `verified_commit`, `source_files`, `related_pages` 는 없앤다. `kind`·`summary`, `anchors`, 본문 링크가 대신한다.

## 4. 쓰기 모델

### 4.1 누가 어떤 경로로 [결정 + 제안]

```mermaid
flowchart LR
  subgraph Group[그룹]
    GM[구현자·리뷰어·설계자·허브 등] -- wiki request --group --> GE[(Group events)]
    GK[그룹 지식 관리자들] -- write/archive/resolve --group --> GS[Group Wiki]
    GK -- wiki request (Root 에 남길 것) --> RE
  end
  subgraph Merge[Merge 그룹]
    MG[병합자] -. 읽기 --group 대상 .-> GS
    MG -- wiki request (Root) --> RE
    MH[Merge 허브] -- command reflect --> App
  end
  subgraph Project[프로젝트]
    B[봇·질의자] -- wiki request --> RE[(Root events)]
    RK[프로젝트 전용 지식 관리자 1개] -- write/archive/resolve/reflected --> RS[Root Wiki]
    RK -. 읽기 .-> GS
  end
  App[앱] -- group created/merged/deleted 사건 --> RE
  App -- 반영 대기 say --> RK
  B -- Root KR 알림 say --> RK
  X[모든 역할] -. 위키 파일 직접 쓰기 .-x Guard[가드 차단]
```

- [결정] Group Wiki 는 그 그룹의 지식 관리자만 쓴다. Root Wiki 는 프로젝트 전용 지식 관리자만 쓴다. 다른 역할(병합자 포함)은 KR 을 보낸다.
- [결정] 지식 관리자는 여러 세션이 동시에 있을 수 있다. 충돌은 `--base-revision` 으로 막는다(§4.3). 그룹 지식 관리자가 여럿이거나, 다른 그룹의 `work` 쓰기가 Root `STATUS.md` 를 다시 렌더링하는 경우가 여기에 해당한다. [결정] Root 를 쓰는 프로젝트 전용 지식 관리자는 세션 하나지만, 사람이 Obsidian 에서 고친 파일과의 충돌을 위해 같은 검사를 적용한다.
- [결정] 사람 승인은 없다. 모든 변경은 사건·스냅숏으로 기록되고 되돌릴 수 있다(§4.4).
- 그룹 지식 관리자가 Root 에 바로 남겨야 할 것(예: 메인 브랜치에 이미 있는 구조를 발견)은 Root 로 KR 을 보낸다(`wiki request` 에 `--group` 없이).

### 4.2 권한 집행 [제안]

| 겹 | 무엇 | 현행 대비 |
| --- | --- | --- |
| 1. 에이전트 런타임도구 인자 | `src/main/pi/launch.ts` `ROLE_ARGS` | 변화 없음 |
| 2. 가드 확장 | 위키 경로(Root·Group 모두) 직접 쓰기 차단, 비지식 역할의 `wiki write\|archive\|resolve\|reflected` bash 차단 | 정규식에 `archive`·`reflected` 추가, 경로 판정을 `root/wiki`·`group_*/wiki` 두 형태로 |
| 3. CLI 작성자 검사 | `GRAPH_PI_ROLE=knowledge` 이고 `GRAPH_PI_SESSION_ID` 가 **대상 위키**의 `writers.json` 에 있어야 함 | `--writer` 를 없애고 앱이 넣는 환경변수로 바꾼다 |

- 작성자 등록: 그룹 지식 관리자는 지금처럼 `create-session --role knowledge` 때 앱이 등록하되, 대상이 그 그룹의 Group Wiki `writers.json` 이 된다. 프로젝트 전용 지식 관리자는 앱이 그 세션을 만들 때(§4.5.3) Root `writers.json` 에 등록한다. 그래서 그룹 지식 관리자는 Root 를, 다른 그룹의 Group Wiki 를 쓸 수 없다. 병합자는 어느 `writers.json` 에도 들어가지 않는다.
- [사실] `toShellCommand` 는 지금 `GRAPH_PI_DATA_DIR`·`GRAPH_PI_ROLE` 만 넣는다. `GRAPH_PI_SESSION_ID` 를 추가한다.
- 한계: 환경변수와 플래그는 같은 셸 안에서 바꿀 수 있다. 실수를 막는 협조적 장치이지 보안 경계가 아니다(§15, 현행과 같다).

### 4.3 동시성 [결정 + 제안]

- **위키마다 잠금 파일 하나로 쓰기를 직렬화한다.** `fs.open('.wiki/lock', 'wx')` 로 만들고 pid·시각을 적는다. 이미 있으면 100ms 간격으로 최대 5초 재시도하고, 30초보다 오래된 잠금은 버려진 것으로 보고 지운다(시간 값은 제안). 잠금 안에서 판 확인 → 스냅숏 → 페이지 → 사건 → 인덱스 → 생성물 순서로 한다.
- **판 번호로 낙관적 동시성 검사를 한다** [결정: 여러 지식 관리자 허용]. `wiki write`·`wiki archive` 는 `--base-revision N` 이 **필수**다(빠지면 exit 2). N 이 현재 판과 다르면 exit 1 `conflict` 로 거절하고 덮어쓰지 않는다. 새 페이지는 `0` 이다.
- **잠금 순서**: Group `work` 페이지를 쓰면 Root `STATUS.md` 도 다시 렌더링해야 한다. 이때 Group 잠금을 잡은 상태에서 Root 잠금을 잡는다. Root 쪽 작업은 Group 잠금을 잡지 않으므로 순환 대기가 생기지 않는다. Root 잠금을 5초 안에 못 잡으면 Group 쓰기는 성공으로 끝내고 `STATUS.md` 는 다음 Root 쓰기·`wiki status`·`wiki lint` 때 다시 렌더링한다(출력 끝에 `note: STATUS.md 갱신을 미뤘습니다`).
- [근거] SQLite WAL 은 쓰기 1개만 허용한다([wal](https://www.sqlite.org/wal.html)). 원본이 파일이므로 직렬화 지점은 잠금 파일에 둔다. `search.sqlite` 는 잠금 안에서만 쓴다.
- CRDT(Yjs/Automerge)는 쓰지 않는다. 충돌은 거절한 뒤 다시 읽게 하는 편이 단순하다.

### 4.4 출처와 이력 [결정 + 제안]

사건 한 줄에 다음을 남긴다. [근거] PROV-O 의 Entity / Activity / Agent 구분을 가볍게 따랐다([prov-o](https://www.w3.org/TR/prov-o/)).

```json
{"type":"write","at":"…","page":"cli-exit-codes","revision":3,"prevRevision":2,
 "by":{"sessionId":"sess-abc","role":"knowledge"},
 "reason":"KR-007 답변","kr":"KR-007","anchors":["graph-pi@main:packages/harness/src/cli.ts#9f2c…"],
 "context":{"groupId":"g1","listItemId":null}}
{"type":"group","at":"…","groupId":"g_7f3a","name":"로그인","state":"created","by":{"actor":"app"}}
```

- 사건 종류: `write`, `archive`, `request`, `resolve`, `group`(state = `created`·`merged`·`reflected`·`deleted`). `group` 은 Root 에만 쓴다.
- [결정] 덮어쓰기 직전 판은 `history/<slug>/<rev>.md` 에 그대로 복사하고 **지우지 않는다**. 판 사이 diff 와 되돌리기는 이 파일로 한다. 되돌리기도 새 판을 쓰는 것이다(`wiki write --body-file history/…`). 이력이 거꾸로 사라지지 않는다.
- `archive` 는 파일을 지우지 않고 `status: archived` 로 바꾼다. 검색 기본 결과에서 뺀다.

### 4.5 병합과 Root 반영 흐름 [결정 + 제안]

[결정] 사용자가 봇에게 병합을 요청하면 봇은 새 프리셋 **Merge** 로 병합 전용 그룹을 새로 만든다. Merge 그룹의 허브가 대상 그룹의 git merge, 충돌 해결, 검증, Root 반영 요청까지 맡는다. 병합과 충돌 해결은 새 고정 역할 **병합자**(`merger`)가 하고, Root 반영은 **프로젝트 전용 지식 관리자 세션 하나**가 한다. 이 세션은 프로젝트를 만들 때 앱이 만들고 프로젝트가 끝날 때까지 다시 쓴다([결정 D25]). 반영이 끝나면 대상 그룹과 Merge 그룹을 지울지 사용자에게 묻는다.

[사실] 지금은 봇이 bash 로 `git merge` 를 하고 앱은 병합을 모른다(§1.1). 아래 설계는 이 규칙을 바꾼다(§4.5.6).

```mermaid
sequenceDiagram
  participant U as 사용자
  participant Bot as 봇
  participant App as 앱
  participant MH as Merge 허브
  participant MG as 병합자
  participant RK as 프로젝트 전용 지식 관리자
  participant CLI as wiki CLI
  U->>Bot: "로그인 그룹을 main 에 병합해"
  Bot->>App: command create-group --preset merge --target 로그인 --value 병합-로그인
  App->>MH: Merge 그룹·허브 생성(첫 컨텍스트: 대상 그룹·워크트리·브랜치)
  MH->>App: command create-session --role merger --repo <저장소>
  App->>MG: 병합 워크트리(메인 브랜치에서 분기, [결정 D23])와 세션
  MG->>CLI: wiki search/read --group <대상>(대상 Group Wiki 읽기)
  MG->>MG: git merge <대상 브랜치> → 충돌 해결 → 검증 명령
  MG->>CLI: wiki request (Root, 충돌 해결로 생긴 지식)
  MG->>MH: say 결과(병합 커밋·검증 결과)
  MH->>MH: git -C <본 체크아웃> merge --ff-only <병합 브랜치>(실패하면 병합자가 메인 브랜치를 다시 병합, §4.5.2)
  MH->>CLI: wiki lint --project P --file-requests (Root stale → KR)
  MH->>App: command reflect
  App->>CLI: Root group 사건 state=merged(대상 그룹, Merge 허브 세션 id)
  App->>RK: say "반영 대기 있음"(세션은 프로젝트 생성 때 이미 있음. 터미널이 없으면 같은 id 로 다시 띄움)
  RK->>CLI: wiki status --pending (가장 오래된 것부터 하나씩)
  RK->>CLI: wiki read/search --group <대상> → wiki write (Root) … → wiki reflected
  RK->>MH: say --to <Merge 허브 세션 id> "반영 완료"
  MH->>U: ask "대상 그룹과 Merge 그룹을 지울까요?"
  MH->>Bot: say (사용자가 승인하면) 삭제 요청([결정 D24])
  Bot->>App: command remove-group --target 로그인, 이어서 --target 병합-로그인
```

#### 4.5.1 Merge 프리셋 [결정 + 제안]

- [결정] Merge 는 Feature·Loop·Manual 과 나란히 놓이는 네 번째 프리셋이다. 봇은 프리셋을 부르기만 하고 git 병합을 하지 않는다.
- 계약 변경 [제안]:
  - `PresetKind = 'feature' | 'loop' | 'manual' | 'merge'`, `PRESET_KINDS` 에 `'merge'` 를 더한다(`src/shared/contract/app.ts`).
  - `PRESETS` 에 `{ id: 'merge', name: 'Merge', required: false, flow: ['대상 확인', '병합·충돌 해결', '검증·메인 반영', 'Root 위키 반영', '정리 질문'] }` 를 더한다(`desc`·`placeholder` 문구는 목업에서 정한다).
  - 그룹 기록에 `mergeTarget: { groupId: string } | null` 을 더한다(`src/main/state/groups.ts`). Merge 그룹만 값이 있다. 앱이 `reflect`·삭제 질문에서 대상 그룹을 찾는 데 쓴다.
- 봇 명령 [제안]: `command --project P --action create-group --value <Merge 그룹 이름> --preset merge --target <대상 그룹 이름> [--prompt "<사용자 요청 원문>"]`.
  - `--target` 은 **필수**다. 지금 `create-group` 은 `target` 을 쓰지 않으므로(§1.1) 그 필드를 대상 그룹 이름으로 쓴다.
  - `--prompt` 는 선택이다. 사용자가 덧붙인 조건(검증할 명령, 병합할 저장소 일부 등)을 그대로 넣는다. 대상 그룹 하나로 할 일이 정해지므로 첫 프롬프트를 필수로 두지 않는다.
  - 그룹 이름은 봇 지시문에서 `병합-<대상 그룹 이름>` 으로 짓게 한다. 이름 검사는 기존 `validateGroupName` 이다.
- `planCreateGroup` 검사 [제안] — 실패하면 명령 `failed` 와 한국어 한 줄 오류:

  | 조건 | 오류 문구(제안) |
  | --- | --- |
  | `--target` 이 비어 있음 | `Merge 프리셋은 --target 으로 대상 그룹을 정해야 합니다.` |
  | 같은 프로젝트에 그 이름의 그룹이 없음 | `대상 그룹이 없습니다: <이름>` |
  | 대상이 Merge 그룹 | `Merge 그룹은 병합 대상이 될 수 없습니다.` |
  | 대상을 가리키는 Merge 그룹이 이미 있음 | `이미 병합 중입니다: <Merge 그룹 이름>` |
  | 대상 그룹에 워크트리가 없음 | `대상 그룹에 병합할 워크트리가 없습니다.` |

- Merge 허브의 첫 컨텍스트 [제안]: 기존 `HubContext` 에 `mergeTarget: { groupId; name; worktrees: { repo: string; branch: string }[] } | null` 을 더한다. 앱이 그룹 기록의 `worktreeIds` 와 앱 worktree 목록(네이티브 git worktree)에서 저장소·브랜치를 채운다. 허브가 브랜치를 찾으려고 따로 조회하지 않게 하려는 것이다.
- Merge 허브의 단계(`PRESET_STEPS.merge`) [제안]:
  1. 첫 컨텍스트의 대상 그룹·저장소·브랜치를 확인한다. 사용자 조건(`--prompt`)이 흐름과 어긋나면 `ask` 로 묻는다.
  2. 대상 워크트리가 있는 저장소마다 `create-session --role merger --repo <저장소>` 로 병합자를 만들고, 대상 브랜치·검증 조건을 보낸다.
  3. 병합자의 보고(병합 커밋·검증 결과)를 받는다. 실패면 §4.5.4 의 실패 처리.
  4. 모든 저장소의 병합 브랜치가 검증을 통과하면 저장소마다 `git -C <본 체크아웃> merge --ff-only <병합 브랜치>` 로 메인 브랜치를 갱신한다. 병합자는 메인 브랜치에서 만든 새 병합 워크트리에서 일하고([결정 D23]), `--ff-only` 가 실패하면 §4.5.2 의 "다시 병합" 을 따른다.
  5. `wiki lint --project P --file-requests` 를 실행한다([결정] 병합 후 lint 가 KR 자동 생성).
  6. `command --group <Merge 그룹> --action reflect` 로 Root 반영을 요청한다.
  7. 프로젝트 전용 지식 관리자의 "반영 완료" 를 받으면 `ask` 로 삭제를 묻는다(§4.5.5).
- Merge 그룹에서 허브가 만들 수 있는 역할 [결정 D26]: 병합자와 질의자만. Merge 그룹에는 지식 관리자를 만들지 않는다(§2.2).
  - 검사 위치 [제안]: 앱이 허브의 `command` 를 처리하는 `src/main/harness/create-commands.ts` 의 `create-session` 계획 단계(역할 해석 직후, 워크트리를 만들기 전). 그룹 기록의 `preset === 'merge'` 이고 역할이 `merger` 가 아니면 명령 `failed`, 문구 `Merge 그룹에서는 병합자와 질의자만 만들 수 있습니다.` 다. [사실] 질의자는 `create-session` 이 아니라 `create-query` 로 만들므로(`create-commands.ts:143-145`) `create-query` 는 그대로 둔다. 하네스 CLI 는 그룹 프리셋을 모르므로 CLI 에서는 검사하지 않는다.
  - 허브 지시문(`PRESET_STEPS.merge`)에도 같은 제한을 적어, 검사는 실수를 막는 두 번째 칸이 되게 한다.

#### 4.5.2 병합자 역할 [결정 + 제안]

| 항목 | 설계 |
| --- | --- |
| 이름 | `SessionRole` 에 `'merger'`, 표시 이름 `병합자`([결정]) |
| 만들 수 있는 곳 | Merge 그룹에서만. 다른 프리셋 그룹에서 `create-session --role merger` 는 `병합자는 Merge 그룹에서만 만들 수 있습니다.` 로 실패. `--item` 경로 검사에서는 `knowledge` 처럼 항상 허용(`create-commands.ts:180` 의 허용 목록에 더함) |
| 책임 | 대상 브랜치를 병합 브랜치에 병합, 충돌 해결, 검증 명령 실행, 결과 보고. 기능 추가·리팩터링은 하지 않는다. 충돌을 기계적으로 풀 수 없으면(양쪽 의도가 다름) 고치지 않고 허브에 묻는다 |
| 에이전트 런타임 인자(`ROLE_ARGS`) | `['--no-mcp']`. 충돌 해결에 `edit`·`write` 가 필요하다. 위키 파일 직접 쓰기는 가드가 막는다(§4.2) |
| 모델 슬롯 | [결정] 전용 슬롯. `RoleSlot` 에 `'merger'`, `ROLE_SLOTS` 에서 `knowledge` 다음, `emptyRoleModels` 에 추가. 설정 화면에 `병합자` 줄이 생긴다. 예전 설정 파일은 `sanitizeRoleModels` 가 빈 슬롯을 기본값(런타임 기본 모델)으로 채우므로 이전 작업이 필요 없다([사실] §1.1) |
| 지시문 | `ROLE_LABEL.merger`, `ROLE_DUTY.merger`(위 책임 + 아래 순서), `ROLE_TOOL_LIMIT.merger`(위키 직접 쓰기 금지), 새 `mergerWikiLines` |
| 위키 권한 | 대상 Group Wiki 와 Root 읽기(`wiki search/read --group <대상>`), Root 로 `wiki request`. 쓰기 없음(가드 + CLI 작성자 검사) |
| 작업 순서 | ① 대상 Group Wiki 의 `work` 페이지와 결정·구조 페이지를 읽는다 → ② 병합 워크트리에서 `git merge --no-ff <대상 브랜치>` → ③ 충돌이 있으면 위키·커밋 기록을 근거로 해결하고 해결 근거를 커밋 메시지에 남긴다 → ④ 허브가 준 검증 명령(없으면 저장소 문서의 테스트 명령)을 실행한다 → ⑤ 충돌 해결로 생긴 결정·주의점은 Root 로 `wiki request` → ⑥ 허브에 `say` 로 병합 커밋·검증 결과·KR 번호를 보고 |
| 작업 위치 | [결정 D23] 메인 브랜치에서 갈라진 새 병합 워크트리. 본 체크아웃에서는 병합하지 않는다(아래 "병합 워크트리") |

**병합 워크트리** [결정 D23 + 제안]:

- **만들기**: Merge 허브가 `create-session --role merger --repo <저장소>` 를 `--target` 없이 부르면, 앱은 기존 새 워크트리 경로를 그대로 쓴다. [사실] `executeCreateSession`(`create-commands.ts`)은 `createWorktree({ repo, name, branch: name, base: baseBranchOf(repo) ?? DEFAULT_BASE_BRANCH })` 로 만들고 `groups.linkWorktree` 로 그룹에 묶는다. `baseBranchOf` 는 §5.1 의 메인 브랜치와 같은 규칙이다. 그래서 병합 워크트리는 메인 브랜치 끝에서 갈라지고 Merge 그룹 소속이 된다. 새 코드는 없다. 워크트리·브랜치 이름은 기존 `uniqueWorktreeName` 규칙을 따른다.
- **병합·검증**: 병합자는 그 워크트리에서 `git merge --no-ff <대상 브랜치>` → 충돌 해결 → 검증을 한다. 검증 전에는 본 체크아웃(메인 브랜치)이 바뀌지 않는다.
- **메인 갱신**: Merge 허브가 `git -C <본 체크아웃> merge --ff-only <병합 브랜치>` 를 실행한다. 본 체크아웃 경로는 프로젝트 기록 `repos[].path` 다.
- **`--ff-only` 가 실패할 때(다시 병합)** [제안]:
  1. 실패 원인이 "메인 브랜치가 그사이 앞으로 나감" 이면, 허브는 병합자에게 `say` 로 "메인 브랜치를 병합 워크트리에 다시 병합하고 검증하라" 고 시킨다. 병합자는 `git merge <메인 브랜치>` → 충돌 해결 → 검증 → 보고를 다시 한다(작업 순서 ②~⑥ 재사용). 허브는 `--ff-only` 를 다시 시도한다.
  2. 같은 병합에서 다시 병합을 3번(제안 값) 해도 `--ff-only` 가 실패하면 멈추고 사용자에게 `say` 로 알린 뒤 지시를 기다린다.
  3. 실패 원인이 본 체크아웃의 미커밋 변경(덮어쓸 파일이 있음) 등 다른 것이면 다시 병합하지 않는다. git 오류 한 줄을 사용자에게 알리고 기다린다. 본 체크아웃을 강제로 정리하지 않는다.
  - 두 원인을 구분하는 방법: `git -C <본 체크아웃> merge-base --is-ancestor <메인 브랜치> <병합 브랜치>` 가 exit 1 이면 "메인 브랜치가 앞으로 나감" 이다. git 문서 기준 동작이며 이 저장소에서 실행해 보지는 않았다(**미확인**).
- **정리**: 병합 워크트리는 Merge 그룹 소속이라 Merge 그룹을 지울 때(§4.5.5 `remove-group`) 그룹의 다른 워크트리와 같이 지워진다. 병합이 실패해 사용자가 포기하면 기존 앱 UI 의 그룹 삭제로 지운다. 그룹 삭제는 워크트리는 네이티브 git worktree로 지우지만 브랜치는 따로 지우지 않는다(현행 `group-edit.ts`·`worktree:remove`). 병합 브랜치가 남아도 이미 메인 브랜치에 들어간 커밋이라 해가 없고, 이 설계도 브랜치를 따로 지우지 않는다.

영향 파일과 테스트 [사실: 파일 존재 확인 / 제안: 수정 내용]:

| 파일 | 바꿀 것 | 테스트 |
| --- | --- | --- |
| `src/shared/contract/bots.ts` | `SessionRole`·`SESSION_ROLE_LABELS`·`RoleSlot`·`ROLE_SLOTS`·`emptyRoleModels` | 타입 검사(`npm test` 의 typecheck) |
| `src/main/pi/launch.ts` | `ROLE_ARGS.merger` | `src/main/pi/launch.test.ts` |
| `src/main/state/groups.ts` | 역할 화이트리스트(`:323`), `mergeTarget` 필드 | `src/main/state/groups.test.ts` |
| `src/main/state/store.ts` | 변경 없음(`ROLE_SLOTS` 를 돈다) | `src/main/state/store.test.ts` 에 merger 슬롯 왕복·옛 파일 읽기 케이스 |
| `src/main/harness/create-commands.ts` | `SESSION_ROLE_LIST`, 병합자는 Merge 그룹에서만, Merge 그룹에서는 병합자만(D26), Merge 프리셋 검사 | `src/main/harness/create-commands.test.ts` |
| `src/main/preset.ts` | 병합자 지시문, Merge 단계, 봇·허브 병합 규칙 | `src/main/preset.test.ts` |
| `src/renderer/src/dialogs/SettingsDialog.tsx` | 라벨 `병합자` | `e2e/role-models.spec.ts`(슬롯 목록 기대값에 `merger` 추가) |

#### 4.5.3 프로젝트 전용 지식 관리자 세션 [결정 + 제안]

- [결정] 앱이 만들고 프로젝트가 끝날 때까지 다시 쓴다. 모든 Merge 허브가 이 세션 하나에 반영을 요청한다.
- **언제 만드나** [결정 D25]: 프로젝트를 만들 때 만든다. 그래서 병합 전에 쌓인 Root KR 도 바로 처리한다.
  - [사실] 프로젝트 생성(`src/main/projects/service.ts` `create`)은 기록을 만든 뒤 `startBot(project, false)` 로 봇을 띄우고, 봇 시작이 실패해도 프로젝트 생성은 실패시키지 않고 `botError` 로 돌려준다.
  - [제안] 봇 시작 바로 다음에 `ensureRootKnowledge(projectId)` 를 부른다. 실패해도 프로젝트 생성은 성공으로 두고, 기존 봇 실패와 같은 방식으로 오류 한 줄을 돌려준다(화면 표시는 목업에서 정한다). 다음 "보장" 시점에 다시 시도한다.
- **기록** [제안]: 프로젝트 기록(`Project`, `src/shared/contract/bots.ts`)에 `knowledgeSessionId: string | null`, `knowledgeTerminalId: string | null` 을 더한다. [사실] 봇이 `botSessionId`·`botTerminalId` 두 필드와 `setBot(projectId, { sessionId, terminalId })`(`src/main/state/projects.ts:41`)를 쓰므로 같은 모양으로 `setKnowledge(projectId, { sessionId, terminalId })` 를 더한다. 없는 값은 `null` 로 읽는다(새 프로젝트는 봇처럼 `null` 로 만들고 곧 채운다). [사실] 봇은 띄우기 전에 세션 id 를 먼저 저장한다(`service.ts` `startBot`). 지식 관리자도 같은 순서를 따른다.
- **만드는 방법** [제안]: 봇 시작(`startBot`)과 같은 경로로 `LaunchRequest` 를 만든다. 역할 `knowledge`, cwd `<프로젝트 작업 폴더>/root`, 지시문 `rootKnowledgeLines`, 모델 슬롯 `knowledge`. 띄우기 전에 Root `writers.json` 에 `addWikiWriter` 로 등록한다. 표시 이름은 `Bot/지식관리자` 를 제안한다. [사실] 프로젝트 질의자의 이름 전체가 `Bot/<이름>` 이고(`create-commands.ts:326`) 방 이름의 공백은 `-` 로 바뀐다(`src/main/preset.ts` `NAME_RULE_LINE`). 최종 이름은 목업에서 확인한다. 이 방 이름을 `say --to` 대상으로 쓴다. 프로젝트 삭제가 프로젝트를 지우는 중이면 봇처럼 띄우지 않는다(`PROJECT_DELETING_MESSAGE`).
- **기존 프로젝트**(이 기능 전에 만든 프로젝트, 기록 값 `null`) [제안]: 별도 이전 작업 없이 다음 "보장" 시점에 만든다. 보장 시점은 ① 봇 보장 시점과 같은 때: [사실] 앱은 `ensureBot(projectId, active)`(`service.ts:324`, `src/main/ipc.ts:724` 에서 호출)으로 봇 터미널이 없으면 다시 띄운다. 여기서 `ensureRootKnowledge` 도 함께 부른다. ② `reflect` 처리 때(§4.5.4). ③ Root KR 알림을 보낼 때 방이 없으면 — 아래 "Root KR 즉시 처리" 참고.
- **재시작** [제안]: `ensureRootKnowledge` 는 `ensureBot` 과 같은 규칙을 쓴다. 기록이 `null` 이면 새 id 로 만든다. 터미널이 살아 있으면 아무것도 하지 않는다. 터미널이 없고 세션 파일이 있으면 같은 id 로 재개한다([사실] `restartBot`·`ensureBot` 은 `sessionFileExists` 가 참이면 resume 한다). 세션 파일이 사라졌으면 새 id 로 만들고 `writers.json` 에 새 id 를 등록한다(옛 id 는 남겨도 해가 없다). 다시 띄울 때의 첫 프롬프트는 "`wiki status --pending` 과 `wiki requests --status open` 을 확인하라" 다. 그래서 앱이 꺼져 있던 동안 쌓인 반영 대기·KR 도 처리된다.
- **Root KR 즉시 처리** [제안]: Root KR 은 하네스 CLI(`wiki request`, `wiki lint --file-requests`)가 Root `events.jsonl` 에 쓴다. CLI 는 앱에 알리지 못하므로, Root KR 을 새로 만든 CLI 호출이 성공하면 기존 `say` 기록 경로로 지식 관리자 방에 `Root KR <번호 목록>` 한 건을 남긴다(호출 하나당 한 건, 중복 KR 이면 보내지 않음). [사실] 하네스 CLI 는 `say` 기록을 `buildShared` 로 만든다(`packages/harness/src/cli.ts`). 이 알림은 신호일 뿐이고, 지식 관리자는 받으면 `wiki requests --status open` 을 오래된 것부터 처리한다. 반영 대기가 있으면 반영을 먼저 한다(§7.1 순서). 방이 없거나 전달이 실패해도 KR 생성은 성공으로 끝나고(출력 끝에 `note: 지식 관리자에게 알리지 못했습니다`), 다음 재시작의 첫 프롬프트나 다음 알림에서 처리된다. 방이 없는 이름으로 `say` 했을 때 지금 앱이 어떻게 처리하는지는 **미확인**이다(구현 전 확인). Group KR 은 바뀜이 없다.
- **정리** [제안]: 프로젝트 삭제가 프로젝트의 모든 세션을 정리할 때 함께 닫는다. 따로 닫는 경로는 만들지 않는다. [사실] 프로젝트 삭제는 세션 id 를 `recordedSessionIds`(`src/main/projects/recorded.ts`, 봇 id + 질의자 + 그룹 세션)로, 터미널을 `planProjectDelete`(`src/main/projects/delete.ts:236-245`, 봇·질의자·그룹 터미널)로 모은다. 두 곳에 `knowledgeSessionId`·`knowledgeTerminalId` 를 더하면 세션 파일·실행 상태 폴더·터미널이 기존 삭제 절차로 정리된다. Root Wiki 폴더는 기존 프로젝트 폴더 삭제 규칙(`delete.ts` 의 `folderOk` 판정)을 따르며 이 설계는 바꾸지 않는다. `writers.json` 에서 id 를 따로 지우지 않는다.
- **순서대로 처리** [결정 + 제안]: 대기열을 따로 만들지 않고 Root `events.jsonl` 을 대기열로 쓴다. 상태가 `merged` 이고 그 뒤 `reflected` 가 없는 그룹이 반영 대기다. `wiki status --pending` 이 이를 `merged` 시각 순으로 보여 준다. 지시문은 "가장 오래된 하나를 반영하고 `wiki reflected` 를 한 뒤 다시 `--pending` 을 본다" 를 반복하게 한다. 앱의 `say` 는 "반영 대기가 있다" 는 신호일 뿐이라, 세션이 바쁠 때 메시지가 여러 개 쌓여도 같은 그룹을 두 번 반영하지 않는다(반영 대기 목록에서 빠지므로). 세션이 바쁜 동안 들어온 `say` 가 어떻게 전달되는지(대기 후 전달 여부)는 **미확인**이다. 전달되지 않아도 다음 `say` 나 반영 종료 후 `--pending` 확인에서 처리된다.

#### 4.5.4 반영 순서·완료 표시·실패

- **반영 지시문의 순서**(`rootKnowledgeLines`): ① `wiki status --pending` 의 첫 그룹 G 를 고른다 → ② Group `work` 페이지를 읽는다 → ③ Group 의 모든 활성 페이지를 `amends` 별로 묶는다 → ④ `amends` 가 있는 페이지는 해당 Root 페이지를 읽고 고친다. 없는 페이지는 Root 에 같은 주제가 있는지 `wiki search` 로 확인한 뒤 새로 쓰거나 합친다 → ⑤ 앵커를 메인 브랜치 기준으로 다시 단다(CLI 가 Root 쓰기에서 메인 브랜치 blob 을 계산한다) → ⑥ `work-<그룹 키>` 완료 기록을 쓴다 → ⑦ 열린 Root KR 중 이 반영으로 풀린 것(병합 후 lint KR, 병합자 KR 포함)을 `resolve` 한다 → ⑧ `wiki reflected` → ⑨ `merged` 사건의 Merge 허브 세션 id 로 `say --to <id> "반영 완료: <G>"` → ⑩ ①로 돌아간다.
- **완료 표시**: `wiki reflected --project P --group G --pages <slug…>` 가 Root 에 `group` 사건(state=`reflected`, 반영한 Root slug 목록 포함)을 남기고 `STATUS.md` 를 다시 렌더링한다. 작성자 검사는 Root `writers.json` 이다. 상태가 `merged` 가 아니면 exit 1 `반영 대기 상태가 아닙니다: <G>` 다.
- **`merged` 사건** [제안]: 앱이 `reflect` 를 처리할 때 `{"type":"group","groupId":<대상>,"state":"merged","mergeGroupId":<Merge 그룹>,"mergeHubSessionId":<id>,"by":{"actor":"app"}}` 를 Root 에 남긴다. 같은 대상에 다시 `reflect` 가 오면(이미 `merged` 이고 `reflected` 전) 사건을 더 쌓지 않고 `say` 만 다시 보낸다.
- **병합 실패**: 병합자가 충돌을 풀지 못했거나 검증이 실패하면 Merge 허브는 메인 브랜치를 갱신하지 않고, `reflect` 도 하지 않으며, 사용자에게 `say` 로 이유를 알리고 지시를 기다린다. 대상 그룹은 `STATUS.md` 에서 "진행 중" 으로 남는다.
- **반영 중 실패**: 세션이 도중에 끝나면 `reflected` 사건이 없으므로 "병합됨·반영 대기" 로 남는다. 다음 `reflect` 나 세션 재개 때 `--pending` 에 다시 나온다. 이미 쓴 Root 판은 그대로 둔다(판 번호가 이중 쓰기를 막는다).

#### 4.5.5 그룹 삭제 [결정 + 제안]

- [결정] 병합과 반영이 끝나면 대상 그룹과 Merge 그룹을 지울지 사용자에게 묻는다. [제안] Merge 허브가 "반영 완료" 를 받으면 `ask` 로 묻는다. 질문에는 두 그룹 이름과 "반영된 그룹 위키도 함께 지워집니다" 를 넣는다.
- **승인 뒤 실행 경로** [결정 D24]: Merge 허브가 사용자의 승인을 받으면 봇에게 `say --to Bot` 으로 알리고, 봇이 새 action `remove-group` 으로 지운다. Merge 그룹을 지우면 Merge 허브도 닫히므로 허브가 스스로 지우지 않고 프로젝트 범위의 봇이 지운다. 사용자가 거절하면 Merge 허브는 봇에게 알리지 않고 끝난다(두 그룹은 앱 UI 로 나중에 지울 수 있다).
  - Merge 허브가 봇에게 보내는 문구 [제안]: `삭제 승인됨: <대상 그룹>, <Merge 그룹>`. 봇 지시문은 "Merge 허브에서 이 문구를 받았을 때, 또는 사용자가 봇 대화에서 직접 삭제를 요청했을 때만 `remove-group` 을 쓴다" 다.
  - 명령 [제안]: `command --project P --action remove-group --target <그룹 이름>`. 대상 그룹, Merge 그룹 순서로 한 번씩 부른다. 프로젝트 범위 명령이라 `--group` 은 쓰지 않는다(허브는 부를 수 없다. 부르면 `remove-group 은 봇만 쓸 수 있습니다.`).
  - 앱 동작 [제안]: ① 아래 검사 → ② 그 그룹의 워크트리를 하나씩 기존 `removeGroupWorktree`(`src/main/projects/worktree-remove.ts`)로 지운다(강제 삭제 없음, 첫 실패에서 멈춤) → ③ 기존 그룹 삭제(`src/main/projects/group-edit.ts` `remove`) → ④ Root `group` 사건(state=`deleted`, Merge 그룹 제외). [사실] 앱 UI 의 그룹 삭제도 워크트리를 먼저 지우고(`src/renderer/src/dialogs/group-delete.ts`, 첫 실패에서 멈춤) 그룹을 지운다. `remove` 는 워크트리를 지우지 않으므로 ②가 필요하다. 이 순서를 한 함수로 묶어 UI 와 봇이 같이 쓸지는 구현 때 정한다(동작은 같다).
  - 대상 제한 검사 [제안] — 실패하면 명령 `failed` 와 한국어 한 줄 오류:

    | 조건 | 오류 문구(제안) |
    | --- | --- |
    | `--target` 이 비어 있음 | `--target 으로 지울 그룹을 정해야 합니다.` |
    | 그 이름의 그룹이 없음 | `그룹을 찾을 수 없습니다.`([사실] 기존 `GROUP_MISSING_MESSAGE`) |
    | Merge 그룹도 아니고, 어느 Merge 그룹의 `mergeTarget` 도 아님 | `병합이 끝난 그룹과 Merge 그룹만 지울 수 있습니다.` |
    | 대상 그룹(Merge 그룹이면 그 `mergeTarget`)이 반영 완료가 아님(아래 `isReflected`) | `아직 Root 위키에 반영되지 않았습니다: <대상 그룹>` |
    | 프로젝트 삭제 중 | `프로젝트를 삭제하는 중입니다.`([사실] 기존 `GROUP_PROJECT_DELETING_MESSAGE`) |
    | 워크트리 삭제 실패(미커밋 변경 등 네이티브 git worktree 거절) | `워크트리를 지우지 못했습니다: <경로> — <이유>`. 그룹은 지우지 않는다. 봇은 이 문구를 사용자에게 전한다 |

  - Merge 그룹은 대상 그룹을 먼저 지워도 자기 기록의 `mergeTarget.groupId` 와 Root 사건으로 검사하므로 순서대로 지워진다. 반영 완료는 하네스 공개 함수 `isReflected(rootWikiDir, groupId)`(§8)로 판정한다: Root 사건에서 그 그룹의 `merged`·`reflected` 사건 중 마지막이 `reflected` 이면 참이다. `created`·`deleted` 는 보지 않으므로 대상 그룹을 먼저 지워도 참으로 남고, 같은 그룹이 다시 병합되면 새 `merged` 때문에 거짓이 된다. 삭제 미리보기의 `unreflectedWiki` 도 같은 함수를 쓴다.
  - 한계: "사용자가 승인했다" 는 앱이 기계적으로 확인하지 않는다. [사실] `ask` 답은 `QuestionRecord.answer` 로 남지만(`src/shared/contract/harness.ts`) 자유 문구라 어느 질문이 삭제 승인인지 앱이 알 수 없다. 앱은 "병합·반영이 끝난 두 그룹만" 으로 대상을 좁히고, 승인 여부는 허브·봇 지시문에 맡긴다(§15 협조적 장치).
- [결정] 반영된 Group Wiki 는 그룹 삭제 때 함께 지운다. [사실] 현재 코드의 그룹 삭제가 그룹 폴더를 통째로 지우므로 Group Wiki 도 함께 지워진다(ADR-0018). 앱은 삭제 직후 Root 에 `group` 사건(state=`deleted`)을 남긴다(Merge 그룹 제외).
- **반영되지 않은 그룹 삭제** [결정 D18]: 삭제 미리보기에 경고만 보인다. [제안] `GroupDeletePreviewResult` 의 성공 값에 `unreflectedWiki: boolean` 을 더한다. 값은 "그 그룹의 Group Wiki 에 활성 페이지가 하나 이상 있고, `isReflected` 가 거짓이다" 이다. 참이면 삭제 확인에 `이 그룹의 위키는 아직 Root 위키에 반영되지 않았습니다. 삭제하면 그룹 위키도 함께 지워집니다.`(문구는 목업에서 확정)를 보인다. 삭제를 막지는 않는다.

#### 4.5.6 봇·허브 병합 규칙 변경 [결정 + 제안]

- [[30-specs/SPEC-bots]] §6 과 결정 6 의 "봇이 승인으로 보고 저장소에서 `git merge` 를 한다" 를 "봇은 Merge 프리셋으로 병합 그룹을 만든다. git 병합·충돌 해결·검증은 Merge 그룹이 한다" 로 바꾼다. "병합은 사용자가 요청할 때만" 은 유지한다. 충돌 시 `git merge --abort` 후 허브에 넘기는 규칙(Q-A18)은 병합자의 충돌 해결로 바뀐다.
- `MERGE_RULE_LINES` 를 나눈다 [제안]:
  - 봇: `병합은 사용자가 요청했거나 승인한 뒤에만 한다. 직접 git merge 를 하지 않고 create-group --preset merge --target <그룹> 으로 Merge 그룹을 만든다.`
  - Feature·Loop·Manual 허브: 그룹 안 워크트리 사이 병합 규칙은 그대로 두고, `메인 브랜치로의 병합은 하지 않는다. 사용자가 원하면 봇에게 say --to Bot 으로 알린다.` 를 더한다.
  - Merge 허브: §4.5.1 단계. 병합은 병합 워크트리에서만 하고, 메인 브랜치 갱신은 `--ff-only` 로만 한다(§4.5.2). 그룹 삭제는 스스로 하지 않고 사용자가 승인하면 봇에게 알린다(§4.5.5).
  - 봇(삭제): `Merge 허브가 "삭제 승인됨" 을 알려 오거나 사용자가 직접 요청했을 때만 remove-group 으로 대상 그룹, Merge 그룹 순서로 지운다.`
- [제안] 봇·허브의 에이전트 런타임 인자(`--exclude-tools read,edit,write`)는 바꾸지 않는다. Merge 허브의 `git merge --ff-only` 는 지금 허용된 "git 상태/병합 명령" 범위다.

### 4.6 작성 품질 체계 [제안]

[결정] 약한 모델이 써도 강한 모델과 비슷한 결과가 나오도록 템플릿·체크리스트·기계 검사·금지 패턴·예시를 둔다.

근거와 한계:

- [근거] Karpathy 는 스키마 문서(CLAUDE.md·AGENTS.md 같은 규칙 파일)가 LLM 을 "규율 있는 위키 관리자" 로 만드는 핵심 설정이라고 한다([gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)). 이 설계의 `SCHEMA.md` 가 그 층이다.
- [근거] Claude Code 문서는 메모리 파일이 규칙 **강제 수단이 아니라고** 명시한다([memory](https://code.claude.com/docs/en/memory)). 그래서 규칙을 문서로만 두지 않고 CLI 쓰기 거절과 lint 로 기계 집행한다.
- [근거] A-MEM 은 노트마다 정해진 속성(문맥·키워드·태그·링크)을 채운다([arXiv 2502.12110](https://arxiv.org/abs/2502.12110)). kind 별 필수 절이 같은 역할을 한다.
- 근거 공백: "템플릿·체크리스트가 약한 모델의 위키 품질을 강한 모델 수준으로 올린다" 는 직접 근거는 조사 보고서에 **없다**. 그래서 §12 에서 모델별 lint 위반 수와 체크리스트 통과율로 측정한다.

구성 요소와 집행 지점:

| 요소 | 내용 | 어디서 집행 |
| --- | --- | --- |
| 템플릿 | kind 별 필수·선택 절 제목과 각 절에 쓸 것(부록 A) | `wiki template --kind K` 가 빈 본문을 출력. `SCHEMA.md` 에 전부 렌더링 |
| 쓰기 체크리스트 | 쓰기 전 확인 10항목(§4.7) | 지식 관리자 지시문과 `SCHEMA.md`. `wiki write` 출력 끝에 위반 항목 경고 |
| 기계 검사 | 규칙 id·방법·실패 문구(§4.8) | 등급 E 는 `wiki write` 가 거절(exit 2). 등급 W 는 `wiki write` 경고 + `wiki lint` 보고 |
| 금지 패턴 | 추측어, 빈 절, 자리표시자, 근거 없는 코드 경로 등(§4.8) | 위와 같음 |
| 예시 | 좋은 예·나쁜 예 쌍(§4.9) | `SCHEMA.md` 와 지식 관리자 지시문 |

**단일 기준**: kind 목록, 필수 절, 절별 안내, 검사 규칙의 매개변수는 `packages/harness/src/wiki/kinds.ts` 의 상수 `KIND_SPECS` 하나에 둔다. `SCHEMA.md` 렌더링, `wiki template` 출력, `wiki write` 검사, `wiki lint` 가 모두 이 상수를 읽는다. 그래서 문서의 규칙과 실제 검사가 어긋날 수 없다. `howto` 를 더한 9종(D16)도 `KIND_SPECS` 에 한 항목을 넣으면 `SCHEMA.md` 의 kind 표·템플릿 절과 `howto-steps` 규칙 설명이 함께 렌더링된다.

### 4.7 쓰기 체크리스트 [제안]

지식 관리자 지시문과 `SCHEMA.md` 에 그대로 넣는다.

1. `wiki search` 로 같은 주제의 페이지가 이미 있는지 찾았다. 있으면 새로 만들지 않고 그 페이지를 고친다.
2. `wiki read` 로 최신 판을 읽고 그 `revision` 을 `--base-revision` 으로 넘긴다.
3. `wiki template --kind <kind>` 의 절 제목을 그대로 쓴다. 제목을 바꾸거나 빼지 않는다.
4. 페이지 하나에 주제 하나다. 두 주제면 두 페이지로 나누고 서로 링크한다.
5. `summary` 는 "무엇이 어떻다" 한 문장이다. "이 문서는" 으로 시작하지 않는다.
6. 코드에 대한 주장마다 그 파일을 `--anchor` 로 단다. 본문에 적은 코드 경로는 모두 앵커에 있다.
7. 확인한 것만 쓴다. 모르는 것은 `## 미정`(있는 kind) 또는 `wiki resolve --unknown` 에 적고, 추측어를 쓰지 않는다.
8. 이름·경로·명령·오류 문구는 원문 그대로 백틱으로 감싼다.
9. 관련 페이지를 `[[slug]]` 로 하나 이상 링크한다(`term` 은 쓰는 곳 페이지).
10. 쓴 뒤 `wiki lint --page <slug>` 가 `ok lint issues=0` 인지 확인한다.

### 4.8 기계 검사 규칙과 금지 패턴 [제안]

등급 E 는 `wiki write` 가 거절한다(exit 2, 페이지·사건 모두 쓰지 않는다). 등급 W 는 쓰기는 하되 출력에 `warn\t<규칙>\t<문구>` 줄을 붙이고, `wiki lint` 가 보고한다. `--file-requests` 로 KR 을 만드는 규칙은 표의 "KR" 열이 O 인 것뿐이다.

| 규칙 id | 등급 | 방법 | 실패 문구(한국어 한 줄) | KR |
| --- | --- | --- | --- | --- |
| `front-matter` | E | 앞머리 각 줄이 `<key>: <JSON>` 으로 파싱되고 필수 필드가 있는지 | `앞머리 형식이 잘못됐습니다: <필드>` | — |
| `kind-unknown` | E | `kind` 가 `KIND_SPECS` 키인지 | `알 수 없는 종류입니다: <kind>. wiki template 로 목록을 보세요` | — |
| `missing-section` | E | 본문 `^## (.+)$` 제목 목록에 kind 의 필수 절이 모두 있는지 | `필수 절이 없습니다: '## <절>'. wiki template --kind <kind> 를 보고 채우세요` | — |
| `empty-section` | E | 필수 절 제목 다음 줄부터 다음 제목까지 공백·빈 줄뿐인지 | `필수 절이 비어 있습니다: '## <절>'` | — |
| `placeholder` | E | 백틱 밖에 템플릿 자리표시자 `<…>`(`<[^<>\n]{1,40}>`), `TODO`, `TBD`, `???`, `…(작성)` 이 남았는지 | `채우지 않은 자리표시자가 있습니다: <발췌>` | — |
| `summary-shape` | E | `summary` 가 한 줄, 20~200자인지 | `summary 는 20~200자 한 줄이어야 합니다: 지금 <n>자` | — |
| `summary-generic` | E | `summary` 가 `이 문서는`·`이 페이지는`·`본 문서`·`This page` 로 시작하는지 | `summary 는 내용을 바로 말해야 합니다. '이 문서는' 으로 시작하지 마세요` | — |
| `verified-no-anchor` | E | `status=verified` 인데 앵커 0개 | `verified 페이지는 앵커가 하나 이상 있어야 합니다` | — |
| `root-anchor-branch` | E | Root 페이지 앵커의 브랜치가 메인 브랜치가 아닌지 | `Root 위키 앵커는 메인 브랜치(<branch>) 기준이어야 합니다` | — |
| `root-links-group` | E | Root 본문 링크가 `group_` 경로를 가리키는지 | `Root 위키는 그룹 위키를 링크할 수 없습니다: <링크>` | — |
| `amends-in-root` | E | Root 페이지 `amends` 가 비어 있지 않은지 | `amends 는 그룹 위키에서만 씁니다` | — |
| `hedge` | W | 백틱·인용 밖 문장에 추측어(`아마`, `것 같다`, `추정`, `듯하다`, `probably`, `maybe`, `I think`) | `추측 표현이 있습니다: <발췌>. 확인한 것만 쓰고 모르는 것은 '## 미정' 에 적으세요` | — |
| `unanchored-path` | W | 백틱 안 저장소 경로 형태(`[\w.-]+/[\w./-]+\.\w+`)가 앵커 경로에 없음 | `앵커 없는 코드 경로입니다: <경로>. --anchor 로 다세요` | — |
| `no-link` | W | 본문 위키링크 0개(`work` 는 `## 바뀐 지식` 에 1개 이상) | `다른 페이지로 가는 링크가 없습니다` | — |
| `duplicate-title` | W | 같은 위키에서 정규화(소문자·공백 제거) 제목이 같은 활성 페이지 | `제목이 같은 페이지가 있습니다: [[<slug>]]` | — |
| `long-page` | W | 본문 300줄 초과(값은 제안) | `페이지가 깁니다(<n>줄). 주제를 나누세요` | — |
| `work-state` | W | `work` 페이지 `## 상태` 첫 줄이 `진행 중`·`병합됨`·`중단`·`완료` 중 하나로 시작하지 않음 | `## 상태 첫 줄은 진행 중·병합됨·중단·완료 중 하나여야 합니다` | — |
| `howto-steps` | W | `howto` 페이지 `## 절차` 에 번호 목록(`^\d+\. `)이 없거나 백틱 명령이 하나도 없음 | `## 절차 는 번호 목록과 백틱으로 감싼 명령으로 씁니다` | — |
| `stale` | W | 앵커 blob 이 기준 ref 의 현재 blob 과 다름(§5) | `근거 파일이 바뀌었습니다: <path>` | O |
| `anchor-missing` | W | 앵커 경로가 기준 ref 에 없음 | `근거 파일이 없습니다: <path>` | O |
| `anchor-repo-missing` | W | 앵커 repoKey 가 프로젝트 저장소에 없음 | `프로젝트에 없는 저장소입니다: <repoKey>` | O |
| `ref-missing` | W | Group 앵커의 브랜치가 없음(병합 후 삭제 등) | `브랜치가 없습니다: <branch>` | — |
| `broken-link` | W | 링크 대상 slug 가 없음 | `없는 페이지를 링크합니다: [[<slug>]]` | O |
| `orphan` | W | 다른 활성 페이지에서 오는 링크 0개(`work` 제외) | `이 페이지를 링크하는 페이지가 없습니다` | — |
| `conflict` | W | 본문에 `> [!conflict]` 블록 | `해소되지 않은 모순이 있습니다` | O |
| `superseded-active` | W | `supersedes` 대상이 `archived` 가 아님 | `대체된 페이지가 아직 활성입니다: [[<slug>]]` | — |
| `main-unknown` | W | 메인 브랜치를 알아낼 수 없음(§5.1) | `메인 브랜치를 알 수 없습니다: <repoKey>` | — |

- 정규식은 위키 본문(앞머리 제외)에 줄 단위로 적용하고, 펜스 코드 블록 안은 `unanchored-path` 외에는 검사하지 않는다.
- 등급과 임계값(20·200자, 300줄)은 제안 값이다. 평가(§12)에서 오탐이 많으면 `KIND_SPECS` 에서 조정한다.

### 4.9 좋은 예·나쁜 예 [제안]

`SCHEMA.md` 의 "예시" 절에 다음 쌍을 넣는다.

**summary**

- 나쁨: `이 문서는 CLI 의 종료 코드에 대해 설명합니다.` (`summary-generic`)
- 좋음: `입력 오류는 2, 상태·권한·충돌 오류는 1, 성공은 0 으로 끝난다.`

**근거 없는 주장**

- 나쁨: `검색은 아마 SQLite 를 쓰는 것 같다.` (`hedge`, 앵커 없음)
- 좋음: `검색은 \`node:sqlite\` 의 FTS5 trigram 인덱스를 쓴다.` + `--anchor graph-pi@packages/harness/src/wiki/search.ts`

**자리표시자와 빈 절**

- 나쁨:

  ```markdown
  ## 원인
  <원인을 적는다>
  ## 해결 또는 우회
  ```

- 좋음:

  ```markdown
  ## 원인
  워크트리 목록의 `branch` 가 `refs/heads/` 접두어와 함께 돌아와 비교가 어긋났다.
  ## 해결 또는 우회
  `baseBranchOf` 가 `refs/heads/` 를 떼고 비교한다.
  ```

**한 페이지 한 주제**

- 나쁨: `term` 페이지 "KR" 에 KR 의 정의, `wiki request` 사용법, 해결 절차를 모두 적는다.
- 좋음: `term` 페이지 "KR" 은 정의와 쓰는 곳만 적고, 절차는 `feature` 페이지 [[wiki-request-flow]] 로 링크한다.

**모르는 것**

- 나쁨: `타임아웃은 30초 정도로 보인다.`
- 좋음: `## 미정` 에 `- 잠금 만료 시간(30초)이 실제 쓰기 시간보다 충분히 긴지 측정하지 않았다.`


## 5. 신선도와 검증

### 5.1 메인 브랜치 감지 [제안]

[결정] stale 은 메인 브랜치 기준으로 판정한다. 메인 브랜치 이름을 어떻게 알아낼지는 설계자가 정한다.

**규칙**: 저장소마다 "프로젝트 기록 `repos[].path`(그 저장소의 본 체크아웃)에서 지금 체크아웃된 브랜치" 를 메인 브랜치로 본다. CLI 는 `git -C <repos[].path> symbolic-ref --quiet --short HEAD` 로 읽는다. 따로 설정하는 값은 두지 않는다.

이 규칙을 고른 이유:

1. **앱의 기존 규칙과 같다.** [사실] 새 워크트리의 기준 브랜치(`create-wire.ts` `baseBranchOf`: 앱 worktree 목록의 메인 워크트리 `branch`)와 프로젝트 삭제의 "현재 브랜치 제외"(`delete.ts:141`)가 이미 이 규칙을 쓴다. 그룹 작업과 병합 워크트리는 이 브랜치에서 갈라져 나오고, Merge 허브는 병합 결과를 이 체크아웃에 `--ff-only` 로 올린다(D23). 위키만 다른 기준을 쓰면 "병합된 것" 의 뜻이 앱 안에서 둘이 된다.
2. **새 계약 필드가 필요 없다.** 프로젝트 기록에 브랜치 필드를 추가하면 프로젝트 생성 UI·이전·검증이 따라온다(비목표 §1.3).
3. **앱 밖 도구에 의존하지 않는다.** CLI 는 호스트 Node 프로세스라 앱 상태를 읽지 않고, 본 체크아웃 경로에서 `git symbolic-ref` 로 직접 읽는다. 앱의 `baseBranchOf` 도 네이티브 git worktree 목록에서 같은 본 체크아웃(메인 워크트리)의 브랜치를 읽는다. 두 값이 실제로 항상 같은지는 **미확인**이다(S3 테스트에서 확인).

버린 대안:

| 대안 | 버린 이유 |
| --- | --- |
| `git symbolic-ref refs/remotes/origin/HEAD` | 원격이 없거나 `origin/HEAD` 가 설정되지 않은 저장소가 흔하다. 앱의 다른 규칙과도 다르다 |
| 고정값 `main` | `master` 등 다른 이름의 저장소에서 틀린다. 앱은 `main` 을 마지막 대체값으로만 쓴다 |
| 프로젝트 기록에 `mainBranch` 설정 | 위 2번 |

- 판정은 이름이 아니라 **ref 의 커밋**으로 한다: `git ls-tree refs/heads/<branch>`. 본 체크아웃의 작업 트리(미커밋 변경)는 보지 않는다.
- 본 체크아웃이 detached HEAD 이거나 git 오류면 그 저장소의 앵커는 freshness `unknown` 이고 lint `main-unknown` 을 낸다. stale 로 세지 않는다.
- 한계: 사용자가 본 체크아웃에서 다른 브랜치로 바꾸면 기준이 그 브랜치로 바뀐다. 새 워크트리 기준 브랜치도 똑같이 바뀌므로 앱 전체의 동작과 일치한다(§15).

### 5.2 앵커와 stale 판정 [제안]

```text
쓸 때 : 앵커 경로마다 git -C <repo> ls-tree -z <ref> -- <paths…> → blob id 저장
         Root: ref = refs/heads/<메인 브랜치>
         Group: ref = refs/heads/<앵커에 적은 브랜치>(생략하면 메인 브랜치)
판정 : 저장소·ref 쌍마다 ls-tree 1회
         같은 blob → fresh / 다른 blob → stale / 경로 없음 → anchor-missing / ref 없음 → ref-missing
페이지 freshness = 앵커 하나라도 stale|anchor-missing 이면 stale (사유 목록 포함)
```

- **blob id 비교는 내용 기준이다.** 바뀌었다가 되돌린 파일은 fresh 다.
- **저장소·ref 쌍마다 git 을 한 번만 부른다.** 페이지 수와 상관없다.
- Group 앵커는 그룹 작업 브랜치를 가리킬 수 있다. 그룹 지식 관리자가 `--anchor <repoKey>@<브랜치>:<path>` 로 적는다. 병합 후 그 브랜치가 지워지면 `ref-missing` 이 되고, 반영 때 Root 페이지는 메인 브랜치 앵커로 다시 쓴다.
- 판정 결과는 페이지 파일에 쓰지 않는다. `read`·`search`·`lint` 가 계산하고 `search.sqlite` 에 캐시한다(키: repo·ref·커밋 id).
- [근거] 파일 단위 변경은 "바뀌었다" 만 알려줄 뿐 "틀렸다" 는 알려주지 않는다. stale 의 뜻은 "다시 확인 필요" 다. 상위 1000개 GitHub 프로젝트 중 1/4 이상이 낡은 코드 참조를 가진다는 보고가 있다([arXiv 2307.04291](https://arxiv.org/abs/2307.04291)).
- 심볼 단위 앵커(tree-sitter)는 이번 범위가 아니다. [근거] aider repomap 이 tree-sitter 를 쓴다([aider](https://aider.chat/docs/repomap.html)).

### 5.3 탐지와 갱신 흐름 [결정 + 제안]

```mermaid
sequenceDiagram
  participant M as Merge 허브
  participant CLI as wiki CLI
  participant K as 프로젝트 전용 지식 관리자
  M->>CLI: (메인 브랜치 갱신 직후) wiki lint --project P --file-requests
  CLI-->>M: stale\tcli-exit-codes\tpackages/harness/src/cli.ts … / ok lint requests=2
  CLI->>CLI: 열린 KR 이 없으면 "stale: cli-exit-codes" KR 생성(중복 방지)
  CLI->>K: say "Root KR KR-012 …"(§4.5.3 Root KR 즉시 처리)
  K->>CLI: wiki requests --project P --status open
  K->>K: 소스 다시 읽기
  K->>CLI: wiki write --page cli-exit-codes --base-revision 3 --kr KR-012 …
  K->>CLI: wiki resolve --id KR-012 --page cli-exit-codes
```

- [결정] 병합 후에는 항상 `--file-requests` 로 KR 을 만든다. 실행하는 쪽은 Merge 허브다(§4.5.1 단계 5). 이 KR 은 프로젝트 전용 지식 관리자가 반영 직후 처리한다(§4.5.4 ⑦). 표 §4.8 의 KR 열이 O 인 규칙만 KR 이 된다. KR 질문은 `<규칙>: <slug> — <detail>` 이다.
- [결정 D25] 프로젝트 전용 지식 관리자는 프로젝트 생성 때부터 있으므로, 병합과 상관없이 생긴 Root KR(봇·질의자·그룹 역할의 Root `wiki request`)도 알림을 받는 대로 처리한다. 처리 흐름은 위 그림의 알림 이후와 같다.
- 현행 `wiki sync` 는 `wiki lint` 로 흡수한다.
- Group Wiki 의 lint 는 KR 을 자동으로 만들지 않는다(그룹 지식 관리자가 지시문대로 직접 본다). 병합 전 그룹 작업 중의 stale 은 자주 바뀌어 KR 이 쏟아지기 때문이다.

### 5.4 모순 처리 [제안]

- [근거] Karpathy 는 모순을 지우지 말고 기록하라고 하고, Graphiti 는 새 사실로 이전 사실을 무효화한다.
- 규칙(`SCHEMA.md`·지식 관리자 지시문):
  1. 새 근거가 기존 페이지와 어긋나면 기존 페이지를 고친다. 결론이 통째로 바뀌면 새 페이지에 `supersedes: [옛 slug]` 를 적고 옛 페이지를 `archive` 한다.
  2. 당장 판단할 수 없으면 본문에 `> [!conflict]` 로 두 주장과 근거를 남긴다. 병합 후 lint 가 KR 을 만든다.
- 반영 때 Group 페이지와 Root 페이지가 어긋나면 메인 브랜치에 들어간 Group 쪽이 새 사실이다. 프로젝트 전용 지식 관리자는 Root 를 고치고, 근거가 부족하면 1·2 를 따른다.

## 6. 검색

### 6.1 구성 [결정 + 제안]

[결정] 검색은 FTS5 키워드 검색과 임베딩 의미 검색을 함께 쓰는 하이브리드다. 임베딩 모델은 처음 쓸 때 HF 에서 한 번 내려받고, 그 뒤에는 모두 로컬에서 돈다.

```text
질의 Q ─┬─ FTS5 trigram(BM25)  → 상위 30
        └─ 질의 임베딩 → 청크 벡터 코사인 → 페이지별 최대값 → 상위 30
                     ↓
        RRF(k=60) 합산 → archived 제외 → freshness 붙임 → 상위 limit
```

- [근거] QMD 는 BM25 와 벡터 결과를 RRF(k=60)로 합친다(조사 보고서 §2, [qmd](https://github.com/tobi/qmd)). 이 설계는 LLM 재순위 단계는 쓰지 않는다(비목표).
- RRF 점수 = Σ 1/(60 + 순위). 한쪽 목록에만 있는 페이지도 그 쪽 점수만으로 들어간다.
- 모델을 쓸 수 없으면 FTS5 결과만 돌려준다(§6.5).

### 6.2 키워드: FTS5 trigram [제안]

- 엔진은 `node:sqlite` `DatabaseSync` 와 FTS5 가상 테이블 `pages_fts(slug UNINDEXED, title, summary, body)`, 토크나이저 `trigram`, 순위 `bm25(pages_fts, 0, 5.0, 3.0, 1.0)` 다(가중치는 제안 값).
- **trigram 을 고른 이유 [사실, 2026-12-15 실측]:** 호스트 `node` v26.13.0(내장 SQLite 3.54.0)에서 본문 "지식관리자는 위키페이지를 갱신한다" 로 재 보니 `unicode61` 은 `위키` 질의에 0건, `trigram` 은 `"위키페"` 에 1건이었다.
- 3글자 미만 질의는 trigram 에 걸리지 않으므로 `LIKE '%q%'` 로 대신 찾는다.
- [사실] 하네스 CLI 는 에이전트가 `node "<cliPath>"` 로 부르므로 **호스트 Node** 에서 돈다(`src/main/preset.ts`). 앱 메인이 위키 인덱스를 직접 열 계획은 없다.

### 6.3 의미: 로컬 임베딩 [결정 + 제안]

**모델** [결정 D20]: `Snowflake/snowflake-arctic-embed-m-v2.0`.

- 고른 이유: 라이선스 검토 보고서 §7 순위 1위다. Apache-2.0 이고 모델 카드에 "상용 목적으로 무료 사용 가능" 이 명시돼 있다. 전체 305M(비임베딩 113M)으로 2위 Qwen3-Embedding-0.6B(596M)의 약 절반이라 CPU 추론과 첫 다운로드 부담이 작다. 한국어가 지원 언어 태그에 있고, 8192 토큰 문맥이다([카드](https://huggingface.co/Snowflake/snowflake-arctic-embed-m-v2.0), [[90-reference/llm-wiki-v2-embedding-licenses]] §2.1·§7).
- 걸리는 점: 공식 저장소에 ONNX 파일이 있는지 **미확인**이다. 보고서가 확인한 ONNX 변환본은 커뮤니티 저장소(`electroglyph/…`, `apache-2.0` 태그, 비공식)뿐이다. 이 모델 구조를 아래 런타임이 지원하는지도 **미확인**이다. 질의 접두어(카드 기준 `query: `), 풀링 방식(CLS 또는 평균), 정규화 여부도 **미확인**이라 구현 전 카드로 다시 확인한다.
- **검증 단계** [결정 + 제안]: 구현 전에 §13 의 S10 에서 다음을 모두 확인한다. 하나라도 실패하면 S10 을 실패로 본다.
  1. 공식 저장소(`Snowflake/snowflake-arctic-embed-m-v2.0`)의 고정 리비전에 ONNX 파일이 있는지. 없으면 이 항목은 실패다. 커뮤니티 변환본으로 대신하지 않고 아래 실패 대응(D22)을 따른다.
  2. 그 ONNX 파일을 `onnxruntime-node` 1.31.1 의 CPU 실행으로 열 수 있는지(모델이 쓰는 연산자를 런타임이 지원하는지).
  3. 같은 리비전의 `tokenizer.json` 을 `@huggingface/tokenizers` 0.2.0 으로 불러 한국어·영어 문장을 토큰으로 바꿀 수 있는지.
  4. 출력 벡터가 768차원이고, 같은 문장에 대해 모델 카드의 사용 예(파이썬)와 코사인 유사도가 거의 같은지(기준 0.99 이상, 제안 값).
  5. 호스트 Node 와 패키징된 앱 경로 양쪽에서 네이티브 모듈을 불러 위 1~4 가 도는지(아래 "어디서 도나").
  6. 한국어 질의 10개로 키워드 검색만 쓸 때보다 상위 5 적중이 나아지는지(§12 평가 세트의 축소판).
- **실패 대응** [결정 D22]: S10 이 실패하면 `BAAI/bge-m3`(모델 MIT) + `Xenova/bge-m3`(ONNX 변환 저장소, MIT 표기, 568M)로 바꾼다. [근거] 후보 중 ONNX 저장소까지 라이선스가 명시된 것은 이 조합뿐이다([[90-reference/llm-wiki-v2-embedding-licenses]]).
  - **교체 절차** [제안]: ① S10 의 실패 항목과 측정값을 `docs/90-reference` 에 기록한다 → ② `MODEL_SPEC` 후보값을 bge-m3 로 바꾼다(저장소·고정 리비전·파일 목록·sha256·크기·라이선스·저작권자·출처 URL. 접두어·풀링·차원은 bge-m3 카드로 확인할 값이며 지금은 **미확인**) → ③ 같은 검증 1~6 을 다시 돌린다(S10b, §13). 검증 1 은 `Xenova/bge-m3` 고정 리비전의 ONNX 파일, 검증 3 은 같은 리비전의 `tokenizer.json`, 검증 4 의 차원은 bge-m3 카드 값, 비교 기준은 `BAAI/bge-m3` 카드의 사용 예로 바꾼다 → ④ 통과하면 S11 을 진행하고 §10 표·§10.1 고지(MIT 전문과 저작권자)·§6.6 첫 알림의 모델 이름·크기·라이선스를 `MODEL_SPEC` 값으로 갱신한다.
  - 검색·CLI 코드는 `Embedder` 인터페이스 뒤라 바뀌지 않는다. 바뀌는 것은 `MODEL_SPEC`, 고지 파일, 문서다. 벡터 차원이 바뀌어도 `vectors.model`·`dim` 이 다르면 다시 임베딩하는 규칙(§6.5)으로 처리된다.
  - **bge-m3 도 실패할 때** [결정 D27]: S10b 가 실패하면 `Qwen/Qwen3-Embedding-0.6B` + `onnx-community/Qwen3-Embedding-0.6B-ONNX` 로 바꾼다. ONNX 변환 저장소에는 라이선스 표기가 없어 **조건부**다. 교체 절차의 ②에서 변환 저장소의 라이선스를 다시 확인하는 단계를 넣는다. 풀링 방식은 **미확인**이라 S10c 에서 같은 검증 1~6(§6.3)을 다시 거친다. Qwen3 도 검증에 실패하면 S11 을 멈추고 사용자에게 묻는다.
- 모델 파일은 **특정 커밋(리비전)에 고정**해 내려받는다. 같은 이름의 저장소가 바뀌어도 앱이 받는 파일과 라이선스가 바뀌지 않게 하려는 것이다.

**런타임** [결정 D19]: `onnxruntime-node` 와 `@huggingface/tokenizers` 를 직접 쓴다. `@huggingface/transformers`(transformers.js)와 `sharp` 는 쓰지 않는다.

- [근거] transformers.js 4.3.2 는 `sharp ^0.35.4` 를 의존성으로 설치하고, sharp 의 Windows 사전 빌드 libvips 는 LGPL-3.0-or-later 다(보고서 §4.1). 텍스트 임베딩에는 이미지 처리가 필요 없다.
- 대가: transformers.js 가 해 주던 토큰화 결과를 텐서로 바꾸기, 풀링, 정규화를 직접 쓴다(`onnx-embedder.ts` 한 파일, §8·§9.3). 모델별 사용법(접두어·풀링)은 S10 에서 확인한 값을 `MODEL_SPEC` 에 둔다.

**어디서 도나** [제안]: 검색은 CLI(호스트 Node)에서 질의 임베딩을 계산한다. 그래서 런타임 네이티브 모듈(`onnxruntime-node` 의 `onnxruntime_binding.node`·`onnxruntime.dll`)을 **호스트 Node 가 앱 설치 폴더에서 불러올 수 있어야** 한다. 패키징된 앱에서 CLI 가 이 모듈을 찾는 경로(asar 밖 배치), 호스트 Node 버전 호환은 **미확인**이다. §13 의 S10(사전 검증)에서 확인하고, 실패하면 이 절을 다시 설계한다(§15).

**청크와 벡터 저장** [제안]:

- 페이지를 `## ` 절 단위로 나눈다. 청크 텍스트는 `<title>\n<절 제목>\n<절 본문>` 이다. 모델 문맥(토큰 수)을 넘으면 문단 단위로 다시 나눈다.
- `search.sqlite` 에 `vectors(slug, chunk INTEGER, model TEXT, dim INTEGER, vec BLOB)` 를 두고 Float32 를 BLOB 로 넣는다. 검색은 JS 에서 모든 벡터와 코사인을 계산한다. 페이지 1,000장 × 청크 5개 × 768차원이면 약 15MB, 계산은 수십 ms 로 추정한다(측정 전, §12).
- `sqlite-vec` 는 쓰지 않는다. pre-v1 이고 Windows 로드 실패 사례가 있으며([issue](https://github.com/openclaw/openclaw/issues/68892)), 위 규모에서는 전수 계산으로 충분하다고 본다.

### 6.4 위키 범위와 검색 순서 [결정 + 제안]

| 호출 | 찾는 위키 | 출력 순서 |
| --- | --- | --- |
| `wiki search --project P --group G …` | Group G → Root | Group 결과(최대 limit) 다음 Root 결과(최대 limit). 줄마다 `group`/`root` 표시 |
| `wiki search --project P …` | Root | Root 결과 |

- 두 위키의 점수를 섞지 않고 위키별로 따로 순위를 매긴다. [결정] 순서가 "Group 다음 Root" 이고, 두 위키의 BM25·RRF 점수는 문서 집합이 달라 서로 비교할 수 없기 때문이다.

### 6.5 인덱스 갱신 시점과 대체 동작 [제안]

| 시점 | FTS | 벡터 |
| --- | --- | --- |
| `wiki write`·`archive` | 잠금 안에서 그 페이지 행을 바로 고친다 | 모델이 준비돼 있으면 그 페이지 청크를 바로 다시 임베딩한다. 아니면 `pending` 표시 |
| CLI 가 인덱스를 열 때 | `meta` 의 `schema_version`·`pages_signature`(페이지 수 + 최대 mtime)가 다르면 전체 재구축(사람이 Obsidian 에서 고친 경우 포함) | FTS 와 같이 표시만 하고, 임베딩은 아래 두 시점에만 한다 |
| `wiki lint` | — | 모델이 준비돼 있으면 `pending`·모델 id 불일치 청크를 모두 임베딩한다 |
| `wiki search` | — | 임베딩하지 않는다(검색을 느리게 하지 않는다). 벡터가 있는 페이지만 의미 순위에 들어간다 |
| 파일 손상·열기 실패 | 지우고 다시 만든다 | 같다 |

대체 동작(키워드 검색만):

| 상황 | 동작 | 출력 마지막 줄 |
| --- | --- | --- |
| 모델 파일이 아직 없음(다운로드 전·중) | FTS 만 | `ok search hits=<n> mode=keyword reason=model-missing` |
| 모델 로드 실패(네이티브 모듈·메모리 등) | FTS 만, 오류 한 줄을 stderr 에 | `… mode=keyword reason=model-error` |
| 오프라인 | 영향 없음(모델이 이미 로컬에 있으면 하이브리드) | `… mode=hybrid` |
| 정상 | 하이브리드 | `… mode=hybrid` |

- 검색 자체는 모델 문제로 실패(exit≠0)하지 않는다.

### 6.6 모델 다운로드 [결정 + 제안]

[결정] 처음 쓸 때 HF 에서 한 번 내려받는다. [결정 D21] 처음 받을 때 사용자에게 **한 번** 알리고(모델 이름·크기·라이선스·출처), 이어서 진행 상황을 보인다. 사용자에게 보이는 동작이므로 구현 전에 목업(`mock/`)으로 확인받는다.

- **저장 위치** [제안]: `<dataDir>/models/<모델 id 의 / 를 -- 로>/<리비전>/`. 모든 프로젝트가 함께 쓴다(같은 파일을 프로젝트마다 받지 않는다). 폴더 안에 모델 파일, 그 모델의 `LICENSE` 사본, `NOTICE.md`(저작권자·출처 URL·리비전·라이선스 이름), 완료 표시 `ready.json`(파일별 크기·sha256)을 둔다. [근거] 보고서 §4.2 가 다운로드한 모델 폴더에 라이선스 파일을 저장하라고 제안한다.
- **누가·언제** [제안]: 앱 메인 프로세스가 받는다. 에이전트 CLI 가 받으면 검색 한 번이 수백 MB 다운로드를 기다리게 되기 때문이다. 시작 시점은 "앱이 처음으로 지식 관리자 세션을 띄울 때(그 시점에 `ready.json` 이 없으면)" 를 제안한다.
- **알림과 진행 표시** [결정 D21 + 제안, 목업으로 확정]:
  - 표시 위치는 기존 앱 배너(`Banner`, `src/shared/contract/app.ts`)를 쓴다. 새 대화상자나 화면을 만들지 않는다. `BannerKind` 에 `'model-download'` 를 더한다.
  - 첫 알림(다운로드 시작 때 한 번): `검색 모델을 내려받습니다: <모델 저장소> · 약 <크기> · <라이선스> · 출처 Hugging Face(huggingface.co)`(예: `Snowflake/snowflake-arctic-embed-m-v2.0 · … · Apache-2.0`). 값은 모두 `MODEL_SPEC` 에서 오므로 D22 의 교체 때 문구 코드를 고치지 않는다. 크기는 `MODEL_SPEC` 의 파일 크기 합이다. 라이선스 전문은 링크(모델 폴더의 `LICENSE` 또는 HF 카드)로 연다.
  - 진행: 같은 배너의 문구를 `검색 모델 내려받는 중 <받은 MB>/<전체 MB>` 로 바꾼다. 갱신 간격은 1초 이상(제안 값).
  - 끝: 성공하면 배너를 닫는다. 실패하면 `검색 모델을 받지 못했습니다. 키워드 검색만 씁니다. 다음에 다시 시도합니다.` 를 보이고 닫을 수 있게 한다.
  - "한 번" 의 기준: 첫 알림은 `<dataDir>/models/<모델>/<리비전>/` 에 `ready.json` 이 없을 때만 보인다. 받는 도중 앱을 끄고 다시 켜면 처음부터 다시 받으며 알림을 다시 보인다(제안). 알림을 껐다는 기록은 따로 두지 않는다.
  - 사용자가 다운로드를 거절하거나 미루는 선택지는 결정에 없어 넣지 않는다. 필요하면 목업 검토 때 묻는다.
- **절차** [제안]:
  1. 고정 리비전의 파일 목록과 sha256 은 코드 상수(`MODEL_SPEC`)에 둔다(구현 때 HF 에서 확인해 적는다).
  2. 파일마다 `https://huggingface.co/<repo>/resolve/<리비전>/<파일>` 을 `fetch` 로 받아 `<파일>.partial` 에 쓴다. 로그인·토큰은 쓰지 않는다([근거] 후보는 모두 `gated: false`, 보고서 §5).
  3. 받은 파일의 sha256 이 상수와 같으면 이름을 바꾼다. 다르면 지우고 실패로 처리한다.
  4. 모두 끝나면 `LICENSE`·`NOTICE.md` 를 쓰고 마지막에 `ready.json` 을 쓴다. CLI 는 `ready.json` 이 있을 때만 모델을 쓴다.
- **실패·재시도** [제안]: 네트워크 오류·HTTP 429·5xx 는 지수 백오프로 최대 5회 재시도한다. [근거] HF 익명 요청에는 5분당 한도(resolver 3,000회 등)가 있고 바뀔 수 있다(보고서 §5, [rate limits](https://huggingface.co/docs/hub/rate-limits)). 끝내 실패하면 앱을 다시 켜거나 다음 지식 관리자 세션을 띄울 때 다시 시도한다. 그동안 검색은 키워드로 돈다(§6.5). 중단된 다운로드를 `Range` 요청으로 이어받는지는 HF CDN 동작이 **미확인**이라, 확인 전에는 처음부터 다시 받는다.
- **원격 사용 범위**: 모델 다운로드 말고는 네트워크를 쓰지 않는다. `onnxruntime-node`·`@huggingface/tokenizers` 에는 로컬 파일 경로만 넘긴다(두 패키지 모두 파일 경로나 버퍼로 연다, §9.3).

## 7. 에이전트 연동

### 7.1 역할별 흐름 [결정 + 제안]

| 역할 | 범위 | 읽기 | 쓰기 | 요청 | 시점 |
| --- | --- | --- | --- | --- | --- |
| 봇 | 프로젝트 | Root search·read·status | — | Root request | 사용자 질문 답변 전 search. 병합 요청이면 Merge 그룹 생성, Merge 허브가 삭제 승인을 알려 오면 `remove-group`(§4.5.5) |
| 질의자 | 프로젝트 또는 그룹 | 자기 범위 search·read | — | request | 현행 유지 |
| 허브(Feature·Loop·Manual) | 그룹 | Group→Root search·read | — | Group request | 경로 판단 전 search(ADR-0017 D1). 하위 Goal 승인 뒤 그룹 지식 관리자에게 Group 갱신 지시. 메인 브랜치 병합은 하지 않는다 |
| Merge 허브 | 그룹(Merge) | 대상 Group→Root search·read | — | Root request | §4.5.1 단계. 병합자·질의자만 만듦(D26). 메인 브랜치 갱신 뒤 `lint --file-requests`, `reflect`, 반영 완료 뒤 삭제 질문, 승인되면 봇에게 알림 |
| 병합자 | 그룹(Merge) | 대상 Group→Root search·read | — | Root request | 병합 전 대상 Group Wiki 읽기, 병합 워크트리에서 병합·검증(D23), 충돌 해결로 생긴 지식은 request(§4.5.2) |
| 기획자·설계자·구현자·리뷰어 | 그룹 | Group→Root search·read | — | Group request(Root 에 남길 것은 Root request) | 일 시작 전 search, 끝낸 뒤 남길 지식이 있으면 request |
| 감사자 | 그룹 | — | — | — | 현행 유지. 감사 원인이 `wiki` 면 앱이 **Group** KR 을 만든다(ADR-0017 D10 유지, 대상 위키만 바뀜) |
| 그룹 지식 관리자 | 그룹 | 전부 | Group write·archive·resolve | Root request | Group KR 처리 → Group lint → `work` 페이지 갱신 |
| 프로젝트 전용 지식 관리자 | 프로젝트 | Root + 모든 Group 읽기 | Root write·archive·resolve·reflected | — | 프로젝트 생성 때부터 있음(D25). 알림(반영 대기·Root KR)을 받으면 반영(§4.5) → Root KR 처리 → Root lint |

### 7.2 CLI 인터페이스 [제안]

공통 규칙은 현행과 같다. 출력은 탭 구분 텍스트, 종료 코드는 성공 0, 상태·권한·충돌 1, 사용법 2 다. 사용법 오류는 저장소를 열기 전에 argv 만 보고 거른다(현행 `validateUsage` 구조). 오류 문구는 한국어 한 줄이다.

**대상 위키 지정**: 모든 명령은 `--project <id>` 가 필수다. `--group <gid>` 가 있으면 그 그룹의 Group Wiki 가 대상이고, 없으면 Root Wiki 가 대상이다. 단 `search` 는 `--group` 이 있으면 Group→Root 를 모두 찾는다(§6.4). 그룹이 그 프로젝트 소속이 아니면 exit 1 이다.

| 명령 | 인자 | 성공 stdout | 주요 실패 |
| --- | --- | --- | --- |
| `wiki search` | `--query Q [--group G] [--kind K] [--limit 10] [--all]`(`--all`=archived 포함) | 줄마다 `<group\|root>\t<slug>\t<kind>\t<status>\t<fresh\|stale\|unknown>\t<title>\t<summary>`, 마지막 줄 `ok search hits=<n> mode=<hybrid\|keyword>[ reason=…]` | 2: 빈 query |
| `wiki read` | `--page <slug> [--group G]` | `page:`·`wiki:`·`kind:`·`status:`·`revision:`·`freshness:`(+`stale:` 줄)·`backlinks:`·`amends:` 다음 `---` 와 본문 | 1: 없는 페이지 |
| `wiki template` | `--kind K` | 그 kind 의 빈 본문(필수·선택 절 제목과 안내 주석) | 2: 모르는 kind |
| `wiki write` | `--page <slug> --base-revision N --title T --kind K --summary S --body-file F [--group G] [--status draft\|verified] [--anchor <repoKey>@[<branch>:]<path> …] [--supersedes <slug> …] [--amends <slug> …] [--kr KR-n] --reason R` | `ok wiki <slug> rev=<n>` + `warn\t…` 줄(등급 W) | 2: 등급 E 위반, `--base-revision` 없음. 1: 작성자 아님, `conflict rev=<현재>`, 앵커 경로·브랜치 없음 |
| `wiki archive` | `--page <slug> --base-revision N --reason R [--group G]` | `ok archive <slug> rev=<n>` | 1: 작성자 아님·충돌 |
| `wiki history` | `--page <slug> [--group G]` | 줄마다 `<rev>\t<at>\t<by>\t<reason>` | 1: 없는 페이지 |
| `wiki request` | `--question Q --reason R [--group G] [--scope <path> …] [--page <slug>]` | `ok request KR-<n>`, 같은 질문이 열려 있으면 `ok request KR-<기존> duplicate`. Root KR 을 새로 만들면 지식 관리자 방에 알림 `say` 를 남기고, 실패하면 `note: 지식 관리자에게 알리지 못했습니다` 줄을 더한다(§4.5.3) | 2: 빈 질문 |
| `wiki requests` | `[--group G] [--status open\|resolved] [--id KR-n]` | 줄마다 `<id>\t<status>\t<requestedBy>\t<question>` | — |
| `wiki resolve` | `--id KR-n (--page <slug> \| --unknown U …) [--group G]` | `ok resolve KR-<n> page=<slug>` | 1: 작성자 아님·없는 KR·이미 해결 |
| `wiki lint` | `[--group G] [--page <slug>] [--file-requests]` | 줄마다 `<규칙 id>\t<slug>\t<detail>`(§4.8), 문제가 없으면 `ok lint issues=0`. `--file-requests` 면 마지막 줄 `ok lint requests=<n>`(n>0 이면 지식 관리자 방에 알림 한 건, §4.5.3) | 2: `--group` 과 `--file-requests` 를 함께 씀(§5.3) |
| `wiki status` | (Root 전용) `[--pending]` | 줄마다 `<그룹 이름>\t<상태>\t<시작>\t<마지막 변화>\t<요약>`. `STATUS.md` 를 다시 렌더링. `--pending` 이면 "병합됨·반영 대기" 그룹만 `merged` 시각 순으로 `<그룹 id>\t<그룹 이름>\t<merged 시각>\t<Merge 허브 세션 id>`, 마지막 줄 `ok status pending=<n>` | 2: `--group` 을 씀 |
| `wiki reflected` | `--group G --pages <slug> …` (대상은 Root) | `ok reflected <G> pages=<n>` | 1: 작성자 아님, 없는 Root slug, `반영 대기 상태가 아닙니다: <G>` |

- `--writer` 는 없앤다(환경변수 `GRAPH_PI_SESSION_ID`). `--module`·`--level`·`--repo`·`--commit`·`--source`·`--related` 는 `--kind`·`--summary`·`--anchor` 와 본문 링크로 바꾼다. `sync` 는 `lint` 로 흡수한다. `template`·`archive`·`history`·`status`·`reflected` 를 새로 넣는다.
- `--anchor` 의 브랜치를 생략하면 메인 브랜치다. Root 대상 쓰기에서 메인 브랜치가 아닌 브랜치를 적으면 E `root-anchor-branch` 다.
- `--json` 출력은 넣지 않는다(현행 다른 명령도 텍스트만 쓴다).
- `wiki reflected`·`wiki status --pending` 의 그룹은 프로젝트에서 이미 삭제됐을 수도 있다. 그래서 이 두 명령은 "그룹이 프로젝트 소속인가" 대신 Root `events.jsonl` 에 그 그룹의 `merged` 사건이 있는지를 본다.

**봇·허브 `command` 변경** [제안] (하네스 `command` 명령, 현행 형식 유지):

| action | 부르는 쪽 | 인자 | 앱 동작 | 실패 |
| --- | --- | --- | --- | --- |
| `create-group`(변경) | 봇 | `--preset merge --target <대상 그룹> --value <이름> [--prompt]` | Merge 그룹·허브 생성, `mergeTarget` 기록. Merge 그룹은 Root `group` 사건을 남기지 않는다 | §4.5.1 검사 표 |
| `create-session`(변경) | 허브 | `--role merger --repo <저장소>` | Merge 그룹에서만 병합자 생성(메인 브랜치에서 새 병합 워크트리, D23). Merge 그룹에서는 다른 역할 거절(D26) | `병합자는 Merge 그룹에서만 만들 수 있습니다.`, `Merge 그룹에서는 병합자와 질의자만 만들 수 있습니다.` |
| `reflect`(신규) | Merge 허브 | `--group <Merge 그룹>` | Root 에 대상 그룹 `merged` 사건, 프로젝트 전용 지식 관리자 보장(터미널이 없으면 재개, 기존 프로젝트면 생성) 후 `say` (§4.5.3·4.5.4) | `Merge 그룹이 아닙니다.`, 세션 생성 실패 문구 |
| `remove-group`(신규) | 봇 | `--project P --target <그룹 이름>` | 그룹 워크트리 삭제 → 기존 그룹 삭제 → Root `deleted` 사건(§4.5.5) | §4.5.5 대상 제한 검사 표, `remove-group 은 봇만 쓸 수 있습니다.` |

- `AgentCommandAction` 에 `'reflect' | 'remove-group'` 를 더한다(`src/shared/contract/harness.ts`). 하네스 CLI 의 action 목록과 사용법 검사도 같이 바꾼다.

### 7.3 허브·봇 연동 [제안]

- 유지: ADR-0017 D1(경로 판단 전 `wiki search`, 이제 `--group` 포함), D10(감사 원인 `wiki` → 지식 관리자 + 자동 KR, `route.krId`. KR 대상은 Group Wiki). [사실] `FailureCause` 는 `src/shared/contract/harness.ts:79` 에 있다.
- 허브: 하위 Goal 이 승인될 때마다 그룹 지식 관리자에게 "이번 Goal 로 바뀐 지식과 `work` 페이지를 Group Wiki 에 갱신하라" 고 `say` 로 시킨다(그룹 지식 관리자가 없으면 `create-session --role knowledge`). 그래서 진행 중 현황이 Goal 단위로 `STATUS.md` 에 드러난다.
- 병합 규칙: §4.5.6 대로 봇·보통 허브·Merge 허브로 나눈다. `wiki lint --project P --file-requests` 는 Merge 허브만 실행하고, 현행 허브 지시문의 `wiki sync` 줄은 없앤다.
- 봇: 사용자가 병합을 요청하면 Merge 그룹을 만들고 "병합을 시작했다" 고 알린다. Merge 허브가 삭제 승인을 알려 오면 `remove-group` 을 실행한다. `wiki status` 로 사용자 질문("지금 무슨 작업이 진행 중이야?")에 답한다.
- 앱: `create-group` 실행 직후와 그룹 삭제 직후 Root 에 `group` 사건을 남기고(Merge 그룹 제외), `reflect` 때 `merged` 사건을 남긴다(하네스 `appendGroupEvent`, §8). 실패해도 그룹 생성·삭제를 막지 않고 로그만 남긴다(사건 누락은 `STATUS.md` 에서 그룹이 빠져 보이는 것으로 끝난다).

### 7.4 지시문 변경 [제안]

`src/main/preset.ts`:

- `wikiReadLines`: Root(봇·프로젝트 질의자)와 Group→Root(그룹 역할) 두 형태. search 결과의 `group`/`root` 칸 읽는 법, `mode=keyword` 일 때 다른 표현으로 한 번 더 찾으라는 안내.
- `memberWikiLines`: `--writer` 삭제, `--group` 추가, "Root 에 남길 것은 `--group` 없이 request".
- `knowledgeWikiLines`(그룹): §4.7 체크리스트, `wiki template` 먼저, `--base-revision` 규칙, 충돌 시 다시 읽기, §5.4 모순 규칙, `amends` 쓰는 법, `work` 페이지 갱신 시점.
- 새 `rootKnowledgeLines`(프로젝트 전용 지식 관리자): §4.5.4 반영 순서 ①~⑩(한 번에 한 그룹, `--pending` 반복), §4.7 체크리스트, Root 앵커는 메인 브랜치, Root KR 처리 순서(알림을 받거나 시작·재개할 때 `--pending` 먼저, 그다음 `wiki requests --status open` 오래된 것부터, §4.5.3).
- 새 `mergerWikiLines`(병합자): §4.5.2 작업 순서, 대상 Group Wiki 읽는 법, Root request.
- 허브 줄: `wiki sync` 제거, Goal 승인 뒤 Group 갱신 지시, 메인 브랜치 병합 금지(§4.5.6).
- Merge 허브: `PRESET_STEPS.merge`(§4.5.1), 첨 컨텍스트의 `mergeTarget` 표시.
- 봇 줄: `wiki status`, Merge 그룹 생성 규칙, `remove-group` 규칙(§4.5.5·4.5.6: Merge 허브의 `삭제 승인됨` 알림 또는 사용자의 직접 요청이 있을 때만, 대상 그룹 → Merge 그룹 순서, 실패 문구는 사용자에게 전달).
- Merge 허브 줄: 만들 수 있는 역할은 병합자·질의자(D26), `--ff-only` 실패 때 다시 병합 절차(§4.5.2), 삭제 승인 뒤 봇 알림 문구(§4.5.5).

## 8. 모듈 설계

의존 방향:

```text
app(src/main) ──▶ harness 공개 함수(appendGroupEvent, isReflected, addWikiWriter, wikiDir, groupWikiDir, downloadModel)
cli.ts ──▶ wiki/store.ts ──▶ { kinds, page, lint, catalog, events, anchors, search, lock, embed }
search.ts ──▶ embed.ts(Embedder 인터페이스) ◀── onnx-embedder.ts(onnxruntime-node + @huggingface/tokenizers)
순수 모듈: kinds, page, lint, catalog, events(fold) — 파일·프로세스를 모른다
```

- 하네스 패키지는 Electron 을 import 하지 않는다(현행 경계, [[10-architecture/mvp-app-and-harness]]). 클래스는 수명주기가 있는 핸들(DB, 모델 세션)에만 쓰고, 나머지는 함수와 `createX` 팩토리로 만든다(`createGroupStore`, `createProjectStore` 관례).
- 패턴: `Embedder` 인터페이스 하나만 둔다. 모델이 없을 때의 대체 동작, 테스트 가짜 구현, S10 실패 때 모델 교체([결정] D22)에 실제로 필요하기 때문이다(의존 역전). 다른 계층·인터페이스는 만들지 않는다.

| 파일 | 책임 | 공개 API(시그니처 제안) | 이유 |
| --- | --- | --- | --- |
| `packages/harness/src/paths.ts` (수정) | 위키 경로 | `wikiDir(projectFolder)`(ADR-0018·현재 코드 유지), `groupWikiDir(groupFolder): string`(신규), `modelsDir(): string`(신규, `<dataDir>/models`) | 경로 규칙을 한 곳에 |
| `packages/harness/src/wiki/kinds.ts` (신규) | kind 목록·필수 절·절 안내·검사 매개변수의 단일 기준 | `type WikiKind = 'structure' \| 'feature' \| 'plan' \| 'term' \| 'work' \| 'decision' \| 'issue' \| 'attempt' \| 'howto'`<br>`const KIND_SPECS: Record<WikiKind, { label; purpose; sections: { title; required; guide }[] }>`<br>`renderTemplate(kind): string` | 템플릿·SCHEMA·검사가 어긋나지 않게(§4.6) |
| `packages/harness/src/wiki/page.ts` (재작성) | 앞머리·본문 파싱/렌더, 절 목록·링크·callout 추출 | `type WikiPage = { slug; title; kind; summary; status; revision; anchors: Anchor[]; supersedes; amends; updated; updatedBy; body }`<br>`parsePage(slug, text): Result<WikiPage>` / `renderPage(p): string`<br>`validateSlug(s): string \| null`<br>`sections(body): { title; text }[]` / `extractLinks(body): Link[]`(`{ scope: 'same' \| 'root' \| 'group'; slug }`) | 형식 규칙을 한 곳에. 순수 함수 |
| `packages/harness/src/wiki/lint.ts` (신규) | §4.8 규칙 전부. 쓰기 검사와 전체 lint 가 같은 함수 | `checkPage(p, ctx: { scope: 'root' \| 'group'; mainBranch: Map<string,string> }): Issue[]`(E·W)<br>`lintWiki(pages, fresh: Map<slug, Freshness>, scope): Issue[]`<br>`type Issue = { rule; level: 'E' \| 'W'; slug; detail; filesRequest: boolean }` | 판정을 IO 와 분리 |
| `packages/harness/src/wiki/anchors.ts` (신규) | 앵커 파싱·포맷, repoKey 해석, 메인 브랜치 감지, `ls-tree` 일괄 조회, freshness | `type Anchor = { repoKey; branch; path; blob }`<br>`parseAnchor(s)` / `formatAnchor(a)`<br>`repoKeys(repos: { path }[]): Map<key, path>`<br>`type GitRunner = (repo, args) => Promise<Result<string>>`<br>`mainBranch(git, repoPath): Promise<Result<string>>`<br>`readBlobs(git, repo, ref, paths): Promise<Result<Map<path, blob>>>`<br>`freshness(anchors, current): { state: 'fresh' \| 'stale' \| 'unknown'; reasons }` | git 호출 주입 → 테스트에서 가짜 runner |
| `packages/harness/src/wiki/events.ts` (신규) | `events.jsonl` append/read, KR·판 이력·그룹 현황 접기 | `type WikiEvent = Write \| Archive \| Request \| Resolve \| Group`<br>`appendEvent(dir, e)` / `readEvents(dir)`<br>`foldRequests(es)` / `pageHistory(es, slug)` / `foldGroups(es): GroupStatus[]`(순수) | 원본 하나로 KR·로그·현황 |
| `packages/harness/src/wiki/catalog.ts` (신규) | `index.md`·`log.md`·`SCHEMA.md`·`STATUS.md` 렌더 | `renderIndex(pages, fresh)` / `renderLog(events, limit)` / `renderSchema(KIND_SPECS, rules)` / `renderStatus(groups, summaries)`(순수) | 생성물 렌더를 store 에서 분리 |
| `packages/harness/src/wiki/lock.ts` (신규) | 잠금 획득·해제·만료 | `withLock<T>(dir, fn, o?: { waitMs; staleMs }): Promise<Result<T>>` | 직렬화 지점 하나 |
| `packages/harness/src/wiki/embed.ts` (신규) | 임베딩 인터페이스, 모델 준비 확인, 청크 나누기 | `interface Embedder { readonly model: string; readonly dim: number; embed(texts: string[], kind: 'query' \| 'doc'): Promise<Float32Array[]>; close(): Promise<void> }`<br>`openEmbedder(modelsDir): Promise<{ ok: true; embedder } \| { ok: false; reason: 'model-missing' \| 'model-error'; error }>`<br>`chunkPage(p): string[]`(순수) | 런타임을 숨긴다 |
| `packages/harness/src/wiki/onnx-embedder.ts` (신규) | `onnxruntime-node` 세션과 `@huggingface/tokenizers` 로 `Embedder` 구현: 토큰화 → 텐서 → `run` → 풀링 → L2 정규화 | `createOnnxEmbedder(modelDir, spec): Promise<Embedder>`<br>`pool(out, mask, how: 'cls' \| 'mean'): Float32Array[]`(순수, 테스트용 export) | 네이티브 의존을 한 파일에 가둔다 |
| `packages/harness/src/wiki/model-spec.ts` (신규) | 모델 id·리비전·파일 목록·sha256·접두어·라이선스 정보 상수 | `const MODEL_SPEC: { repo; revision; files: { name; sha256; bytes }[]; onnxFile; tokenizerFile; pooling: 'cls' \| 'mean'; dim; queryPrefix; docPrefix; license; copyright; sourceUrl }`(접두어·풀링·파일 이름은 S10 에서 확인한 값) | 다운로드·로드·고지가 같은 값을 쓴다 |
| `packages/harness/src/wiki/model-download.ts` (신규) | §6.6 다운로드·검증·`ready.json` | `downloadModel(o: { modelsDir; spec; fetch; onProgress? }): Promise<Result<void>>` | 앱이 부르지만 Electron 이 필요 없어 하네스에 둔다 |
| `packages/harness/src/wiki/search.ts` (신규) | `search.sqlite` 열기·검사·재구축, FTS·벡터 upsert, 하이브리드 질의(RRF) | `class WikiSearchIndex { static open(file, loadPages, signature): Result<WikiSearchIndex>; upsert(p, vectors?: Float32Array[]): void; markPending(slug): void; pending(): string[]; search(q, o: { kind?; limit; includeArchived; queryVector?: Float32Array }): SearchHit[]; close(): void }`<br>`rrf(lists: string[][], k = 60): string[]`(순수, export) | DB 수명주기가 있어 클래스. 실패는 Result |
| `packages/harness/src/wiki/store.ts` (재작성) | 위키 하나(Root 또는 Group)의 진입점: 작성자 검사, 쓰기 트랜잭션, 검색·lint 조합 | `createWikiStore(o: { dir; scope: 'root' \| 'group'; repos: { key; path }[]; git: GitRunner; embedder: () => Promise<Embedder \| null>; rootDir?: string }): WikiStore`<br>`WikiStore = { search; read; write; archive; history; request; requests; resolve; lint; status; reflected }` 각 `Promise<Result<…>>`<br>`addWikiWriter(dir, sessionId)`(유지, 인자를 위키 폴더로)<br>`appendGroupEvent(rootWikiDir, e)`(신규, 앱용)<br>`isReflected(rootWikiDir, groupId): Promise<boolean>`(신규, 앱용. `remove-group` 검사와 삭제 미리보기, §4.5.5)<br>`ensureV2(dir): Promise<Result<{ renamedTo: string \| null }>>`(v1 이름 바꾸기, §11.3) | 앱이 쓰는 공개 함수 이름(`addWikiWriter`) 유지 |
| `packages/harness/src/wiki/guard.ts` (수정) | 정규식에 `archive`·`reflected` 추가, 위키 경로 판정을 `root/wiki`·`group_*/wiki` 로 | `guardDecision(...)` 시그니처 유지 | 집행 2겹째 |
| `packages/harness/src/cli.ts`, `cli-help.ts` (수정) | `wiki` 하위 명령 12개, `--group` 해석(그룹 기록에서 그룹 폴더 찾기), 작성자 판정 | `wikiCommand(ctx: { projectFolder; groupFolder: string \| null; repos }, args, actor: { sessionId; role })` | 현행 구조 유지 |
| `src/shared/contract/app.ts` (수정) | 프리셋·배너 계약 | `PresetKind` 에 `'merge'`, `PRESET_KINDS`, `BannerKind` 에 `'model-download'` | §4.5.1·§6.6 |
| `src/shared/contract/index.ts` (수정) | 프리셋 메타·삭제 미리보기 | `PRESETS` 에 Merge, `GroupDeletePreviewResult` 성공 값에 `unreflectedWiki: boolean` | §4.5.1·§4.5.5 |
| `src/shared/contract/bots.ts` (수정) | 역할·모델 슬롯·프로젝트 기록 | `SessionRole`·`RoleSlot` 에 `'merger'`, `ROLE_SLOTS`·`SESSION_ROLE_LABELS`·`emptyRoleModels`, `Project.knowledgeSessionId: string \| null`·`Project.knowledgeTerminalId: string \| null`(봇 필드와 같은 모양) | §4.5.2·§4.5.3 |
| `src/shared/contract/harness.ts` (수정) | 봇·허브 명령 | `AgentCommandAction` 에 `'reflect' \| 'remove-group'`, `target` 주석 갱신(create-group merge 에서 씁) | §7.2 |
| `src/main/state/groups.ts` (수정) | 그룹 기록 | `mergeTarget: { groupId } \| null`, 역할 화이트리스트에 `merger` | 옛 기록은 `null` 로 읽는다 |
| `src/main/pi/launch.ts` (수정) | `toShellCommand` 에 `GRAPH_PI_SESSION_ID`, `ROLE_ARGS.merger = ['--no-mcp']` | 인자에 `sessionId` 추가 | `--writer` 제거 |
| `src/main/harness/create-commands.ts` (수정) | 지식 관리자 작성자 등록 대상을 Group Wiki 로, `create-group` 뒤 `group-created` 사건, Merge 프리셋 검사와 `mergeTarget` 기록, 병합자 검사와 Merge 그룹 역할 제한(D26), `reflect`·`remove-group`(대상 제한 검사 → 워크트리 삭제 → 그룹 삭제, D24) action | `CreateExecDeps.addWikiWriter(wikiDir, sessionId)`, `appendGroupEvent(projectId, e)`, `ensureRootKnowledge`, `removeGroup` 추가 | 기존 실행 경로 재사용 |
| `src/main/projects/group-edit.ts` (수정) | 그룹 삭제 뒤 `group-deleted` 사건(Merge 그룹 제외) | `deps.appendGroupEvent` 추가 | — |
| `src/main/projects/group-delete-preview.ts` (수정) | 반영 안 된 Group Wiki 판정 | 결과에 `unreflectedWiki` | §4.5.5 |
| 새 `src/main/projects/knowledge.ts` | 프로젝트 전용 지식 관리자 세션 생성·보장(재개)·작성자 등록, `reflect` 처리(`merged` 사건 + `say`) | `ensureRootKnowledge(projectId): Promise<Result<{ sessionId }>>`(기록 없음→생성, 터미널 없음→재개 또는 새 id)<br>`reflect(projectId, mergeGroupId, hubSessionId): Promise<Result<void>>` | [사실] 봇의 `startBot`·`ensureBot`(`src/main/projects/service.ts`) 규칙을 따른다. 서비스 파일을 키우지 않으려고 분리 |
| `src/main/projects/service.ts` (수정) | 프로젝트 생성 때 지식 관리자 생성, 봇 보장 때 같이 보장(D25) | `create` 가 `startBot` 뒤 `ensureRootKnowledge` 호출(실패해도 생성 성공), `ensureBot` 도 호출 | §4.5.3 |
| `src/main/state/projects.ts` (수정) | 지식 관리자 기록 | `setKnowledge(projectId, { sessionId, terminalId })`, 새 기록·옛 기록은 `null` | `setBot` 과 같은 모양 |
| `src/main/projects/recorded.ts`·`delete.ts` (수정) | 프로젝트 삭제 때 지식 관리자 세션 파일·상태 폴더·터미널 정리 | `recordedSessionIds` 에 `knowledgeSessionId`, 터미널 목록에 `knowledgeTerminalId` | §4.5.3 정리 |
| `src/main/wiki/model-wire.ts` (신규) | 지식 관리자 세션을 처음 띄울 때 `downloadModel` 을 백그라운드로 시작(중복 실행 방지), §6.6 배너 갱신 | `ensureModel(): void` | 배너는 기존 배너 전달 경로를 쓴다 |
| `src/renderer/src/dialogs/SettingsDialog.tsx` (수정) | 모델 슬롯 라벨 | `병합자` 줄 | §4.5.2 |
| 그룹 삭제 확인·프리셋 선택 화면(renderer, 파일은 목업 뒤 확정) | 미반영 경고 문구, Merge 프리셋 표시 여부 | — | [사실] renderer 는 `PRESETS` 를 쓰지 않는다. Merge 를 사용자 화면에서도 고를 수 있게 할지는 목업 검토 때 묻는다 |
| `src/main/preset.ts` (수정) | §7.4 지시문, `PRESET_STEPS.merge`, `HubContext.mergeTarget` | 내부 함수만 | — |

- CLI 가 `--project` 로 프로젝트 폴더·저장소 목록을, `--group` 으로 그룹 폴더(`hubCwd`)를 찾는 방법은 ADR-0018 구조의 프로젝트·그룹 기록 파일을 읽는 것이다. 지금 CLI 가 이 기록들을 어떤 함수로 읽는지는 **미확인**이다(구현 전 현재 코드 확인).

## 9. 외부 라이브러리 사용 설명서

### 9.1 `node:sqlite` (채택, 내장)

- 준비: 설치할 것이 없다. [사실] 호스트 v26.13.0, SQLite 3.54.0 에서 FTS5 trigram 을 확인했다. 최소 지원 Node 버전은 **미확인**이다(trigram 은 SQLite 3.34.0 이상 필요, SQLite 문서 기준).
- 호출 순서: `new DatabaseSync(file)` → `db.exec(DDL)` → `db.prepare(sql)` → `.run(...)` / `.all(...)` / `.get(...)` → `db.close()`.
- 인자·반환: `prepare` 는 `StatementSync`, `run` 은 `{ changes, lastInsertRowid }`, `all` 은 행 객체 배열(null-prototype 객체, 실측). BLOB 은 `Uint8Array` 로 넣고 꺼낸다(`Float32Array` 는 `new Uint8Array(v.buffer)` 로 넣고 `new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)` 로 꺼낸다. 꺼낸 값의 정렬(alignment) 문제는 **미확인**이라 복사본을 만든다).
- 오류: SQL 오류·손상 파일이면 예외를 던진다. `search.ts` 가 try/catch 로 `Result` 로 바꾸고, 열기 실패면 파일을 지우고 한 번 다시 만든다.
- 최소 예시:

```ts
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(file);
db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(slug UNINDEXED, title, summary, body, tokenize='trigram')`);
db.exec(`CREATE TABLE IF NOT EXISTS vectors(slug TEXT, chunk INTEGER, model TEXT, dim INTEGER, vec BLOB, PRIMARY KEY(slug, chunk))`);
db.prepare('INSERT INTO pages_fts(slug,title,summary,body) VALUES (?,?,?,?)').run(slug, title, summary, body);
const hits = db.prepare(`SELECT slug FROM pages_fts WHERE pages_fts MATCH ? ORDER BY bm25(pages_fts, 0, 5.0, 3.0, 1.0) LIMIT 30`)
  .all(`"${q.replaceAll('"', '""')}"`);
db.close();
```

- 주의: 사용자 질의는 FTS 문법을 피하려고 큰따옴표 구(phrase)로 감싼다. 단위 테스트에 넣는다.

### 9.2 git CLI (현행과 같은 외부 프로세스)

- 준비: 사용자 PC 의 `git`(현행 위키·프로젝트 기능이 이미 씀).
- 메인 브랜치: `git -C <본 체크아웃> symbolic-ref --quiet --short HEAD` → stdout 한 줄 브랜치 이름. detached HEAD 면 exit 1, 출력 없음 → `main-unknown`.
- blob 조회: `git -C <repo> ls-tree -z <ref> -- <path1> <path2> …` → NUL 로 구분된 `<mode> SP <type> SP <object>\t<path>`. 없는 경로는 나오지 않으므로 입력에서 출력을 뺀 차집합이 `anchor-missing` 이다. ref 가 없으면 exit≠0 → `ref-missing`(Group) 또는 `main-unknown`(Root).
- Windows: 경로 인자가 많으면 명령줄 길이 한도(약 32K 자)에 걸릴 수 있어 나눠 부른다. 실제 한도에 닿는 페이지 수는 **미확인**이다.

### 9.3 임베딩 런타임: `onnxruntime-node` + `@huggingface/tokenizers` (채택, [결정 D19])

아래 사용법은 패키지 README·문서 기준이며 이번에 직접 실행하지 않았다(**미확인**). §13 의 S10 에서 실제로 돌려 확인하고, 다르면 이 절을 고친다.

- 준비: `npm i onnxruntime-node@1.31.1 @huggingface/tokenizers@0.2.0`(버전은 보고서 확인 값, 두 패키지만 추가한다). `onnxruntime-node` 는 설치 때 플랫폼별 네이티브 바이너리(`onnxruntime_binding.node`, Windows 는 `onnxruntime.dll`)를 둔다. `@huggingface/tokenizers` 0.2.0 이 순수 JS 인지 네이티브 바인딩인지는 보고서가 실행으로 확인하지 않았다(**미확인**). 모델 폴더에는 `MODEL_SPEC.onnxFile`(ONNX)과 `tokenizer.json` 이 있어야 한다(§6.6).
- 호출 순서:
  1. 토크나이저: `tokenizer.json` 을 읽어 토크나이저를 만든다. 정확한 생성 함수 이름과 인자(파일 경로인지 JSON 문자열인지)는 **미확인**이다.
  2. 접두어: 질의는 `MODEL_SPEC.queryPrefix + text`, 문서는 `docPrefix + text`.
  3. 토큰화: 문장 배치를 `input_ids`·`attention_mask`(필요하면 `token_type_ids`)로 바꾸고 가장 긴 문장에 맞춰 채운다(padding). 길이 제한은 청크 길이(§6.3)로 맞춘다.
  4. 세션: `const session = await ort.InferenceSession.create(onnxPath, { executionProviders: ['cpu'] })`. 한 번 만들고 검색 한 번(CLI 프로세스 하나) 동안 다시 쓴다.
  5. 입력: `session.inputNames` 로 이름을 확인하고 `new ort.Tensor('int64', BigInt64Array.from(ids), [n, len])` 로 넣는다.
  6. 실행: `const out = await session.run(feeds)` → `out[session.outputNames[0]]` 의 `.data`(Float32Array)와 `.dims`([n, len, dim] 또는 [n, dim]).
  7. 풀링·정규화: 출력이 3차원이면 `MODEL_SPEC.pooling`(CLS 또는 마스크 평균)으로 문장 벡터를 만들고 L2 정규화한다(`pool` 순수 함수, 단위 테스트).
  8. 정리: `await session.release()`.
- 오류: `InferenceSession.create`·`run` 은 Promise reject 로 실패한다(파일 없음, 지원하지 않는 연산자, 메모리 부족). 네이티브 모듈을 못 찾으면 `import` 자체가 실패한다. `openEmbedder` 가 동적 `import()` 와 생성을 모두 try/catch 로 감싸 `model-error` 로 바꾸고, 검색은 키워드로 돈다(§6.5).
- 특징: 풀링·정규화·접두어를 우리가 맞춘다. 모델 카드의 파이썬 예제와 같은 문장의 벡터를 비교하는 테스트를 S10 에서 만들어 남긴다(§6.3 검증 4).

**최소 예시(패키지 쪽, 토크나이저 생성 부분은 미확인이라 비워 둠)**

```ts
import * as ort from 'onnxruntime-node';
const session = await ort.InferenceSession.create(onnxPath, { executionProviders: ['cpu'] });
const { ids, mask, len } = tokenize([spec.queryPrefix + query]); // @huggingface/tokenizers 호출(구현 때 확인)
const out = await session.run({
  input_ids: new ort.Tensor('int64', BigInt64Array.from(ids), [1, len]),
  attention_mask: new ort.Tensor('int64', BigInt64Array.from(mask), [1, len]),
});
const [vec] = pool(out[session.outputNames[0]], mask, spec.pooling); // L2 정규화 포함
await session.release();
```

**인터페이스 사용 쪽 최소 예시**

```ts
const opened = await openEmbedder(modelsDir());
if (!opened.ok) return keywordOnly(opened.reason);          // §6.5 대체 동작
const [qv] = await opened.embedder.embed([query], 'query');
const hits = index.search(query, { limit: 10, includeArchived: false, queryVector: qv });
await opened.embedder.close();
```

### 9.4 `fetch` (Node 내장, 모델 다운로드)

- 준비: 없음(Node 내장).
- 호출: `const res = await fetch(url, { redirect: 'follow' })` → `res.ok` 확인 → `res.body` 를 `Readable.fromWeb` 로 바꿔 `<파일>.partial` 에 `pipeline` 하며 `crypto.createHash('sha256')` 을 갱신한다.
- 오류: 네트워크 오류는 reject, HTTP 오류는 `res.ok === false`. 429·5xx 만 재시도한다(§6.6).

## 10. 의존성·라이선스 표

버전·라이선스·근거는 [[90-reference/llm-wiki-v2-embedding-licenses]](2026-12-15 확인)를 따른다. 법률 자문이 아니다. 런타임은 D19, 모델은 D20 으로 정했다. S10 이 실패하면 bge-m3 로 바꾸고(D22), S10b 도 실패하면 Qwen3-Embedding-0.6B(D27)로 바꾼다. Qwen3 의 ONNX 변환 저장소는 라이선스 표기가 없어 조건부이며 바꿀 때 라이선스를 다시 확인한다.

| 이름 | 버전 | 라이선스 | 근거 URL | 상태 |
| --- | --- | --- | --- | --- |
| Node.js (`node:sqlite`, `fetch` 포함) | 호스트 v26.13.0 실측 | MIT | [LICENSE](https://github.com/nodejs/node/blob/main/LICENSE) | 채택(기존 사용) |
| SQLite (FTS5, trigram) | 3.54.0 (Node 내장, 실측) | Public Domain | [copyright](https://www.sqlite.org/copyright.html) | 채택(기존 사용) |
| Git | 사용자 설치본(버전 미확인) | GPL-2.0, 외부 프로세스 호출만 | [about](https://git-scm.com/about/free-and-open-source) | 채택(기존 사용) |
| `onnxruntime-node` | 1.31.1 | MIT | [npm](https://www.npmjs.com/package/onnxruntime-node), [LICENSE](https://github.com/microsoft/onnxruntime/blob/main/LICENSE), [ThirdPartyNotices.txt](https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt) | 채택(D19, 직접 의존) |
| `@huggingface/tokenizers` | 0.2.0 | Apache-2.0 | [npm](https://www.npmjs.com/package/@huggingface/tokenizers) | 채택(D19, 직접 의존). 네이티브 바인딩이 따라오면 그 패키지 라이선스를 S10 에서 확인해 이 표에 더한다 |
| `Snowflake/snowflake-arctic-embed-m-v2.0` (모델) | 리비전 고정(구현 때 확인) | Apache-2.0, 카드에 상용 무료 명시 | [모델 카드](https://huggingface.co/Snowflake/snowflake-arctic-embed-m-v2.0) | 채택(D20). ONNX 파일·런타임 지원은 S10 에서 확인 |
| `BAAI/bge-m3` + `Xenova/bge-m3`(ONNX) | 리비전 고정 | MIT (ONNX 저장소도 MIT 표기) | [모델 카드](https://huggingface.co/BAAI/bge-m3), [ONNX](https://huggingface.co/Xenova/bge-m3) | S10 실패 때 교체 모델(D22), S10b 검증 |
| `Qwen/Qwen3-Embedding-0.6B` + `onnx-community/Qwen3-Embedding-0.6B-ONNX` | 리비전 고정 | Apache-2.0 (변환 저장소는 표기 없음 → 조건부, 교체 시 재확인) | [모델 카드](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B), [ONNX](https://huggingface.co/onnx-community/Qwen3-Embedding-0.6B-ONNX) | S10b 실패 때 교체 모델(D27), S10c 검증, **조건부** |

쓰지 않는 것: `@huggingface/transformers` 4.3.2(D19. 의존성 `sharp` 의 Windows libvips 가 LGPL-3.0-or-later)와 그가 끌고 오는 `sharp`·`@img/sharp-*`·`onnxruntime-web`·`@huggingface/jinja`, `sqlite-vec`(MIT OR Apache-2.0 이지만 pre-v1·Windows 로드 실패 사례), LanceDB(네이티브 의존성이 큼), QMD(기본 모델 embeddinggemma 가 수동 게이트·Gemma 약관), `jina-embeddings-v3`(CC-BY-NC-4.0, 비상업), `nomic-embed-text-v2-moe`·`KURE-v3`(조건부 미해소), Ragas(§12).

### 10.1 상용 배포 고지 의무 [근거: 보고서 §4.2]

앱 설치본(또는 모델 폴더)에 다음을 넣는다. 설치본 쪽은 설치 폴더의 `THIRD-PARTY-NOTICES` 파일을 제안한다. 앱 안에 "라이선스" 화면을 둘지는 이번 결정(D21)에 없어 범위 밖이다. 모델 쪽은 §6.6 의 첫 알림이 이름·라이선스·출처를 보이고, 모델 폴더에 사본을 둔다.

1. MIT 전문과 저작권 고지: `onnxruntime-node`(npm 패키지에 LICENSE 가 없으므로 저장소 LICENSE 를 복사).
2. `onnxruntime` 저장소의 `ThirdPartyNotices.txt` 전문(npm 패키지에 없다).
3. Apache-2.0 전문: `@huggingface/tokenizers`(패키지에 NOTICE 파일이 있는지는 설치 때 확인).
4. LGPL 구성요소는 없다(D19 로 transformers.js·sharp 를 뺐다). 설치 후 `npm ls --all` 결과에 `sharp`·`@img/*` 가 없는지를 S12 에서 확인한다.
5. 모델: 모델 라이선스 사본, 모델 카드의 저작권자, 원본 URL, 고정 리비전. HF 모델 저장소에는 LICENSE 파일이 없는 경우가 많아 앱이 사본을 넣어야 한다. §6.6 의 `<modelsDir>/…/LICENSE`·`NOTICE.md` 가 이것이다.
6. HF 약관: 앱이 최종 사용자를 대신해 내려받을 때 사용자에게 HF 약관이 어떻게 적용되는지는 약관에 명시가 없다(**미확인**, 보고서 §5). 다운로드 출처는 §6.6 의 첫 알림이 알린다(D21).

## 11. 기존 구현에서의 전환

### 11.1 없애거나 바꾸는 것 [제안]

| 대상 | 처리 |
| --- | --- |
| 6개 폴더 규칙, `validatePagePath`(`packages/harness/src/wiki/page.ts:56`) | 평면 slug + `kind` |
| 앞머리 `module`·`level`·`repo`·`verified_commit`·`source_files`·`related_pages` | `kind`·`summary`·`anchors`·`revision`·`supersedes`·`amends` |
| `.meta/requests.jsonl`, `log.md` 원본 역할 | `.wiki/events.jsonl` |
| `.meta/writers.json` | `.wiki/writers.json`(형식 유지). 위키마다 따로 |
| `effectiveStatus`/`stalePages`(페이지마다 `git diff … HEAD`) | `anchors.ts` 메인 브랜치 `ls-tree` 일괄 조회 |
| `searchPages` 전수 스캔 | `search.ts` FTS5 + 임베딩 RRF |
| CLI `wiki sync`, `--writer` 등 플래그 | §7.2 |
| 위키 하나(프로젝트당) | Root + Group 두 겹 |

### 11.2 영향 범위 [사실: 파일 존재 확인 / 제안: 수정 내용]

- 테스트: `packages/harness/src/wiki/page.test.ts`·`store.test.ts` 재작성, `guard.test.ts` 에 `archive`·`reflected`·그룹 경로 추가, `packages/harness/src/cli-wiki.test.ts` 재작성, `cli-help.test.ts` 명령 목록, `src/main/pi/launch.test.ts` 환경변수, `src/main/preset.test.ts` 지시문 문구, `src/main/harness/create-commands.test.ts` 작성자 등록 대상·`group-created` 사건, `src/main/projects/group-edit.test.ts` `group-deleted` 사건. 병합 흐름(§4.5)으로 `src/main/state/store.test.ts`(merger 슬롯), `src/main/state/groups.test.ts`(`mergeTarget`, merger 역할), `src/main/harness/create-commands.test.ts`(Merge 프리셋 검사, 병합자 제한, `reflect`·`remove-group`), `src/main/projects/group-delete-preview.test.ts`(`unreflectedWiki`), 새 `src/main/projects/knowledge.test.ts`(생성·재개·`reflect`), 프로젝트 생성·봇 보장 때 지식 관리자(D25, `src/main/projects/service.ts` 의 기존 테스트 파일), 프로젝트 삭제 정리(`recorded.ts`·`delete.ts` 기존 테스트), 병합 워크트리(D23)·Merge 그룹 역할 제한(D26)·`remove-group` 대상 제한과 삭제 순서(D24, `create-commands.test.ts`), Root KR 알림(`packages/harness/src/cli-wiki.test.ts`). 각 기존 테스트 파일 이름은 구현 때 확인한다(**미확인**).
- 시나리오: `scripts/scenario-wiki.mjs`(`npm run scenario:wiki`)를 새 흐름으로 다시 작성한다.
- e2e: 병합자 모델 슬롯이 늘어 `e2e/role-models.spec.ts` 의 슬롯 목록 기대값이 바뀐다. 삭제 확인의 미반영 경고와 모델 다운로드 배너는 목업 확정 뒤 e2e 를 더한다.
- 문서: [[10-architecture/llm-wiki]] superseded, [[30-specs/SPEC-llm-wiki]] 재작성, [[20-decisions/ADR-0016-llm-wiki]] 를 새 ADR 로 대체, [[30-specs/SPEC-bots]] §6·결정 6(봇 병합 규칙 → Merge 프리셋, §4.5.6), [[30-specs/SPEC-hub-orchestration]] 의 병합·지식 관리자 문구와 Merge 허브 단계, 용어집(Root Wiki, Group Wiki, 반영, 메인 브랜치, kind, Merge 프리셋, 병합자, 프로젝트 전용 지식 관리자).

### 11.3 v1 데이터 처리 [결정 + 제안]

[결정] v1 데이터는 옮기지 않는다. 옛 폴더 이름만 `wiki.v1-<날짜>` 로 바꾸고 빈 위키로 시작한다.

- 대상: Root Wiki 위치(`<프로젝트 작업 폴더>/root/wiki`)에 있는 v1 위키. Group Wiki 는 v1 에 없었다.
- 판정 [제안]: 위키 폴더가 있고 `.wiki/` 가 없으면 v1 으로 본다(v1 은 `.meta/` 를 쓴다).
- 시점 [제안]: Root store 를 처음 열 때(`ensureV2`). 잠금 파일이 v2 폴더 안에 있으므로 잠금보다 먼저 한다. 두 프로세스가 동시에 바꾸려 하면 한쪽의 `rename` 이 `ENOENT` 로 실패하는데, 그쪽은 다시 판정해 v2 로 진행한다.
- 이름: `wiki.v1-<YYYYMMDD>`(로컬 날짜). 같은 이름이 있으면 `-2`, `-3` 을 붙인다. 이름을 바꾼 사실은 새 Root `events.jsonl` 첫 사건(`type: "migrate"`, `renamedTo`)과 `log.md` 에 남긴다.
- 커밋된 main 의 옛 위치(`<dataDir>/projects/<id>/wiki`)는 ADR-0018 구조에서 옮기지 않는다. 이 설계가 건드리지 않는 위치다.

## 12. 평가 계획 [제안]

| 지표 | 측정 방법 | 목표(제안 값) |
| --- | --- | --- |
| 검색 recall@5, MRR | 이 저장소 `docs/` 로 페이지 30~50장을 합성하고, 정답 페이지가 정해진 질문 50개(한국어 부분어·영어 식별자·짧은 질의·**뜻은 같고 단어가 다른 질의** 섞음)로 `node --test` 픽스처. keyword 와 hybrid 를 각각 잰다 | hybrid recall@5 ≥ 0.85, keyword 보다 낮지 않음 |
| 검색 지연 | 합성 500장, `wiki search` 100회 중앙값. 모델 로드 포함 CLI 1회 전체 시간과 검색 자체 시간을 따로 | keyword < 100ms, hybrid CLI 1회 < 3초(모델 로드 포함, 측정 전 추정값) |
| 임베딩 시간 | 페이지 1장 쓰기의 임베딩 시간, 500장 전체 lint 백필 시간 | 쓰기 1건 < 2초(추정값) |
| stale 탐지 | 임시 git 저장소에서 메인 브랜치 파일 수정·되돌림·삭제·이동, 본 체크아웃 브랜치 변경, detached HEAD, Group 브랜치 삭제 | 기대 판정 표와 정확히 일치 |
| 쓰기 충돌 | 두 프로세스가 같은 `--base-revision` 으로 동시에 쓰기, Group `work` 쓰기와 Root 쓰기 동시 | 정확히 1건 성공·1건 `conflict`, 교착 없음, 손상 없음 |
| 품질 체계 효과 | 같은 시나리오를 약한 모델·강한 모델로 실행해 페이지마다 lint W 위반 수, 체크리스트 10항목 충족률(사람 표본 점검), 쓰기 E 거절 횟수 비교 | 약한 모델의 W 위반 수가 강한 모델의 1.5배 이하(제안 값) |
| 병합·반영 흐름 | 그룹 생성 → Group 쓰기 → Merge 그룹 생성 → 병합자 병합·검증 → `--ff-only` → lint KR → `reflect` → 반영 → `reflected` → 삭제 질문 → 두 그룹 삭제 | `STATUS.md` 상태 전이가 §2.5 표와 일치, Root 페이지 앵커가 모두 메인 브랜치, Merge 그룹은 `STATUS.md` 에 없음 |
| 반영 순서 | Merge 그룹 둘이 연달아 `reflect`(프로젝트 전용 지식 관리자 하나) | 두 그룹이 `merged` 시각 순으로 한 번씩 `reflected`, 같은 그룹 이중 반영 없음 |
| 병합 실패 | 충돌을 풀 수 없는 대상, 검증 실패 대상 | 메인 브랜치·본 체크아웃 변화 없음(병합 워크트리만 변경), `merged` 사건 없음, 대상 그룹 "진행 중" 유지 |
| `--ff-only` 실패 | 병합·검증 뒤 메인 브랜치에 커밋 추가 | Merge 허브가 병합자에게 다시 병합을 맡기고, 재검증 뒤 `--ff-only` 성공. 그 사이 메인 브랜치는 빨리감기 외에 변화 없음 |
| Merge 그룹 역할 제한 | Merge 허브가 구현자·지식 관리자 생성 시도 | 거절 문구, 세션 없음(D26) |
| 그룹 삭제 | 승인 알림 뒤 `remove-group`(대상 → Merge), 미반영 그룹·일반 Feature 그룹·봇 아닌 호출자 | 워크트리·그룹 삭제와 `deleted` 사건, 거절 경우는 §4.5.5 문구로 exit 1·변화 없음 |
| 지식 관리자 생성 | 새 프로젝트 생성, 지식 관리자 기록 없는 기존 프로젝트 열기, 앱 재시작 | 프로젝트마다 세션 하나, 재시작 뒤 같은 세션 재개(D25) |
| Root KR 알림 | 병합 없이 봇이 Root `wiki request` | 지식 관리자 방에 `say` 한 건, 지식 관리자가 KR 을 `resolve` |
| 대체 동작 | 모델 폴더 없음, `ready.json` 없음, 모델 파일 손상 | 모두 `mode=keyword`, exit 0 |
| 실제 모델 시나리오 | `scenario-wiki` 재작성(§13 S15) | 전 단계 통과 |

- Ragas Faithfulness(Apache-2.0, Python, LLM 판정, [docs](https://docs.ragas.io/en/latest/concepts/metrics/available_metrics/faithfulness/))는 채택하지 않는다. 런타임이 다르고 판정 비용이 든다.
- stale 비율은 표준 지표가 없어(조사 보고서 §3) "verified 중 stale 페이지 비율" 로 정의하고 lint 출력에서 센다.

## 13. 단계별 구현 계획 [제안]

"통과" 는 실패 0 을 뜻한다. 각 단계는 커밋 1개다. S10 은 S11 의 전제 조건이다. S10 이 실패하면 S10b(bge-m3 교체, D22)를 하고, S10b 까지 실패하면 S10c(Qwen3 교체, D27)를 한다. S10c 도 실패하면 S11 을 멈추고 사용자에게 실패 항목과 함께 묻는다. 나머지 단계(키워드 검색, 병합 흐름)는 S10 결과와 상관없이 진행할 수 있다.

| # | 내용 | 검증 명령 | 기대 결과 |
| --- | --- | --- | --- |
| S0 | 새 ADR(ADR-0016 대체, Merge 프리셋·병합자 포함), SPEC 재작성(SPEC-llm-wiki, SPEC-bots §6, SPEC-hub-orchestration), 목업(`mock/`: CLI 출력·`STATUS.md`, 봇에게 병합을 요청하고 Merge 그룹이 생기는 화면, 반영 완료 뒤 삭제 질문, 미반영 삭제 경고, 모델 다운로드 첫 알림·진행 배너, 설정의 `병합자` 모델 줄), 이 문서 active 전환 | 문서 검토, 사용자 승인 | 승인 기록 |
| S1 | `paths.ts`(`groupWikiDir`·`modelsDir`)·`kinds.ts`·`page.ts` + 테스트 | `node --test packages/harness/src/wiki/kinds.test.ts packages/harness/src/wiki/page.test.ts` | 통과 |
| S2 | `events.ts`·`lock.ts` + 테스트(fold, 그룹 현황 fold, 동시 잠금, 만료 잠금) | `node --test packages/harness/src/wiki/events.test.ts packages/harness/src/wiki/lock.test.ts` | 통과 |
| S3 | `anchors.ts` + 임시 git 저장소 테스트(메인 브랜치 감지, Group 브랜치, 수정·되돌림·삭제) | `node --test packages/harness/src/wiki/anchors.test.ts` | 판정 표 일치 |
| S4 | `lint.ts`(§4.8 전 규칙) + 규칙마다 위반·통과 픽스처 | `node --test packages/harness/src/wiki/lint.test.ts` | 통과, 규칙 id 전부 커버 |
| S5 | `catalog.ts`(`SCHEMA.md`·`STATUS.md` 포함) + 테스트 | `node --test packages/harness/src/wiki/catalog.test.ts` | 통과 |
| S6 | `search.ts` FTS 부분 + `rrf` + 테스트(한국어 부분어, 2글자 대체, 재구축) | `node --test packages/harness/src/wiki/search.test.ts` | 통과 |
| S7 | `store.ts`(Root·Group, 작성자, 충돌, 스냅숏, 잠금 순서, `ensureV2`, `appendGroupEvent`, 가짜 `Embedder`) + 테스트 | `node --test packages/harness/src/wiki/store.test.ts` | 통과 |
| S8 | CLI·도움말 12개 명령 + 테스트 | `node --test packages/harness/src/cli-wiki.test.ts packages/harness/src/cli-help.test.ts` | 통과, 종료 코드 표 일치 |
| S9 | 가드, `launch.ts` 환경변수, `preset.ts` 지시문, `create-commands.ts`·`group-edit.ts` 사건·작성자 + 테스트 | `npm test` | typecheck 0, 전체 통과 |
| S10 | 임베딩 사전 검증(D19·D20): `onnxruntime-node`·`@huggingface/tokenizers` 를 설치하고 §6.3 검증 1~6 을 호스트 Node·패키징된 앱 경로에서 실행. 고정 리비전·파일 sha256·크기, 접두어·풀링, 로드 시간, `@huggingface/tokenizers` 의 네이티브 여부와 라이선스를 `docs/90-reference` 에 기록 | `node scripts/spike-embed.mjs` (일회용) | 검증 1~6 모두 통과. 하나라도 실패하면 실패로 기록하고 S10b 로 간다 |
| S10b | (S10 실패 때만) bge-m3 교체(D22): §6.3 교체 절차대로 `MODEL_SPEC` 후보값을 `BAAI/bge-m3`·`Xenova/bge-m3` 로 바꾸고 검증 1~6 재실행, 결과를 `docs/90-reference` 에 기록 | `node scripts/spike-embed.mjs` (일회용) | 검증 1~6 모두 통과. 실패하면 S10c 로 간다 |
| S10c | (S10b 실패 때만) Qwen3 교체(D27): ONNX 변환 저장소(`onnx-community/Qwen3-Embedding-0.6B-ONNX`)의 라이선스를 먼저 다시 확인해 기록하고, 풀링 방식 등 모델 사용법을 카드에서 확인해 `MODEL_SPEC` 후보값을 `Qwen/Qwen3-Embedding-0.6B`·변환 저장소로 바꾼 뒤 검증 1~6 재실행, 결과를 `docs/90-reference` 에 기록 | `node scripts/spike-embed.mjs` (일회용) | 라이선스 확인 기록, 검증 1~6 모두 통과. 실패하면 S11 을 멈추고 사용자에게 묻는다 |
| S11 | `embed.ts`·`onnx-embedder.ts`·`model-spec.ts`·`model-download.ts` + 하이브리드 검색 연결 + 테스트(가짜 fetch·sha 불일치·429 재시도, 모델 없음 대체) | `node --test packages/harness/src/wiki/embed.test.ts packages/harness/src/wiki/model-download.test.ts packages/harness/src/wiki/search.test.ts` | 통과 |
| S12 | 앱 다운로드 연결(`model-wire.ts`), `BannerKind` `'model-download'` 첫 알림·진행 표시(§6.6, 목업 기준), 고지 파일 포함(§10.1) | `npm test`, `npm run build`, `npm ls --all` | 통과, 빌드 산출물에 고지 파일 존재, 의존성에 `sharp`·`@img/*` 없음 |
| S13 | Merge 프리셋과 병합자(§4.5.1·4.5.2): 계약(`PresetKind`·`SessionRole`·`RoleSlot`·`AgentCommandAction`), `mergeTarget`, `ROLE_ARGS.merger`, 설정 라벨, `create-group --preset merge` 검사, 병합자 제한·병합 워크트리(D23), Merge 그룹 역할 제한(D26), 지시문(`PRESET_STEPS.merge`, `mergerWikiLines`, 봇·허브 병합 규칙) + 테스트 | `npm test`, `npm run e2e -- e2e/role-models.spec.ts` | typecheck 0, 통과 |
| S14 | Root 반영·삭제(§4.5.3~4.5.5): `knowledge.ts`(프로젝트 전용 지식 관리자 생성·재개, `reflect`), 프로젝트 생성 때 생성과 삭제 정리(D25), Root KR 알림 `say`, `wiki status --pending`·`reflected` 규칙, `isReflected`, `rootKnowledgeLines`, `remove-group`(D24), 미반영 삭제 경고 + 테스트 | `npm test`, 해당 e2e | 통과 |
| S15 | `scenario-wiki.mjs` 재작성: ① 구현자 Group request → ② 그룹 지식 관리자 Group 쓰기(`work` 포함) → ③ 봇이 Merge 그룹 생성 → ④ 병합자 병합·검증, Merge 허브 `--ff-only`·`lint --file-requests` KR → ⑤ `reflect` → 프로젝트 전용 지식 관리자 반영·`reflected` → ⑥ 리뷰어가 Group→Root search 로 답 → ⑦ 비지식 역할 쓰기 차단 → ⑧ 삭제 질문 승인 후 두 그룹 삭제, `STATUS.md` | `npm run scenario:wiki -- --model <id>` | 전 단계 통과 |
| S16 | 평가 픽스처(§12 검색·지연·품질) | `node --test packages/harness/src/wiki/eval.test.ts` | 수치 기록 |
| S17 | 문서: architecture 갱신, 옛 문서 superseded, 용어집, worklog | `npm run build`, `npm run e2e` | build 0, e2e 기존 결과 유지 |

## 14. 결정 사항과 미정 사항

### 14.1 확정된 결정 (2026-12-15 사용자 결정)

| # | 주제 | 결정 | 반영한 절 |
| --- | --- | --- | --- |
| D1 | 위키 위치(초안 Q1) | Root Wiki `<프로젝트 작업 폴더>/root/wiki`, Group Wiki `<그룹 폴더>/wiki` | §2.2, §3 |
| D2 | 두 위키의 내용 | Root: 메인 브랜치 기준 구조·기능·기획·용어 등 대부분 + 진행 중·완료 작업 현황. Group: 그룹에서 한 작업과 그로 바뀐 구조·기획·용어, 결정 | §2.2, §2.5 |
| D3 | 작성자 | Group Wiki 는 그 그룹의 지식 관리자만, Root 는 프로젝트 전용 지식 관리자(프로젝트마다 세션 하나, D17)만. 나머지는 KR | §4.1, §4.2 |
| D4 | 지식 관리자 동시 실행(초안 Q6) | 여러 세션 허용, `--base-revision` 으로 충돌 방지 | §4.3 |
| D5 | 병합 반영 | 메인 브랜치 병합 시 프로젝트 전용 지식 관리자가 Group Wiki 로 Root Wiki 를 고침. 반영된 Group Wiki 는 그룹 삭제 때 삭제 | §4.5 |
| D6 | 사람 승인(초안 Q4) | 없음. 변경은 기록되고 되돌릴 수 있음 | §4.4 |
| D7 | lint KR 자동 생성(초안 Q9) | 병합 후 lint 가 stale 페이지마다 KR 을 자동 생성(`--file-requests`) | §5.3 |
| D8 | 품질 체계 | kind 별 템플릿, 쓰기 체크리스트, lint 기계 검사, 금지 패턴, 예시. kind 목록은 설계자가 제안하고 승인 때 확정 | §2.4, §4.6~4.9, 부록 A |
| D9 | stale 기준(초안 Q2) | 메인 브랜치 기준. 이름 감지·설정 방법은 설계자가 정함 → §5.1(본 체크아웃의 현재 브랜치) | §5.1 |
| D10 | 의미 검색(초안 Q5) | 이번 계획에 포함. FTS5 와 하이브리드. 모델은 처음 쓸 때 HF 에서 한 번 내려받고 이후 로컬 | §6 |
| D11 | 상용화 | 상용화 예정이라 라이선스 확인 필수 | §10 |
| D12 | v1 데이터(초안 Q3) | 옛 폴더를 `wiki.v1-<날짜>` 로 이름만 바꾸고 빈 위키로 시작 | §11.3 |
| D13 | 스냅숏 보관(초안 Q8) | 전부 보관 | §4.4 |
| D14 | 앱 내 위키 뷰어(초안 Q10) | 이번 범위 밖, 다음 기능. 비목표에 둠 | §1.3 |
| D15 | 코드 변경 | 이번 작업은 설계만, 코드 변경 없음 | — |
| D16 | kind 목록(2차 U1) | 8종 + `howto`(절차) = 9종, howto 템플릿 추가 | §2.4, §4.8, 부록 A.9 |
| D17 | 병합·반영 흐름(2차 U2) | 봇이 새 프리셋 Merge 로 병합 전용 그룹을 만든다. Merge 허브가 git merge·충돌 해결·검증·Root 반영 요청을 맡고 봇은 호출만 한다(SPEC-bots §6 변경). 병합·충돌 해결은 새 고정 역할 병합자(전용 지시문·모델 슬롯). Root 반영은 앱이 만들고 프로젝트가 끝날 때까지 재사용하는 프로젝트 전용 지식 관리자 세션 하나가 요청 순서대로 처리. 끝나면 대상 그룹과 Merge 그룹 삭제를 사용자에게 묻는다 | §4.5, §7 |
| D18 | 미반영 그룹 삭제(2차 U3) | 삭제 미리보기에 경고만 보인다 | §4.5.5 |
| D19 | 임베딩 런타임(2차 U4) | `onnxruntime-node` + `@huggingface/tokenizers` 직접. transformers.js·sharp 미사용 | §6.3, §9.3, §10 |
| D20 | 임베딩 모델(2차 U5) | `snowflake-arctic-embed-m-v2.0`. 공식 ONNX·런타임 지원은 미확인이라 S10 검증, 실패 대응은 D22 | §6.3, §13 |
| D21 | 모델 다운로드 표시(2차 U6) | 처음 받을 때 한 번 알림(이름·크기·라이선스·출처) 후 진행 표시. 구현 전 목업 필요 | §6.6 |
| D22 | S10 실패 때 모델(3차 N1) | `BAAI/bge-m3` + `Xenova/bge-m3`(둘 다 MIT). 같은 검증(S10b) 후 사용 | §6.3, §10, §13 |
| D23 | 병합 위치(3차 N2) | 메인 브랜치에서 새 병합 워크트리를 만들어 병합·검증하고, Merge 허브가 본 체크아웃을 `--ff-only` 로 올림 | §4.5.1, §4.5.2 |
| D24 | 삭제 실행자(3차 N3) | Merge 허브가 봇에게 알리고 봇이 새 action `remove-group` 으로 지움 | §4.5.5, §7 |
| D25 | 프로젝트 전용 지식 관리자 생성 시점(3차 N4) | 프로젝트를 만들 때. Root KR 도 바로 처리 | §4.5.3, §5.3 |
| D26 | Merge 그룹 역할(3차 N5) | 병합자와 질의자만 | §4.5.1, §7 |
| D27 | S10b 실패 때 모델(4차 N6) | `Qwen/Qwen3-Embedding-0.6B` + `onnx-community/Qwen3-Embedding-0.6B-ONNX`(ONNX 변환 저장소 라이선스를 교체 시 다시 확인, 풀링 방식 미확인이라 S10c 검증). 실패하면 S11 을 멈추고 사용자에게 묻는다 | §6.3, §10, §13 |

### 14.2 남은 미정 사항

설계 결정으로 남은 미정 사항은 없다. 1차~4차 결정은 모두 §14.1 에 있다. 사용자에게 보이는 문구·배너 모양·화면 배치는 목업(`mock/`) 검토에서 확정한다. 문구가 정해지지 않은 곳은 목업에 `[문구 미정]` 으로 표시한다.

## 15. 위험과 한계

- **권한은 협조적 장치다.** 환경변수, 플래그, 가드 정규식은 같은 셸의 에이전트가 우회할 수 있다(현행과 같음).
- **호스트 Node 에서의 네이티브 모듈 로드.** CLI 는 호스트 Node 에서 돌므로, 패키징된 앱 안의 `onnxruntime-node` 를 호스트 Node 가 불러올 수 있어야 한다. asar 배치·Node 버전 호환은 미확인이다(S10). 실패하면 의미 검색을 앱 프로세스 쪽으로 옮기는 재설계가 필요하다.
- **CLI 한 번마다 모델 로드.** 검색할 때마다 프로세스가 새로 떠 모델을 올린다. 로드 시간이 길면 hybrid 검색이 느리다(§12 측정). 상주 서버는 이번 범위가 아니다.
- **첫 다운로드 실패·지연.** 네트워크·HF 한도·디스크 부족으로 늦거나 실패할 수 있다. 그동안 검색은 키워드뿐이다. 이어받기 동작은 미확인이다.
- **메인 브랜치 감지 규칙의 한계.** 사용자가 본 체크아웃에서 다른 브랜치로 바꾸면 stale 기준도 바뀐다(앱의 워크트리 기준 브랜치와 같은 동작). detached HEAD 면 그 저장소는 판정하지 않는다.
- **파일 단위 앵커의 오탐·미탐.** 포맷만 바꿔도 stale(오탐), 앵커 없는 파일의 동작 변화는 놓침(미탐).
- **반영 누락.** Merge 프리셋을 거치지 않고 앱 밖에서 한 병합은 반영이 시작되지 않는다(비목표). `STATUS.md` 에 그룹이 "진행 중" 으로 남는 것으로 드러난다.
- **반영 전 그룹 삭제의 지식 손실.** 경고를 넘기고 지우면 Group Wiki 가 사라진다(D18).
- **프로젝트 전용 지식 관리자의 문맥 길이.** 프로젝트가 끝날 때까지 같은 세션을 쓰므로 문맥이 길어진다. 에이전트 런타임의 문맥 압축에 맡기고, 반영 순서는 매번 `wiki status --pending`·`wiki read` 로 다시 읽게 해 예전 문맥에 기대지 않게 한다.
- **프로젝트마다 상주 세션 하나(D25).** 병합을 하지 않는 프로젝트에도 지식 관리자 터미널이 뜨고, 알림을 받을 때마다 모델 호출 비용이 든다. 생성이 실패해도 프로젝트 생성은 성공하므로, 그동안 생긴 Root KR 은 다음 보장 때(봇 보장·`reflect`) 처리된다.
- **삭제 승인은 협조적 장치다(D24).** `remove-group` 은 사용자가 승인했는지 기계적으로 확인하지 않는다. 반영 완료·Merge 관계·호출자 검사로 지울 수 있는 대상만 좁힌다(§4.5.5).
- **`--ff-only` 경합(D23).** 병합·검증 사이 메인 브랜치가 자주 움직이면 다시 병합이 반복된다. 횟수 상한을 넘기면 사용자에게 넘긴다(§4.5.2).
- **병합자의 충돌 해결 품질.** 충돌을 잘못 풀면 메인 브랜치에 들어간다. 검증 명령 통과를 메인 갱신의 조건으로 두고, 의도가 갈리는 충돌은 사용자에게 묻게 한다(§4.5.2). 검증 명령이 없는 저장소는 이 안전장치가 약하다.
- **Obsidian 위키 사이 링크.** `[[root/wiki/pages/<slug>|…]]` 가 Obsidian 에서 풀리는지 미확인이다. 안 풀려도 CLI·lint 는 동작한다.
- **품질 체계의 한계.** 템플릿과 lint 는 형식·근거 유무·추측어를 잡을 뿐 내용의 정확성은 보증하지 않는다. 약한 모델 효과는 근거가 없어 측정해야 한다(§12). 추측어 목록 같은 정규식 규칙은 오탐이 있을 수 있다.
- **trigram 인덱스 크기와 짧은 질의.** 인덱스가 본문보다 커질 수 있고(배수 미확인), 3글자 미만 질의는 `LIKE` 대체라 순위 품질이 낮다(의미 검색이 일부 보완).
- **Windows 파일 잠금.** Obsidian·백신이 파일을 열고 있으면 rename 이 `EPERM`/`EBUSY` 로 실패할 수 있다. 짧게 재시도하고 끝내 실패하면 exit 1, 페이지·사건 모두 쓰지 않는다. 사건 append 가 실패하면 페이지만 바뀐 상태가 남을 수 있어 lint 가 "사건 없는 판" 으로 보고하게 한다.
- **잠금 만료 오판.** 30초보다 긴 정상 쓰기는 없을 것으로 보지만, 임베딩을 잠금 안에서 하면 길어질 수 있다. 임베딩 계산은 잠금 밖에서 먼저 하고 잠금 안에서는 저장만 한다(제안).
- **근거 공백.** 승인 큐 효과, 템플릿의 약한 모델 효과, HF 약관의 최종 사용자 적용 범위, Electron·호스트 Node 의 네이티브 모듈 실행은 미확인이다.

## 부록 A. 종류별 템플릿 [제안]

`wiki template --kind <kind>` 가 출력하고 `SCHEMA.md` 에 그대로 렌더링하는 내용이다. `(필수)` 절은 `missing-section`·`empty-section` 검사 대상이다. `<…>` 는 자리표시자로, 남아 있으면 `placeholder` 로 거절된다. 모든 kind 의 공통 마지막 절은 `## 근거`(필수)다: 앵커로 단 파일과 그 밖의 근거(문서 링크, 세션 산출물 경로, 사용자 결정)를 목록으로 적는다.

### A.1 `structure` 구조

```markdown
## 책임 (필수)
<이 부분이 맡는 일 1~3문장. 맡지 않는 일도 한 줄>
## 구성 요소 (필수)
| 이름 | 위치 | 역할 |
| --- | --- | --- |
| <모듈·클래스·함수> | `<저장소 기준 경로>` | <한 줄> |
## 데이터 흐름
<입력 → 처리 → 출력. 필요하면 mermaid>
## 의존 관계
- 이 부분이 부르는 것: <…>
- 이 부분을 부르는 것: <…>
## 근거 (필수)
- `<경로>` — <무엇을 확인했나>
```

### A.2 `feature` 기능

```markdown
## 사용자 동작 (필수)
1. <누가 어디서 무엇을 한다>
## 입력과 결과 (필수)
| 입력 | 결과 |
| --- | --- |
## 오류와 예외 (필수)
| 상황 | 동작 | 문구 |
| --- | --- | --- |
## 구현 위치
- `<경로>` — <역할>
## 근거 (필수)
```

### A.3 `plan` 기획

```markdown
## 목표 (필수)
## 범위 (필수)
- 포함: <…>
- 제외: <…>
## 완료 조건 (필수)
- [ ] <확인 가능한 조건>
## 미정
- <누가 정해야 하는지와 함께>
## 출처 (필수)
<사용자 요청·명세 문서·결정 — 누가 언제 정했나>
## 근거 (필수)
```

### A.4 `term` 용어

```markdown
## 정의 (필수)
<한 문장>
## 쓰는 곳 (필수)
- [[<slug>]] / `<경로>`
## 혼동하기 쉬운 말
- <말> — <차이>
## 근거 (필수)
```

### A.5 `work` 작업 현황

```markdown
## 목적 (필수)
<이 그룹이 하려는 일 1~2문장>
## 상태 (필수)
<진행 중|병합됨|중단|완료> — <YYYY-MM-DD> <한 줄 설명>
## 한 일 (필수)
- <YYYY-MM-DD> <한 일> (<Goal·커밋·브랜치>)
## 남은 일
- <…>
## 바뀐 지식 (필수)
- [[<slug>]] — <무엇이 바뀌었나>
## 근거 (필수)
- 브랜치 `<branch>`, 커밋 `<hash>`
```

### A.6 `decision` 결정

```markdown
## 결정 (필수)
<무엇을 정했나 한 문장>
## 배경 (필수)
## 선택지 (필수)
| 선택지 | 장점 | 단점 |
| --- | --- | --- |
## 이유 (필수)
## 결과와 영향
## 근거 (필수)
<누가 언제 정했나, 관련 ADR·문서>
```

### A.7 `issue` 문제

```markdown
## 증상 (필수)
<정확한 오류 문구를 백틱으로>
## 재현 (필수)
1. <명령·조작>
## 원인
<확인한 원인. 모르면 비우지 말고 "확인하지 못했다" 와 확인한 범위>
## 해결 또는 우회
## 상태 (필수)
<열림|해결됨|우회 중> — <YYYY-MM-DD>
## 근거 (필수)
```

### A.8 `attempt` 실패 시도

```markdown
## 시도한 것 (필수)
## 실패 이유 (필수)
<관찰한 결과·오류 문구>
## 교훈 (필수)
- 하지 말 것: <…>
- 대신 할 것: <…>
## 근거 (필수)
```

### A.9 `howto` 절차

```markdown
## 목적 (필수)
<이 절차로 무엇을 얻는지 한 문장>
## 전제 (필수)
- <필요한 도구·버전·환경변수·먼저 할 일>
## 절차 (필수)
1. <명령은 백틱으로, 실행 위치(폴더)도 적는다>
## 성공 판정 (필수)
<명령 출력·종료 코드·생기는 파일처럼 확인할 수 있는 결과>
## 실패할 때
- <정확한 오류 문구> → <대응, 관련 issue·attempt 링크>
## 근거 (필수)
```
