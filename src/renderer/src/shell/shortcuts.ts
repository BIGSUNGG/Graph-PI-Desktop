/**
 * 창 단위 단축키 판정(순수 함수). DOM·React 를 만지지 않아 `shortcuts.test.ts` 가 `node --test` 로 직접 로드한다.
 */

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

/** 쓰는 중인 글이 있을 수 있는 요소인가. */
function isTypingTarget(target: ShortcutTarget): boolean {
  if (target.isContentEditable || target.tag === 'textarea') return true;
  return target.tag === 'input' && TEXT_INPUT_TYPES.has(target.inputType);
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
