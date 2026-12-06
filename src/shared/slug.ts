/**
 * 이름 → 폴더 슬러그. 프로젝트 폴더·그룹 폴더·이름 중복 검사가 모두 이 함수를 쓴다.
 * 규칙: `docs/30-specs/SPEC-graph-pi-ade.md` §6 (한글 음절은 로마자로, 받침 ㄹ 뒤의 ㄹ은 `l`, 받침 ㅇ은 항상 `ng`,
 * 영문·숫자는 소문자, 그 밖은 `-`, 연속 `-` 축소, 앞뒤 `-` 제거). 기준 구현은 `mock/mock-data.js` 의 `M.slug`.
 * 결과가 빈 문자열이면 폴더로 쓸 수 없는 이름이다(호출한 쪽이 거부한다).
 */

// 초성 19 · 중성 21 · 종성 28 (받침 뒤에 모음이 이어지지 않을 때) · 종성 28 (다음 음절이 초성 ㅇ이라 이어 읽을 때)
const INITIALS = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
const MEDIALS = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
const FINALS = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'p', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];
const LINKED_FINALS = ['', 'g', 'kk', 'ks', 'n', 'nj', 'nh', 'd', 'r', 'lg', 'lm', 'lb', 'ls', 'lt', 'lp', 'lh', 'm', 'b', 'bs', 's', 'ss', 'ng', 'j', 'ch', 'k', 't', 'p', 'h'];

const HANGUL_FIRST = 0xac00;
const HANGUL_LAST = 0xd7a3;
const FINAL_COUNT = 28;
const MEDIAL_COUNT = 21;
const IEUNG = 11; // 초성 ㅇ
const RIEUL = 5; // 초성 ㄹ
const RIEUL_FINAL = 8; // 종성 ㄹ

export function slugify(name: string): string {
  const chars = [...name];
  let out = '';
  let previousFinal = 0;
  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i] ?? '';
    const code = char.codePointAt(0) ?? 0;
    if (code >= HANGUL_FIRST && code <= HANGUL_LAST) {
      const offset = code - HANGUL_FIRST;
      const initial = Math.floor(offset / (MEDIAL_COUNT * FINAL_COUNT));
      const medial = Math.floor((offset % (MEDIAL_COUNT * FINAL_COUNT)) / FINAL_COUNT);
      const final = offset % FINAL_COUNT;
      const nextCode = chars[i + 1]?.codePointAt(0) ?? 0;
      const nextInitial =
        nextCode >= HANGUL_FIRST && nextCode <= HANGUL_LAST
          ? Math.floor((nextCode - HANGUL_FIRST) / (MEDIAL_COUNT * FINAL_COUNT))
          : -1;
      // 표준 로마자: 받침 ㄹ 뒤의 ㄹ은 l.
      out += (initial === RIEUL && previousFinal === RIEUL_FINAL ? 'l' : INITIALS[initial] ?? '') + (MEDIALS[medial] ?? '');
      if (final !== 0) out += (nextInitial === IEUNG ? LINKED_FINALS[final] : FINALS[final]) ?? '';
      previousFinal = final;
    } else if (/^[a-z0-9]$/i.test(char)) {
      out += char.toLowerCase();
      previousFinal = 0;
    } else {
      out += '-';
      previousFinal = 0;
    }
  }
  return out.replace(/-+/g, '-').replace(/^-|-$/g, '');
}
