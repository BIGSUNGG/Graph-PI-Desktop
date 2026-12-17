---
type: adr
status: active
updated: 2026-12-18
tags: [adr, runtime, config, login]
---

# ADR-0023 런타임 설정은 `dataDir` 아래 격리하고 로그인은 앱 설정 화면에서 한다

- 한 줄 요약: 인증·모델·세션 파일을 `dataDir` 아래 격리 폴더에 두고 개인 설치에서 아무것도 가져오지 않으며, 제공자 목록·연결 상태·로그인·로그아웃은 앱 설정 화면에서 한다.
- 상태: active
- 날짜: 2026-12-16

## 맥락 (Context)

런타임이 개인 설정 폴더를 그대로 쓰면 앱 동작이 사용자 개인 설정·인증 상태에 따라 달라지고, 앱 안에서 로그인 상태를 보여 주거나 관리할 수 없다. 사용자는 개인 설치 설정 폴더와 완전히 격리하고 앱 UI에서 로그인하기로 결정했다.

## 결정 (Decision)

- 인증·모델·세션 파일을 `dataDir` 아래 격리 폴더에 둔다.
- 개인 설치에서 아무것도 가져오지 않는다.
- 런타임이 지원하는 로그인 제공자 목록, 제공자별 연결 상태, 로그인·로그아웃을 앱 설정 화면의 '로그인' 항목에서 제공한다.
- 로그인은 앱 메인 프로세스에서 수행하고 런처는 같은 격리 인증 파일을 읽는다.
- 로그인된 제공자가 없으면 앱 시작 시 안내한다. 미로그인 제공자의 모델로 세션을 시작하면 경고 후 시작을 허용한다.

## 대안 (Alternatives)

| 대안 | 장점 | 단점 | 선택 여부 |
| --- | --- | --- | --- |
| 개인 설정 폴더 공유 | 설정이 그대로 이어져 구현이 작다 | 앱 동작이 개인 설정에 흔들리고 격리 결정에 어긋난다 | 제외 |
| 최초 1회 개인 설정 복사 | 첫 실행에 인증·모델이 자동으로 채워진다 | 개인 설정을 가져오지 않는다는 결정에 어긋나고 복사 시점의 상태가 고정된다 | 제외 |
| 격리 폴더 + 앱 내 로그인 | 앱이 인증 상태를 알고 로그인 흐름을 제공한다 | 제공자별 로그인 방식(키·OAuth·장치 코드)을 UI와 메인이 모두 다뤄야 한다 | **선택** |

## 결과 (Consequences)

- 장점: 앱 데이터와 인증이 한 폴더 아래 모여 백업·삭제 단위가 하나가 되고, 개인 설정과 무관하게 동작한다.
- 단점: 첫 실행 때 사용자가 앱 안에서 직접 로그인해야 한다. 제공자별 OAuth 콜백·장치 코드 흐름이 메인 프로세스에서 동작하는지 제공자마다 확인해야 한다.
- 되돌리기 비용: 격리 폴더를 쓰지 않으면 `dataDir` 아래 인증·모델·세션 파일 경로를 쓰는 코드(세션 파일 읽기·모델 목록·런처)를 함께 되돌려야 한다.

## 구현 결과 (2026-12-17, S3)

- 격리 경로: 런처에 `agentDir=<dataDir>/pi/agent`, `PI_CODING_AGENT_DIR`, `PI_CODING_AGENT_SESSION_DIR=<dataDir>/pi/sessions`, `PI_SKIP_VERSION_CHECK=1`을 넘기고 홈 `~/.pi`는 읽지 않는다. 세션 파일은 `PI_SESSIONS_DIR`이 있으면 그곳, 없으면 `<dataDir>/pi/sessions`에서 찾는다.
- 격리 강제: `DefaultResourceLoader`에 `noContextFiles: true`, `noSkills`/`skillsOverride`, `noExtensions`/`extensionsOverride`를 명시한다. `projectTrusted:false`만으로는 프로젝트·상위 `AGENTS.md`와 HOME `.agents/skills`가 새므로 부족함을 스파이크 SP-1로 확인했다. 시스템 프롬프트는 런처가 `system.md` 내용으로 교체한다.
- 시스템 node: SP-1 결과 `ELECTRON_RUN_AS_NODE` Electron은 ConPTY에서 TTY 입출력이 안 되므로 런처는 PATH의 시스템 `node`로 띄운다(쉘은 `powershell.exe` 명시, 인자는 작은따옴표 이중화·`"`·제어문자 거부). Node가 없으면 `LauncherUnavailableError`와 문구 `세션을 시작하지 못했습니다 — Node.js를 찾을 수 없습니다. Node.js를 설치한 뒤 앱을 다시 시작하세요.`로 실패한다.
- 인증: `src/main/auth/auth-service.ts`가 앱 프로세스에 `ModelRuntime`을 하나 만들어 같은 `<dataDir>/pi/agent/auth.json`·`models.json`을 런처와 공유한다. 제공자 목록·검색·API 키/OAuth 로그인·로그아웃·취소·`settleCredentialWrites()`를 노출하고 renderer에는 상태만 준다(`auth:*` IPC, `src/shared/contract/auth.ts`).
- 로그인 UI: 설정 `로그인` 탭에는 로그인된 제공자만 보이고 `다른 제공자 추가` 검색으로 미로그인 제공자를 로그인할 수 있다. OAuth 모달에는 `manual_code` 붙여넣기 입력을 항상 둔다(콜백 포트 1455 바인딩 실패가 조용히 무시됨). `source`가 `stored`가 아닌 키(환경변수·`models.json` 등)는 출처를 표시하고 로그아웃을 비활성화한다. 취소는 `AbortController`로 `login`을 중단하고 자격 증명을 저장하지 않는다.
- 시작 안내·경고: 로그인된 제공자가 없으면 배너 `로그인된 제공자가 없습니다 — 설정에서 로그인`(버튼 `설정에서 로그인`)을 띄우고, 미로그인 제공자 모델로 세션·워크트리를 시작하면 `로그인되지 않은 모델입니다` 확인 창(`로그인 없이 시작하면 세션이 오류로 멈출 수 있음 — 그래도 진행` / `취소` / `그래도 진행`)을 거친다.

## 후속 작업

- 없음(2026-12-17 S3 구현·검증 완료). Node.js를 앱에 함께 묶는 패키징은 범위 밖이다.

## 관련 문서

- [[ADR-0022-agent-runtime-dependency-with-launcher|ADR-0022]]
- [[20-decisions/index|ADR 목록]]
