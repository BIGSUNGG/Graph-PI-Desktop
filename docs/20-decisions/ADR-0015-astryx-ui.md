---
type: adr
status: active
updated: 2026-12-12
tags: [adr, renderer, ui, astryx, stylex]
---

# ADR-0015 UI 를 Astryx 와 StyleX 로 그린다

- 상태: active (P1~P12 구현 완료)
- 날짜: 2026-12-12

한 줄 요약: 화면 요소는 Astryx 컴포넌트로, 레이아웃·색은 StyleX 와 Astryx 토큰으로 그린다. 목업의 DOM 골격·표식 클래스는 유지하고, `styles/mock.css` 는 단계마다 옮긴 규칙을 지워 끝에 삭제했다.

## 맥락 (Context)

- ADR-0007 제약 1은 "CSS 까지 목업과 같게"였고, ADR-0008 은 목업 CSS 를 앱에 그대로 쓰는 것을 디자인 기준으로 삼았다. 그 결과 렌더러 스타일은 484줄짜리 전역 `src/renderer/src/styles/mock.css` 하나에 모여 있었다.
- 이 파일은 CSS 레이어 밖에 있어 Astryx·StyleX 가 넣는 `@layer priority1` 규칙을 항상 이긴다. 같은 요소에 옛 규칙이 남아 있으면 새 스타일이 보이지 않는다.
- Astryx 는 접근성·상태 표현(포커스, `aria-disabled`, 다크 토큰)을 컴포넌트가 갖고 있어, 같은 외형을 손으로 다시 만들 이유가 없다. 이 저장소에는 이미 Astryx 소비자 스킬(`.pi/skills/astryx/SKILL.md`)이 있다([[90-reference/astryx-skill]]).
- 2026-12-12 사용자가 P1~P12 단계 계획(`C:/tmp/gpd-wiki/wiki3-plan.md`)을 승인했다. 단계마다 `npm test`·`npm run build`·`npm run e2e` 가 초록인 뒤 커밋한다.

## 결정 (Decision)

1. **컴포넌트는 Astryx, 스타일은 StyleX.** 버튼·입력·선택·배지·글자·대화상자 틀 등은 `@astryxdesign/core` 컴포넌트를 쓰고, 레이아웃·간격·색은 `*.stylex.ts` 의 `stylex.create` 로 쓴다. 값은 `@astryxdesign/core/theme/tokens.stylex` 의 `colorVars`/`spacingVars`/`radiusVars` 만 쓰고 hex·px 리터럴을 새로 넣지 않는다. 고정 치수는 `styles/layout.stylex.ts` 에 모은다.
2. **테마.** `main.tsx` 는 Astryx CSS 4종(`reset.css`, `astryx.css`, `fonts.css`, `theme.css`)만 import 하고 `<Theme theme={neutralTheme} mode="dark">` 로 감싼다. 문서 바탕(`html`·`body`·스크롤바)처럼 컴포넌트로 표현할 수 없는 규칙은 `index.html` 의 `<style>` 에 남긴다. 빌드는 `@stylexjs/unplugin` 의 `stylex.vite({ useCSSLayers: true })`, `browserslist: last 2 Chrome versions`.
3. **목업의 DOM 골격과 표식 클래스는 유지한다.** e2e·코드가 클래스나 id 로 고르는 요소(`#dialog`, `.dialog`, `.btn`, `.pill`, `.chat-item`, `.node` 등)는 클래스를 남기고 스타일만 StyleX 로 옮긴다. 표식 클래스와 StyleX 클래스는 `styles/cx.ts` 로 합친다.
4. **옮긴 규칙은 같은 단계에서 `mock.css` 에서 지운다.** 레이어 우선순위 때문에 남기면 새 스타일이 죽는다. P12 에서 나머지 규칙(전역 태그 선택자·`@font-face` 포함)까지 옮기고 파일을 삭제했다.
5. **이 ADR 은 ADR-0007 제약 1("CSS 까지 목업과 같게")과 ADR-0008 의 "목업 CSS 재사용" 부분을 대체한다.** 시각 기준이 목업이라는 점, 화면 구조·문구·e2e 계약은 그대로다.

### 완료 (2026-12-12)

- P1~P12 완료: 테마·StyleX 빌드, 앱 셸·타이틀바, 사이드바, 대화 목록·메시지·입력·질문·프로젝트 방, 보드와 슬롯 배지, 인스펙터, 다이얼로그 틀과 6종, 히스토리·오케스트레이션, 선택 상자 4곳(`Selector`), 사이드바·대화·보드·인스펙터·공용 스타일 이관.
- `src/renderer/src/styles/mock.css`(484줄·클래스 226개)와 `styles/fonts/Geist-Variable.woff2` 를 삭제했다. `mock.css` 를 가리키던 import·주석도 정리해 `rg "mock\.css" src/renderer` 는 0건이다.
- 공용 유틸리티는 `styles/atoms.stylex.ts`·`styles/pill.stylex.ts`, 화면별 스타일은 영역별 `*.stylex.ts`, 고정 치수는 `styles/layout.stylex.ts` 에 모았다. 애니메이션은 `stylex.keyframes` 로 옮겼다.
- 폰트는 Geist 에서 Astryx 기본(시스템) 폰트로 바뀌었다. 계획된 변화이며 before/after 스크린샷으로 확인했다.

## 대안 (Alternatives)

| 대안 | 장점 | 단점 | 선택 여부 |
| --- | --- | --- | --- |
| `mock.css` 를 유지하고 새 스타일만 StyleX 로 | 변경이 작고 e2e 가 그대로 | 레이어 밖 옛 규칙이 새 스타일을 이겨, 어느 쪽이 이기는지 파일마다 다르다 | 제외 |
| 다른 UI 라이브러리(MUI·Chakra 등) | 생태계가 크다 | 목업의 조밀한 다크 UI 를 다시 맞춰야 하고, 도입·학습 비용이 Astryx 보다 크다 | 제외 |
| CSS 는 그대로 두고 색 토큰만 바꾼다 | 위험이 가장 작다 | 컴포넌트 접근성·상태 표현을 계속 손으로 만든다(이번 결정의 목적 미달) | 제외 |
| Astryx 컴포넌트 + StyleX, `mock.css` 단계적 삭제 | 디자인 시스템·토큰 단일 소스, 포커스·비활성 처리 재사용 | 단계마다 회귀 위험, 삭제 전까지 두 스타일 체계 공존 | 선택 |

## 결과 (Consequences)

- 장점: 색·간격·반경이 토큰 하나로 모인다. 버튼·입력·선택의 포커스·비활성·키보드 동작이 라이브러리 수준으로 맞는다.
- 단점: 이관 중에는 `mock.css`(레이어 밖)와 StyleX(레이어 안)가 공존해, 중복 규칙이 있으면 옛 규칙이 이겼다. P12 에서 삭제를 끝냈다. 폰트가 Geist 에서 시스템 폰트로 바뀌어 글자 폭·자간이 미세하게 달라졌다.
- 되돌리기 비용: P1~P12 산출물을 되돌리려면 `main.tsx` 의 CSS import·`<Theme>`·`electron.vite.config.ts` 의 stylex 플러그인과 컴포넌트별 `*.stylex.ts` 를 걷어내고 `mock.css` 로 되돌려야 한다. 파일 수가 많아 이 ADR 을 대체하는 새 ADR 없이 되돌리지 않는다.

## 후속 작업

- 남은 `mock.css` 이관은 없다. 파일 삭제로 이 결정의 구현은 끝났다.
- 메인 프로세스 창 배경색(`src/main/index.ts:44` `#0b0d12`)은 이 결정 범위 밖이다(계획 9절 미정 2).
- `npm test` 958/0, `npm run build` 성공, `npm run e2e` 130 통과·1 skip. `e2e/chat-room.spec.ts:865` 는 세션 자동 선택과 방 첫 페인트의 경합으로 간헐 실패하는 기존 플레이크다(단독 재실행 통과).
