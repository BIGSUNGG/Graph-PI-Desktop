/**
 * 터미널 화면이 지금 pi 입력창인지 판정한다(SPEC-graph-pi-ade §3 채팅 5항).
 *
 * 근거: `docs/30-specs/SPEC-graph-pi-ade.md` §3 채팅 5항, `docs/10-architecture/projects-and-bots.md` §대화 화면 전송(`pi:send`)
 * — 되살아난 셸에 글을 보내면 명령으로 실행된다.
 * 규칙은 둘뿐이다: `─` 20개 이상 줄이 있고, 그 **마지막** 줄 뒤에 pi 종료 안내(`To resume this session`)가 없을 때만 pi 화면이다.
 * 제목줄을 더 보지 않는다 — 오탐이 침묵 실행보다 낫다.
 */

const BORDER = /─{20,}/
const RESUME_MARK = /To resume this session/i

export function isPiScreen(lines: readonly string[]): boolean {
  let lastBorder = -1
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (BORDER.test(lines[i] ?? '')) {
      lastBorder = i
      break
    }
  }
  if (lastBorder < 0) return false
  return !lines.slice(lastBorder + 1).some((line) => RESUME_MARK.test(line))
}
