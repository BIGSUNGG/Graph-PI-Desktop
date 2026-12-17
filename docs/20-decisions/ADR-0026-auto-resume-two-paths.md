---
type: adr
status: active
updated: 2026-12-18
tags: [adr, resume, launcher, session]
---

# ADR-0026 자동 이어하기는 세션 마지막 메시지에 따라 두 경로로 나눈다

- 한 줄 요약: 자동 이어하기는 세션 파일의 마지막 `message` role이 `user`·`toolResult`이면 `agent.continue()`로 메시지 없이 잇고, 그 밖이면 `display:false`인 `app-resume` custom 메시지로 한 턴을 시작하며, 앱 대화 뷰는 이 custom 메시지를 표시하지 않는다.
- 상태: active
- 날짜: 2026-12-18

## 맥락 (Context)

[[ADR-0024-tray-residency-and-auto-resume|ADR-0024]]는 앱 시작 때 실행 중이던 세션을 자동으로 이어하기로 했지만, 재개할 때 세션에 무엇을 보낼지는 정하지 않았다. 세션 기록이 사용자·도구 결과에서 끝난 경우와 assistant 응답에서 끝난 경우는 에이전트 런타임이 받아들이는 이어가기 방법이 다르다. 사용자는 "메시지 없이 재개할 수 있으면 그렇게 하고, 안 되면 대화창에 보이지 않는 문장을 쓰라"고 결정했다(설계 `design-s2s3.md` §0-D U7). 구현 전 실측(스파이크 W-RES)으로 두 경로의 동작을 확인했다.

## 결정 (Decision)

- 자동 이어하기 기록은 `<dataDir>/running-sessions.json`(`{version:1, sessions: RunningSessionRecord[]}`)에 둔다. 세션 시작 시 추가하고 정상 종료(사용자가 닫기·exit, 역할 완료) 시 지운다. 앱 종료(의도적 종료 포함)에서는 지우지 않으며 쓰기는 tmp 파일 → rename 원자적으로 한다.
- 다음 시작 때 모든 기록 세션을 재개한다. `user-direct`·`auditor`는 사용자 직접 재개 경로(`resumeDirect`), 나머지 역할은 역할 재개 경로(`resumeRole` + 프로젝트 id)로 보낸다. 프로젝트를 찾지 못하면 실패 사유 `프로젝트를 찾을 수 없습니다`로 카드에 남긴다.
- 재개 분기(`resume.mode`)는 런타임을 열기 전에 원본 세션 파일을 읽어 정한다(`src/main/pi/session-file.ts` `resumeModeOf`). 마지막 `type:"message"` 엔트리의 `message.role`이 `user` 또는 `toolResult`이면 `continue`, 그 밖(assistant·system·메시지 없음)이면 `custom-message`다. `custom_message` 엔트리에는 `role`이 없으므로 role 기반 판정에 넣지 않는다.
- `continue` 경로는 `session.agent.continue()`를 호출하고 새 메시지를 보내지 않는다. 대화 기록에도 흔적이 남지 않는다. `continue`는 마지막이 user/toolResult가 아니면 거부되므로 분기 규칙을 지킨다.
- `custom-message` 경로는 `session.sendCustomMessage({ customType: 'app-resume', content: '앱이 다시 시작되어 세션을 이어갑니다. 세션 기록을 확인하고 하던 일을 이어서 진행하세요.', display: false }, { triggerTurn: true })`를 호출한다. `triggerTurn`을 생략하면 턴이 시작되지 않으므로 반드시 넘긴다.
- 앱 대화 뷰 파서(`src/main/pi/messages.ts`)는 `type === 'custom_message' && customType === 'app-resume'` 엔트리를 출력에서 거른다. `display:false`는 TUI용 속성이라 앱 뷰어에는 별도 필터가 필요하다. 렌더러에도 이 문구를 표시하지 않는다(카드의 고정 문장 보기 버튼 없음).
- 실패·재시도: 카드에 세션 제목·역할·상태(`running`/`done`/`failed`)를 보여 주고 실패 항목에 원인과 `재시도` 버튼을 둔다. 재시도 시 없는 세션은 `다시 시도할 세션을 찾을 수 없습니다`, 이미 이어하는 중이면 `이미 이어하는 중입니다`, 완료된 항목은 성공으로 응답한다. 원인이 비면 `알 수 없는 오류`로 표시한다.
- 앱은 단일 인스턴스 잠금(`app.requestSingleInstanceLock()`)을 쓰고 두 번째 실행은 기존 창을 복원한다.

## 대안 (Alternatives)

| 대안 | 장점 | 단점 | 선택 여부 |
| --- | --- | --- | --- |
| 항상 고정 문장을 보낸다 | 경로가 하나라 단순하다 | user/toolResult 뒤에도 불필요한 사용자 메시지가 기록되고 모델 호출이 한 번 더 든다 | 제외 |
| 이어하기를 새 세션으로 시작하고 기록을 요약해 넘긴다 | 세션 파일 상태와 무관하게 동작한다 | 맥락·도구 상태가 끊기고 요약 비용이 든다 | 제외 |
| `continue` 가능하면 `continue`, 아니면 숨김 custom 메시지 | 대화 기록에 군더더기가 없고 두 경우 모두 실제로 이어서 돈다 | 분기 판정과 대화 필터가 필요하다 | **선택** |
| 의도적 종료는 재개하지 않는다 | 원치 않는 비용을 줄인다 | 사용자가 "의도적 종료도 재개"를 선택했다 | 제외 |

## 결과 (Consequences)

- 장점: 앱을 다시 켜면 하던 작업이 대화 오염 없이 이어진다. 재개 실패가 세션 단위로 보이고 재시도할 수 있다.
- 단점: 세션 파일을 런타임 생성 전에 한 번 더 읽어야 하고, `app-resume` custom 메시지 필터를 뷰어·테스트에 유지해야 한다. 진행 중 tool call이 끊긴 세션은 `custom-message` 경로로 가며 pi가 합성 `tool` 메시지를 끼워 요청한다.
- 되돌리기 비용: `running-sessions.json` 형식과 `resumeModeOf`·launcher resume 분기·`messages.ts` 필터를 함께 되돌린다.

## 후속 작업

- 없음(2026-12-17 S3 구현·검증 완료). 재개 실패의 사용자 알림은 카드와 기존 대화 오류 표시를 따른다.

## 관련 문서

- [[ADR-0024-tray-residency-and-auto-resume|ADR-0024]]
- [[10-architecture/role-sessions-and-launcher]]
- [[30-specs/SPEC-graph-pi-ade]]
- [[90-reference/pi-runtime-sdk]]
- [[20-decisions/index|ADR 목록]]
