import assert from 'node:assert/strict'
import test from 'node:test'
import { isPiScreen } from './screen.ts'

/** pi 가 살아 있을 때의 마지막 몇 줄(입력창 테두리 + 상태줄). */
const LIVE = [
  '',
  '  방금 고친 파일을 확인했습니다.',
  '',
  '╭' + '─'.repeat(60) + '╮',
  '│ > 입력…',
  '╰' + '─'.repeat(60) + '╯',
  '  ctrl+c 취소 · enter 전송',
]

/** pi 가 끝난 화면: 재개 안내가 마지막 테두리 아래에 온다. */
const ENDED = [
  '╭' + '─'.repeat(60) + '╮',
  '│ 세션 정리 중',
  '╰' + '─'.repeat(60) + '╯',
  'To resume this session: pi --session 4f1c',
  'PS C:\\Projects\\graph-pi>',
]

test('입력창 테두리가 있고 그 뒤에 종료 안내가 없으면 pi 화면이다', () => {
  assert.equal(isPiScreen(LIVE), true)
})

test('마지막 테두리 뒤에 재개 안내가 있으면 pi 화면이 아니다', () => {
  assert.equal(isPiScreen(ENDED), false)
})

test('테두리가 없는 셸 프롬프트는 pi 화면이 아니다', () => {
  assert.equal(isPiScreen(['PS C:\\Projects\\graph-pi>']), false)
  assert.equal(isPiScreen([]), false)
})

test('앞선 대화에 재개 안내가 있어도 마지막 테두리 뒤가 아니면 pi 화면이다', () => {
  assert.equal(isPiScreen(['To resume this session: pi --session 4f1c', '---', ...LIVE.slice(1)]), true)
})
