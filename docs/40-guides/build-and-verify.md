---
type: guide
status: active
updated: 2026-12-15
tags: [guide, build, verification]
---

# build-and-verify — 빌드·검증 명령

- 한 줄 요약: 설치 → 타입체크 → 빌드 → 단위 테스트 → E2E → (선택) Orca 스모크 순서로 확인한다. 실패한 명령을 통과로 쓰지 않는다.

구조는 [[10-architecture/mvp-app-and-harness]].

## 준비

```bash
npm install          # 루트에서 1회. npm workspaces(packages/*) 를 함께 설치한다
```

요구: Node 26 이상, Windows(Orca CLI 경로 가정), Visual Studio 는 필요 없다(Electron 사전 빌드 사용).

## 검증 순서

| 명령 | 확인하는 것 | 통과 기준 |
| --- | --- | --- |
| `npm run typecheck` | 메인(node)·렌더러(web)·하네스 3개 프로젝트 | 3개 모두 exit 0 |
| `npm run build` | electron-vite 번들(main/preload/renderer) | exit 0, `out/` 산출 |
| `npm test` | `npm run typecheck`(계약 타입 검사) + `node --test` 단위 테스트 | fail 0 |
| `npx playwright test` | 실제 Electron 부팅·뷰 전환·다이얼로그 | 전부 통과 |
| `npm run smoke:orca` | ① 실제 `orca` CLI 계약(`ok`/`result`) ② 임시 레포 → 워크트리 → 실제 Pi 세션 → 계약 계층이 모델·시작 시각·토큰을 읽고 잔여 워크트리 0 | ① PASS(실패 0건) ② PASS(steps failed=0, remaining=0) |
| `npm run smoke:integration` | `smoke:orca` 의 ②단계만 따로 실행 | PASS (steps failed=0) |
| `npm run smoke:chat` | 실제 PTY 세션 + `sendPrompt` 문장이 세션 파일에 남는지 | PASS (steps failed=0) |
| `npm run scenario:bots` | 실제 pi·Orca 로 봇 → 그룹·허브 → 역할 세션 → 사용자 답 → 방 → 프로젝트 삭제를 끝까지 판정(6~11분, 모델 호출·Orca 워크트리 생성) | 출력 끝 `scenario PASS` 와 exit 0. 절차는 [[40-guides/hub-scenario-check]] |
| `npm run check:scenario-project` | 시나리오 판정 순수 함수 검증(모델·Orca 불필요). `-- --live` 를 붙이면 가짜 pi(허브·역할 세션 모두)로 hub·loop·manual 시나리오를 끝까지 돌려 도우미 배선·실행 중 답변·세션 사이 메시지·워크트리 정리를 본다(실제 Orca 필요, 모델 호출 없음, 실패하면 임시 폴더를 남김) | 출력 끝 `check-scenario-project PASS` 와 exit 0 |
| `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/scenario-hub.mjs` (`scenario-loop`·`scenario-manual` 도 같다) | 실제 pi·Orca 로 프리셋 허브가 지시를 따르는지 판정(분 단위~30분 이상, `scenario-manual` 은 그룹 둘을 차례로 돌려 허브 1회 25분 + 둘째 8분 상한, 허브 시나리오는 역할 세션도 실제 모델이며 전체 90분 상한, 모델 호출·Orca 워크트리 생성). 결과 줄·정리는 [[40-guides/hub-scenario-check]] | `row58`~`row64` 줄(manual 은 `row62a`·`row62b`·`row62`)이 PASS 이고 exit 0 |
| `npm run scenario:audit-chain` | Goal→Audit→승인/거부→다음 항목 배정 CLI 체인 | PASS (체크 전부 PASS) |
| `GRAPH_PI_HEADLESS=1` | 앱 창을 화면에 띄우지 않고 오프스크린으로만 그린다(사용자 창을 가리거나 포커스를 빼앗지 않음). `npx playwright test` 는 `e2e/global-setup.ts` 가 기본으로 켠다. 창을 보며 e2e 를 디버깅할 때는 `GRAPH_PI_HEADLESS=0 npx playwright test …` | 선택 |
| `GRAPH_PI_ENABLE_GPU=1 npm run dev` | 기본은 소프트웨어 렌더링. GPU 가속은 이 변수로만 켠다(E2E 전체 실행에서 렌더러 크래시 재현) | 선택 |

`npm run dev` 는 개발 실행, `npm start` 는 빌드된 앱 실행이다.

## 단일 명령 요약

```bash
npm run typecheck && npm run build && npm test && npx playwright test
```

## 환경 변수

| 변수 | 쓰임 | 기본값 |
| --- | --- | --- |
| `GRAPH_PI_DATA_DIR` | 앱·하네스 데이터 루트(프로젝트·그룹 기록/설정과 기본 프로젝트 폴더의 부모) | `~/.graph-pi/data` |
| `PI_SESSIONS_DIR` | Pi 세션 JSONL 루트(읽기 전용) | `~/.pi/agent/sessions` |
| `GP_ORCA_BIN` | Orca CLI 실행 파일 경로 | Windows 기본 설치 경로 후보 |
| `GRAPH_PI_E2E_PICK_FOLDER`·`GRAPH_PI_E2E_PICK_FOLDERS` | E2E 에서 OS 폴더 선택 창 대신 돌려줄 경로. 앞은 매번 같은 경로, 뒤는 JSON 배열을 호출마다 하나씩 소비한다 | 없음(실제 창을 연다) |
| `PI_CODING_AGENT_SESSION_DIR` | **pi 자신이** 세션 파일을 쓰는 루트(`PI_SESSIONS_DIR`는 앱만 읽는다). 시나리오가 임시 폴더로 준다 | `~/.pi/agent/sessions` |
| `SCENARIO_MODEL`·`SCENARIO_THINKING` | `scripts/scenario-bots.mjs`·`scenario-hub`·`scenario-loop`·`scenario-manual`의 모델·사고 수준 | `scenario-bots`: `opencode-go/deepseek-v4.1-flash`·`max`. hub·loop·manual: `anthropic/claude-haiku-5-5`·`xhigh` |
| `SCENARIO_PI_CLI`·`SCENARIO_ORCA_BIN` | hub·loop·manual 이 쓰는 pi `cli.js`(가짜 pi 로 바꿔 모델 없이 돌릴 때)와 Orca CLI 실행 파일 | 이 PC 의 npm 전역 pi 번들 · `%LOCALAPPDATA%/Programs/Orca/resources/bin/orca.exe` |

E2E 는 `GRAPH_PI_DATA_DIR` 를 임시 디렉터리로 준다. 실제 사용자 데이터를 건드리지 않는다.

## 하네스 CLI 확인

```bash
node packages/harness/src/cli.ts show --group demo
node packages/harness/src/cli.ts todo --group demo --text "확인"
```

첫 명령(`show`)은 아직 기록이 없는 상태를 보여주고 둘째 명령(`todo`)이 항목을 추가한다. `show --group demo` 를 다시 실행해 방금 추가한 항목이 보이면 저장·재생 경로가 살아 있다. 레코드 일부만 보려면 `show --group demo --type todo --status todo` 처럼 필터를 준다(규칙: [[30-specs/SPEC-hub-orchestration]]).

## 알려진 함정

- **pi-lens 의 `ts:5097` 경고**: 4개 tsconfig 모두 `allowImportingTsExtensions` 가 켜져 있고 `npx tsc` 가 통과해도 편집기 진단이 계속 나온다. LSP 가 레포 설정을 물지 못하는 도구 문제다. 판정은 항상 `npx tsc -p <config> --noEmit` 로 한다.
- **PI-Crew 워커 셸 없음**: 워커는 `execvpe(/bin/bash) failed` 로 bash 를 못 쓴다. 워커에게 "실행해서 확인하라"고 시키지 말고, 파일 작성만 맡기고 검증은 부모가 실행한다.
- **TypeScript 7**: `baseUrl` 이 제거됐다. `paths` 는 설정 파일 기준 상대 경로로 쓴다.
- **Vite 8(rolldown)**: `esbuild.jsx` 옵션이 없다. 자동 JSX 런타임이 기본이다.

## 관련 문서

- [[10-architecture/mvp-app-and-harness]]
- [[20-decisions/ADR-0007-electron-mock-parity-app]]
- [[30-specs/SPEC-mvp-acceptance]]

| `npm run smoke:resume` | 질문 답변 후 재개 실측 — 코드가 아니라 실제 PTY 로 확인한다 | `node scripts/smoke-resume.mjs` |

| `GP_LIVE=1 npx playwright test e2e/live-pty.spec.ts` | 실제 Orca PTY 세션이 앱 보드 노드로 나타나는지 실측(느림, 기본 skip) | `GP_LIVE=1 npx playwright test e2e/live-pty.spec.ts` |

| `npm run scenario:audit-order` | 감사 순서(자식 감사·완료 → 상위 감사) 런타임 관찰 | `node scripts/scenario-audit-order.mjs` |
