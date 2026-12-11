---
type: reference
status: active
updated: 2026-12-12
tags: [astryx, pi, skill]
---

# Astryx 소비자 스킬 가져오기

한 줄 요약: Meta 의 디자인 시스템 Astryx 저장소에서 소비자용 스킬 `astryx` 하나만 `.pi/skills/astryx/SKILL.md` 로 가져왔다. pi 작업자가 이 저장소에서 UI 작업을 할 때 읽는다.

## 출처

| 항목 | 값 |
| --- | --- |
| 저장소 | <https://github.com/meta/astryx> (MIT, Copyright (c) 2026 Meta Platforms, Inc.) |
| 원본 파일 | `plugins/astryx/skills/astryx/SKILL.md` |
| 가져온 커밋 | `8902bda4af8b66af40caa126c08962f07eb9c5d5` (커밋 날짜 2026-12-11) |
| 가져온 날 | 2026-12-12 (`git clone --depth 1` 후 그대로 복사, `cmp` 로 바이트 동일 확인) |
| 이 저장소 위치 | `.pi/skills/astryx/SKILL.md` (frontmatter `name: astryx`) |

## 내용과 하위 파일

- 스킬 본문은 21줄이다. `astryx` 명령(`astryx build`·`astryx template`·`astryx component`·`astryx docs`·`astryx search`)을 쓰라는 안내와 페이지 작성 WORKFLOW 다.
- 본문이 가리키는 상대 경로 파일은 없다. 원본 폴더 `plugins/astryx/skills/astryx/` 에도 `SKILL.md` 하나만 있어 함께 옮길 하위 파일이 없다.
- 본문의 `<!-- astryx-managed sha256:… -->` 표시는 Astryx CLI 가 관리하는 블록 표시다. 내용을 바꾸지 않으려고 그대로 두었다.
- 스킬은 `astryx` CLI(`@astryxdesign/cli`)가 있다고 가정한다. 이 저장소는 CLI 를 설치하지 않았고 의존성도 추가하지 않았다. 본문 규칙대로 Astryx 를 쓰지 않는 기존 앱에서는 사용자가 요청하기 전까지 현재 UI 스택을 유지한다.

## 제외한 스킬

| 스킬 | 원본 위치 | 제외 이유 |
| --- | --- | --- |
| `dense-compression-protocol` | `.claude/skills/dense-compression-protocol.md` | Astryx 저장소를 개발하는 기여자용이다(사용자 결정 2026-12-12). |
| `writing-component-docs` | `.claude/skills/writing-component-docs.md` | Astryx 컴포넌트 문서를 쓰는 기여자용이다(사용자 결정 2026-12-12). |

## 갱신 방법

원본이 바뀌면 같은 경로의 파일을 다시 복사하고, 위 표의 커밋과 날짜를 고친다.

상위: [[90-reference/index]]
