---
type: adr
status: active
updated: 2026-12-18
tags: [adr, runtime, launcher, roles, tools]
---

# ADR-0022 업스트림 런타임은 의존성으로 두고 SDK 래퍼 자체 런처로 세션을 띄운다

- 한 줄 요약: 업스트림 에이전트 런타임을 포크하지 않고 의존성으로 두며, 시스템 프롬프트 전체 교체·역할별 도구·스킬·확장·MCP 허용 목록을 앱이 정하는 자체 런처로 세션을 띄운다.
- 상태: active
- 날짜: 2026-12-16

## 맥락 (Context)

[[ADR-0004-external-terminal-manager-removal-then-agent-runtime-fork|ADR-0004]] 3단계는 업스트림 런타임을 포크해 자체 하네스를 소유하는 것이었다. 그러나 포크는 업스트림 추적·병합 부담이 반복되고, 지금 필요한 것은 시스템 프롬프트 전체 교체와 역할별 도구·스킬·확장·MCP 제어다. 또한 현행 실행 인자 방식의 권한 제한은 문자열 검사에 의존해 읽기 전용 역할도 셸로 우회할 수 있다.

## 결정 (Decision)

- 업스트림 런타임을 포크하지 않고 의존성으로 둔다. 버전은 고정하고 갱신 절차를 문서로 남긴다.
- SDK를 감싼 자체 런처를 두고 세션을 그 런처로 띄운다.
- 시스템 프롬프트 전체 교체, 역할별 기본 도구·전용 도구·스킬·확장·MCP 허용 목록을 앱이 정한다.
- 하네스 명령줄(say, ask, goal 등)은 에이전트 도구로 바꾼다.
- git 전용 도구: 허브는 merge, merge --abort, status, log, diff. 질의자는 log, diff(읽기). 봇은 없다(봇 지시문의 git merge 문장을 제거한다).
- 검증 명령 도구: 리뷰어·감사자는 프로젝트별 허용 목록에 있는 명령만 실행하는 도구를 쓴다. 허용 목록은 프로젝트 설정에 저장하고, 리뷰어·감사자가 필요하면 봇에게 등록을 요청하고 봇이 타당하다고 판단하면 등록한다.
- 역할별 스킬·확장·MCP 허용 목록은 설정 화면에서 지정한다.
- 쓰기 제한이 약한 역할(기획자·설계자·지식 관리자)은 bash를 유지하므로 쓰기 범위 제한이 guard와 명령 검사에 의존하고 우회 가능성이 남는다는 점을 명시한다.
- 사용자 직접 세션은 런타임 기본값(격리 폴더 설정)을 쓴다. S1에서는 기존 실행 파일을 그대로 쓰고 이 ADR의 런처는 S3 구현 대상이다.

### 역할별 도구 배정

| 역할 | 시스템 프롬프트 | 기본 도구 | 전용 도구 | git 전용 도구 | 검증 명령 도구 | 파일 쓰기 |
| --- | --- | --- | --- | --- | --- | --- |
| 봇 | 봇 프롬프트 전체 교체(현행 봇 프롬프트 기반, git merge 문장 제거) | 없음(read·bash·write·edit 제외) | say, ask, create_group, create_query, remove_query, show(project), wiki_search, wiki_read, 검증 명령 등록 | 없음 | 없음 | 없음(프로젝트 설정의 허용 목록 등록만) |
| 허브 | 허브 프롬프트 전체 교체 | 없음(read·bash·write·edit 제외) | say, ask, goal(submit/complete/abort), route, show, list, loop, todo, audit, create_session, create_query, remove_query, remove_worktree, wiki_search/read/sync | merge, merge --abort, status, log, diff | 없음 | 없음 |
| 질의자 | 질의자 프롬프트 | read, grep, find, ls | say, show, wiki_search, wiki_read | log, diff | 없음 | 없음 |
| 리뷰어 | 역할 프롬프트(reviewer) | read, grep, find, ls | say, show, wiki_search/read/request, 검증 명령 등록 요청(봇에게) | 없음 | 있음(프로젝트 허용 목록) | 없음 |
| 감사자 | 감사 프롬프트 | read, grep, find, ls | audit(start/finish/skip), 검증 명령 등록 요청 | 없음 | 있음 | 없음 |
| 기획자 | 역할 프롬프트(planner) | read, grep, find, ls, write, edit, bash | say, show, wiki_search/read/request | — | — | artifacts 한정(현행 guard 규칙) |
| 설계자 | 역할 프롬프트(architect) | 기획자와 같음 | 같음 | — | — | artifacts 한정 |
| 구현자·시니어 | 역할 프롬프트 | read, bash, edit, write, grep, find, ls | say, show, wiki_search/read/request, loop_measure(Loop 프리셋) | (bash로 직접) | (bash) | 워크트리 |
| 지식 관리자 | 역할 프롬프트(knowledge) | read, grep, find, ls, write, bash(edit 제외, 현행) | wiki_write, wiki_resolve, say, show | — | — | scratch·위키(도구 경유) |
| 사용자 직접 세션 | 런타임 기본 프롬프트 | 런타임 기본 | 없음 | — | — | 제한 없음 |

- 모든 역할: 스킬·확장·MCP는 설정 화면의 역할별 허용 목록대로 정한다.
- 설계 단계에서 더 정할 세부: 리뷰어·감사자의 등록 요청 도구 형태, 검증 명령 허용 목록의 일치 규칙과 실행 제한, 질의자 읽기 도구 묶음, 기존 command 요청·폴링 구조를 도구의 즉시 결과 반환으로 바꿀지 여부, 현행 reviewer·querier 기본 도구 목록 확인.

## 대안 (Alternatives)

| 대안 | 장점 | 단점 | 선택 여부 |
| --- | --- | --- | --- |
| 런타임 포크 유지([[ADR-0004-external-terminal-manager-removal-then-agent-runtime-fork|ADR-0004]] 3단계) | 시스템 프롬프트·도구를 완전히 소유한다 | 업스트림 추적·병합 부담이 반복된다 | 제외 |
| CLI 인자·guard 확장 유지 | 변경이 작다 | bash 우회가 가능하고 역할별 도구·스킬·확장·MCP를 세밀하게 다룰 수 없다 | 제외 |
| 자체 에이전트 루프 작성 | 모든 것을 직접 제어한다 | 범위가 과다하다 | 제외 |
| 의존성 + SDK 래퍼 런처 | 업스트림 변경을 의존성 갱신으로 받으면서 역할·도구를 통제한다 | 런처가 업스트림 SDK 인터페이스 변경을 추적해야 한다 | **선택** |

## 결과 (Consequences)

- 장점: 역할마다 시스템 프롬프트 전체를 바꾸고 읽기 전용 역할에 쓰기 수단을 주지 않을 수 있다. 업스트림 버전 갱신이 의존성 갱신이 된다.
- 단점: 런처가 업스트림 SDK 인터페이스 변경에 의존한다. 기획자·설계자·지식 관리자는 bash를 유지하므로 쓰기 우회 가능성이 남는다. 기존 하네스 명령줄 호출과 보내기 구조를 도구 인터페이스로 바꾸는 작업량이 크다.
- 되돌리기 비용: 런처와 역할 정의 데이터를 걷어내고 기존 실행 인자·명령줄 경로로 돌아가야 하지만 그 경로는 이미 제거됐다.

## 구현 결과 (2026-12-17, S2·S3)

- 런타임 의존성 `런타임 패키지 설치 경로`를 `package.json`에 **1.6.1 정확히** 고정하고 `packages/launcher`(main.mjs)에 SDK 래퍼 런처를 두었다. 런처는 `launch.json`·`system.md`·`first.md`를 읽어 세션을 만들고 `InteractiveMode`로 띄운다. 호출·인자·오류 근거는 [[90-reference/agent-runtime-sdk]].
- 역할 정의 단일 출처는 `src/main/roles/definitions.ts`이고 10개 역할의 기본 도구·전용 도구·고정 리소스와 29개 하네스 도구 이름을 담는다. 하네스 도구는 `packages/harness/src/tools/*.ts`가 `defineTool`로 정의한다. 기존 셸 CLI 호출(`--exclude-tools` 같은 명령줄 인자)은 세션 실행에서 제거됐다.
- 런처는 세션 시작 뒤 `getActiveToolNames()`가 역할의 기대 도구 목록과 정확히 같은지(순서 포함) 검사하고, 다르면 `active tools mismatch ...`를 stderr에 남기고 실패한다(알 수 없는 도구 이름이 조용히 버려지는 SDK 동작 대비). 사용자 직접 세션은 `customTools: []`로 하네스 도구가 새지 않게 한다.
- git 전용 도구(`packages/harness/src/tools/git.ts`)와 검증 명령 도구(`verify.ts`)를 구현했다. 검증 명령 허용 목록 결정은 [[ADR-0029-verify-command-allowlist|ADR-0029]]이다.
- 역할별 스킬·확장·MCP 허용 목록은 `<dataDir>/role-resources.json`(version 1, 기본 모두 빈 배열)에 저장하고 `src/main/roles/resources.ts`가 고정 리소스와 합성한다. 설정 화면 `역할별 스킬·확장·MCP` 탭에서 역할×종류 체크리스트로 편집하며 변경은 다음 세션부터 적용된다. `launcher`는 `launch.json.resources`로 받아 `DefaultResourceLoader`의 `noSkills`/`skillsOverride`·`noExtensions`/`extensionsOverride`로 적용하고, 고정 리소스가 설치되어 있지 않으면 시작 오류로 중단한다(현재 모든 역할 고정 리소스 0개).
- 사용자 직접 세션은 앱 커스텀 도구를 주입하지 않고 런타임 기본 도구를 쓴다.
- 업스트림 버전 고정·갱신 절차는 [[40-guides/upgrade-agent-runtime]]에 남겼다.

## 후속 작업

- 패키징 산출물에 `packages/launcher`와 시스템 Node.js 요구사항을 포함하는 일은 별도 작업이다(시스템 `node`가 PATH에 없으면 [[ADR-0023-runtime-config-isolation-and-login|ADR-0023]]의 안내 문구로 실패한다).

## 관련 문서

- 대체: [[ADR-0004-external-terminal-manager-removal-then-agent-runtime-fork|ADR-0004]] 3단계
- 관련: [[ADR-0023-runtime-config-isolation-and-login|ADR-0023]]
- [[20-decisions/index|ADR 목록]]
