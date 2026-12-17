---
type: reference
status: active
updated: 2026-12-18
tags: [sdk, runtime, launcher, auth]
---

# 에이전트 런타임 SDK 사용 근거 (`@earendil-works/pi-coding-agent` 1.6.1)

한 줄 요약: 앱이 고정한 업스트림 에이전트 런타임 SDK 1.6.1의 세션 런처·인증 서비스 사용 근거와 호출 순서·오류 처리를 정리한다. 버전과 확인 날짜를 함께 남긴다(2026-12-17 실측, 2026-12-18 문서화).

관련 문서: [[10-architecture/role-sessions-and-launcher]], [[40-guides/upgrade-pi-runtime]], [[20-decisions/ADR-0022-agent-runtime-dependency-with-launcher]], [[20-decisions/ADR-0023-runtime-config-isolation-and-login]]

## 버전과 확인 위치

- 버전: `1.6.1`, `package.json`·`package-lock.json`에 정확 버전으로 고정.
- 설치 경로(개발 PC 전역 설치): `C:/Users/DAESUNG/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent`.
- 저장소 `node_modules/@earendil-works/pi-coding-agent`도 같은 버전이다.
- 타입 선언 위치(상대): `dist/core/model-runtime.d.ts`, `dist/core/agent-session-runtime.d.ts`, `dist/core/agent-session-services.d.ts`, `dist/core/resource-loader.d.ts`, `dist/modes/interactive/interactive-mode.d.ts`, `dist/core/index.d.ts`.

## 런처(`packages/launcher/src/main.mjs`)가 쓰는 SDK 호출

1. **격리 환경**. `PI_CODING_AGENT_DIR=<dataDir>/pi/agent`, `PI_CODING_AGENT_SESSION_DIR=<dataDir>/pi/sessions`, `PI_SKIP_VERSION_CHECK=1`을 `process.env`에 넣고 실행한다. 개인 설정 `~/.pi`를 읽지 않게 하며, `PI_OFFLINE`은 설정하지 않는다. 앱 main이 런처를 시스템 `node`로 띄우고(`buildLauncherCommand`), `launch.json`의 `promptFiles`가 가리키는 `first.md`를 런처가 직접 읽는다(런타임의 `@파일` 확장에 기대지 않는다).
2. **모델 런타임** `ModelRuntime.create({ authPath, modelsPath })`. 인증 파일은 `<dataDir>/pi/agent/auth.json`·`models.json`을 공유한다.
3. **세션 관리자** `SessionManager.create(cwd, sessionDir, { id })`(새 세션), `SessionManager.open(sessionFile, sessionDir, cwd)`(재개).
4. **리소스 로더** `DefaultResourceLoader`에 격리 옵션을 명시한다: `noContextFiles: true`, `noSkills`, `noExtensions`, `skillsOverride`, `extensionsOverride`. 프로젝트·상위 `AGENTS.md`, 개인·홈 스킬·확장이 새지 않게 한다.
5. **세션 조립**. `createAgentSessionServices(...)` → `createAgentSessionFromServices(...)` → `createAgentSessionRuntime(...)`. `customTools`에 역할별 하네스 도구 `defineTool(...)` 정의를 넘기고, 사용자 직접 세션은 빈 배열이다.
   - 반환된 `session.getActiveToolNames()`가 기대 목록과 순서까지 같지 않으면 `active tools mismatch (expected …, got …)`를 stderr에 남기고 종료한다(도구 권한 회귀 방지).
6. **첫 프롬프트·재개**.
   - 새 세션: `new InteractiveMode(runtime, { initialMessage }).run()` 등 InteractiveMode에 `first.md` 문자열을 넘긴다.
   - 재개 `continue`: 마지막 메시지 역할이 `user` 또는 `toolResult`일 때 `runtime.session.agent.continue()`.
   - 재개 `custom-message`: `runtime.session.sendCustomMessage({ customType: 'app-resume', content: <이어하기 문장>, display: false }, { triggerTurn: true })`. 대화 화면 변환(`src/main/pi/messages.ts`)은 `customType === 'app-resume'` 레코드를 뺀다.
   - 재개 모드는 `src/main/pi/session-file.ts`의 `resumeModeOf`가 세션 JSONL 마지막 메시지 역할로 판정한다.
7. **정산**. `InteractiveMode.run()` 종료 뒤 `finally`에서 `await modelRuntime.settleCredentialWrites()`를 호출해야 자격 증명 파일 쓰기가 새지 않는다. 오류는 `fail(message)`로 stderr에 남기고 비정상 종료한다.
8. **런처 실패 문구**. 시스템 `node`가 없으면 앱이 `세션을 시작하지 못했습니다 — Node.js를 찾을 수 없습니다. Node.js를 설치한 뒤 앱을 다시 시작하세요.`를 보인다. `LauncherUnavailableError`·`NODE_MISSING_MESSAGE`는 `src/main/pi/launch.ts`에 있다.

사용 예시(개념):

```js
const modelRuntime = await ModelRuntime.create({ authPath, modelsPath });
const services = await createAgentSessionServices({ cwd, resourceLoader, customTools });
const created = await createAgentSessionFromServices(services, { /* … */ });
// created.session.getActiveToolNames() 검사
const runtime = await createAgentSessionRuntime(/* … */);
await new InteractiveMode(runtime, { initialMessage }).run();
try { /* … */ } finally { await modelRuntime.settleCredentialWrites(); }
```

> 실제 인자·반환형은 `packages/launcher/src/main.mjs`와 1.6.1 `.d.ts`를 기준으로 한다. SDK가 바뀌면 [[40-guides/upgrade-pi-runtime]]를 따른다.

## 인증 서비스(`src/main/auth/auth-service.ts`)가 쓰는 SDK 호출

- `ModelRuntime.create({ authPath, modelsPath })` 하나를 앱 main 프로세스가 들고 `getProviders`·`getProviderAuthStatus`·`login`·`logout`·`settleCredentialWrites`를 호출한다. 렌더러에는 로그인 상태(OAuth 진행 이벤트 포함)만 보내고 API 키·토큰은 돌려주지 않는다.
- 로그인 상태는 `auth.json` 존재가 아니라 `ProviderAuthStatus.configured` 기준으로 판단하고 `source`(`stored`/`runtime`/`models_json_key`/`models_json_command`/`environment`/`fallback`)·`label`을 함께 표시한다. 목록에는 로그인된 제공자만 보이고 `searchProviders(query)`로 미로그인 제공자를 찾는다.
- `login(providerId, 'api_key' | 'oauth', interaction, { signal })`:
  - `interaction.prompt(kind, payload)`의 `kind`는 `text`·`secret`·`select`·`manual_code`. 렌더러 모달이 입력값을 `auth:prompt-reply`로 돌려준다.
  - `interaction.notify(event)`의 `event.type`은 `info`·`auth_url`·`device_code`·`progress`. `auth_url`이면 `shell.openExternal(url)`과 함께 URL을 보여 주고, `manual_code` 입력칸을 **항상** 함께 둔다(고정 포트 1455 콜백이 실패하는 환경이 있다).
  - 취소는 `AbortController`로 한다. 시도당 하나만 허용하며 `auth:cancel`이 abort한다. 취소 오류 메시지는 `로그인을 취소했습니다.`다.
- `logout(providerId)`는 `source === 'stored'`인 제공자에만 허용한다. `source`가 `runtime`·`environment` 등이면 버튼을 비활성하고 출처를 보여 준다.
- 앱 종료 정리에서 `settleCredentialWrites()`로 대기 중인 쓰기를 정산한다(`settle()`).
- 로그인 제공자가 0개이면 앱이 `no-login` 배너(`로그인된 제공자가 없습니다 — 설정에서 로그인`, 버튼 `설정에서 로그인`)를 띄우고, 미로그인 모델로 세션을 시작하려 하면 `UnloggedModelConfirm`이 확인을 받는다.

## 실측(스파이크)으로 확인한 사실 (2026-12-17)

- **SP-1**: 에이전트 런타임 SDK로 세션을 직접 조립(`ModelRuntime`+`SessionManager`+`DefaultResourceLoader`+`createAgentSession*`+`InteractiveMode`)해 런처로 띄우는 조합이 동작한다.
- **SP-2**: `InteractiveMode`의 초기 프롬프트에 `@file`을 넘겨도 파일 내용이 확장되지 않았다. 그래서 런처가 `first.md`를 읽어 문자열을 `initialMessage`로 넘긴다.
- **SP-3**: `DefaultResourceLoader`에 격리 옵션을 명시(`noContextFiles`·`noSkills`·`noExtensions`·`skillsOverride`·`extensionsOverride`)하지 않으면 프로젝트 `AGENTS.md`·개인 스킬이 새는 것을 확인했다. 옵션을 명시하자 격리됐다.
- **SP-4**: `getActiveToolNames()`가 기대 목록과 다르면 세션 시작을 막는 검사가 실제로 불일치를 잡는다(`active tools mismatch`).
- **SP-5**: `session.sendCustomMessage(..., { triggerTurn: true })`의 `customType: 'app-resume'` 레코드가 세션 파일에 남고, 앱의 대화 변환이 이를 걸러낸다.
- **W-RES**: `<dataDir>/pi/agent`의 `skills/`·`extensions/`·`mcp.json`만 나열하고 프로젝트 `.pi/`·개인 설치는 보지 않는다(역할 자원 UI·런처 검사 동일 기준).

## 관련 문서

- [[10-architecture/role-sessions-and-launcher]]
- [[40-guides/upgrade-pi-runtime]]
- [[20-decisions/ADR-0022-agent-runtime-dependency-with-launcher]]
- [[20-decisions/ADR-0023-runtime-config-isolation-and-login]]
- [[20-decisions/ADR-0026-auto-resume-two-paths]]
- [[90-reference/pi-extension-api]]
