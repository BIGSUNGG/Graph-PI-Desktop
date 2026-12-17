---
type: architecture
status: active
updated: 2026-12-17
tags: [architecture, electron, harness]
---

# mvp-app-and-harness — 모듈 경계와 데이터 흐름

- 한 줄 요약: 렌더러는 계약 타입만 알고 IPC 로만 바깥과 이야기한다. 메인은 내장 터미널·Git 워크트리·Pi 세션·하네스 어댑터를 묶고, 하네스 상태는 프로젝트·그룹 폴더 안의 JSONL 로그다.

결정 근거는 [[20-decisions/ADR-0007-electron-mock-parity-app]], 데이터 소스는 [[20-decisions/ADR-0002-pi-session-jsonl-data-source]].

## 레이어

| 레이어 | 위치 | 책임 | 금지 |
| --- | --- | --- | --- |
| 계약 | `src/shared/contract/` | 모든 타입·상수(PRESETS/DEFAULT_SETTINGS) | Electron·React import |
| 메인 어댑터 | `src/main/terminal/`, `src/main/git/`, `src/main/pi/`, `src/main/harness/`, `src/main/bots/`, `src/main/projects/` | PTY·Git·파일·CLI 를 계약 타입으로 정규화 | 렌더러 코드 참조 |
| 메인 조립 | `src/main/index.ts`, `src/main/ipc.ts`, `src/main/state/`, `src/main/worktree-service.ts`, `src/main/worktree-poller.ts`, `src/main/first-run-reset.ts` | 서비스 생성·수명, IPC 채널(계약 `IpcChannel`, 2026-12-15 `history:*` 3개 제거), 앱 설정/그룹/터미널 배치 저장, 첫 실행 초기화 | 화면 그리기 |
| 프리로드 | `src/preload/index.ts` | `window.api.invoke/subscribe` 만 노출 | 도메인 로직 |
| 렌더러 | `src/renderer/src/` | 목업의 DOM 골격·표식 클래스 유지, 스타일은 Astryx 컴포넌트·StyleX 토큰, 로컬 UI 상태 | `ipcRenderer` 직접 접근, 파일 접근 |
| 하네스 패키지 | `packages/harness/src/` | 레코드 봉투·빌더·재생·JSONL 저장·에이전트 CLI | Electron import |

의존 방향은 한쪽이다: 렌더러 → 계약 ← 메인 → 외부. 하네스도 계약만 import 한다.

## 데이터 흐름

```
PTY(node-pty) ──(terminal-data seq)──> TerminalManager ──> ipc.ts ──> TerminalDock(xterm)
터미널 키 입력 ──(terminal:input·resize)──> TerminalManager ──> PTY
git worktree ──(스냅샷·10초 폴링, dirty-poller)──> worktree-service ─┐
Pi 세션 JSONL ──(2초 워처, 헤더+message 레코드)──> src/main/pi ────┼─> ipc.ts ──(invoke/evt:push)──> app-store ──> views
그룹·프로젝트 state.jsonl ──(append-only 재생)──> harness/bridge ────┘
```

2026-12-15 사용성 개편으로 히스토리 검색 인덱스(`src/main/db`, `index.sqlite` FTS5)와 오케스트레이션 대시보드 수집(스냅샷 `orchestration` 필드)을 없앴다. 기존 `index.sqlite` 파일은 앱이 읽지도 지우지도 않는다.

- 모든 외부 호출은 실패를 **결과 객체**로 돌려준다(throw 금지). IPC 경계에서 예외가 화면을 깨지 않게 하기 위해서다.
- 앱 배너(`AppStatus.banner`)는 `ipc.ts` 의 `statusOf()` 가 순수 모듈 `src/main/state/banner.ts`(`createBannerTracker`: 후보 판정 + 닫은 배너 기억)로 만든다. 후보는 시작 시 자동 삭제 배너와 하네스 문제 배너다. 고른 그룹의 하네스 판정이 바뀔 때(`src/main/state/harness-watch.ts`: 상태 파일이 생기거나 사라짐) `ipc.ts` 가 `status` 이벤트를 다시 밀어 실행 중에도 배너가 따라간다. 규칙은 [[30-specs/SPEC-graph-pi-ade]] 의 `오류 표시`.
- 세션 상태(`running`/`done`/`idle`)는 저장값이 아니라 파생값이다: 마지막 활동이 120초 이내면 running.
- 사이드바·보드의 미커밋 표시는 `src/main/git/dirty-poller.ts` 가 만든다: 10초마다(`GP_DIRTY_POLL_MS` 로 덮어씀) 선택된 그룹의 화면 워크트리 폴더에서 `git status --porcelain` 을 읽고(동시 2개, 앞선 훑기가 끝나기 전이면 건너뜀), 그룹의 전체 맵이 바뀔 때만 `worktree-changes` 이벤트로 민다. 렌더러가 처음 열리면 `worktree:changes-state` 로 main 의 마지막 맵을 읽고, `useVisibleWorktrees` 가 `dirty` 만 `WorktreeView.dirty` 로 옮긴다. 실패·폴더 없음은 `unchecked`·`absent` 로 두어 표시하지 않는다([[30-specs/SPEC-graph-pi-ade]] §2 10항).
- 허브 항목 표시 상태도 파생이다: `childGoalsFrozen` 이전은 대기, 이후 하위 Goal 이 done 이면 완료, 아니면 차단.

## 상태 저장

| 대상 | 위치 | 형식 | 쓰기 주체 |
| --- | --- | --- | --- |
| 프로젝트·그룹 기록 | `<dataDir>/projects.json`, `<dataDir>/groups.json` | JSON(tmp+rename) | 앱 |
| 앱 설정 | `<dataDir>/app-settings.json` | JSON | 앱 |
| 폴더 배치 표식 | `<dataDir>/layout-v3` | 마커 파일(첫 실행 초기화 1회 표식, 없으면 `projects.json`·`groups.json`·`projects/`·`groups/`·`launch/`·`terminal-layout.json` 을 지우고 화면을 `chat` 으로 덮어쓴다) | 앱(`src/main/first-run-reset.ts`) |
| 터미널 도크 배치 | `<dataDir>/terminal-layout.json` | JSON(`DockLayout`, version 1) | 렌더러 변경 → `layout:set` |
| 프로젝트 하네스 상태 | `<프로젝트 폴더>/root/.graph-pi/state.jsonl` | append-only JSONL, `seq` 증가, 같은 `id` 는 마지막 승 | 하네스 CLI(에이전트) |
| 그룹 하네스 상태 | `<그룹 폴더>/.graph-pi/state.jsonl` | append-only JSONL, `seq` 증가, 같은 `id` 는 마지막 승 | 하네스 CLI(에이전트) |
| 위키 | `<프로젝트 폴더>/root/wiki/` | 마크다운·JSON·JSONL | 지식 관리자(CLI) |
| 세션 시작 파일·산출물 | `<폴더>/.graph-pi/launch/<세션 id>/`, `<그룹 폴더>/.graph-pi/artifacts/<항목 id>/` | 마크다운·파일 | 앱·에이전트 |

프로젝트 폴더 기본값은 `<dataDir>/projects/<이름>` 이고 새 프로젝트 팝업에서 새·빈 폴더로 바꿀 수 있다. `<프로젝트 폴더>/root/` 는 봇의 작업 폴더(위키·복제 저장소·프로젝트 상태·시작 파일), `<프로젝트 폴더>/group_<폴더 이름>/` 은 그룹 허브의 작업 폴더(워크트리·그룹 상태·산출물·시작 파일)다([[20-decisions/ADR-0018-project-folder-layout-v2]]).

첫 실행 초기화는 [[20-decisions/ADR-0025-first-run-reset-marker]] 를 따르고, 데이터 이전은 하지 않는다.

`dataDir` 기본값은 `~/.graph-pi/data`, `GRAPH_PI_DATA_DIR` 로 덮어쓴다. E2E 는 임시 디렉터리를 준다.

## 렌더러 구조

목업의 DOM 골격을 유지한다: 타이틀바 → 사이드바(보드 버튼만 있는 레일) → 메인(뷰) + 터미널 도크(대화 화면 오른쪽) + 인스펙터. 뷰는 2개(`board`/`chat`, 2026-12-15 `orchestration`·`history` 제거)이고 `.view` 섹션 id 는 `view-board`, `view-chat` 로 고정한다(E2E 가 이 id 로 확인한다). 시작 화면은 항상 `chat` 이고 저장된 `view` 도 `chat` 으로 덮어쓴다. 채팅은 터미널 탭이 아니다.

| 파일 | 책임 |
| --- | --- |
| `state/app-store.tsx` | IPC 구독·초기 로드·선택/설정/도크 상태 반영. 유일한 전역 상태 |
| `board/layout.ts` | 좌표·슬롯·마커 계산(목업 `renderBoard` 수식 이식) |
| `board/{GraphCanvas,NodeCard,EdgeLayer,MarkerLayer}.tsx` | 그래프 렌더 |
| `board/{viewport,useBoardPanZoom,ZoomBar}` | 배율·이동 계산(순수), 포인터·휠·키 입력과 그룹별 보기 기억, 배율 막대 |
| `views/InspectorView.tsx` | 4탭(Goal/List/Loop/Audit) + 그룹/세션 스코프 |
| `views/ChatView.tsx` + `chat/*` | 세션 목록·메시지·컴포저·질문 카드·`@` 참조 |
| `dialogs/DialogHost.tsx` | `#dialog` 백드롭 하나로 대화상자 관리(로컬 상태) |
| `terminal/{TerminalDock,TerminalView}.tsx` + `terminal/layout-tree.ts` | 오른쪽 터미널 도크 탭·분할·경계·xterm 화면([[10-architecture/embedded-terminal]]) |

### 스타일

스타일 기준은 [[20-decisions/ADR-0015-astryx-ui]] 다. 컴포넌트는 Astryx(`@astryxdesign/core`), 레이아웃·색은 `styles/<area>.stylex.ts` 의 StyleX + Astryx 토큰을 쓴다. 고정 치수는 `styles/layout.stylex.ts`, 표식 클래스와 StyleX 클래스의 결합은 `styles/cx.ts` 를 쓴다.

`main.tsx` 는 Astryx CSS 4종(`reset.css`, `astryx.css`, `fonts.css`, `theme.css`)만 import 하고 `<Theme theme={neutralTheme} mode="dark">` 로 감싼다. 문서 바탕(`html`·`body`·스크롤바)은 `src/renderer/index.html` 의 `<style>` 에 있다. 빌드 플러그인은 `electron.vite.config.ts` 의 `stylex.vite({ useCSSLayers: true })` 다. StyleX 는 `@layer priority1` 로 들어간다.

`styles/mock.css` 는 P12 에서 삭제됐다(ADR-0015). 화면별 스타일은 영역별 `*.stylex.ts`, 공용 유틸리티는 `styles/atoms.stylex.ts`·`styles/pill.stylex.ts`, 고정 치수는 `styles/layout.stylex.ts` 에 모은다. `stylex` 를 import 하면 안 되는 모듈은 `node --test` 가 직접 import 하는 순수 모듈 10개다(ADR-0015).

## 관련 문서

- [[20-decisions/ADR-0007-electron-mock-parity-app]]
- [[20-decisions/ADR-0003-electron-and-sqlite-index]]
- [[30-specs/SPEC-mvp-acceptance]]
- [[10-architecture/projects-and-bots]]
- [[10-architecture/embedded-terminal]]
- [[40-guides/build-and-verify]]
