---
type: index
status: active
updated: 2026-12-18
tags: []
---

# 30-specs

사용자에게 보이는 기능 동작, 입력, 오류 정책을 명세로 확정한다.

## 문서 목록

| 문서 | 상태 | 한 줄 요약 |
| --- | --- | --- |
| [[30-specs/SPEC-ade]] | active | Graph PI 전용 ADE의 화면(레일 `보드`+기본 대화, 2026-12-17 터미널 도크 추가)·조작·오류·완료 조건. 2026-12-18 세션 런처·트레이·자동 이어하기·검증 명령 허용 목록 반영 |
| [[30-specs/SPEC-hub-orchestration]] | active | 허브 자율 관리·프리셋·Goal/List/Loop/Audit·TODO/대화/질문·채팅 @참조·Router 경로 판정과 재라우팅(R7 완료 조건 체크, 2026-12-18 기획자·설계자 계획 흐름·질문 도구 역할 범위·검증 명령 허용 목록 반영) |
| [[30-specs/SPEC-mvp-acceptance]] | active | 두 SPEC 완료 조건을 합친 MVP 판정표 64행 |
| [[30-specs/SPEC-bots]] | active | 프로젝트(저장소 묶음)·봇·`전체` 방·프로젝트 대화상자(팝업 B)·폴더 배치 v2·역할별 모델·Merge 프리셋·프로젝트 지식 관리자: 결정표·흐름·오류·완료 조건. 2026-12-17 내장 터미널·첫 실행 초기화 반영, 2026-12-18 설정 탭·로그인·역할 자원·검증 명령·트레이·자동 이어하기 반영 |
| [[30-specs/SPEC-llm-wiki]] | active | Root·Group 위키(`root/wiki/`, `group_<폴더>/wiki/`)의 페이지 형식(kind 9종)·CLI 12명령·쓰기 권한(작성자 목록+가드)·stale·지식 요청(KR)·하이브리드 검색·모델 다운로드와 오류 정책 |

## 작성 규칙

- `_templates/spec.md` 로 시작하고 파일명은 `SPEC-<slug>.md`.
- 포함 범위와 제외 범위를 모두 적는다. 완료 조건은 관찰 가능한 형태로 쓴다.
- 구현 방법은 여기 쓰지 않는다. 구조는 [[10-architecture/index]], 결정 이유는 [[20-decisions/index]] 로 보낸다.

상위: [[INDEX]]
