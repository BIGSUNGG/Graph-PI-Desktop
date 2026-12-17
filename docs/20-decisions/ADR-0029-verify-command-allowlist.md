---
type: adr
status: active
updated: 2026-12-18
tags: [adr, verify, allowlist, roles, harness]
---

# ADR-0029 검증 명령은 프로젝트별 허용 목록에 있고 등록된 것만 실행한다

- 한 줄 요약: 프로젝트마다 검증 명령 허용 목록을 두고, 봇과 사용자가 정확 일치·접두어 항목으로 등록하며, 리뷰어·감사자는 허용된 명령만 `verify` 도구로 실행한다. 실행은 세션 워크트리에서 10분·출력 50KB 제한으로 한다.
- 상태: active
- 날짜: 2026-12-18

## 맥락 (Context)

[[ADR-0022-agent-runtime-dependency-with-launcher|ADR-0022]]는 리뷰어·감사자가 프로젝트별 허용 목록에 있는 명령만 실행하는 검증 도구를 쓰기로 했다. 그런데 허용 목록의 저장 위치·일치 규칙·등록 주체·실행 제한은 정해지지 않았다. 에이전트가 임의의 셸 명령을 실행하면 쓰기 권한이 없는 역할도 부수 효과를 만들 수 있고, 반대로 목록을 너무 좁게 강제하면 프로젝트마다 필요한 테스트 명령을 쓸 수 없다. 사용자는 "정확 일치가 기본(봇 등록), 사용자는 설정에서 접두 항목을 직접 추가"로 결정했다(설계 `design-s2s3.md` §0-C U1·U2, U3).

## 결정 (Decision)

- 허용 목록은 `<dataDir>/projects/<projectId>/verify-allowlist.json`에 프로젝트 단위로 저장한다(`packages/harness/src/verify/allowlist.ts`). 파일 쓰기는 tmp → rename 원자적으로 하고 `projectId`에 경로 탈출 문자가 있으면 `VerifyAllowlistError`로 거부한다.
- 항목은 `{ command: string, kind: 'exact' | 'prefix', addedBy: 'bot' | 'user', reason: string }`이다. 기본은 정확 일치(`exact`)이고, 사용자는 설정 화면에서 접두어(`prefix`) 항목을 직접 추가할 수 있다. 같은 명령이 이미 있으면 `VerifyAllowlistError`로 거부한다.
- 셸 메타 문자가 든 명령(`&&`, `;`, `|` 등)은 등록 단계에서 거부한다(`hasShellMeta`). 검증 명령은 셸 해석 없이 정해진 실행 경로로만 돌린다.
- 봇에게 검증 명령 등록 도구(`register_verify`)를 주고, 리뷰어·감사자에게는 `verify`(허용된 명령 실행)와 `request_verify`(봇에게 등록 요청)를 준다. `verify`는 허용 목록에 없는 명령을 `verify_meta` 오류로 거부한다.
- 실행(`src/main/harness/verify.ts` `runVerify`)은 `spawn(cmd, { cwd, shell: true, windowsHide: true })`로 세션 워크트리에서 돌고, 타임아웃 기본 600초(10분), 출력은 앞뒤를 남겨 **50KB**로 자른다. 타임아웃 시 프로세스 트리를 정리한다(Windows `taskkill /pid <pid> /T /F`, POSIX SIGKILL). 결과는 `{ exitCode, outputTail, timedOut }`다.
- 앱의 자동 검증(`audit-run.ts`)도 같은 경로를 쓰되 기존 `Goal.verifyCmd` 규칙(감사 세션 전 자동 검증, 실패 시 `rejected`·원인 `impl`)을 유지한다.
- 봇이 등록하면 화면에 검증 명령 등록 안내(`검증 명령 <cmd> 를 등록했습니다. [설정에서 보기]`)를 보여 주고, 링크는 프로젝트 설정의 `검증 명령` 목록을 연다. 설정 화면의 `검증 명령` 탭은 프로젝트를 고르는 자리에 항목 표(명령·종류·추가한 주체·사유·동작)와 추가 폼(명령 입력, 일치 방식 선택, `추가`)을 둔다. 추가한 주체가 `bot`이면 `Bot`, 아니면 `사용자`로 표시하고 사유가 없으면 `—`로 표시한다.
- 삭제는 목록에서 해당 항목을 지운다. 목록을 읽거나 저장하지 못하면 `검증 명령을 불러오지 못했습니다: <사유>` / `저장하지 못했습니다: <사유>`를 보이고, 프로젝트가 없으면 `프로젝트를 먼저 만들어 주세요. 검증 명령은 프로젝트별로 등록합니다.`를 보인다.

## 대안 (Alternatives)

| 대안 | 장점 | 단점 | 선택 여부 |
| --- | --- | --- | --- |
| 허용 목록 없이 자유 실행 | 구현이 작고 유연하다 | 읽기 전용 역할이 셸로 무엇이든 바꿀 수 있다 | 제외 |
| 접두어만 허용(예: `npm test`) | 규칙이 단순하다 | 임의 인자·체인이 허용되고 정확한 명령을 강제할 수 없다 | 제외 |
| 정확 일치 기본 + 접두어 선택 | 봇은 정확한 명령만 등록하고 사용자는 필요할 때 넓힌다 | 항목 종류·UI가 하나 늘어난다 | **선택** |
| 프로젝트 전역 파일 대신 그룹·세션별 목록 | 범위가 좁다 | 같은 프로젝트의 테스트 명령을 매번 다시 등록해야 한다 | 제외 |
| 실행 출력 무제한 | 디버깅에 유리하다 | 큰 테스트 로그가 IPC·메모리를 망가뜨린다 | 제외(50KB로 자름) |

## 결과 (Consequences)

- 장점: 검증 명령 실행이 프로젝트별로 통제되고 누가·왜 등록했는지 남는다. 앱 자동 검증과 리뷰어·감사자 수동 검증이 같은 규칙을 쓴다.
- 단점: 새 테스트 명령을 쓰려면 봇을 거쳐 등록해야 한다. 50KB·10분 제한을 넘는 검증은 잘리거나 시간 초과로 실패한다. `verify` 실행은 여전히 `spawn(shell: true)`라 셸 메타 문자가 섞인 인자를 코드로 완전히 막지는 못한다(등록 단계의 `hasShellMeta`가 1차 방어).
- 되돌리기 비용: 허용 목록 파일·등록 도구·검증 탭·`verify.ts` 호출부를 함께 되돌린다.

## 후속 작업

- 없음(2026-12-17 구현·검증 완료).

## 관련 문서

- [[ADR-0022-agent-runtime-dependency-with-launcher|ADR-0022]]
- [[10-architecture/role-sessions-and-launcher]]
- [[30-specs/SPEC-hub-orchestration]]
- [[30-specs/SPEC-graph-pi-ade]]
- [[20-decisions/index|ADR 목록]]
