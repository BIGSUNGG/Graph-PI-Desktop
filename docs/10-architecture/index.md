---
type: index
status: active
updated: 2026-12-15
tags: []
---

# 10-architecture

시스템 구조, 모듈 책임, 의존 관계를 기록한다.

## 문서 목록

| 문서 | 상태 | 한 줄 요약 |
| --- | --- | --- |
| [[10-architecture/mvp-app-and-harness]] | active | 계약·메인 어댑터·렌더러·하네스 경계와 데이터 흐름, 상태 저장 위치 (2026-12-15 검색 인덱스·오케스트레이션 수집 제거, 폴더 배치 v2로 `<프로젝트 폴더>/root`·`group_<폴더>` 데이터 위치 변경) |
| [[10-architecture/projects-and-bots]] | active | 프로젝트·봇·`전체` 방 설계: 모듈·IPC·하네스 명령·데이터·메시지 흐름·검증(시나리오 8단계)·커밋 분할 21단위, 실행 경로 실측, 설계 검토 반영, 프로젝트 필수 그룹(시작 시 자동 삭제 모듈·시작 순서·제거된 경로)과 시나리오 스크립트 구조, 새 세션 모델 전달(`e5001da`), 2026-12-15 폴더 배치 v2 갱신 안내(옛 경로는 v1 기록) |
| [[10-architecture/llm-wiki]] | active | 프로젝트 LLM 위키의 모듈·데이터·읽기/쓰기 흐름, 작성자 검사와 pi 가드의 두 겹 권한, stale 계산, 지식 요청, 테스트 지도 (2026-12-15 위키 위치 `<프로젝트 폴더>/root/wiki/`·가드 환경 경로 갱신) |
| [[10-architecture/llm-wiki-v2-design]] | draft | LLM 위키 v2 설계 초안(3차 결정 반영): Root/Group 두 겹 위키·작업 현황, Merge 프리셋·병합자·프로젝트 전용 지식 관리자의 병합·반영 흐름, kind 9종 템플릿·lint 품질 체계, 메인 브랜치 기준 stale, FTS5+snowflake 임베딩(onnxruntime-node) 하이브리드 검색·라이선스·다운로드 알림, 병합 워크트리·봇의 remove-group·프로젝트 생성 때 지식 관리자, 확정 결정 26건·미정 1건 |
| [[10-architecture/hub-router]] | active | List 항목 경로(`route`) → `create-session --item` → `goal submit` → 자동 검증 → 경로별 감사 → 재라우팅 데이터 흐름과 모듈 책임(R7 에서 배선·근거 확인 완료) |

## 작성 규칙

- 모듈 책임, 공개 API, 의존 방향, 데이터 흐름을 쓴다.
- 모듈 단위 문서는 `_templates/module.md` 로 시작한다.
- 코드에서 확인한 사실만 쓴다. 추측한 구조는 쓰지 않는다. 결정의 배경은 [[20-decisions/index]] 로 보낸다.

상위: [[INDEX]]
