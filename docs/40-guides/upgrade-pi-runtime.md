---
type: guide
status: active
updated: 2026-12-18
tags: [runtime, upgrade, launcher]
---

# 업스트림 에이전트 런타임 버전 올리기

한 줄 요약: `@earendil-works/pi-coding-agent` 고정 버전을 올린 뒤 타입체크·런처 계약 테스트·격리 확인까지 통과시키고 커밋한다.

관련 문서: [[90-reference/pi-runtime-sdk]], [[10-architecture/role-sessions-and-launcher]], [[40-guides/build-and-verify]]

## 목적

앱과 세션 런처가 쓰는 업스트림 에이전트 런타임 패키지를 새 버전으로 바꿀 때 따른다. SDK 표면이 바뀌면 `packages/launcher/src/main.mjs` · `packages/launcher/src/resources.ts` · 인증 서비스(`src/main/auth/`)가 가장 먼저 깨진다.

## 사전 조건

- `package.json`의 `dependencies["@earendil-works/pi-coding-agent"]` 현재 값은 `1.6.1`(정확 버전 고정, `^` 없음).
- 작업 트리가 깨끗하거나 롤백할 커밋이 있다.

## 단계

1. 새 버전을 정확 버전으로 설치한다.
   - 명령: `npm install --save-exact @earendil-works/pi-coding-agent@<버전>`
   - 확인: `package.json`의 값에 `^`·`~` 없이 새 버전이 들어가고 `package-lock.json`도 함께 바뀐다.
2. 업스트림 변경을 읽는다.
   - `node_modules/@earendil-works/pi-coding-agent/CHANGELOG.md`에서 메이저·마이너 변경과 SDK 파괴적 변경을 찾는다.
   - 확인: 런처가 쓰는 진입점(`ModelRuntime`, `SessionManager`, `DefaultResourceLoader`, `createAgentSessionServices`→`createAgentSessionFromServices`→`createAgentSessionRuntime`, `InteractiveMode`, `defineTool`)의 시그니처가 그대로인지 `dist/**/*.d.ts`에서 확인한다.
3. 타입체크를 돌린다.
   - 명령: `npm run typecheck`
   - 확인: 4개 tsconfig(`tsconfig.node.json`, `tsconfig.web.json`, `packages/harness`, `packages/launcher`) 모두 오류 없이 끝난다.
4. 런처 계약 테스트를 돌린다.
   - 명령: `node --test packages/launcher/src/runtime-contract.test.ts packages/launcher/src/main.test.mjs`
   - 확인: 격리 환경 변수·`launch.json`·도구 목록·재개 분기 검사가 모두 통과한다.
5. 전체 단위 테스트를 돌린다.
   - 명령: `npm test`
   - 확인: 타입체크 뒤 모든 `node --test`가 통과한다.
6. 실제 모델 없이 런처를 한 번 띄워 격리를 확인한다(선택).
   - `launch.json`에 작은 역할 세션을 두고 시스템 `node`로 `packages/launcher/src/main.mjs --config <launch.json>`을 실행한 뒤, 프로젝트 `AGENTS.md`·개인 스킬·개인 확장이 시스템 프롬프트/도구 목록에 나오지 않는지 본다.
   - 확인: `active tools mismatch` 없이 세션이 시작되고 격리 항목이 0건이다.

## 검증 방법

- `npm run typecheck`와 `npm test`가 모두 종료 코드 0이다.
- 런처 계약 테스트가 통과하고, 바뀐 SDK 시그니처에 맞춘 코드 수정이 `packages/launcher`·`src/main/auth` 안에만 머문다.

## 문제 해결

| 증상 | 원인 후보 | 해결 |
| --- | --- | --- |
| `typecheck`에서 런처·인증 서비스 타입 오류 | SDK 메서드·옵션 이름 변경 | 업스트림 `.d.ts`와 CHANGELOG를 보고 호출부를 맞춘다. 사용 근거를 [[90-reference/pi-runtime-sdk]]에 갱신한다 |
| `active tools mismatch (expected …, got …)` | 도구 이름·기본 활성화 규칙 변경 | `packages/launcher/src/main.mjs`의 기대 목록과 `ROLE_DEFINITIONS`의 하네스 도구 목록을 대조한다 |
| `settleCredentialWrites` 관련 종료 오류 | 인증 정산 API 변경 | `ModelRuntime.create`·`settleCredentialWrites`의 새 시그니처를 확인하고 `finally` 경로를 유지한다 |
| 격리 검사에서 상위 `AGENTS.md`·개인 스킬이 보임 | `DefaultResourceLoader` 옵션 의미 변경 | `noContextFiles`·`noSkills`·`noExtensions`·`skillsOverride`·`extensionsOverride`를 다시 확인한다(옵션 완화 금지) |

## 관련 문서

- [[90-reference/pi-runtime-sdk]]
- [[10-architecture/role-sessions-and-launcher]]
- [[20-decisions/ADR-0022-agent-runtime-dependency-with-launcher]]
- [[20-decisions/ADR-0023-runtime-config-isolation-and-login]]
- [[40-guides/build-and-verify]]
