/**
 * 방 참가자 이름 규칙. 표시·@ 입력·검증이 같은 함수를 쓴다(결정 3·15·18, 검토 M1·M3).
 * 규칙: `docs/30-specs/SPEC-bots.md` §이름과 @ · 상태·오류 처리. 설계: `docs/10-architecture/projects-and-bots.md`.
 */
import { slugify } from '../slug.ts';

export const ROOM_BOT = 'Bot';
export const ROOM_USER = '사용자';
export const ROOM_HUB_WORD = '허브';

export const NAME_FORBIDDEN_MESSAGE = '쓸 수 없는 이름입니다. Bot·사용자·허브와 / " 줄바꿈은 쓸 수 없습니다.';
export const GROUP_NAME_EMPTY_MESSAGE = '그룹 이름을 입력하세요.';
export const GROUP_NAME_DUPLICATE_MESSAGE = '이미 있는 그룹 이름입니다.';
export const NAME_SLUG_EMPTY_MESSAGE = '폴더로 쓸 수 있는 문자를 포함하세요.';

/** `"` 는 powershell.exe 5.1 이 인자에서 떨어뜨려 명령줄을 깨뜨린다(실측, 결정 20·검토 H5). 줄바꿈 등 제어 문자는 방 줄이 한 줄 형식이라 막는다. */
const FORBIDDEN_CHARS = /["/\u0000-\u001f\u007f]/;

/** 앞뒤 공백을 없애고 연속 공백(전각 포함)을 `-` 하나로 바꾼다. */
export function toNameForm(name: string): string {
  return name.trim().replace(/\s+/g, '-');
}

export function hubName(groupName: string): string {
  return `${toNameForm(groupName)}/${ROOM_HUB_WORD}`;
}

export function sessionName(groupName: string, display: string): string {
  return `${toNameForm(groupName)}/${toNameForm(display)}`;
}

/**
 * 같은 그룹에서 겹치지 않는 표시 이름. 겹치면 2부터 비어 있는 가장 작은 번호를 붙인다(`구현자` → `구현자2`).
 * `taken` 은 그 그룹에 저장된 모든 이름(지워진 세션 것 포함)이라 번호를 다시 쓰지 않는다(결정 18).
 */
export function nextDisplayName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map(toNameForm));
  const first = toNameForm(base);
  if (!used.has(first)) return first;
  for (let n = 2; ; n += 1) {
    const candidate = `${first}${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** 그룹 이름 검사. `others` 는 같은 프로젝트 안 다른 그룹의 이름이다. 통과하면 `null`, 아니면 사용자에게 보일 문구. */
export function validateGroupName(name: string, others: readonly string[]): string | null {
  if (name.trim() === '') return GROUP_NAME_EMPTY_MESSAGE;
  const form = toNameForm(name);
  if (FORBIDDEN_CHARS.test(name) || form === ROOM_BOT || form === ROOM_USER) return NAME_FORBIDDEN_MESSAGE;
  const slug = slugify(name);
  if (slug === '') return NAME_SLUG_EMPTY_MESSAGE;
  // Windows 폴더는 대소문자를 구분하지 않으므로 `-` 형식과 슬러그를 둘 다 대소문자 무시로 비교한다.
  const lower = form.toLowerCase();
  const clash = others.some((other) => toNameForm(other).toLowerCase() === lower || slugify(other) === slug);
  return clash ? GROUP_NAME_DUPLICATE_MESSAGE : null;
}

/** 세션 표시 이름 검사. `허브` 는 `<그룹>/허브` 와 겹쳐 쓸 수 없다. */
export function validateDisplayName(name: string): string | null {
  const form = toNameForm(name);
  if (form === '' || FORBIDDEN_CHARS.test(name)) return NAME_FORBIDDEN_MESSAGE;
  if (form === ROOM_BOT || form === ROOM_USER || form === ROOM_HUB_WORD) return NAME_FORBIDDEN_MESSAGE;
  return null;
}
