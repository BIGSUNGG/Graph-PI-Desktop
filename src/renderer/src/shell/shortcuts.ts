/**
 * 창 단위 단축키 판정(순수 함수). DOM·React 를 만지지 않아 `shortcuts.test.ts` 가 `node --test` 로 직접 로드한다.
 */

/**
 * 히스토리 검색을 여는 `Ctrl K`(macOS `⌘K`)인가. `Shift`·`Alt` 가 같이 눌리면 다른 단축키라 아니다.
 * `key` 만 보면 한글 입력 상태에서 `ㅏ` 가 오므로 물리 키 `code` 도 본다.
 */
export function isSearchShortcut(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false;
  return event.code === 'KeyK' || event.key.toLowerCase() === 'k';
}
