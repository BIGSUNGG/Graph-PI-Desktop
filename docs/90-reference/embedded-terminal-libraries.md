---
type: reference
status: active
updated: 2026-12-17
tags: [reference, terminal, libraries]
---

# embedded-terminal-libraries — 내장 터미널 라이브러리

- 한 줄 요약: 터미널 에뮬레이션은 `@xterm/*` 6 계열, PTY 는 `node-pty` 를 쓰며, 메인은 헤드리스 인스턴스를 항상 돌려 스냅샷을 직렬화한다.

## 확인된 패키지

`package.json` 에 고정된 버전과 라이선스(설치된 패키지 메타데이터 기준):

| 패키지 | 버전 | 라이선스 | 쓰는 곳 |
| --- | --- | --- | --- |
| `@xterm/xterm` | 6.0.0 | MIT | 렌더러 터미널 화면 |
| `@xterm/addon-fit` | 0.11.0 | MIT | 렌더러 화면 크기에 맞춘 cols·rows 계산 |
| `@xterm/headless` | 6.0.0 | MIT | 메인 헤드리스 에뮬레이터 |
| `@xterm/addon-serialize` | 0.14.0 | MIT | 헤드리스 화면 스냅샷 직렬화 |
| `node-pty` | 1.1.0 | MIT | Windows ConPTY 기반 PTY 생성 |

## 사용법과 주의점

- `node-pty` 는 `spawn(file, args, { cols, rows, cwd, env })` 로 PTY 를 만든다. 출력은 `onData`, 종료는 `onExit`, 입력은 `write`, 크기는 `resize` 다. Windows 사전 빌드 바이너리를 쓰므로 Visual Studio 없이 `npm install` 된다.
- 렌더러는 `new Terminal({ cursorBlink, fontSize, fontFamily, scrollback, theme })` 로 열고 `FitAddon.fit()` 으로 크기를 맞춘 뒤 `terminal:resize` 로 메인에 알린다. 입력은 `onData` → `terminal:input`, 서버 출력은 `terminal.write`.
- 메인 `headless.ts` 는 `import headless from '@xterm/headless'` 로 기본 import 를 쓰고 `const { Terminal } = headless` 로 꺼낸다. 명명 import 는 이 패키지의 CommonJS/ESM 경계에서 동작하지 않는다(스파이크 확인).
- 헤드리스 인스턴스는 `allowProposedApi: true` 로 열고 `SerializeAddon` 을 붙인다. `flush()` 는 빈 문자열 `write('', cb)` 로 이전 쓰기가 모두 처리된 뒤 콜백을 기다리는 방식이다.
- 헤드리스에는 `attachCustomKeyEventHandler` 가 없다. 키 처리·단축키는 렌더러의 `Terminal` 인스턴스에서 한다.
- 메인 헤드리스 scrollback 은 3000(`DEFAULT_SCROLLBACK`), 렌더러 화면 scrollback 은 5000 이다. 렌더러는 `terminal:attach` 의 스냅샷과 `seq` 이후 출력만 그려 화면을 재구성한다.
- `sendPrompt` 는 텍스트 입력 후 50ms(`DEFAULT_SUBMIT_DELAY_MS`) 뒤 Enter 를 보낸다. 붙여넣기와 Enter 가 한 번에 처리되어 제출되지 않는 경우를 막는다.

## 확인 근거

- 버전·라이선스: `node_modules/<패키지>/package.json`.
- 동작 확인: `src/main/terminal/manager.test.ts`, `src/renderer/src/terminal/layout-tree.test.ts`, `e2e/live-terminal.spec.ts`(실제 PTY 출력·종료), `e2e/terminal-dock.spec.ts`(탭·분할·복원).
- 전체 검증 순서: [[40-guides/build-and-verify]].

## 관련 문서

- [[10-architecture/embedded-terminal]]
- [[90-reference/index]]
