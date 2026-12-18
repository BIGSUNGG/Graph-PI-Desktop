---
type: index
status: active
updated: 2026-12-18
tags: []
---

# 90-reference

외부 API·라이브러리 사용 근거와 참고 자료를 모은다.

## 문서 목록

| 문서 | 상태 | 한 줄 요약 |
| --- | --- | --- |
| [[90-reference/external-terminal-manager-and-agent-sessions]] | active | 외부 터미널 관리 도구 1.4.259 CLI JSON 계약과 에이전트 세션 파일 v3 구조 실측 + 설치 버전 1.4.291 재확인(외부 터미널 관리 도구의 `--version`, 2026-12-07)과 `worktree rm --force` 도움말 근거 + `worktree list` 200행 잘림·`terminal close` 이미 닫힌 핸들 실측(2026-12-08) |
| [[90-reference/astryx-skill]] | active | Astryx 소비자 스킬을 `.pi/skills/astryx/SKILL.md` 로 가져온 출처(github.com/meta/astryx, 커밋 `8902bda`)와 제외한 기여자용 스킬 2개·이유 |
| [[90-reference/ux-ax-audit]] | active | UI/UX·AI 상호작용·AX·접근성 점검표와 개선 항목 레지스터(근거·설계·검증·커밋·리뷰) + 2차 감사(프로젝트·봇 이후: 대기 12건 재판정 유지 9·폐기 3, 새 항목 10건, UX-13 첫 실행 기본 화면·UX-15 모델 목록 출처 통일 처리 기록) + UX-04 보드 확대·이동 구현(`e06316d`) + UX-15 후속 `후속-새세션모델` 해결(`e5001da`) + UX-13 후속 `후속-첫실행깜박임` 처리(`4bbe477`) |
| [[90-reference/agent-runtime-extension-api]] | active | 에이전트 런타임 1.6.1 `tool_call` 차단(`{ block: true }`)·`-e` 로드(`--no-extensions` 에서도 명시 경로 로드)·실패 시 세션 시작 실패와 이 저장소 전 역할 가드(`.wiki/writers.json`) 사용 근거 |
| [[90-reference/embedded-terminal-libraries]] | active | 내장 터미널 라이브러리: `@xterm/xterm`·`@xterm/addon-fit`·`@xterm/headless`·`@xterm/addon-serialize` 6 계열, `node-pty` 1.1.0 버전·MIT 라이선스, 헤드리스 사용법·스냅샷·스크롤백·`sendPrompt` 지연과 확인 근거 |
| [[90-reference/llm-wiki-v2-research]] | draft | LLM Wiki 개편용 외부 사례·메모리 논문·로컬 검색 기술·평가 방법 조사와 후보별 라이선스 비교 |
| [[90-reference/llm-wiki-v2-embedding-licenses]] | draft | LLM Wiki v2 임베딩 모델·ONNX 변환본·리랭커·런타임·Hugging Face 다운로드 조건의 1차 출처 라이선스 검토(2026-12-15)와 한국어 상용 후보 순위 |
| [[90-reference/agent-runtime-sdk]] | active | `런타임 패키지 설치 경로` 1.6.1 SDK 사용 근거: 런처 세션 생성·리소스 로더 격리·서비스/런타임 조립·대화형 모드·질문/인증 API 호출 순서와 인자·반환·오류 처리(2026-12-18) |

| [[90-reference/llm-wiki-v2-embedding-spike]] | active | Snowflake/snowflake-arctic-embed-m-v2.0 fp32 ONNX S10 사전 검증: 고정 리비전·해시, onnxruntime-node·@huggingface/tokenizers 로드, Python 기준 코사인 1.0, 한국어 top-5 10/10 |

## 작성 규칙

- 파일명은 `<slug>.md` (kebab-case 소문자).
- 어떤 자료를 근거로 삼았는지, 버전과 확인 날짜를 함께 적는다.
- 이 저장소 코드의 구조 설명은 [[10-architecture/index]] 로 보낸다. 여기에는 외부 자료와 그 사용 근거만 둔다.

상위: [[INDEX]]
