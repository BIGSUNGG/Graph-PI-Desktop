---
type: index
status: active
updated: 2026-12-18
tags: []
---

# 10-architecture

시스템 구조, 모듈 책임, 의존 관계를 기록한다.

## 문서 목록

| 문서 | 상태 | 한 줄 요약 |
| --- | --- | --- |
| [[10-architecture/mvp-app-and-harness]] | active | 계약·메인 어댑터·렌더러·하네스 경계와 데이터 흐름, 상태 저장 위치 (2026-12-15 검색 인덱스·오케스트레이션 수집 제거, 폴더 배치 v2로 `<프로젝트 폴더>/root`·`group_<폴더>` 데이터 위치 변경, 2026-12-17 내장 터미널·Git 워크트리·첫 실행 초기화·터미널 도크 반영) |
| [[10-architecture/embedded-terminal]] | active | 내장 터미널과 터미널 도크: node-pty·헤드리스 xterm 스냅샷·seq push, `terminal:*`/`layout:*` IPC, `TerminalDock` 탭·분할·드래그·비율, `terminal-layout.json` 저장과 첫 실행 초기화 |
| [[10-architecture/projects-and-bots]] | active | 프로젝트·봇·`전체` 방 설계: 모듈·IPC·하네스 명령·데이터·메시지 흐름·검증·커밋 분할, 실행 경로 실측, 설계 검토 반영, 프로젝트 필수 그룹과 시나리오 스크립트 구조, 2026-12-15 폴더 배치 v2 갱신 안내, 2026-12-16 내장 터미널·네이티브 워크트리·터미널 도크 갱신 안내 |
| [[10-architecture/llm-wiki]] | active | 프로젝트 LLM 위키의 모듈·데이터·읽기/쓰기 흐름, 작성자 검사와 가드 확장의 두 겹 권한, stale 계산, 지식 요청, 테스트 지도 (2026-12-15 위키 위치 `<프로젝트 폴더>/root/wiki/`·가드 환경 경로 갱신) |
| [[10-architecture/llm-wiki-v2-design]] | active | LLM 위키 v2 설계(4차 결정 반영): Root/Group 두 겹 위키·작업 현황, Merge 프리셋·병합자·프로젝트 전용 지식 관리자의 병합·반영·삭제 흐름, kind 9종 템플릿·lint 품질 체계, 메인 브랜치 기준 stale, FTS5+임베딩(onnxruntime-node) 하이브리드 검색·라이선스·다운로드 알림, 확정 결정 27건·미정 없음 |
| [[10-architecture/hub-router]] | active | List 항목 경로(`route`) → `create-session --item` → `goal submit` → 자동 검증 → 경로별 감사 → 재라우팅 데이터 흐름과 모듈 책임(R7 에서 배선·근거 확인 완료) |
| [[10-architecture/role-sessions-and-launcher]] | active | S2·S3 역할 세션 구조: 시스템 `node` 런처(`packages/launcher`)·격리된 런타임 폴더·로그인 서비스·역할 자원 허용 목록·검증 명령 허용 목록·트레이·자동 이어하기와 질문·역할 카드 연결 |

## 작성 규칙

- 모듈 책임, 공개 API, 의존 방향, 데이터 흐름을 쓴다.
- 모듈 단위 문서는 `_templates/module.md` 로 시작한다.
- 코드에서 확인한 사실만 쓴다. 추측한 구조는 쓰지 않는다. 결정의 배경은 [[20-decisions/index]] 로 보낸다.

상위: [[INDEX]]
