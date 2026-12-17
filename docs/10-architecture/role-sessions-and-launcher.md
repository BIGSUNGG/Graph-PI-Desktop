---
type: architecture
status: active
updated: 2026-12-18
tags: [architecture, launcher, roles, auth, resume]
---

# role-sessions-and-launcher — 역할 세션 실행·격리·질문·검증·이어하기

- 한 줄 요약: 앱 메인이 `launch.json`·`system.md`·`first.md`를 만들어 내장 터미널에서 시스템 `node`로 `packages/launcher`를 띄우면, 런처가 격리된 에이전트 런타임 세션을 만들고 하네스 도구(29개) 중 역할 허용 목록만 활성화한다. 로그인·역할 자원·검증 명령·실행 중 세션 기록·트레이·자동 이어하기가 이 경로를 둘러싼다.

관련 결정: [[ADR-0022-agent-runtime-dependency-with-launcher|ADR-0022]], [[ADR-0023-runtime-config-isolation-and-login|ADR-0023]], [[ADR-0024-tray-residency-and-auto-resume|ADR-0024]], [[ADR-0026-auto-resume-two-paths|ADR-0026]], [[ADR-0027-role-ask-scope-and-planning-route|ADR-0027]], [[ADR-0028-worktree-less-planner-architect|ADR-0028]], [[ADR-0029-verify-command-allowlist|ADR-0029]]. 외부 SDK 사용 근거는 [[90-reference/agent-runtime-sdk]].

## 모듈 지도

| 모듈 | 책임 | 주요 공개 API |
| --- | --- | --- |
| `src/shared/contract/` | 계약 타입·상수. `bots.ts` 역할 슬롯·모델, `auth.ts` 로그인 타입, `index.ts` 설정·IPC 채널 | `CloseAction`, `CLOSE_ACTION_LABELS`, `DEFAULT_SETTINGS` |
| `src/main/roles/definitions.ts` | 역할 정의 단일 출처. 기본 도구·하네스 도구(29개 중 허용)·고정 리소스·프롬프트 구분 | `ROLE_DEFINITIONS`, `Role`, `HarnessToolName` |
| `src/main/roles/resources.ts` | `<dataDir>/role-resources.json` 읽기·정규화·저장, 고정 리소스와 사용자 허용 합성 | `loadRoleResources`, `saveRoleResources`, `resolveRoleResources` |
| `src/main/roles/installed.ts` | `<dataDir>/pi/agent`의 `skills/`·`extensions/`·`mcp.json`에서 설치된 항목 나열(프로젝트 `.pi`는 읽지 않음) | `listInstalledResources` |
| `src/main/pi/launch.ts` | 런처 경로·시스템 `node` 탐색·`launch.json`·`system.md`·`first.md` 작성, PowerShell 명령 생성, 세션 시작·재개 | `buildLauncherCommand`, `launchRoleSession`, `launchScope`(projectScope/groupScope), `NODE_MISSING_MESSAGE` |
| `src/main/pi/session-file.ts` | 세션 파일 검색·헤더 파싱·재개 모드 판정 | `findSessionFile`, `resumeModeOf` |
| `src/main/pi/messages.ts` | 세션 JSONL을 대화 화면용으로 변환. `customType==='app-resume'`은 제외 | 기존 대화 메시지 API |
| `src/main/auth/auth-service.ts` | 앱 프로세스 `ModelRuntime` 1개로 제공자 목록·검색·로그인·로그아웃·정산 | `createAuthService`, `listProviders`, `loginApiKey`, `loginOAuth`, `reply`, `cancel`, `logout`, `settle` |
| `src/main/session/running-store.ts` | `<dataDir>/running-sessions.json` CRUD(원자적 쓰기, 파일별 캐시) | `runningStoreFor` |
| `src/main/session/auto-resume.ts` | 시작 시 이어하기·재시도·진행 push | `createAutoResumer`, `AUTO_RESUME_PROMPT` |
| `src/main/tray/tray-service.ts` | Tray·메뉴·종료 경고 | `createTrayService` |
| `src/main/window/close-policy.ts` | 창 닫기 정책·기억·종료 경고 문구 결정 | `decideClose`, `rememberedCloseAction`, `trayQuitWarning` |
| `src/main/harness/verify.ts` | 검증 명령 실행(타임아웃·출력 자름) | `runVerify` |
| `src/main/index.ts` | 단일 인스턴스·Tray·close·자동 이어하기·`settle` 조립 | — |
| `packages/launcher/src/main.mjs` | node로 도는 세션 런처. 격리·SDK 세션·도구 검증·첫 프롬프트·재개 | CLI `--config <launch.json>` |
| `packages/harness/src/tools/` | 하네스 도구 정의(`defineTool`)와 `verify`·`ask`·`git` 등 서버 판정 | `createHarnessTools` 계열 |
| `packages/harness/src/verify/allowlist.ts` | 프로젝트별 검증 명령 허용 목록 파일 | `allowlistFile`, `addEntry`, `listEntries`, `removeEntry`, `isAllowed`, `hasShellMeta` |
| `packages/harness/src/store.ts` | 상태 JSONL 읽기·쓰기, 파일별 잠금·`transaction`·`appendStateRecord` | `HarnessStore`, `appendStateRecord` |
| `src/renderer/src/dialogs/` | 세션·워크트리 대화상자, 설정(4탭), 로그인, 로그인 경고, 창 닫기 대화상자 | `SettingsDialog`, `LoginPanel`, `CloseDialog`, `UnloggedModelConfirm` |
| `src/renderer/src/views/RoleResourcesPanel.tsx`, `VerifyCommandsPanel.tsx` | 역할 자원 체크리스트·검증 명령 목록 UI | — |
| `src/renderer/src/shell/ResumeCard.tsx` | 우하단 자동 이어하기 카드 | — |
| `src/renderer/src/board/NodeCard.tsx`, `layout.ts`, `Sidebar.tsx` | 역할 카드(`BoardRoleNode`)·연결선·사이드바 한 줄 표시 | `RoleCard` |
| `src/renderer/src/chat/QuestionCards.tsx`, `asker-role.ts` | 질문 카드 머리의 역할 라벨(`? 역할 질문 · 제목`) | `askerRoleLabel` |

## 세션 시작 호출 흐름

```text
renderer 대화상자(세션/워크트리 추가·설정)
  └─ IPC invoke → src/main/ipc.ts
       ├─ 역할·모델/사고 수준·cwd·scope·제목·prompt 해석
       ├─ loadRoleResources + resolveRoleResources(고정 ∪ 사용자 허용)
       ├─ launchRoleSession() · buildLauncherCommand()
       │    ├─ <stateDir>/.graph-pi/launch/<세션 id>/launch.json 작성
       │    │    {role, model?, thinking?, cwd, scope, sessionId, resume?, resources, promptFiles}
       │    ├─ system.md · first.md 작성
       │    └─ node <launcherEntry> --config <launchDir>/launch.json
       │         (powershell.exe · 따옴표 이중화 · 큰따옴표/제어문자 거부)
       ├─ TerminalManager(PTY)가 명령 실행
       └─ runningStore.add(세션) · setSessionRole/Name/Terminal/Worktree
```

- 런처 진입 경로는 `GP_LAUNCHER_ENTRY` 환경 변수로 바꿀 수 있고, 기본은 `packages/launcher/src/main.mjs`(빌드 산출물·cwd 후보 탐색)이다. `node`는 PATH에서 `node.exe`/`node`를 찾고 없으면 `LauncherUnavailableError`를 던진다.
- scope: 프로젝트 세션은 `projectScope(projectFolder)`(`stateDir = rootDir(projectFolder)`), 그룹 세션은 `groupScope(projectFolder, groupFolder)`(`stateDir = groupFolder`).
- 안내 문구는 `launch.json`의 `promptFiles`가 가리키는 `first.md`를 런처가 **직접 읽어 문자열로** `InteractiveMode.initialMessage`에 넘긴다. `@file` 표기는 확장되지 않는다(스파이크 SP-2).

### 런처 내부 순서 (`packages/launcher/src/main.mjs`)

1. `--config <path>` 파싱·검증(`parseConfig`), `agentDir`·`sessionDir`로 격리 환경 구성(`isolateEnv`: `PI_CODING_AGENT_DIR`, `PI_CODING_AGENT_SESSION_DIR`, `PI_SKIP_VERSION_CHECK=1`; `PI_OFFLINE`은 설정하지 않는다).
2. `ModelRuntime.create({ authPath, modelsPath })` — `<dataDir>/pi/agent/auth.json`·`models.json`을 메인 프로세스와 공유한다.
3. 세션 관리자: 새 세션이면 `SessionManager.create(cwd, sessionDir, { id })`, 재개면 `SessionManager.open(sessionFile, sessionDir, cwd)`.
4. `DefaultResourceLoader`에 격리 옵션을 **명시**한다: `noContextFiles: true`, `noSkills`/`skillsOverride`, `noExtensions`/`extensionsOverride`. 상위·프로젝트 `AGENTS.md`와 HOME 스킬이 새지 않게 하기 위함이다(`projectTrusted:false`만으로는 부족).
5. 하네스 도구 등록: 역할 세션은 `ROLE_DEFINITIONS[role].harnessTools`의 `defineTool` 정의를 `customTools`로 넘기고, 사용자 직접 세션은 `customTools: []`이다. `createAgentSessionServices` → `createAgentSessionFromServices` → `created.session.getActiveToolNames()`가 기대 목록과 **정확히 같지 않으면**(순서 포함) `active tools mismatch (expected …, got …)`를 stderr에 남기고 실패한다. → `createAgentSessionRuntime`.
6. 첫 프롬프트·재개:
   - 새 세션: `first.md` 내용을 `initialMessage`로 제출한다.
   - 재개 `continue`: `runtime.session.agent.continue()` (마지막 `message` role이 `user` 또는 `toolResult`).
   - 재개 `custom-message`: `runtime.session.sendCustomMessage({ customType: 'app-resume', content: '앱이 다시 시작되어 세션을 이어갑니다. 세션 기록을 확인하고 하던 일을 이어서 진행하세요.', display: false }, { triggerTurn: true })`.
7. `new InteractiveMode(runtime, …).run()`으로 TUI를 돌리고, 종료 시 `finally`에서 `await modelRuntime.settleCredentialWrites()`로 자격 증명 쓰기를 정산한다.
8. 모든 오류는 `fail(message)`로 stderr에 남기고 비정상 종료한다.

### 실패 표시

| 상황 | 동작 |
| --- | --- |
| 시스템 `node` 없음 | `세션을 시작하지 못했습니다 — Node.js를 찾을 수 없습니다. Node.js를 설치한 뒤 앱을 다시 시작하세요.`를 오류 터미널에 보인다. `src/main/ipc.ts`는 `pending:<terminalId>` 실패 세션을 남긴다 |
| 도구 목록 불일치 | 런처 stderr `active tools mismatch (...)` 후 실패(세션 시작 오류) |
| 고정 리소스 미설치 | `resolveRoleResources`의 `missingFixed`를 받아 시작 오류로 중단(현재 고정 0개) |
| `launch.json`·설정 오류 | 런처가 사용법·필드 오류 메시지로 종료 |

## 격리와 데이터 위치

| 대상 | 위치 | 쓰기 주체 |
| --- | --- | --- |
| 런타임 에이전트 폴더 | `<dataDir>/pi/agent/` (`auth.json`, `models.json`, `settings.json`, `mcp.json`, `skills/`, `extensions/`) | 런처·인증 서비스·설정 |
| 런타임 세션 기록 | `<dataDir>/pi/sessions/`(런처는 `PI_SESSIONS_DIR`도 검색) | 에이전트 런타임 |
| 세션 시작 파일 | `<stateDir>/.graph-pi/launch/<세션 id>/`(`launch.json`, `system.md`, `first.md`) | 앱 |
| 역할 자원 | `<dataDir>/role-resources.json` `{version:1, roles:{<role>:{skills,extensions,mcp}}}` | 앱 설정 화면 |
| 역할별 모델·사고 수준, 창 닫기 동작, 트레이 알림 표시 | `<dataDir>/app-settings.json` | 앱 |
| 실행 중 세션 기록 | `<dataDir>/running-sessions.json` `{version:1, sessions:[…]}` | 앱(시작·정상 종료 시) |
| 하네스 상태 | `<프로젝트 폴더>/root/.graph-pi/state.jsonl`, `<그룹 폴더>/.graph-pi/state.jsonl` | 하네스 도구 CLI·앱 브리지 |
| 검증 명령 허용 목록 | `<dataDir>/projects/<projectId>/verify-allowlist.json` | 봇 도구·설정 화면 |

- 개인 설치 `~/.pi`, 홈 `.agents/skills`, 프로젝트 `.pi/`의 설정·스킬·확장은 읽지 않는다. 사용자 프로젝트의 `AGENTS.md`도 읽지 않는다.
- `role-resources.json` 쓰기는 tmp 파일 → rename이다. Windows에서 rename이 잠금 오류로 실패하면 tmp를 지우고 오류를 `{ ok: false, error }`로 돌려준다. 손상된 파일·잘못된 도형은 정규화해 빈 허용 목록으로 읽는다. MCP `mcp.json`을 읽지 못한 경우는 오류 목록(`warnings`)에 담아 설정 화면에 보인다.
- 설치된 항목 나열은 `<agentDir>/skills`, `<agentDir>/extensions`, `<agentDir>/mcp.json`의 서버 이름만 본다. 같은 이름 중복은 확장 `name (dir)`, `name (2)`처럼 구분한다.

## 로그인·인증 흐름

```text
renderer 설정 > 로그인 탭 / 모델 경고
  └─ IPC auth:* → src/main/auth/auth-service.ts
       ├─ ModelRuntime(같은 auth.json/models.json)
       ├─ getProviders + getProviderAuthStatus + await listCredentials
       ├─ login(providerId, 'api_key'|'oauth', interaction, { signal })
       │    interaction.prompt/notify → IPC auth:prompt-reply / auth-event → renderer 모달
       └─ logout(providerId) · settleCredentialWrites()
```

- `listProviders()`는 `auth.json` 파일 존재가 아니라 `getProviderAuthStatus`의 `configured` 기준으로 로그인 상태를 판단하고, `source`(`stored`/`runtime`/`models_json_key`/`models_json_command`/`environment`/`fallback`)와 `label`을 함께 돌려준다. 목록에는 로그인된 제공자만 보이고 `searchProviders(query)`로 미로그인 제공자를 찾아 추가한다.
- OAuth는 `login(..., { signal })`의 `prompt`·`notify`를 renderer에 중계한다. `auth_url`이면 `shell.openExternal`과 함께 URL을 보여 주고, `manual_code` 입력칸을 **항상** 함께 둔다(고정 포트 1455 콜백 바인딩 실패는 조용히 무시됨). 로그인 시도당 `AbortController` 1개만 허용하고 `auth:cancel`이 abort한다. `AbortError` 메시지는 `로그인을 취소했습니다.`다.
- API 키·토큰은 renderer로 돌려주지 않는다. `source`가 `stored`가 아닌 제공자는 로그아웃 버튼을 비활성하고 출처를 표시한다. 앱 종료 폴더의 정리에서 `settle()`을 호출한다.
- 로그인된 제공자가 0개이면 `AppStatus.banner`에 `no-login` 배너(`로그인된 제공자가 없습니다 — 설정에서 로그인`, 버튼 `설정에서 로그인`)가 오른다. 미로그인 제공자 모델로 세션·워크트리를 시작하면 `UnloggedModelConfirm`이 확인을 받는다.

## 질문·역할 카드 연결

- `ask` 도구(`packages/harness/src/tools/ask.ts`)는 `bot`·`hub`·`planner`·`architect`만 호출할 수 있고, 봇은 프로젝트 스코프, 나머지는 그룹 스코프에 질문 레코드를 남긴다. 역할별 질문 영역과 Feature 흐름은 [[ADR-0027-role-ask-scope-and-planning-route|ADR-0027]]·[[SPEC-hub-orchestration]]이 정한다.
- 질문 기록은 `sessionId`만 가진다. 렌더러 `askerRoleLabel(sessionId, groups, projects)`가 프로젝트 봇(`botSessionId`)→`봇`, 그룹 허브(`hubSessionId`)→`허브`, `group.sessionRoles[sessionId]`→`SESSION_ROLE_LABELS[role]`을 고르고, 못 찾으면 `null`을 돌려 카드가 `에이전트`를 쓴다. 카드 머리글은 `? {역할} 질문 · {header}`다(채팅·인스펙터·`전체` 방의 공용 `QuestionCardBody` 한 곳에서 그린다).
- 기획자·설계자 세션은 워크트리를 만들지 않는다([[ADR-0028-worktree-less-planner-architect|ADR-0028]]). `create_session` 결과 `worktree=none`, cwd는 그룹 허브 폴더, 산출물은 `<그룹 폴더>/.graph-pi/artifacts/<항목 id>/`. 보드 `layout.ts`는 `BoardRoleNode`를 루트 워크트리 뒤 시작 시각 순으로 워크트리와 섞고 허브에서 `group-worktree` 연결선(`role-<sessionId>`)을 잇는다. 사이드바는 역할 세션을 `역할 · 제목` 한 줄로 보여 준다.
- 질문 답변 처리·대기 수 집계는 [[projects-and-bots]]와 [[SPEC-hub-orchestration]] §8을 따른다.

## 검증 명령

- 허용 목록 파일: `<dataDir>/projects/<projectId>/verify-allowlist.json`, 항목 `{ command, kind: 'exact'|'prefix', addedBy: 'bot'|'user', reason }`. 같은 명령 중복과 셸 메타 문자(`hasShellMeta`)는 등록 시 거부한다.
- 도구: 봇 `register_verify`, 리뷰어·감사자 `verify`·`request_verify`(도구 정의는 `packages/harness/src/tools/verify.ts`). `verify`는 허용 목록에 없으면 `verify_meta` 오류다.
- 실행 `runVerify(cwd, cmd, timeoutMs = 600_000)`: `spawn(cmd, { cwd, shell: true, windowsHide: true })`로 세션 워크트리에서 돌리고 출력은 앞뒤를 남겨 50KB로 자른다. 타임아웃 시 프로세스 트리를 정리(`taskkill /T /F`, POSIX SIGKILL)한다. 결과 `{ exitCode, outputTail, timedOut }`는 감사 자동 검증(`src/main/harness/audit-run.ts`, Goal `verifyCmd`)과 도구가 함께 쓴다.
- 설정 `검증 명령` 탭은 프로젝트별 목록과 추가·삭제 UI를 제공하고, 봇 등록 안내의 `[설정에서 보기]`가 이 탭을 연다.

## 트레이·자동 이어하기

- `src/main/index.ts`: 단일 인스턴스 잠금, 창 닫기 시 `close-policy` 판정(`tray`→숨김, `quit`→종료, `ask`→`CloseDialog`), Tray(`createTrayService`), 500ms마다 `tray.updateCount`(실행 중 세션 수), 첫 숨김 시 `trayNoticeShown` 저장·알림 1회. 종료 경고 문구는 `trayQuitWarning(count)`.
- 세션 시작 시 `runningStore.add(record)`(세션 id·역할·모델 슬롯·제목·cwd·scope·시작 시각 등), 정상 종료 시 `remove`. 앱 종료에서는 남긴다.
- 다음 시작 때 `createAutoResumer`가 기록을 순서대로 재개한다: `user-direct`·`auditor`는 직접 재개, 그 외 역할은 프로젝트를 찾아 역할 재개. 진행 상황은 `resume:progress`로 renderer에 push하고 `ResumeCard`가 진행/완료/실패·`재시도`를 보여 준다. 실패 사유 예: `프로젝트를 찾을 수 없습니다`, `알 수 없는 오류`. 재개 분기는 [[ADR-0026-auto-resume-two-paths|ADR-0026]].

## 테스트 지도

| 영역 | 테스트 |
| --- | --- |
| 역할 정의·도구 | `src/main/roles/definitions.test.ts`, `src/main/roles/resources.test.ts`, `packages/launcher/src/main.test.mjs`, `runtime-contract.test.ts` |
| 런처·명령·세션 파일 | `src/main/pi/launch.test.ts`, `src/main/pi/session-file.test.ts` |
| 로그인 | `src/main/auth/auth-service.test.ts`, `src/main/state/banner.test.ts` |
| 검증 명령 | `packages/harness/src/verify/allowlist.test.ts`, `packages/harness/src/tools/tools.test.ts` |
| 자동 이어하기·트레이·닫기 | `src/main/session/auto-resume.test.ts`, `running-store.test.ts`, `src/main/window/close-policy.test.ts`, `src/main/tray/tray-service.test.ts` |
| 질문 카드 역할 | `src/renderer/src/chat/asker-role.test.ts`, `QuestionCards.test.tsx` |
| 보드·사이드바 역할 카드 | `src/renderer/src/board/layout.test.ts` |
| 통합 | `e2e/auto-resume.spec.ts`, `e2e/terminal-dock.spec.ts`, `e2e/chat-room.spec.ts`, 시나리오 스크립트(`scripts/scenario-*.mjs`) |

상위: [[10-architecture/index]]
