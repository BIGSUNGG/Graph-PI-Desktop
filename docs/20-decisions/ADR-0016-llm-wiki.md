---
type: adr
status: superseded
updated: 2026-12-18
tags: [adr, wiki, knowledge, harness, permission, stale]
---

# ADR-0016 프로젝트 단위 LLM 위키를 두고 지식 관리자만 쓴다

- 상태: superseded — [[20-decisions/ADR-0019-llm-wiki-v2]] 가 대체
- 날짜: 2026-12-12
- 변경(2026-12-15): 폴더 배치 v2([[20-decisions/ADR-0018-project-folder-layout-v2]])로 위키 위치를 `<프로젝트 폴더>/root/wiki/` 로 옮겼다. 프로젝트 삭제는 프로젝트 폴더를 통째로 지우므로 위키도 함께 지워진다(폴더 밖 저장소는 보존). 가드는 세션 환경 변수 `GRAPH_PI_PROJECT_DIR`·`GRAPH_PI_GROUP_DIR` 으로 프로젝트·그룹 폴더를 알고, 값이 없으면 위키 쓰기를 막으며, 기획자·설계자 쓰기는 그룹 산출물 폴더로 제한한다. 근거 [[50-worklog/2026-12/2026-12-15]]

## 맥락 (Context)

역할 세션(기획자·구현자·리뷰어)은 매번 새로 시작하고, 프로젝트가 왜 이렇게 되어 있는지(업무 규칙, 구조, 실패한 시도)를 스스로 다시 조사한다. 같은 조사를 반복하고, 조사 결과는 세션 대화에만 남아 다음 세션이 읽지 못한다. 봇·허브는 `read`·`edit`·`write` 도구가 막혀 있어(`src/main/pi/launch.ts`) 파일을 읽어 지식을 찾을 수도 없다.

외부 설계서(LLM Wiki 기반 멀티 에이전트 오케스트레이션)는 이 문제를 위키 + 지식 관리자 + 지식 요청으로 푼다. 이 저장소의 제약은 다음과 같다.

- **[확인]** 하네스 상태는 범위별 append-only JSONL 이다(`<dataDir>/groups/<id>/state.jsonl`, `<dataDir>/projects/<id>/state.jsonl`). 프로젝트 범위는 `--project` 로만 쓰고 쓸 수 있는 명령이 정해져 있다(`packages/harness/src/cli.ts:421`).
- **[확인]** 프로젝트 삭제는 `<dataDir>/projects/<id>` 폴더를 통째로 지운다(`src/main/projects/delete.test.ts` 의 `/data/projects/p1` 기대값). 그 아래에 두는 폴더는 삭제 처리를 바꾸지 않아도 된다.
- **[확인]** 역할은 3종 고정이고(`src/shared/contract/bots.ts:8`), 모델 슬롯은 5개다(`:21`). 세션 생성 역할 검증은 `src/main/harness/create-commands.ts:35`, 세션 id 는 실행 전에 `deps.newSessionId()` 로 안다(`:373`).
- **[확인]** 에이전트 런타임 1.6.1 확장은 `tool_call` 이벤트에서 `{ block: true }` 로 도구 실행을 막을 수 있고(`docs/extensions.md`), `--no-extensions` 여도 명시한 `-e <경로>` 는 로드된다(`docs/cli.md`).
- **[확인]** 하네스 CLI 기록자 id 는 `--writer` ?? `PI_SESSION_ID` ?? `'cli'` 로 **세션이 스스로 정한다**(`packages/harness/src/cli.ts:560`).

사용자 확정(2026-12-12): 위키 위치는 앱 데이터 폴더의 프로젝트별 폴더, 모델은 역할 슬롯으로 고른다. 구현 계획은 `C:/tmp/gpd-wiki/wiki4-plan.md`(승인된 설계).

## 결정 (Decision)

1. **위치는 `<dataDir>/projects/<projectId>/wiki/`** 로 두고, 프로젝트 삭제 경로를 바꾸지 않는다. 폴더는 `business/`·`architecture/`·`implementation/`·`decisions/`·`known-issues/`·`failed-attempts/` 여섯 개다. 위키를 쓰는 권한은 `.meta/writers.json`(세션 id 목록), 지식 요청 기록은 `.meta/requests.jsonl` 에 둔다. 지식 요청은 페이지 폴더에 두지 않는다 — 요청은 모든 역할이 남기므로 페이지로 두면 "지식 관리자만 위키를 쓴다"가 깨진다.
2. **페이지는 마크다운 + 앞머리**이고 앞머리 값은 줄마다 JSON 값이다(`key: "문자열"`, `source_files: ["a"]`, `level: 2`). JSON 값은 YAML 로도 유효해 Obsidian 에서 읽히고, 파서는 줄마다 `JSON.parse` 로 끝난다(의존성 추가 없음). 키 순서는 고정이고 모르는 키는 버린다. `status` 저장값은 `verified | draft` 둘뿐이다. `verified` 는 `repo`·`verified_commit`(40자 16진수)·`source_files`(1개 이상)를 요구한다. `repo` 는 stale 판정에 쓸 저장소를 알기 위한 키다(프로젝트에 저장소가 여럿일 수 있다).
3. **지식 관리자는 새 세션 종류가 아니라 `SessionRole` 의 네 번째 값(`knowledge`)이다.** 허브가 `create-session --role knowledge` 로 만들고, 앱 설정에 6번째 모델 슬롯이 생긴다. 새 세션 종류를 만들면 방 참가자·전달·재개·삭제 경로를 모두 바꿔야 한다. 위키는 프로젝트 단위이므로 같은 프로젝트의 어느 그룹에서 만든 지식 관리자든 그 프로젝트 위키를 쓴다.
4. **쓰기 강제는 두 겹**이다.
   - 정식 경로: 페이지는 하네스 CLI `wiki write`·`wiki resolve` 로만 쓰고, CLI 가 `writerFor` 값을 `.meta/writers.json` 과 대조해 없으면 exit 1 로 거부한다. 앱은 지식 관리자 세션을 **띄우기 전에** 그 세션 id 를 등록한다(`deps.newSessionId()` 로 id 를 먼저 안다).
   - 도구 단계: 지식 관리자가 아닌 모든 역할(bot·hub·planner·implementer·reviewer)을 런타임 확장 `-e guard.ts` 로 띄우고, `tool_call` 에서 위키 폴더 아래 `write`·`edit` 와 `wiki write`·`wiki resolve` 를 부르는 `bash` 를 막는다. 기록자 id 는 스스로 적는 값이라 CLI 검사만으로는 다른 세션이 흉내 낼 수 있다.
5. **읽기·검색은 모든 역할이 CLI 로 한다**(`wiki search`, `wiki read`). 색인 파일·외부 검색기(QMD)는 쓰지 않고 페이지 파일을 전수 검색한다(제목 일치 가중 3, module 2, 본문 1). 봇·허브는 `read` 도구가 막혀 있어도 bash 로 CLI 를 부르므로 읽을 수 있다. `shortcut: 전수 스캔, 페이지가 수천 개가 되면 색인으로 바꾼다`.
6. **`stale` 은 저장하지 않고 읽을 때 계산한다.** `verified` 페이지마다 `git -C <repo> diff --name-only <verified_commit> HEAD -- <source_files…>` 를 실행해 결과가 있으면 `stale`(바뀐 파일을 이유로 보여 준다), git 오류면 `stale`(이유: 기준 커밋을 확인할 수 없습니다), `draft` 는 그대로다. stale 을 파일에 저장하면 "누가 stale 로 바꾸나"가 생기고 그 쓰기가 비지식 역할에서 일어난다. 병합이 메인에 들어가 HEAD 가 바뀌면 stale 이 드러난다.
7. **지식 요청(KR)은 위키 전용 append-only jsonl**(`.meta/requests.jsonl`)이다. 어느 역할이든 `wiki request` 로 남기고, 지식 관리자가 `wiki requests` 로 보고 조사한 뒤 `wiki resolve` 로 닫는다(같은 id 의 새 줄을 덧붙이고 마지막 줄이 이긴다 — 하네스 기록과 같은 규칙). 새 하네스 레코드 종류를 만들면 `records.ts`·`envelope.ts`·`project-view.ts`·렌더러 계약까지 바뀐다. 중계(요청자 → 허브 → 지식 관리자 → 허브 → 요청자)는 기존 `say` 경로를 쓴다.
8. **동기화는 읽기 전용**: `wiki sync` 는 stale 목록만 출력하고, 병합 뒤 허브가 그 목록을 지식 관리자에게 넘겨 갱신을 맡긴다. 앱이 자동으로 돌리지 않는다(병합 시점을 앱이 모른다 — 병합은 허브·봇이 bash 로 한다).

## 대안 (Alternatives)

| 대안 | 장점 | 단점 | 선택 여부 |
| --- | --- | --- | --- |
| 위키를 프로젝트 작업 폴더(`<workspaces>/<slug>/wiki`)에 둔다 | 사용자가 탐색기·Obsidian 으로 바로 연다 | 프로젝트 삭제가 이 폴더를 지우는 규칙(앱이 만든 것만 지운다)과 충돌하고, 저장소 안에 섞이면 git 상태가 오염된다 | 제외 |
| 지식 관리자를 봇 옆 프로젝트 상주 세션으로 만든다 | 조사 맥락이 오래 산다 | 상주 세션 수명·재개·삭제 경로를 새로 만들어야 한다(가장 비싼 안) | 제외 |
| 지식 요청을 하네스 레코드 종류로 만든다 | `show` 로 조회되고 앱 화면에도 보인다 | `records.ts`·`envelope.ts`·`project-view.ts`·렌더러 계약·테스트를 함께 바꿔야 한다. 요청은 위키 밖으로 나갈 이유가 없다 | 제외 |
| `stale` 을 페이지 파일에 저장한다 | 읽을 때 git 을 부르지 않는다 | 누가 언제 stale 로 바꾸는지 규칙이 생기고, 그 쓰기가 비지식 역할(허브)에서 일어나 권한 규칙이 무너진다 | 제외 |
| CLI 작성자 검사만 한다 | 구현이 작다 | `--writer`/`PI_SESSION_ID` 는 세션이 스스로 정하는 값이라 흉내를 못 막는다 | 제외 |
| 에이전트 런타임 `--tools`/`--exclude-tools` 로 위키 도구만 뺀다 | 도구 단계에서 확실하다 | 위키는 bash 의 CLI 로 쓰므로 bash 를 빼면 역할 세션이 할 수 있는 일이 사라진다. 경로 인식 도구 제한이 없다 | 제외 |
| 위키 페이지를 SQLite 색인으로 검색한다 | 규모가 커도 빠르다 | 의존성·스키마·재색인 시점이 늘어난다. 지금 페이지 수는 수십 개다 | 제외(후속) |

## 결과 (Consequences)

- 장점: 프로젝트 지식이 세션 수명과 무관하게 남고, 아무 역할이나 `wiki search` 로 찾는다. 위키 쓰기 주체가 지식 관리자 하나로 모여 본문 품질·형식이 일정하다. 소스가 바뀐 페이지가 읽기 시점에 `stale` 로 드러나 오래된 지식을 verified 로 오해하지 않는다. 프로젝트 삭제·데이터 경로 규칙을 바꾸지 않는다.
- 단점: 페이지마다 git 호출이 붙어 읽기·검색이 느려질 수 있다(페이지 수천 개가 되면 색인 필요). `bash` 문자열 검사는 우회 가능하다(변수·인코딩·스크립트 파일) — 원 설계 수준의 완전한 도구 허용 목록 강제는 아니다. 같은 페이지를 여러 지식 관리자가 동시에 쓰면 마지막이 이긴다(`log.md` 로 추적만 된다). 역할 세션 지시문·확장 파일이 하나 늘어 실행 인자가 길어진다.
- 되돌리기 비용: 위키 폴더는 지워도 앱이 깨지지 않는다(읽기·쓰기 모두 실패 문구만 낸다). `SessionRole` 값과 슬롯을 되돌리면 설정 파일의 `knowledge` 키가 버려지고, 이미 만든 지식 관리자 세션은 역할을 잃는다. CLI `wiki` 명령을 지우면 지식 관리자 지시문의 명령이 실패한다(지시문을 함께 되돌려야 한다).

## 후속 작업

- 지식 관리자 소스 조사 품질은 실모델 시나리오(`scripts/scenario-wiki.mjs`)로 확인한다(계획 W6).
- Wiki-5 라우터가 `.meta/requests.jsonl` 의 open 요청을 읽어 지식 관리자에게 배정하는 지점을 대체한다.
- 페이지가 많아지면 검색 색인(QMD 등) 도입을 검토한다.
- 지식 관리자는 여전히 `edit` 도구를 가진다(소스를 고치지 말라는 지시만 있다). 도구 단계 제한은 후속 검토 거리다.

## 관련 문서

- [[30-specs/SPEC-llm-wiki]]
- [[10-architecture/projects-and-bots]]
- [[20-decisions/ADR-0012-role-session-launch-via-terminal-create]]
- [[20-decisions/ADR-0013-project-scope-harness-channel]]
- [[00-meta/glossary]]
