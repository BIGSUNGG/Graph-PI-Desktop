---
type: architecture
status: active
updated: 2026-12-17
tags: [architecture, terminal, dock]
---

# embedded-terminal — 내장 터미널과 터미널 도크

- 한 줄 요약: 메인이 node-pty 로 세션 터미널을 띄우고 헤드리스 xterm 으로 화면 스냅샷을 유지하며, 렌더러는 오른쪽 도크의 탭·분할로 그 터미널을 보여 주고 배치를 `<dataDir>/terminal-layout.json` 에 남긴다.

관련 결정: [[20-decisions/ADR-0021-embedded-terminal-and-tab-layout]], [[20-decisions/ADR-0022-agent-runtime-dependency-with-launcher]]. 라이브러리 근거는 [[90-reference/embedded-terminal-libraries]].

## 책임

| 모듈 | 위치 | 책임 |
| --- | --- | --- |
| 터미널 관리 | `src/main/terminal/manager.ts` | PTY 생성·입력·리사이즈·종료, 세션 id → 터미널 조회, 출력 seq 발행 |
| 헤드리스 화면 | `src/main/terminal/headless.ts` | 메인에서 PTY 출력을 항상 해석하고 직렬화 스냅샷을 만든다 |
| 도크 계약 | `src/shared/contract/terminal-layout.ts` | `DockLayout`·`DockNode`·`TabRef`·비율 상수 |
| 도크 순수 연산 | `src/renderer/src/terminal/layout-tree.ts` | 탭 열기·닫기· 활성화·분할·이동·비율·세션 제거 계산(순수 함수) |
| 배치 저장 | `src/main/state/terminal-layout.ts` | `terminal-layout.json` 읽기·검증·쓰기, 읽기 실패 기록 |
| 도크 화면 | `src/renderer/src/terminal/{TerminalDock,TerminalView}.tsx` | 도크 셸·탭 바·분할 경계·xterm 렌더 |

## 터미널 수명과 IPC

| 채널 | 방향 | 계약 |
| --- | --- | --- |
| `terminal:attach` | invoke | `{ sessionId, cols, rows }` → `{ ok: true, terminalId, state: 'running'\|'exited', snapshot, seq }` 또는 `{ ok: false, reason: 'no-terminal'\|'unknown-session', error }` |
| `terminal:input` | invoke | `{ terminalId, data }` 를 PTY 입력으로 쓴다 |
| `terminal:resize` | invoke | `{ terminalId, cols, rows }` 를 PTY 에 알린다 |
| `terminal-data` | push | `{ terminalId, data, seq }` — `seq` 가 직전 값 다음일 때만 그린다 |
| `terminal-exit` | push | `{ terminalId, exitCode }` |

- 세션을 시작할 때 `TerminalManager.create({ cwd, title, command, shell, sessionId })` 로 터미널을 만든다. 세션 id 로 찾는 터미널 기록(`sessionTerminals`·`hubTerminalId`·`worktreeTerminals`)은 그룹 기록에 남고, `terminalIdFor`·`recordedTerminal` 이 세션에 맞는 터미널을 고른다. 터미널은 세션 시작만으로 도크 탭이 되지 않는다.
- `TerminalManager` 공개 메서드는 `create`, `sendPrompt`, `write`, `resize`, `attach`, `close`, `get`, `bySession`, `list`, `onData`, `onExit`, `dispose` 다. `sendPrompt` 는 텍스트를 쓴 뒤 `submitDelayMs`(기본 50ms) 뒤 Enter 를 보낸다.
- 출력은 항상 헤드리스 터미널에 들어가고, `attach` 는 지금까지의 직렬화 스냅샷과 마지막 `seq` 를 돌려준다. 렌더러 `TerminalView` 는 그 스냅샷을 쓰고 `lastSeq` 이후의 `terminal-data` 만 반영해 중복·유실을 막는다. 화면을 닫았다 다시 열어도 스냅샷으로 같은 내용이 보인다.
- 셸이 종료되면 `exited` 와 종료 코드를 보인다. 탭이 세션 id 로 가리키는 터미널이 없으면 `no-terminal` 이고 화면은 `재개` 안내를 보여 줄 수 있다. 레이아웃에 남은 세션 id 가 세션 목록에 없으면 탭을 닫는다.

## 도크 레이아웃

```ts
type TabRef = { sessionId: string };
type LeafNode = { id: string; kind: 'leaf'; tabs: TabRef[]; active: string | null };
type SplitNode = { id: string; kind: 'split'; dir: 'row' | 'col'; ratio: number; a: DockNode; b: DockNode };
type DockLayout = { version: 1; root: DockNode | null; focusedLeaf: string | null; dockSize: number };
```

- 도크는 대화 화면 오른쪽에 고정된다. 열린 탭이 0개면 접힌다. 채팅은 탭이 아니다. 보드 화면에서는 도크를 보이지 않는다.
- 같은 세션은 레이아웃 어디에도 탭으로 하나만 열린다(`openSession` 은 이미 열려 있으면 그 탭을 활성화한다).
- 분할은 `row`(좌우)·`col`(위아래)이고 비율은 `MIN_RATIO=0.15`~`MAX_RATIO=0.85` 로 자른다. 경계를 끌어 비율을 바꾸고, 탭을 다른 pane 으로 끌거나 pane 가장자리에 떨어뜨려 분할한다. 탭 닫기·다른 탭 모두 닫기·분할 접기 결과는 `layout-tree.ts` 순수 함수가 계산한다.
- `dockSize` 는 도크와 본문 사이 경계의 비율(0.5 기본)이다. 레이아웃 변경은 `layout:set` 으로 저장되고 앱을 다시 시작하면 `layout:get` 으로 복원한다. 파일이 깨졌으면 빈 레이아웃으로 시작하고 원인을 기록한다.
- 첫 실행 초기화가 `<dataDir>/terminal-layout.json` 을 지운다([[20-decisions/ADR-0025-first-run-reset-marker]]).

## 관련 파일 경로

- `src/main/terminal/manager.ts`
- `src/main/terminal/headless.ts`
- `src/main/state/terminal-layout.ts`
- `src/shared/contract/terminal-layout.ts`
- `src/renderer/src/terminal/TerminalDock.tsx`
- `src/renderer/src/terminal/TerminalView.tsx`
- `src/renderer/src/terminal/layout-tree.ts`
- `src/renderer/src/terminal/layout-tree.test.ts`
- `src/main/terminal/manager.test.ts`

## 의존 관계

- 의존: `node-pty`, `@xterm/headless`, `@xterm/addon-serialize`, `@xterm/xterm`, `@xterm/addon-fit`, `src/main/state/terminal-layout.ts`, `src/main/ipc.ts`.
- 피의존: 세션 시작 흐름(`ipc.ts`·`project-hub`), 렌더러 `state/app-store.tsx`·`views/ChatView.tsx`, E2E(`e2e/terminal-dock.spec.ts`·`live-terminal.spec.ts`·`keyboard-tabs.spec.ts`).

## 변경 시 영향 범위

- `DockLayout` 형태나 비율 상수를 바꾸면 `terminal-layout.ts` 검증·`layout-tree.ts`·도크 UI·저장 파일 호환·E2E 가 함께 바뀐다.
- 터미널 채널을 바꾸면 `preload`·렌더러 `TerminalView`·세션 시작·프롬프트 전송(`sendPrompt`)·종료 알림이 함께 바뀐다.
- 첫 실행 초기화 대상 목록(`RESET_TARGETS`)과 도크 저장 파일 이름은 함께 본다.

## 관련 문서

- [[10-architecture/mvp-app-and-harness]]
- [[10-architecture/projects-and-bots]]
- [[30-specs/SPEC-graph-pi-ade]]
- [[40-guides/build-and-verify]]
- [[90-reference/embedded-terminal-libraries]]
