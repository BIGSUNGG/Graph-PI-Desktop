---
type: meta
status: active
updated: 2026-12-18
tags: []
---

# glossary

용어 정의를 한 곳에 모은다. 이 저장소의 문서를 읽을 때 나오는 표현을 여기서 확인한다.

## 문서 체계 용어

| 용어 | 정의 | 관련 문서 |
| --- | --- | --- |
| ADR | Architecture Decision Record. 되돌리기 어려운 결정과 대안, 결과를 남기는 문서. | [[20-decisions/index]] |
| MOC | Map of Contents. 폴더별 `index.md` 처럼 하위 문서 목록을 링크로 모은 노트. | [[INDEX]] |
| frontmatter | 노트 최상단 `---` 사이의 메타데이터 블록. `type` `status` `updated` `tags` 4키를 쓴다. | [[conventions]] |
| worklog | 날짜별 작업 기록. 변경 파일, 검증 결과, 남은 문제를 남긴다. | [[50-worklog/index]] |
| spec | 기능의 동작·입출력·오류 정책을 확정한 명세. | [[30-specs/index]] |
| wikilink | `[[노트명]]` 형태의 Obsidian 내부 링크. | [[conventions]] |
| vault | Obsidian 이 문서 묶음으로 인식하는 폴더. 이 저장소에서는 `docs/` 가 vault 다. | [[INDEX]] |

## 프로젝트 용어

| 용어 | 정의 | 관련 문서 |
| --- | --- | --- |
| 표식 클래스 | e2e·코드가 클래스나 id 로 고르는 DOM 계약용 클래스. StyleX 로 모양을 옮겨도 `btn`·`pill`·`card` 같은 클래스는 남긴다. | [[20-decisions/ADR-0015-astryx-ui]] |
| ADE | Agent Development Environment. 프로세스로 돌아가는 에이전트 세션을 한 화면에서 관찰·제어하는 개발 환경 앱. 이 저장소에서는 에이전트 런타임 전용 데스크톱 앱을 가리킨다. | [[SPEC-ade]] |
| MVP | Minimum Viable Product. 이 프로젝트에서는 [[SPEC-ade]]의 포함·제외 범위와 완료 조건 체크리스트로 판정하는 첫 단계. | [[ADR-0004-external-terminal-manager-removal-then-agent-runtime-fork]] |
| 에이전트 세션 | 에이전트가 한 번의 대화 흐름을 기록한 JSONL 파일. `~/.pi/agent/sessions/` 아래에 프로젝트 슬러그 폴더로 나뉘어 저장된다. | [[external-terminal-manager-and-agent-sessions]] |
| 워크스페이스 | 이전 외부 터미널 관리 도구가 목록·작업을 묶던 단위. 현행 앱에서는 프로젝트와 그룹이 그 역할을 맡는다. | [[SPEC-ade]], [[SPEC-bots]] |
| 에이전트 런타임 | 에이전트 세션을 실행하는 상위 런타임. 앱은 런처(`packages/launcher`)를 거쳐 격리된 설정·세션 폴더로 실행한다. | [[10-architecture/role-sessions-and-launcher]], [[SPEC-ade]] |
| 내장 터미널 | 앱이 `node-pty` 로 직접 띄우는 세션 터미널. 외부 터미널 관리 도구나 별도 터미널 앱 없이 터미널 도크에서 관찰·입력한다. | [[10-architecture/embedded-terminal]], [[SPEC-ade]] |
| 외부 터미널 관리 도구 | 2026-12-17 이전에 세션·워크트리 실행을 맡겼던 외부 도구를 문서에서 가리키는 역할 이름. 현행 앱은 이 도구에 의존하지 않으며, 역사·결정 기록에만 쓴다. | [[20-decisions/ADR-0020-external-terminal-manager-removal]] |
| 워크트리 | 저장소에서 분기해 별도 폴더로 체크아웃한 Git worktree. 앱이 `git worktree` 로 직접 만들고 지운다. | [[10-architecture/embedded-terminal]], [[SPEC-ade]] |
| 터미널 도크 | 대화 화면 오른쪽(또는 아래)에 붙는 터미널 영역. 열린 탭이 없으면 접혀 있고, 탭·분할된 pane 을 담는다. 보드 화면에서는 보이지 않는다. | [[10-architecture/embedded-terminal]], [[SPEC-ade]] |
| 터미널 탭 | 도크 pane 안에서 한 세션의 터미널 화면을 가리키는 탭. 세션은 `터미널로 보기` 로 열고, 같은 세션은 도크 어디에도 탭으로 하나만 열린다. 세션 시작만으로는 열리지 않는다. | [[10-architecture/embedded-terminal]], [[SPEC-ade]] |
| 터미널 분할 | 도크의 한 pane 을 좌우(`row`) 또는 위아래(`col`) 두 pane 으로 나눈 것. 경계를 끌어 비율을 0.15~0.85 로 바꾸고, 탭을 가장자리로 끌어 분할하거나 합칠 수 있다. | [[10-architecture/embedded-terminal]] |
| 터미널 레이아웃 파일 | 대화 화면 터미널 도크의 탭·분할·비율을 앱 재시작 뒤에도 복원하려고 `<dataDir>/terminal-layout.json` 에 저장하는 파일. 첫 실행 초기화가 지운다. | [[10-architecture/embedded-terminal]], [[20-decisions/ADR-0021-embedded-terminal-and-tab-layout]] |
| 첫 실행 초기화 | 새 버전 첫 실행 때 `<dataDir>/layout-v3` 표식이 없으면 앱 기록(설정·프로젝트·그룹·시작 파일·터미널 레이아웃 등)을 한 번 지우고 표식을 쓰는 것. 안내 없이 조용히 하며 데이터 이전은 없다. | [[20-decisions/ADR-0025-first-run-reset-marker]], [[30-specs/SPEC-bots]] |
| 레포지토리 | 워크트리 생성·불러오기에서 고르는 저장소 단위(web·api·worker·infra·shared·docs). 한 그룹이 여러 레포지토리의 워크트리를 함께 담는다. | [[SPEC-ade]] |
| 오케스트레이션 Run | 이전 외부 터미널 관리 도구가 여러 에이전트 작업을 묶던 단위. 현행 앱에서는 쓰지 않으며 허브 오케스트레이션(Goal·List·Loop)이 대신한다. | [[SPEC-ade]], [[SPEC-hub-orchestration]] |
| 프로젝트 | 사용자가 직접 만드는 여러 git 저장소의 묶음. 그룹의 상위 단위(프로젝트 ⊃ 그룹 ⊃ 워크트리)이고 프로젝트마다 봇이 하나다. 이전 외부 터미널 관리 도구의 '프로젝트(저장소)'와 다른 개념이다. | [[SPEC-bots]] |
| 프로젝트 작업 폴더 | 프로젝트의 모든 데이터와 작업 폴더를 담는 폴더. 기본값은 `<dataDir>/projects/<이름>`이고 새 프로젝트 팝업에서 새·빈 폴더로 바꿀 수 있다(만든 뒤에는 바꿀 수 없다). 안에 봇의 작업 폴더 `root/`(위키·복제 저장소·프로젝트 상태)와 그룹 폴더 `group_<폴더 이름>/`이 있다. 프로젝트 삭제는 이 폴더를 통째로 지운다. | [[SPEC-bots]], [[20-decisions/ADR-0018-project-folder-layout-v2]] |
| 봇(Bot) | 프로젝트당 1개의 코디네이터 에이전트. 사용자의 요청을 받아 그룹과 허브를 만들고 일을 위임한다. 직접 파일을 읽거나 쓰지 않는다. | [[SPEC-bots]] |
| 전체 방 (옛 Bots 방) | 대화 화면 세션 목록 맨 위 `전체` 로 여는, 프로젝트마다 하나인 대화 화면. 사용자↔봇, 봇↔허브, 허브↔세션의 `say` 메시지를 `<보낸 이름> : @<받는 이름> 본문`으로 시간순 표시한다. 도구 호출·사고 로그는 보이지 않는다. | [[SPEC-bots]] |
| 대조군 세션 | 앱이 기록하지 않은 에이전트 세션. 시나리오가 그룹 워크트리의 상위 폴더와 폴더 안에 일부러 만들어 두고, 방 참가자에 나오지 않고 프로젝트 삭제가 지우지 않는지(결정 22) 확인하는 데 쓴다. | [[10-architecture/projects-and-bots]] |
| 남겨 둘 항목 | 옛 데이터에서 프로젝트 삭제 미리보기에 다른 그룹이 쓰는 폴더가 보이는 경우. 그 폴더와 그것을 담은 프로젝트 폴더만 남긴다(결정 41). 폴더 배치 v2 에서 프로젝트 폴더는 통째로 지우므로 앱이 만들지 않은 항목을 남기는 규칙(결정 33)은 없앴다. | [[SPEC-bots]] |
| 세션 역할 | 허브가 만드는 작업 세션의 고정 역할 8종: 기획자(`planner`)·설계자(`architect`)·구현자(`implementer`)·시니어 구현자(`senior`)·리뷰어(`reviewer`)·지식 관리자(`knowledge`)·병합자(`merger`)·질의자(`querier`). 역할은 모델을 연결할 때 쓴다. 시니어 구현자는 같은 경로의 4번째 구현 시도를 맡는다. 표시 이름은 허브가 지으며 같은 그룹에서 겹치면 번호가 붙는다(`구현자2`). 지식 관리자는 그룹 위키의 유일한 작성자이고, Root 위키는 프로젝트 전용 지식 관리자가 쓴다. | [[SPEC-bots]], [[SPEC-llm-wiki]], [[20-decisions/ADR-0019-llm-wiki-v2]] |
| 경로 | 허브가 List 항목마다 판정하는 작업 규모. `simple`(구현자)·`normal`(설계자·구현자·리뷰어)·`complex`(기획자·설계자·구현자·리뷰어) 3종이고, 보안·결제·동시성·DB 마이그레이션·아키텍처·핵심 기능 위험이 있으면 `complex` 여야 한다. `route` 레코드에 남는다. | [[SPEC-hub-orchestration]], [[20-decisions/ADR-0017-hub-router]] |
| 재라우팅 | 감사가 거부됐을 때 원인(`impl`·`design`·`requirement`·`wiki`·`env`)에 따라 같은 경로 재시도, 경로 승격, 차단 중 하나를 새 `route` 로 기록하는 것. 승인·불가능·오류에는 하지 않는다. | [[SPEC-hub-orchestration]], [[20-decisions/ADR-0017-hub-router]] |
| 자동 검증 | Goal 이 가진 `verifyCmd` 를 감사 세션 전에 앱이 대상 워크트리에서 실행하는 것(제한 600초). 실패하면 모델 없이 `rejected`·원인 `impl` 로 정산하고, 통과해도 감사 증거로 쓴다. | [[SPEC-hub-orchestration]], [[10-architecture/hub-router]] |
| 감사자 슬롯 | 경로가 `complex` 인 항목의 감사 세션이 쓰는 모델 슬롯(`auditor`). 세션 역할이 아니며, `simple`·`normal` 은 리뷰어 슬롯 모델로 감사한다. | [[SPEC-hub-orchestration]], [[20-decisions/ADR-0017-hub-router]] |
| 산출물 폴더 | 경로의 역할 세션이 결과물을 남기는 폴더 `<그룹 폴더>/.graph-pi/artifacts/<listItemId>/`. 허브는 읽지 않고 경로만 전달받는다. | [[SPEC-hub-orchestration]] |
| 역할별 모델 | 앱 설정에서 봇·허브·기획자·설계자·구현자·시니어 구현자·리뷰어·지식 관리자·병합자·질의자·감사자 11칸마다 고르는 모델과 사고 수준(선택). 비면 런타임 기본값이다. 감사자는 세션 역할이 아니라 감사 세션 모델 슬롯이다. | [[SPEC-bots]], [[SPEC-hub-orchestration]] |
| 그룹 | 프로젝트 안의 작업 묶음(하나의 기능 작업 단위). 프로젝트의 봇이 만들고, 한 허브와 그 허브가 만든 워크트리·세션을 가진다. 앱이 직접 정의·저장한다. 모든 그룹은 프로젝트에 속한다([[20-decisions/ADR-0014-groups-require-project]]). | [[SPEC-bots]], [[SPEC-ade]] |
| 부모 저장소 | 그룹의 최상위 폴더인 그룹 폴더(`<프로젝트 폴더>/group_<폴더 이름>`). 허브 세션은 이 폴더에서 시작한다. 사용자가 바꾸지 않는다. | [[SPEC-bots]], [[SPEC-ade]] |
| 허브 | 그룹 단위 코디네이터 세션. 봇이 그룹을 만들 때 함께 생기며, 프로젝트의 저장소 중에서 워크트리를 만들고 기획자·구현자·리뷰어 세션을 만들어 일을 맡긴다. 직접 파일을 읽거나 쓰지 않는다. 워크트리가 아니며 그룹 소유(`hubSessionId`)이고, 실행 위치는 부모 저장소 폴더다. 그룹당 하나이며 허브를 제거하면 그룹 관리용 허브 세션을 새로 만든다. | [[SPEC-bots]], [[SPEC-ade]] |
| 하위 세션 | 허브가 그룹 안의 워크트리에 만든 기획자·구현자·리뷰어 세션. 허브와 에이전트 메시지·에이전트 질문으로 협업한다. | [[SPEC-bots]], [[SPEC-hub-orchestration]] |
| 세션 계보 | 부모 세션에서 파생된 자식 세션의 관계. 화면별 표현은 [[SPEC-ade]] §2.3·§2.5·§3.1을 따른다. | [[SPEC-ade]] |
| 프리셋 | 그룹을 만들 때 봇이 고르는 허브의 초기 작업 구조. Feature·Loop·Manual·Merge 네 가지이며 봇이 첫 프롬프트와 함께 허브에 위임한다. Merge는 병합 전용이다. | [[SPEC-bots]], [[SPEC-hub-orchestration]] |
| 하네스 패키지 | `packages/harness`(`@graph-pi/harness`) — Goal·List·Loop·Audit·TODO·질문·에이전트 대화 상태를 JSONL 로 남기고 CLI 로만 쓰는 저장소 MIT 라이선스 패키지. 앱은 이 JSONL 을 읽기 전용으로 표시한다. | [[ADR-0007-electron-mock-parity-app]], [[SPEC-hub-orchestration]] |
| 상태 레코드 | 하네스가 `<폴더>/.graph-pi/state.jsonl` 에 append-only 로 남기는 한 줄(프로젝트는 `<프로젝트 폴더>/root/.graph-pi/state.jsonl`, 그룹은 `<그룹 폴더>/.graph-pi/state.jsonl`). Goal·List·Loop·Audit·TODO·질문·메시지가 레코드 단위로 쌓이고, 앱은 이를 재생해 화면을 그린다. | [[ADR-0007-electron-mock-parity-app]] |
| 업스트림 에이전트 런타임 | 에이전트를 실행하는 상위 하네스 런타임(CLI·에이전트 루프). 이 저장소가 만드는 '하네스 패키지'와 구분한다. 2026-12-17 이후 앱은 별도 포크 대신 이 런타임에 의존하고 런처로 실행한다. | [[20-decisions/ADR-0022-agent-runtime-dependency-with-launcher]] |
| Goal | 완료 조건을 가진 결과 단위. 작업 세션마다 활성 Goal 하나와 대기 Goal 큐를 가지며, 허브는 최상위 Goal 하나와 List를 가진다. `active`·`auditing`·`complete`·`paused`·`aborted` 상태를 쓴다. | [[SPEC-hub-orchestration]] |
| List | 세션별 Goal 큐. 세션 List 항목은 Goal이고, 허브 List 항목은 Goal이 아니라 허브 Goal이 소유하는 오케스트레이션 작업 묶음이다. | [[SPEC-hub-orchestration]] |
| Loop(감독) | 한 Goal을 측정값 또는 Audit 기준으로 반복하는 실행 단위. 회차는 1회 반복. 감사 대기는 `paused`, 상한·중지는 `stopped`다. | [[SPEC-hub-orchestration]] |
| Audit | 세션 Audit·상위 세션 Audit·그룹 Audit의 세 가지 표시. 완료 조건과 증거를 읽기 전용으로 검사하며, 소스 수정은 금지하고 테스트·측정 명령은 실행할 수 있다. | [[SPEC-hub-orchestration]] |
| Audit 세션 | 감사를 수행하는 읽기 전용 실행 단위. 작업 세션과 분리되며, 보드의 독립 카드가 아니라 세션 또는 허브 Audit 탭과 이력에 남는다. 세션 계보에서는 자식 세션으로 표시되고 `Audit` 배지가 붙는다. | [[SPEC-hub-orchestration]] |
| 세션 Audit | 자식 Goal이 없는 세션 Goal 완료 주장 시 그 세션에서 작업한 내용만 검사하는 Audit. | [[SPEC-hub-orchestration]] |
| 상위 세션 Audit | 자식 Goal이 있는 비허브 세션의 Goal을 검사하는 Audit. 직계 자식 Goal의 Audit이 모두 승인·생략된 뒤 자기 작업과 자식 결과의 통합을 검사하며, 감사 에이전트가 생략할 수 있다. 생략하면 상위 Goal은 완료된다. | [[SPEC-hub-orchestration]] |
| 그룹 Audit | 그룹 Goal의 직계 하위 Goal(`parentGoalId`로 가리키는 Goal)의 Audit이 모두 승인·생략된 뒤 허브 Goal의 통합 결과를 검사하는 상위 세션 Audit. 하위 Goal이 없으면 실행하지 않으며, 감사 에이전트가 생략할 수 있다. 생략하면 그룹 Goal은 완료된다. | [[SPEC-hub-orchestration]] |
| 게이트 | 상위 세션·그룹 Audit을 시작할 수 있는지 직계 자식 Goal의 승인·생략 수로 판정하는 조건. 앱은 `시작 가능 · 2/2 세션 승인` 처럼 표시한다. | [[SPEC-hub-orchestration]] |
| 완료 조건 | Goal이 완료됐다고 판정하는 데 필요한 조건. 하나 이상이어야 하며, Audit이 조건별 증거와 통과/실패를 기록한다. | [[SPEC-hub-orchestration]] |
| 유효 하위 Goal | 허브 항목의 `childGoalIds` 중 재시도로 대체되지 않은 Goal. `supersededByGoalId`가 있는 Goal은 빠진다. | [[SPEC-hub-orchestration]] |
| 보완 항목 | 허브 Goal Audit이 거부됐을 때 추가하는 오케스트레이션 항목. | [[SPEC-hub-orchestration]] |
| 아카이브 | 완료·중단된 Goal과 Audit 이력을 그룹 단위로 보관한 조회. 세션을 삭제해도 유지된다. | [[SPEC-hub-orchestration]] |
| 그룹 TODO | 그룹 전체에 걸친 작업 목록. 그룹의 모든 세션이 읽고, 허브와 하위 세션이 추가·수정·완료한다. | [[SPEC-hub-orchestration]] |
| 세션 TODO | 한 세션의 작업 목록. 그 세션과 허브만 읽고 추가·수정·완료한다. | [[SPEC-hub-orchestration]] |
| 에이전트 메시지 | 허브와 하위 세션 사이(그리고 봇↔허브, 에이전트→사용자)에서 하네스 `say` 로 주고받는 메시지. 보낸 세션과 받은 세션의 채팅에 남고 `전체` 방에는 한 형식으로 모인다. | [[SPEC-bots]], [[SPEC-hub-orchestration]] |
| 에이전트 질문 | 세션이 사용자에게 보내는 질문. 답변 전까지 그 세션이 `질문 대기` 상태로 기다린다. | [[SPEC-hub-orchestration]] |
| @참조 | 채팅에서 프로젝트·브랜치·워크트리·파일·폴더를 가리키는 태그. `전체` 방의 `@이름`(참가자 지정)과 다르다. | [[SPEC-hub-orchestration]] |
| 질문 대기 | 에이전트 질문에 답을 기다리는 동안 앱이 표시하는 세션 대기 플래그. 에이전트 세션의 저장 상태가 아니며 보드 카드와 사이드바 세션 행에서 강조한다. | [[SPEC-hub-orchestration]] |
| 슬러그 | 한글 이름을 폴더 이름으로 쓸 수 있게 로마자로 옮긴 문자열. `고객 온보딩` → `gogaek-onboding`. | [[SPEC-ade]] |
| 외부 세션 | 에이전트 세션 파일은 있으나 그 경로가 앱이 관리하는 프로젝트·그룹 워크트리에 속하지 않는 세션. 목록에 `외부` 라벨로 남고 제어는 되지 않는다. | [[SPEC-ade]] |
| 위키 | 프로젝트마다 하나인 마크다운 지식 저장소. v2에서는 Root Wiki(`<프로젝트 폴더>/root/wiki/`)와 Group Wiki(`<그룹 폴더>/wiki/`) 두 겹이다. Root Wiki는 메인 브랜치 기준 구조·기획·용어와 작업 현황을 담고 프로젝트 전용 지식 관리자만 쓴다. Group Wiki는 그룹의 작업·변경·결정을 담고 그 그룹의 지식 관리자만 쓴다. | [[SPEC-llm-wiki]], [[10-architecture/llm-wiki-v2-design]] |
| Root Wiki | 프로젝트 하나에 하나인 위키(`<프로젝트 폴더>/root/wiki/`). 메인 브랜치 기준의 구조·기능·기획·용어와 진행 중·완료 작업 현황을 담는다. 작성자는 프로젝트 전용 지식 관리자뿐이고 나머지는 `wiki request`(KR)로 요청한다. | [[SPEC-llm-wiki]], [[10-architecture/llm-wiki-v2-design]] |
| Group Wiki | 그룹 하나에 하나인 위키(`<그룹 폴더>/wiki/`). 그룹에서 한 작업과 그로 바뀐 구조·기획·용어, 결정을 담는다. 작성자는 그 그룹의 지식 관리자뿐이고, 병합이 Root에 반영되면 그룹 삭제 때 함께 지워진다. Merge 그룹에는 없다. | [[SPEC-llm-wiki]], [[10-architecture/llm-wiki-v2-design]] |
| kind | 위키 페이지의 종류 9종: `structure`·`feature`·`plan`·`term`·`work`·`decision`·`issue`·`attempt`·`howto`. 종류마다 필수·선택 절 템플릿과 lint 규칙을 가진다. | [[SPEC-llm-wiki]], [[10-architecture/llm-wiki-v2]] |
| 반영(reflect) | Group Wiki 의 변경을 Root Wiki 에 합치는 일. 병합 뒤 Merge 허브가 `command --action reflect` 로 요청하고, 앱이 Root 에 `merged` 사건을 남겨 프로젝트 전용 지식 관리자에게 알리면 그 세션이 Root 페이지를 쓰고 `wiki reflected` 로 마친다. | [[SPEC-llm-wiki]], [[SPEC-bots]], [[10-architecture/llm-wiki-v2-design]] |
| Merge 프리셋 | Feature·Loop·Manual 과 나란한 네 번째 프리셋. 봇이 `create-group --preset merge --target <대상 그룹>` 으로 병합 전용 Merge 그룹을 만들고, 그 허브가 병합자로 병합·검증·Root 반영 요청·삭제 질문을 진행한다. | [[SPEC-bots]], [[SPEC-hub-orchestration]], [[10-architecture/llm-wiki-v2-design]] |
| 위키 페이지 | 위키의 한 문서. `pages/<slug>.md` 이고 앞머리(`title`·`kind`·`summary`·`status`·`revision`·`anchors`·`supersedes`·`amends`·`updated`·`updated_by`)와 본문으로 이뤄진다. 저장 상태는 `draft`·`verified`·`archived`이고, `freshness`(`fresh`·`stale`·`unknown`)는 읽을 때 계산한다. 지식 관리자만 CLI로 쓴다. | [[SPEC-llm-wiki]], [[10-architecture/llm-wiki-v2]] |
| 지식 관리자 | 허브가 `create-session --role knowledge` 로 만드는 그룹 역할(`SessionRole` 의 `knowledge`). Group Wiki의 유일한 작성자라 소스를 조사해 `wiki write`·`resolve`·`archive` 를 쓰고 소스 코드는 고치지 않는다. 앱이 세션을 띄우기 전에 그 세션 id 를 그룹 위키 작성자 목록(`.wiki/writers.json`)에 넣는다. Root 위키는 프로젝트 전용 지식 관리자만 쓴다. | [[SPEC-llm-wiki]], [[10-architecture/llm-wiki-v2]] |
| 프로젝트 전용 지식 관리자 | 프로젝트를 만들 때 앱이 `root/` 에서 만드는 지식 관리자 역할 세션(프로젝트마다 하나, 끝날 때까지 재사용). Root `writers.json` 에 등록되어 Root Wiki 쓰기·KR 해결·`wiki reflected` 를 한다. 띄우지 못해도 프로젝트 생성은 성공이고 다음 보장 시점에 다시 시도한다. 표시 이름은 `Bot/지식-관리자`이고, 시작 안내는 `wiki status --pending` 과 `wiki requests --status open` 을 확인하라는 문구다. | [[SPEC-bots]], [[10-architecture/llm-wiki-v2-design]] |
| Merge 그룹 | `create-group --preset merge --target <그룹>` 으로 만드는 병합 전용 그룹(`preset: 'merge'`, `mergeTarget`). 허브가 병합자·질의자만 만들고, Group Wiki·지식 관리자·`STATUS.md` 행이 없다. 메인 브랜치를 `--ff-only` 로 갱신하고 Root 반영을 요청한 뒤 삭제 질문을 띄운다. | [[SPEC-bots]], [[SPEC-hub-orchestration]], [[10-architecture/llm-wiki-v2-design]] |
| 병합자 | Merge 그룹에서만 만들어지는 역할(`merger`). 메인 브랜치에서 갈라진 병합 워크트리에서 `git merge --no-ff`·충돌 해결·검증을 하고 결과를 허브에 보고한다. 기능 추가·리팩터링은 하지 않고, 기계적으로 풀 수 없는 충돌은 허브에 묻는다. | [[SPEC-bots]], [[10-architecture/llm-wiki-v2-design]] |
| 질의자 | 워크트리 없이 읽기 전용으로 도는 역할 세션(`SessionRole` 의 `querier`). 만드는 쪽에 따라 둘이다: 허브가 그룹 폴더에서 만드는 질의자(`create-query`, 이름 `<그룹>/<이름>`)와 프로젝트 봇이 프로젝트 폴더에서 만드는 질의자(`command --project … create-query`, 이름 `Bot/<이름>`). 둘 다 `remove-query` 로 정리하고, 에이전트 런타임 `--exclude-tools edit,write --no-mcp` 와 지시문으로 읽기 전용을 지키며 위키 쓰기는 가드가 막는다(bash 변경은 막지 못한다). | [[SPEC-bots]] |
| 지식 요청(KR) | 위키에 없거나 오래된 지식을 요청하는 기록. 모든 역할이 `wiki request` 로 남기고 `.wiki/events.jsonl` 의 사건을 접어 만들며 `KR-001` 형식 번호를 쓴다. 지식 관리자가 조사한 뒤 `wiki resolve` 로 페이지를 연결하거나 모른다고 닫는다. `wiki lint --file-requests` 는 stale 페이지마다 KR을 자동으로 만든다. | [[SPEC-llm-wiki]], [[10-architecture/llm-wiki-v2]] |
| stale | `verified` 페이지의 앵커가 메인 브랜치의 현재 git blob id와 다른 상태. 파일에 저장하지 않고 읽을 때 `freshness` 로 계산하며, `wiki read` 는 `freshness: stale` 과 바뀐 앵커를 보여 준다. | [[SPEC-llm-wiki]], [[10-architecture/llm-wiki-v2]] |
| 앵커 | 페이지의 근거를 `<repoKey>@<branch>:<path>#<blob>` 로 가리키는 값. `branch` 를 생략하면 `main` 이고, blob id는 40자 또는 64자 16진수다. `verified` 페이지는 앵커가 있어야 하며, 읽을 때 저장소 메인 브랜치의 blob id와 대조한다. | [[SPEC-llm-wiki]], [[10-architecture/llm-wiki-v2]] |
| 세션 런처 | 앱이 세션을 띄울 때 시스템 `node` 로 실행하는 런처(`packages/launcher/src/main.mjs`). 에이전트 런타임 세션을 만들고 PTY 안에서 대화형 모드로 돌리며, 격리된 설정·세션 폴더를 쓴다. | [[10-architecture/role-sessions-and-launcher]], [[20-decisions/ADR-0022-agent-runtime-dependency-with-launcher]] |
| 격리된 런타임 폴더 | 앱이 세션 실행에만 쓰는 `<dataDir>/pi/agent`(설정·스킬·확장·MCP·인증)와 `<dataDir>/pi/sessions`(세션 기록). 개인 `~/.pi` 와 프로젝트 `.pi/` 는 읽지 않는다. | [[20-decisions/ADR-0023-runtime-config-isolation-and-login]], [[10-architecture/role-sessions-and-launcher]] |
| 역할 자원 허용 목록 | 역할별로 로드할 스킬·확장·MCP를 적어 두는 `<dataDir>/role-resources.json`. 기본값은 모두 꺼짐이고 변경은 다음 세션부터 적용된다. | [[SPEC-bots]], [[10-architecture/role-sessions-and-launcher]] |
| 고정 리소스 | 그 역할에 꼭 필요해 역할 자원 허용 목록과 무관하게 항상 포함되는 리소스(하네스 도구·역할에 맞는 확장 등). 앱 설정에서 끌 수 없고 `역할 고정(끌 수 없음)`으로 표시한다. | [[SPEC-bots]], [[10-architecture/role-sessions-and-launcher]] |
| 실행 중 세션 기록 | 앱이 시작한 세션을 기록해 두는 `<dataDir>/running-sessions.json`. 정상 종료되면 빠지고 앱 종료에서는 남아 다음 시작 때 자동 이어하기의 입력이 된다. | [[20-decisions/ADR-0024-tray-residency-and-auto-resume]], [[10-architecture/role-sessions-and-launcher]] |
| 자동 이어하기 | 앱 시작 시 실행 중 세션 기록을 보고 세션을 하나씩 다시 이어 띄우는 것. 결과를 `ResumeCard`에 진행·완료·실패로 표시하고 실패 항목은 `다시 시도`로 재시도한다. | [[20-decisions/ADR-0024-tray-residency-and-auto-resume]], [[20-decisions/ADR-0026-auto-resume-two-paths]] |
| 계획 세션 | 기획자·설계자처럼 워크트리 없이 그룹 허브 폴더에서 시작해 산출물 폴더에 문서를 남기는 세션. | [[20-decisions/ADR-0028-worktree-less-planner-architect]] |
| 검증 명령 허용 목록 | 프로젝트별로 리뷰어·감사자가 실행할 수 있는 명령을 적어 두는 `<dataDir>/projects/<projectId>/verify-allowlist.json`. 사용자가 앱 설정에서 추가·삭제하고 봇은 `register_verify`로 추가한다. | [[20-decisions/ADR-0029-verify-command-allowlist]], [[SPEC-bots]] |
| 역할 질문 | 봇·허브·기획자·설계자가 `ask` 도구로 남기는 사용자 질문. 질문 카드 머리글은 `? 역할 질문 · 제목`이며 역할은 세션 id로 찾는다. | [[20-decisions/ADR-0027-role-ask-scope-and-planning-route]], [[SPEC-hub-orchestration]] |
| 역할 카드 | 보드·사이드바에서 역할 세션(기획자·설계자·구현자·시니어 구현자·리뷰어·지식 관리자·질의자·병합자)을 나타내는 카드·행. | [[SPEC-bots]] |

확인된 정의만 쓰고 추측으로 채우지 않는다.

상위: [[INDEX]]
