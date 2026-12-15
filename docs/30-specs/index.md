---
type: index
status: active
updated: 2026-12-15
tags: []
---

# 30-specs

사용자에게 보이는 기능 동작, 입력, 오류 정책을 명세로 확정한다.

## 문서 목록

| 문서 | 상태 | 한 줄 요약 |
| --- | --- | --- |
| [[30-specs/SPEC-graph-pi-ade]] | active | Pi 전용 ADE의 화면(보드·채팅, 2026-12-15 오케스트레이션·히스토리 제거)·조작·오류·완료 조건 |
| [[30-specs/SPEC-hub-orchestration]] | active | 허브 자율 관리·프리셋·Goal/List/Loop/Audit·TODO/대화/질문·채팅 @참조·Router 경로 판정과 재라우팅(R7 완료 조건 체크) |
| [[30-specs/SPEC-mvp-acceptance]] | active | 두 SPEC 완료 조건을 합친 MVP 판정표 64행 |
| [[30-specs/SPEC-bots]] | active | 프로젝트(저장소 묶음)·봇·`전체` 방·프로젝트 대화상자(팝업 B)·폴더 배치 v2·역할별 모델: 결정표·흐름·오류·완료 조건 |
| [[30-specs/SPEC-llm-wiki]] | active | 프로젝트 위키(`<프로젝트 폴더>/root/wiki/`)의 페이지 형식·CLI 7명령·쓰기 권한(작성자 목록+가드)·stale 계산·지식 요청(KR)·동기화와 오류 정책 |

## 작성 규칙

- `_templates/spec.md` 로 시작하고 파일명은 `SPEC-<slug>.md`.
- 포함 범위와 제외 범위를 모두 적는다. 완료 조건은 관찰 가능한 형태로 쓴다.
- 구현 방법은 여기 쓰지 않는다. 구조는 [[10-architecture/index]], 결정 이유는 [[20-decisions/index]] 로 보낸다.

상위: [[INDEX]]
