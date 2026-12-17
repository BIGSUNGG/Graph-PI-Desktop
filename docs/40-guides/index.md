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
| [[40-guides/upgrade-agent-runtime]] | active | 에이전트 런타임(`런타임 패키지 설치 경로`) 버전을 올릴 때 읽을 문서·타입 검사·런처 계약 테스트·전체 테스트 순서와 문제 해결 표(2026-12-18) |
| [[40-guides/build-and-verify]] | active | 설치·타입체크·빌드·단위·Electron E2E 검증 순서와 내장 터미널 E2E 기준선·런처 `--print` 시나리오·가짜 런처 E2E·환경 변수·알려진 함정(TS7·Vite8·Windows 파일 정리), 외부 IDE 의존 문자열 0건 점검, 패키징 시 런처·런타임 asar 밖 배치 주의(2026-12-18 갱신) |
| [[40-guides/hub-scenario-check]] | active | `[시나리오]` 판정 행을 실제 모델 실행으로 관찰하는 절차(앱 함수·내장 터미널·실제 런처로 프로젝트·그룹·허브·역할 세션 재현, `runPi` 허브와 터미널 허브 차이, 판정 기준, 정리·절전 함정, 모델 없는 `check:scenario-project --live`)와 봇 전체 흐름·라우터·위키 시나리오의 런처 `--print` 실행법(2026-12-18 현재 코드 기준으로 갱신) |

## 작성 규칙

- `_templates/guide.md` 로 시작하고 파일명은 `<slug>.md` (kebab-case 소문자).
- 단계는 번호로 쓰고, 각 단계마다 실행 후 확인할 수 있는 검증 방법을 둔다.
- 일회성 작업 이력은 [[50-worklog/index]] 로 보낸다. 두 번 이상 반복할 절차만 여기에 쓴다.

상위: [[INDEX]]
