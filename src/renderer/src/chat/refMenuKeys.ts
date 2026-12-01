/**
 * `@` 참조 메뉴 키보드 판정(AI-05, WAI-ARIA APG Combobox 목록 자동완성).
 *
 * 포커스는 입력창(textarea)에 그대로 두고 `aria-activedescendant` 로 활성 후보만 옮긴다.
 * 컴포넌트(`Composer`)는 여기서 나온 결과만 적용한다 — 어떤 키를 가로채고 무엇을 할지는
 * 이 파일이 정한다. 그래서 `src/renderer/src/chat/refMenuKeys.test.ts` 가 `node --test`
 * (타입 스트리핑)로 직접 로드한다. React·DOM 타입을 쓰지 않는다(import 없음).
 */

/** 키 하나가 메뉴에서 할 일. */
export type RefMenuAction =
  /** 가로채지 않는다 — 입력·전송·Tab 이동 등 기본 동작에 맡긴다. */
  | { type: 'none' }
  /** 활성 후보만 옮긴다(포커스는 입력창에 그대로). */
  | { type: 'move'; index: number }
  /** 활성 후보를 고른다(클릭과 같은 동작). 메시지를 보내지 않는다. */
  | { type: 'select'; index: number }
  /** 메뉴만 닫는다(입력 내용 유지). */
  | { type: 'close' };

export type RefMenuKeyInput = {
  key: string;
  /** Shift+Enter 는 기존대로 줄바꿈이라 선택하지 않는다. */
  shiftKey?: boolean;
  /**
   * 한글 조합 중(`isComposing`/keyCode 229)이면 아무 키도 가로채지 않는다.
   * `Composer` 는 `event.nativeEvent.isComposing || event.keyCode === 229` 를 그대로 넘긴다 —
   * 이 분기가 생산 경로이므로 아래 단위 테스트가 실제 IME 가드를 덮는다(Escape·Enter 포함).
   */
  composing?: boolean;
  /** 메뉴가 열려 있는가(`#ref-menu` 가 보이는가). */
  open: boolean;
  /** 지금 활성 항목 인덱스. 활성 항목이 없으면 -1(만들기 행만 있는 목록). */
  activeIndex: number;
  /** 활성 항목이 '만들기' 행인가 — Enter 만 실행하고 Tab 은 실행하지 않는다. */
  activeIsCreate?: boolean;
  /** 키보드로 옮길 수 있는 항목 수(후보 + 만들기 행, 안내 행은 세지 않는다). */
  count: number;
};

/**
 * 화살표 하나가 옮길 활성 인덱스. 이동이 없으면 `null`.
 *
 * - ArrowDown 다음 · ArrowUp 이전, 끝에서 반대쪽으로 순환한다.
 * - 후보가 0개면 이동이 없다.
 * - 활성 항목이 없거나(-1) 범위 밖이면 ArrowDown 은 첫 항목, ArrowUp 은 끝 항목으로 간다.
 */
export function nextRefIndex(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  const inside = index >= 0 && index < count;
  switch (key) {
    case 'ArrowDown':
      return inside ? (index + 1) % count : 0;
    case 'ArrowUp':
      return inside ? (index - 1 + count) % count : count - 1;
    default:
      return null;
  }
}

/**
 * 키 하나의 판정. 우선순위대로:
 * 1. 한글 조합 중 → 아무것도 가로채지 않는다(기존 Enter 규칙과 같다).
 * 2. Escape → 메뉴가 열려 있으면 닫는다. 후보가 없어도(안내 행만) 메뉴는 닫는다.
 * 3. 메뉴가 닫혀 있거나 옮길 항목이 0개 → `none`(Enter 는 기존 전송 경로, Tab 은 기본 동작).
 * 4. ↓/↑ → 이동.
 * 5. 활성 항목이 없으면(만들기 행만 있는 목록) Enter·Tab 을 가로채지 않는다 — Enter 는 전송 경로.
 * 6. Enter → 활성 항목 선택(만들기 행이면 만들기). Tab → 활성 항목 선택하되 만들기 행은 실행하지 않는다.
 */
export function refMenuKeyAction(input: RefMenuKeyInput): RefMenuAction {
  const { key, open, activeIndex, count } = input;
  if (input.composing === true) return { type: 'none' };

  if (key === 'Escape') return open ? { type: 'close' } : { type: 'none' };

  if (!open || count <= 0) return { type: 'none' };

  const moved = nextRefIndex(key, activeIndex, count);
  if (moved !== null) return { type: 'move', index: moved };

  if (input.shiftKey === true) return { type: 'none' };

  // 활성 항목이 없으면 Enter·Tab 을 가로채지 않는다(Enter 는 기존 전송 경로 → 해석 못 한 참조 안내).
  const active = activeIndex >= 0 && activeIndex < count ? activeIndex : -1;
  if (active === -1) return { type: 'none' };
  if (key === 'Enter') return { type: 'select', index: active };
  if (key === 'Tab') {
    // Tab 은 포커스 이동 키다 — 만들기(브랜치·워크트리 생성)를 실행하지 않는다.
    return input.activeIsCreate === true ? { type: 'none' } : { type: 'select', index: active };
  }

  return { type: 'none' };
}
