---
type: index
status: active
updated: 2026-12-18
tags: []
---

# 40-guides

설치·실행·셋업처럼 반복해서 실행할 절차를 정리한다.

## 문서 목록

| 문서 | 상태 | 한 줄 요약 |
| --- | --- | --- |
| [[40-guides/upgrade-pi-runtime]] | active | 에이전트 런타임(`@earendil-works/pi-coding-agent`) 버전을 올릴 때 읽을 문서·타입 검사·런처 계약 테스트·전체 테스트 순서와 문제 해결 표(2026-12-18) |
| [[40-guides/build-and-verify]] | active | 설치·타입체크·빌드·단위·Electron E2E 검증 순서와 내장 터미널 E2E 기준선·런처 `--print` 시나리오·가짜 런처 E2E·환경 변수·알려진 함정(TS7·Vite8·Windows 파일 정리), 외부 IDE 의존 문자열 0건 점검(2026-12-18 갱신) |
| [[40-guides/hub-scenario-check]] | active | `[시나리오]` 판정 행을 실제 모델 실행으로 관찰하는 절차(프로젝트·그룹을 앱 함수로 만든 뒤 허브 실행·허브가 도는 중의 질문 답변·미니 펌프·허브 시나리오의 실제 역할 세션·수용기준 그대로의 판정 기준(Manual 은 첫 요청 있는·없는 그룹 둘)·필드 함정·Orca 등록과 force 없는 뒤처리·역할 세션 터미널 정리 실패는 FAIL(이미 닫힘은 `gone`)·정리 단계 2분 상한·경로 스냅샷·절전 감지 INVALID·Windows 유휴 절전 방지, 모델 없는 `check:scenario-project`)와 봇 → 허브 → 역할 세션 전체 흐름 `npm run scenario:bots` 실행법·라우터 경로·재라우팅 시나리오 `npm run scenario:router` 실행법(2026-12-15 폴더 배치 v2 상태 파일 경로 갱신) |

## 작성 규칙

- `_templates/guide.md` 로 시작하고 파일명은 `<slug>.md` (kebab-case 소문자).
- 단계는 번호로 쓰고, 각 단계마다 실행 후 확인할 수 있는 검증 방법을 둔다.
- 일회성 작업 이력은 [[50-worklog/index]] 로 보낸다. 두 번 이상 반복할 절차만 여기에 쓴다.

상위: [[INDEX]]
