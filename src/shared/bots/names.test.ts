import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GROUP_NAME_DUPLICATE_MESSAGE,
  DISPLAY_NAME_EMPTY_MESSAGE,
  GROUP_NAME_EMPTY_MESSAGE,
  GROUP_NAME_FORBIDDEN_MESSAGE,
  NAME_FORBIDDEN_MESSAGE,
  NAME_SLUG_EMPTY_MESSAGE,
  WINDOWS_RESERVED_MESSAGE,
  hubName,
  isWindowsReservedName,
  nextDisplayName,
  sessionName,
  toNameForm,
  validateDisplayName,
  validateGroupName,
} from './names.ts';

test('공백은 -로 바꾼다(연속 공백 포함, 앞뒤 공백은 뺀다)', () => {
  assert.equal(toNameForm('고객 온보딩'), '고객-온보딩');
  assert.equal(toNameForm('  고객   온보딩  '), '고객-온보딩');
  assert.equal(toNameForm('고객\u3000온보딩'), '고객-온보딩');
});

test('허브·세션 이름은 <그룹>/<이름> 형식이다', () => {
  assert.equal(hubName('고객 온보딩'), '고객-온보딩/허브');
  assert.equal(sessionName('고객 온보딩', '로그인 구현자'), '고객-온보딩/로그인-구현자');
});

test('그룹 이름: 통과하면 null', () => {
  assert.equal(validateGroupName('고객 온보딩', ['구독 결제']), null);
});

test('그룹 이름: 빈 값·공백만', () => {
  assert.equal(validateGroupName('', []), GROUP_NAME_EMPTY_MESSAGE);
  assert.equal(validateGroupName('   ', []), GROUP_NAME_EMPTY_MESSAGE);
});

test('그룹 이름: /, ", 제어 문자는 거부한다', () => {
  for (const bad of ['a/b', 'a"b', 'a\nb', 'a\tb', 'a\u0000b', 'a\u007fb']) {
    assert.equal(validateGroupName(bad, []), GROUP_NAME_FORBIDDEN_MESSAGE, JSON.stringify(bad));
  }
});

test('그룹 이름: 예약어 Bot·사용자는 대소문자와 관계없이 거부한다(결정 27)', () => {
  for (const bad of ['Bot', 'bot', 'BOT', 'bOt', ' 사용자 ']) {
    assert.equal(validateGroupName(bad, []), GROUP_NAME_FORBIDDEN_MESSAGE, JSON.stringify(bad));
  }
});

test('그룹 이름: 허브는 허용하고(허브/허브로 구분된다) 그룹 금지 문구에는 허브가 없다(결정 28)', () => {
  assert.equal(validateGroupName('허브', []), null);
  assert.equal(validateGroupName('허브', ['고객 온보딩']), null);
  assert.equal(GROUP_NAME_FORBIDDEN_MESSAGE.includes('허브'), false);
  // 세션 표시 이름의 문구는 허브를 말한다.
  assert.equal(NAME_FORBIDDEN_MESSAGE.includes('허브'), true);
});

test('그룹 이름: Windows 예약 장치 이름은 슬러그 기준으로 거부한다(결정 29)', () => {
  for (const bad of ['con', 'CON', 'Prn', 'aux', 'NUL', 'com1', 'COM9', 'lpt1', 'LPT9', 'con.txt', 'NUL.md', ' aux ']) {
    assert.equal(validateGroupName(bad, []), WINDOWS_RESERVED_MESSAGE, JSON.stringify(bad));
  }
  assert.equal(WINDOWS_RESERVED_MESSAGE, 'Windows에서 쓸 수 없는 이름입니다.');
  // 예약 이름이 아닌 비슷한 이름은 통과한다.
  for (const ok of ['console', 'com0', 'com10', 'lpt', 'conx', 'nullable', 'auxiliary', 'my con']) {
    assert.equal(validateGroupName(ok, []), null, JSON.stringify(ok));
  }
});

test('isWindowsReservedName: 이름 자체와 확장자가 붙은 형태를 본다', () => {
  assert.equal(isWindowsReservedName('Com3'), true);
  assert.equal(isWindowsReservedName('lpt1.log'), true);
  assert.equal(isWindowsReservedName('고객'), false);
  assert.equal(isWindowsReservedName(''), false);
});

test('그룹 이름: 슬러그가 비는 이름은 거부한다', () => {
  assert.equal(validateGroupName('!!!', []), NAME_SLUG_EMPTY_MESSAGE);
});

test('그룹 이름: -형식이 같거나 슬러그가 같으면 대소문자와 관계없이 겹친다', () => {
  assert.equal(validateGroupName('Login', ['login']), GROUP_NAME_DUPLICATE_MESSAGE);
  assert.equal(validateGroupName('고객 온보딩', ['고객-온보딩']), GROUP_NAME_DUPLICATE_MESSAGE);
  // 한글 철자가 달라도 슬러그(폴더 이름)가 같으면 같은 폴더다.
  assert.equal(validateGroupName('Gogaek Onboding', ['고객 온보딩']), GROUP_NAME_DUPLICATE_MESSAGE);
});

test('세션 표시 이름: 통과하면 null', () => {
  assert.equal(validateDisplayName('로그인 구현자'), null);
});

test('세션 표시 이름: Bot·사용자(대소문자 무시)·허브, /, ", 제어 문자는 거부한다', () => {
  for (const bad of ['Bot', 'bot', 'BOT', '사용자', '허브', ' 허브 ', 'a/b', 'a"b', 'a\nb']) {
    assert.equal(validateDisplayName(bad), NAME_FORBIDDEN_MESSAGE, JSON.stringify(bad));
  }
});

test('세션 표시 이름: 빈 값·공백만은 "이름을 입력하세요."다(결정 28)', () => {
  assert.equal(DISPLAY_NAME_EMPTY_MESSAGE, '이름을 입력하세요.');
  for (const empty of ['', '   ', '\u3000']) {
    assert.equal(validateDisplayName(empty), DISPLAY_NAME_EMPTY_MESSAGE, JSON.stringify(empty));
  }
});

test('겹치는 표시 이름은 2부터 비어 있는 가장 작은 번호를 붙인다', () => {
  assert.equal(nextDisplayName('구현자', []), '구현자');
  assert.equal(nextDisplayName('구현자', ['구현자']), '구현자2');
  assert.equal(nextDisplayName('구현자', ['구현자', '구현자2']), '구현자3');
  assert.equal(nextDisplayName('구현자', ['구현자', '구현자3']), '구현자2');
});

test('지워진 세션의 저장된 이름도 겹침으로 세어 번호를 다시 쓰지 않는다', () => {
  // taken 에는 지워진 세션의 이름도 남아 있다: 구현자2 가 지워져도 다음은 구현자3 이다.
  assert.equal(nextDisplayName('구현자', ['구현자', '구현자2']), '구현자3');
  // 앞의 구현자가 지워져도 이름은 남으므로 새 세션은 구현자2 다.
  assert.equal(nextDisplayName('구현자', ['구현자']), '구현자2');
});

test('번호는 그룹마다 따로 센다', () => {
  assert.equal(nextDisplayName('구현자', ['구현자']), '구현자2');
  assert.equal(nextDisplayName('구현자', []), '구현자');
});

test('이름의 공백은 -형식으로 맞춘 뒤 겹침을 센다', () => {
  assert.equal(nextDisplayName('로그인 구현자', ['로그인-구현자']), '로그인-구현자2');
});
