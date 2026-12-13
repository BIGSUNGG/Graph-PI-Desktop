import assert from 'node:assert/strict'
import test from 'node:test'
import { isNotWritableError, isStaleHandleError } from './terminals.ts'

test('isStaleHandleError: 사라진 핸들의 오류 코드를 알아본다', () => {
  // 봉투 오류는 `errorText` 가 `<code>: <message>` 로 접는다(cli.ts).
  assert.equal(isStaleHandleError('terminal_handle_stale: terminal_handle_stale'), true)
  // exec 실패는 `orca: … | <code>: <message>` 로 접힌다.
  assert.equal(isStaleHandleError('orca: Command failed | terminal_handle_stale: 핸들을 찾을 수 없습니다'), true)
})

test('isStaleHandleError: 다른 오류(타임아웃·쓰기 불가)는 아니다', () => {
  assert.equal(isStaleHandleError('orca: 20000ms 타임아웃 | 알 수 없는 오류'), false)
  assert.equal(isStaleHandleError('terminal_not_writable: terminal_not_writable'), false)
  // 코드의 일부만 같은 문자열은 받지 않는다.
  assert.equal(isStaleHandleError('not_terminal_handle_stale_but_close'), false)
})

test('isNotWritableError: 닫힌 터미널의 쓰기 오류 코드를 알아본다', () => {
  assert.equal(isNotWritableError('terminal_not_writable: terminal_not_writable'), true)
  assert.equal(isNotWritableError('orca: Command failed | terminal_not_writable: 닫힌 터미널'), true)
})

test('isNotWritableError: 다른 오류(타임아웃·사라진 핸들)는 아니다', () => {
  assert.equal(isNotWritableError('orca: 20000ms 타임아웃 | 알 수 없는 오류'), false)
  assert.equal(isNotWritableError('terminal_handle_stale: terminal_handle_stale'), false)
})
