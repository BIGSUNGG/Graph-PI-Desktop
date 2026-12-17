---
type: reference
status: active
updated: 2026-12-18
tags: [astryx, 에이전트 런타임, skill]
---

# Astryx 소비자 스킬 가져오기

한 줄 요약: Meta 의 디자인 시스템 Astryx 소비자용 스킬 `astryx` 를 `.pi/skills/astryx/SKILL.md` 로 가져왔고, 2026-12-12 부터 앱 렌더러가 Astryx 0.7.23 과 StyleX 0.19.2 를 쓴다. 도입 근거는 [[20-decisions/ADR-0015-astryx-ui]] 다.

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

## 앱에서의 사용 (2026-12-12, P1)

`package.json` 에 모두 정확 버전으로 고정했다(캐럿 없음). CLI 는 `core` 와 같은 0.7.23 이어야 한다.

| 패키지 | 버전 | 용도 |
| --- | --- | --- |
| `@astryxdesign/core` | 0.7.23 | 컴포넌트(`@astryxdesign/core/Button` 등), `theme`(Theme), `theme/tokens.stylex`(colorVars·spacingVars·radiusVars) |
| `@astryxdesign/theme-neutral` | 0.7.23 | `neutralTheme`(`built`), `theme.css`, `fonts.css` |
| `@stylexjs/stylex` | 0.19.2 | `stylex.create`·`stylex.props` |
| `@astryxdesign/cli`(dev) | 0.7.23 | `npx astryx component <Name> --props`·`astryx docs` |
| `@stylexjs/unplugin`(dev) | 0.19.2 | `stylex.vite({ useCSSLayers: true })` |

- CSS import 순서(`src/renderer/src/main.tsx`): `core/reset.css` → `core/astryx.css` → `theme-neutral/fonts.css` → `theme-neutral/theme.css`. 앱은 `<Theme theme={neutralTheme} mode="dark">` 로 감싼다. 문서 바탕·스크롤바는 `src/renderer/index.html` 의 `<style>` 에 있다(P12 에서 `mock.css` 삭제).
- `browserslist: ["last 2 Chrome versions"]` — Electron 렌더러만 대상이다.
- StyleX 스타일은 `src/renderer/src/styles/<area>.stylex.ts` 에 두고, 고정 치수(타이틀바 36px·레일 280px·여백 10px)는 `layout.stylex.ts` 에 모은다. `stylex` 를 import 하면 안 되는 순수 모듈(`board/layout.ts`·`board/viewport.ts`·`chat/live.ts`·`chat/refMenuKeys.ts`·`dialogs/focus.ts`·`dialogs/group-delete.ts`·`dialogs/returnFocusWatch.ts`·`dialogs/worktree-changes.ts`·`shell/shortcuts.ts`·`shell/tablist.ts`)은 `node --test` 가 직접 import 하므로 제외한다.
- `mock.css` 는 P12 에서 삭제했다. 이관 중에는 CSS 레이어 밖이라 `@layer priority1` 인 StyleX 규칙을 이겼으므로, 규칙을 옮기면 같은 커밋에서 지웠다. 애니메이션은 `stylex.keyframes` 로 만든다.

### [확인] 컴포넌트 동작에서 걸린 것

| 항목 | 내용 |
| --- | --- |
| `Button` | `label` 이 접근 이름이고 `children` 은 화면 글자만 덮는다(다르면 `aria-label`=label). `isDisabled` 는 `aria-disabled` 라 포커스가 남고 클릭만 막힌다(`Button.tsx:902`). `title` 은 `tooltip` prop 으로 |
| `TextInput` | `id` 는 네이티브 `<input>` 으로 전달(`TextInput.tsx:529`). 루트에 `className`·`style` 을받지 않아 래퍼 여백은 `container`/`control` 계열 슬롯으로 준다. `onChange(value, e)`, `onEnter`, IME 가드 내장 |
| `TextArea` | `ref` 가 textarea 로 전달. 자동 높이·참조 메뉴가 있는 컴포저는 네이티브 `<textarea>`+stylex 로 남았다 |
| `Selector` | 트리거가 `<button role="combobox">`, `id`·`aria-describedby` 가 그 버튼으로 간다. 목록은 Layer 포털이지만 닫혀도 DOM 에 남아 같은 `aria-label` 을 갖는다 → e2e 는 `getByRole('combobox')` + 트리거 `aria-controls` 로 집는다. `{ value: '', label: … }` 선택지로 빈 값을 표현할 수 있다 |
| `BaseProps` | `id`·`className`·`data-*`·`aria-*` 는 받고 `title`·`contentEditable`·`autoFocus` 등은 받지 않는다 |
| StyleX | 0.19.2 에 `keyframes` export 가 없다(타입에 없음). 애니메이션은 전역 CSS `@keyframes` 로 남긴다 |



원본이 바뀌면 같은 경로의 파일을 다시 복사하고, 위 표의 커밋과 날짜를 고친다.

상위: [[90-reference/index]]
