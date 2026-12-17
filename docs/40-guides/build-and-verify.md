---
type: guide
status: active
updated: 2026-12-18
tags: [guide, build, verification]
---

# build-and-verify — 빌드·검증 명령

- 한 줄 요약: 설치 → 타입체크 → 빌드 → 단위 테스트 → Electron E2E 순서로 확인한다. 실패한 명령을 통과로 쓰지 않는다.

구조는 [[10-architecture/mvp-app-and-harness]].

## 준비

```bash
npm install          # 루트에서 1회. npm workspaces(packages/*) 를 함께 설치한다
```

요구: Node 26 이상, Windows, Visual Studio 는 필요 없다(Electron 사전 빌드 사용). E2E 는 외부 IDE CLI 나 별도 에이전트 런타임을 띄우지 않고 앱 내장 터미널과 `e2e/fake-terminal-pi.cjs` 를 사용한다.

## 검증 순서

| 명령 | 확인하는 것 | 통과 기준 |
| --- | --- | --- |
| `npm run typecheck` | 메인(node)·렌더러(web)·하네스 3개 프로젝트 | 3개 모두 exit 0 |
| `npm run build` | electron-vite 번들(main/preload/renderer) | exit 0, `out/` 산출 |
| `npm test` | `npm run typecheck` + `node --test` 단위 테스트 | fail 0. 2026-12-17 기준 1080 pass |
| `npm run e2e` (`npx playwright test`) | 실제 Electron 부팅·프로젝트/그룹/세션·내장 터미널·대화·워크트리·첫 실행 초기화 | 전부 통과. 2026-12-17 기준 153 passed, 1 skipped |

`playwright.config.ts` 는 `workers: 1`, 테스트당 60초 제한이다. 테스트는 임시 `GRAPH_PI_DATA_DIR`·`PI_SESSIONS_DIR` 를 쓰고 실제 사용자 데이터를 건드리지 않는다.

### 새 E2E 기준선 확인

```bash
npx playwright test e2e/terminal-dock.spec.ts e2e/s1-full-flow.spec.ts e2e/live-terminal.spec.ts e2e/first-run.spec.ts e2e/keyboard-tabs.spec.ts e2e/worktree-delete.spec.ts
```

- `e2e/terminal-dock.spec.ts`: 세션 시작만으로 탭이 열리지 않고 `터미널로 보기` 로만 연다. 탭 닫기·재열기, 분할 방향, 중첩 분할, 다른 pane 으로 탭 드래그, 앱 재시작 뒤 배치 복원을 확인한다.
- `e2e/s1-full-flow.spec.ts`: 프로젝트 생성 → 그룹 생성(하네스 CLI) → 역할 세션 시작 → 채팅 왕복 → 워크트리 추가·삭제를 한 흐름으로 확인한다.
- `e2e/live-terminal.spec.ts`: 실제 PTY 출력과 종료 상태를 확인한다.
- `e2e/first-run.spec.ts`: 첫 실행에서 이전 기록·레이아웃을 한 번 비우고 두 번째 실행에서는 보존하는지 확인한다.
- `e2e/keyboard-tabs.spec.ts`: 외부 IDE용 채팅 탭이 없고 기본 채팅 화면·보드 탭 전환이 동작하는지 확인한다.

### 런처 `--print` 시나리오와 가짜 런처

실제 모델로 도는 시나리오는 앱과 같은 런처(`packages/launcher/src/main.mjs`)를 `--print`(한 번 실행)로 돌린다. 하네스 도구·가드·역할 도구 제한은 앱과 같은 런처가 건다. 실제 모델·네트워크가 필요하므로 `npm test`·`npm run e2e` 에 넣지 않는다.

```bash
npm run scenario:router -- --model <id> [--timeout-sec 600]
npm run scenario:wiki -- --model <id> [--thinking <수준>] [--timeout-sec 600]
node scripts/scenario-bots.mjs   # SCENARIO_MODEL·SCENARIO_THINKING 으로 모델을 바꾼다(기본 deepseek-v4.1-flash·max, 60분 상한)
```

- 런처는 `--config <launch.json>` 과 `--print` 를 함께 받아 첫 프롬프트를 한 번 처리하고 끝난다. `--print` 는 `resume` 설정을 받지 않는다.
- `seedScenarioAuth` 가 임시 데이터 폴더에 자격 증명 복사본을 만든다(`SCENARIO_AUTH_FILE` 또는 사용자 기본 인증 파일).

E2E 는 `e2e/global-setup.ts` 가 `GP_LAUNCHER_ENTRY` 를 `e2e/fake-launcher.cjs` 로 바꿔 실제 런처 대신 가짜 런처를 쓴다. 가짜 런처는 `launch.json` 을 읽어 대화형 TTY 처럼 살아 있으며 입력을 세션 JSONL 에 남긴다. 세션 모델이 `fake/` 로 시작하면 실제 런처로 넘겨 `e2e/fake-model-server.ts` 로 자동 이어하기를 검증한다.

```bash
npx playwright test e2e/auto-resume.spec.ts e2e/role-resources.spec.ts e2e/verify-commands.spec.ts
```

## 패키징 시 주의

- 현재 저장소에는 설치용 앱 패키징 설정이 없다(`electron-vite build` 는 `out/` 번들만 만든다).
- 앱을 패키징하게 되면 런처(`packages/launcher`)·하네스(`packages/harness`)·역할 정의(`src/main/roles`)와 런처가 import 하는 런타임 패키지(`node_modules`)를 asar 밖에 둬야 한다(`asarUnpack` 또는 `extraResources`). 런처는 앱과 별도의 시스템 `node` 프로세스로 실행되고, 시스템 `node` 는 asar 안 파일을 실행하지 못한다.
- `src/main/pi/launch.ts` 의 `launcherEntryPath()` 는 지금 소스(`src/main/pi`)·빌드 출력(`out/main`)·cwd 기준 `packages/launcher/src/main.mjs` 후보만 찾는다. 패키지 앱의 런처 경로(예: `resources/app.asar.unpacked/packages/launcher/src/main.mjs`) 후보를 추가한 뒤, 패키지 산출물 안에서 시스템 `node <런처 경로> --config <launch.json> --dump-system-prompt` 로 실행을 확인한다.

## 단일 명령 요약

```bash
npm run typecheck && npm run build && npm test && npm run e2e
```

## 환경 변수

| 변수 | 쓰임 | 기본값 |
| --- | --- | --- |
| `GRAPH_PI_DATA_DIR` | 앱·하네스 데이터 루트(프로젝트·그룹 기록/설정과 기본 프로젝트 폴더의 부모) | `~/.graph-pi/data` |
| `PI_SESSIONS_DIR` | 에이전트 런타임 세션 JSONL 루트(앱이 읽는 경로) | `~/.pi/agent/sessions` |
| `GRAPH_PI_E2E_PICK_FOLDER`·`GRAPH_PI_E2E_PICK_FOLDERS` | E2E 에서 OS 폴더 선택 창 대신 돌려줄 경로. 앞은 매번 같은 경로, 뒤는 JSON 배열을 호출마다 하나씩 소비한다 | 없음(실제 창을 연다) |
| `GRAPH_PI_HEADLESS` | `1` 이면 앱 창을 화면에 띄우지 않고 오프스크린으로 그린다. E2E 는 `e2e/global-setup.ts` 가 기본으로 켠다 | E2E 에서 `1` |
| `GRAPH_PI_ENABLE_GPU` | `1` 이면 하드웨어 GPU 가속 사용. 기본은 소프트웨어 렌더링 | 없음 |

창을 보며 E2E 를 디버깅할 때는 `GRAPH_PI_HEADLESS=0 npx playwright test …` 를 쓴다. `npm run dev` 는 개발 실행, `npm start` 는 빌드된 앱 실행이다.

## 하네스 CLI 확인

```bash
node packages/harness/src/cli.ts show --group demo
node packages/harness/src/cli.ts todo --group demo --text "확인"
```

첫 명령(`show`)은 아직 기록이 없는 상태를 보여주고 둘째 명령(`todo`)이 항목을 추가한다. `show --group demo` 를 다시 실행해 방금 추가한 항목이 보이면 저장·재생 경로가 살아 있다. 레코드 일부만 보려면 `show --group demo --type todo --status todo` 처럼 필터를 준다(규칙: [[30-specs/SPEC-hub-orchestration]]).

## 알려진 함정

- **편집기 진단 도구의 `ts:5097` 경고**: 4개 tsconfig 모두 `allowImportingTsExtensions` 가 켜져 있고 `npx tsc` 가 통과해도 편집기 진단이 계속 나온다. LSP 가 레포 설정을 물지 못하는 도구 문제다. 판정은 항상 `npx tsc -p <config> --noEmit` 로 한다.
- **에이전트 워커 셸 없음**: 워커는 `execvpe(/bin/bash) failed` 로 bash 를 못 쓴다. 워커에게 "실행해서 확인하라"고 시키지 말고, 파일 작성만 맡기고 검증은 부모가 실행한다.
- **TypeScript 7**: `baseUrl` 이 제거됐다. `paths` 는 설정 파일 기준 상대 경로로 쓴다.
- **Vite 8(rolldown)**: `esbuild.jsx` 옵션이 없다. 자동 JSX 런타임이 기본이다.
- **Windows 파일 정리**: E2E 종료 뒤 임시 폴더나 워크트리가 남으면 자식 프로세스·파일 잠금을 확인하고 정리 재시도 횟수를 조정한다. 실패를 성공으로 기록하지 않는다.

## 관련 문서

- [[10-architecture/mvp-app-and-harness]]
- [[10-architecture/role-sessions-and-launcher]]
- [[20-decisions/ADR-0007-electron-mock-parity-app]]
- [[30-specs/SPEC-mvp-acceptance]]
- [[40-guides/upgrade-agent-runtime]]
- [[50-worklog/2026-12/2026-12-17]]
