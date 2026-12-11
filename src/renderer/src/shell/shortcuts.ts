/**
 * 창 단위 단축키 판정(순수 함수). DOM·React 를 만지지 않아 `shortcuts.test.ts` 가 `node --test` 로 직접 로드한다.
 */

/** 히스토리 화면의 검색 입력 id. 글을 쓰는 요소 중 이 입력만 `Ctrl K` 를 받는다(내용 전체 선택). */
export const HISTORY_SEARCH_ID = 'history-search';

/**
 * 히스토리 검색을 여는 `Ctrl K` 또는 `⌘K` 인가. 모든 OS 에서 둘 다 받는다. `Shift`·`Alt` 가 같이 눌리면 다른 단축키라 아니다.
 * `key` 가 ASCII 영문자면 `key` 만 본다(Dvorak 에서 물리 K 자리는 `t` 라서 `code` 를 보면 Ctrl+T 가 열린다).
 * 영문자가 아니면(한글 입력 상태에서 `ㅏ`) 물리 키 `code` 로 판정한다.
 */
export function isSearchShortcut(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false;
  return /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() === 'k' : event.code === 'KeyK';
}

/** 키가 눌린 대상의 요약. DOM 요소를 직접 받지 않아 `node --test` 에서 바로 쓸 수 있다. */
export type ShortcutTarget = {
  /** 소문자 태그 이름. */
  tag: string;
  isContentEditable: boolean;
  id: string;
  /** `input` 일 때 `type`(소문자), 아니면 빈 문자열. */
  inputType: string;
};

type ShortcutEvent = Pick<
  KeyboardEvent,
  'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'defaultPrevented' | 'isComposing' | 'keyCode' | 'repeat'
>;

/** 글자를 입력하는 `input` 종류. 체크박스·버튼·범위 같은 것은 초안이 없다. */
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number']);

/** 쓰는 중인 글이 있을 수 있는 요소인가. 히스토리 검색 입력은 제외한다. */
function isTypingTarget(target: ShortcutTarget): boolean {
  if (target.id === HISTORY_SEARCH_ID) return false;
  if (target.isContentEditable || target.tag === 'textarea') return true;
  return target.tag === 'input' && TEXT_INPUT_TYPES.has(target.inputType);
}

/**
 * `Ctrl K` keydown 이 히스토리 검색을 열어야 하는가.
 * 글을 쓰는 요소(`textarea`·`contenteditable`·텍스트류 `input`)에 포커스가 있으면 그 키는 입력 중의 키로 보고 무시한다(화면을 바꾸면 그 입력의 초안이 사라진다).
 * 포커스가 입력 밖이면 내비 탭을 누른 것과 같은 화면 이동이라 연다.
 * 이미 처리된 키, 조합 중(`isComposing` 또는 `keyCode 229`, 채팅 입력창과 같은 규칙), 키 반복도 무시한다.
 * 모달 다이얼로그(`inert`)는 DOM 이 필요해 호출하는 쪽에서 거른다.
 */
export function shouldOpenHistorySearch(event: ShortcutEvent, target: ShortcutTarget): boolean {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) return false;
  if (!isSearchShortcut(event)) return false;
  return !isTypingTarget(target);
}

/** 키가 눌린 DOM 대상을 `ShortcutTarget` 으로 요약한다. DOM 이 필요해 판정 함수 밖에 둔다. */
export function summarizeTarget(target: EventTarget | null): ShortcutTarget {
  if (!(target instanceof HTMLElement)) return { tag: '', isContentEditable: false, id: '', inputType: '' };
  return {
    tag: target.tagName.toLowerCase(),
    isContentEditable: target.isContentEditable,
    id: target.id,
    inputType: target instanceof HTMLInputElement ? target.type.toLowerCase() : '',
  };
}

/**
 * 보드 배율 단축키(UX-04). `Ctrl`/`⌘` 와 함께 `+`·`-`·`0`(숫자 열과 넘패드)만 받는다.
 * 이미 처리된 키, 조합 중, 글을 쓰는 요소에서는 null 이다. 모달(`inert`)은 호출하는 쪽에서 거른다.
 * `Shift` 는 `+`·`_` 를 만들 때 필요하므로 허용하고, `Alt` 는 거부한다.
 */
export function boardZoomCommand(event: ShortcutEvent, target: ShortcutTarget): 'in' | 'out' | 'reset' | null {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return null;
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  if (isTypingTarget(target)) return null;
  if (event.code === 'NumpadAdd' || event.key === '+' || event.key === '=') return 'in';
  if (event.code === 'NumpadSubtract' || event.key === '-' || event.key === '_') return 'out';
  if (event.code === 'Numpad0' || event.key === '0') return 'reset';
  return null;
}
