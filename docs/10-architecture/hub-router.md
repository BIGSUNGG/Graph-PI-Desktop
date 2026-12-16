---
type: architecture
status: active
updated: 2026-12-17
tags: [hub, router, harness, audit, route, session]
---

# hub-router

한 줄 요약: 허브 List 항목의 경로 판정(`route`)부터 역할 세션 생성·자동 검증·경로별 감사·재라우팅까지의 데이터 흐름과 모듈 책임. 결정 배경은 [[20-decisions/ADR-0017-hub-router]].

관련 문서: [[20-decisions/ADR-0017-hub-router]], [[30-specs/SPEC-hub-orchestration]], [[10-architecture/mvp-app-and-harness]], [[10-architecture/llm-wiki-v2]]

## 책임

허브가 List 항목을 어떤 역할로 처리할지 정하고(`route`), 그 결정으로 세션을 만들고, 완료 주장 뒤 검증과 감사를 거쳐 결과를 정산하는 흐름을 맡는다. 결정 규칙(경로·위한·재시도·승격)은 순수 함수가 갖고, 기록은 하네스 CLI 가, 세션 실행과 감사 실행은 앱이 맡는다. 허브 LLM 은 판정과 지시만 하고 파일을 읽거나 쓰지 않는다.

## 데이터 흐름

```text
List 항목 생성(허브)
  → route --item <itemId> --path simple|normal|complex [--risk ...]   (CLI, route 레코드)
  → create-session --item <itemId> --role <경로 역할>                 (앱: 역할 검사·워크트리·세션)
  → 세션이 산출물을 <그룹 폴더>/.graph-pi/artifacts/<itemId>/ 에 남김 (그룹 폴더 = <프로젝트 폴더>/group_<폴더 이름>)
  → goal --verify "<명령>"  →  goal submit --id <goalId>              (CLI: Goal→auditing, 감사 레코드 없음)
  → 앱: verifyCmd 실행(실패면 rejected·원인 impl) → 감사 세션(경로별 슬롯 모델, 대상 워크트리)
  → audit finish --verdict ... [--cause impl|design|requirement|wiki|env]  (CLI)
  → settle: Goal 전이 + (보완 항목) + route(재시도/승격/차단) + wiki KR
  → 허브: 새 route 의 roles 로 create-session, 또는 차단이면 사용자 판단 대기
```

레이어 경계는 기존과 같다: 렌더러는 계약만 읽고, 쓰기는 하네스 CLI 하나, 앱은 실행·표시를 맡는다([[ADR-0007-electron-mock-parity-app]]).

## 공개 API·시그니처

R2 기준으로 하네스가 제공하는 표면이다. 앱 쪽 실행기는 R3 에서 붙는다.

| 이름 | 시그니처 | 설명 |
| --- | --- | --- |
| `route` | `route --group <id> --item <listItemId> --path <path> [--risk <risk> ...] [--kr <KR-id>] --reason <사유>` | 항목의 경로를 기록한다. 없는 항목은 종료 1, 위험 있는 낮은 경로는 종료 2. 출력 `ok route <id> seq=<n> item=<itemId> path=<path> roles=<a,b> trigger=<t>` |
| `goal --verify` | `goal --group <id> --session <id> --objective <문장> --check <문장> [--check ...] [--verify <명령>]` | Goal 에 자동 검증 명령을 싣는다. |
| `goal submit` | `goal submit --group <id> --id <goalId>` | 활성 Goal 을 `auditing` 으로 옮기고 감사 레코드는 만들지 않는다. |
| `audit finish --cause` | `audit finish --group <id> --id <auditId> --verdict <verdict> [--cause <cause>] ...` | 거부 원인을 감사 레코드에 남기고 정산한다. |
| `create-session --item` | `create-session --group <id> --role <role> [--item <listItemId>] ...` | `--item` 이 있으면 그 항목 최신 경로 roles ∪ {knowledge} 밖의 역할을 거부한다. |
| `routeOfGoal` / `latestRouteFor` | `(snapshot, goal) → RouteRecord \| null`, `(snapshot, itemId) → RouteRecord \| null` | Goal·항목의 최신 경로를 찾는다. |
| `nextRoute` | `(previous: RouteRecord \| null, audit: AuditRecord) → RouteDraft \| null` | 거부된 감사의 다음 경로를 계산한다. 승인·불가능·오류는 `null`. |
| `settleAudit` | `(snapshot, audit, at, ids) → { records, needsKr, completion }` | 감사 정산 레코드를 순서대로 만든다. 승인은 `completeApprovedGoal` 로 Goal 완료·List 진행·감사 대기 Loop 종료를 만들고, `completion.reason`·`completion.blocked` 에 결과를 담는다. 거부·불가능·오류는 Goal 전이·보완·경로 규칙 그대로다. |
| `completeApprovedGoal` | `(snapshot, goal, at) → { ok, ... }` | 승인 Audit 이 있으면 Goal `complete`·다음 List 항목·Loop `done` 레코드를 한 벌로 만든다. `goal complete` 복구 명령과 승인 정산이 같이 쓴다. |
| `auditSlotFor` / `rolesForPath` | `(path) → 'reviewer' \| 'auditor'`, `(path, pathAttempt) → SessionRole[]` | 경로별 감사 슬롯·역할 표. 규칙은 이 두 함수에만 있다. |

## 의존 관계

- 의존: 계약 타입(`src/shared/contract/harness.ts`·`bots.ts`), 하네스 저장소(`packages/harness/src/store.ts`·`records.ts`), 감사·Goal 정책(`packages/harness/src/policy/audit-policy.ts`·`goal-policy.ts`), 앱 실행기(`src/main/harness/audit-run.ts` — R3), 역할 세션 실행(`src/main/pi/launch.ts` — R1 최소분·R3 슬롯).
- 피의존: 허브 지시문(`src/main/preset.ts` — R5), List 탭 표시(`src/renderer` — R5), 시나리오(`scripts/scenario-router.mjs` — R6).

## 관련 파일 경로

- `src/shared/contract/harness.ts` — `RouteRecord`·`RoutePath`·`RouteRisk`·`FailureCause`, `HarnessSnapshot.routes`, `GoalRecord.verifyCmd`, `AuditRecord.cause`
- `src/shared/contract/bots.ts` — `SessionRole` 8종(planner·architect·implementer·senior·reviewer·knowledge·merger·querier), `RoleSlot` 11칸(bot·hub·세션 역할 8종·auditor)
- `packages/harness/src/policy/route-policy.ts` — 경로·역할·재시도 상수와 `nextRoute`
- `packages/harness/src/policy/settle.ts` — 감사 정산(승인은 `completeApprovedGoal` 로 완료까지)
- `packages/harness/src/policy/complete.ts` — 승인 정산의 Goal 완료·List 진행·Loop 종료 레코드
- `packages/harness/src/cli.ts` — `route`·`goal submit`·`audit finish --cause`·`create-session --item`
- `src/main/harness/audit-run.ts` — 검증 → 감사 세션 시작 (R3)
- `src/main/harness/verify.ts` — 검증 명령 실행 (R3)
- `src/main/pi/launch.ts` — 역할별 인자·`GRAPH_PI_ROLE` (R4)

## 변경 시 영향 범위

- `SessionRole`/`RoleSlot` 을 바꾸면 설정 화면·역할 목록·e2e `role-models` 조합 수·프리셋 지시가 함께 바뀐다.
- `HarnessSnapshot` 에 필수 필드를 더하면 스냅샷 픽스처(`commands: []` 류)와 앱 재생·픽스처 테스트가 깨진다.
- 재시도 상한·승격 규칙은 `route-policy.ts` 한 곳만 고친다. CLI·앱·테스트가 같은 함수를 쓴다.
- 감사 모델·작업 폴더를 바꾸면 `audit-run.ts` 와 감사 레코드 `model`·`worktreeState` 표시가 함께 바뀐다.

## 구현 단계

R0 문서(이 파일) → R1 계약·정책 → R2 CLI → R3 앱 감사 실행 → R4 권한 → R5 지시문·UI → R6 시나리오. R7 에서 이 문서의 "구현 단계"를 실제 코드 기준으로 확인해 갱신한다.

## 관련 문서

- [[20-decisions/ADR-0017-hub-router]]
- [[20-decisions/ADR-0012-role-session-launch-via-terminal-create]]
- [[30-specs/SPEC-hub-orchestration]]
- [[00-meta/glossary]]
