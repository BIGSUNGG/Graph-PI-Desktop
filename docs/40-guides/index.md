---
type: index
status: active
updated: 2026-12-06
tags: []
---

# 40-guides

설치·실행·셋업처럼 반복해서 실행할 절차를 정리한다.

## 문서 목록

| 문서 | 상태 | 한 줄 요약 |
| --- | --- | --- |

| [[40-guides/build-and-verify]] | active | 설치·타입체크·빌드·단위·E2E·Orca 스모크 명령과 알려진 함정(TS7·Vite8·lens·워커 셸 없음) |
| [[40-guides/hub-scenario-check]] | active | `[시나리오]` 판정 행을 실제 모델 실행으로 관찰하는 절차(프롬프트 재사용·질문 답변·워크트리 id 차집합·필드 함정·Orca 등록과 뒤처리)와 봇 → 허브 → 역할 세션 전체 흐름 `npm run scenario:bots` 실행법 |

## 작성 규칙

- `_templates/guide.md` 로 시작하고 파일명은 `<slug>.md` (kebab-case 소문자).
- 단계는 번호로 쓰고, 각 단계마다 실행 후 확인할 수 있는 검증 방법을 둔다.
- 일회성 작업 이력은 [[50-worklog/index]] 로 보낸다. 두 번 이상 반복할 절차만 여기에 쓴다.

상위: [[INDEX]]
