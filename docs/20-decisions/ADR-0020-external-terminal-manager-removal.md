---
type: adr
status: active
updated: 2026-12-18
tags: [adr, terminal, worktree, process]
---

# ADR-0020 외부 터미널 관리 도구 전제를 폐기하고 앱이 프로세스·워크트리를 직접 관리한다

- 한 줄 요약: 프로젝트 등록·숨김, 외부 워크트리 표시·부모 지정, 터미널 제어, 연결 상태 폴링을 제품에서 없애고, 워크트리는 앱이 `git worktree` 를 직접 호출해 관리한다.
- 상태: active
- 날짜: 2026-12-16

## 맥락 (Context)

지금 제품은 프로젝트 등록·숨김, 워크트리 표시, 세션 터미널 생성·입력·읽기·종료, 사용자 세션 시작, 연결 상태 폴링을 외부 터미널 관리 도구의 명령줄에 위임한다. 그 도구가 설치되지 않은 PC 에서는 앱이 세션을 시작하거나 워크트리를 관리하지 못하고, 제품 동작이 외부 도구의 버전과 동작에 묶인다. [[ADR-0004-external-terminal-manager-removal-then-agent-runtime-fork|ADR-0004]] 의 2단계로 이 의존을 제거한다.

## 결정 (Decision)

- 프로젝트 등록·숨김, 외부 워크트리 표시·부모 지정, 터미널 생성·입력·읽기·종료, 연결 상태 폴링을 제품에서 모두 없앤다.
- 워크트리는 그룹 폴더 아래에 앱이 `git worktree add` 를 직접 호출해 만들고, 목록은 `git worktree list --porcelain` 으로 읽는다. 위치 규칙은 [[ADR-0018-project-folder-layout-v2|ADR-0018]] 그대로다.
- 워크트리 생성 뒤 외부 도구에 표시하고 부모를 지정하던 단계는 사라진다.
- 프로젝트·저장소의 원본은 앱의 `projects.json` 이다. 앱 데이터 밖에 만들어진 워크트리는 앱 목록에 보이지 않는다.
- 데이터는 이전하지 않고 첫 실행 때 초기화한다([[ADR-0025-first-run-reset-marker|ADR-0025]]).
- 개발 위임 도구로서의 사용은 제품과 무관하게 계속한다(범위 밖).

## 대안 (Alternatives)

| 대안 | 장점 | 단점 | 선택 여부 |
| --- | --- | --- | --- |
| 어댑터 계층을 두고 외부 도구 구현체를 유지(양쪽 지원) | 기존 동작을 유지하면서 전환 경로를 둔다 | 두 경로 유지 비용이 들고, 외부 도구가 없는 PC에서 동작해야 한다는 목적에 반한다 | 제외 |
| 외부 도구를 앱에 동봉 | 별도 설치가 필요 없다 | 라이선스·갱신·용량 부담이 생기고 제어 대상이 여전히 외부 도구다 | 제외 |
| 앱이 프로세스·워크트리를 직접 관리 | 외부 도구 없이 동작하고 기능 소유권이 앱으로 온다 | 워크트리·터미널 코드와 git 호출 실패 처리를 앱이 직접 책임진다 | **선택** |

## 결과 (Consequences)

- 장점: 외부 도구가 설치되지 않은 PC에서도 앱이 세션과 워크트리를 관리한다. 프로젝트·워크트리·터미널 상태의 원본이 앱 데이터 하나로 모인다.
- 단점: S1~S3 사이에는 앱을 끄면 세션 프로세스도 함께 끝난다(재개는 [[ADR-0024-tray-residency-and-auto-resume|ADR-0024]]). 사용자가 외부에서 만든 워크트리는 앱에 보이지 않는다. 워크트리 생성·삭제의 실패 되돌리기를 앱이 책임진다.
- 되돌리기 비용: 외부 도구 명령 래퍼와 등록 단계를 다시 넣어야 하고, 데이터 초기화 뒤에는 옛 등록·워크트리 식별자가 남아 있지 않다.

## 후속 작업

- S1 구현: `git worktree` 직접 호출 기반 워크트리 서비스, 내장 터미널([[ADR-0021-embedded-terminal-and-tab-layout|ADR-0021]]), 첫 실행 초기화([[ADR-0025-first-run-reset-marker|ADR-0025]]).
- 외부 도구 호출이 남은 코드 위치를 전수 확인한다.
- 외부에서 만든 워크트리를 표시하지 않는 동작을 확정된 동작으로 둔다.

## 관련 문서

- 대체 대상: [[ADR-0004-external-terminal-manager-removal-then-agent-runtime-fork|ADR-0004]], [[ADR-0012-role-session-launch-via-terminal-create|ADR-0012]]
- 관련: [[ADR-0018-project-folder-layout-v2|ADR-0018]], [[ADR-0021-embedded-terminal-and-tab-layout|ADR-0021]], [[ADR-0025-first-run-reset-marker|ADR-0025]]
- [[20-decisions/index|ADR 목록]]
