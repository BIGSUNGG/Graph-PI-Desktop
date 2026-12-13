/**
 * 입력 초안 저장소(후속-입력초안). 화면·세션을 오갈 때 초안이 남는지는 e2e 가 보고,
 * 여기서는 저장소 규칙만 본다: 키별 보관, 빈 문자열이면 삭제, 보낸 원문과 같을 때만 지우기, 없는 키.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { chatDrafts, roomDrafts, useDraft } from './drafts.ts';

test('초안을 키별로 두고, 빈 문자열을 쓰면 그 키를 지운다', () => {
  assert.equal(chatDrafts.get('draft-a'), '');
  chatDrafts.set('draft-a', '초안 A');
  chatDrafts.set('draft-b', '초안 B');
  assert.equal(chatDrafts.get('draft-a'), '초안 A');
  assert.equal(chatDrafts.get('draft-b'), '초안 B');

  chatDrafts.set('draft-a', '');
  assert.equal(chatDrafts.get('draft-a'), '');
  assert.equal(chatDrafts.get('draft-b'), '초안 B');
});

test('clearIf 는 보낸 원문과 지금 초안이 같을 때만 지운다', () => {
  roomDrafts.set('clear-same', '보낸 그대로');
  roomDrafts.clearIf('clear-same', '보낸 그대로');
  assert.equal(roomDrafts.get('clear-same'), '');

  // 보내는 동안 더 쓴 글은 남긴다.
  roomDrafts.set('clear-diff', '보낸 뒤에 더 씀');
  roomDrafts.clearIf('clear-diff', '보낸 그대로');
  assert.equal(roomDrafts.get('clear-diff'), '보낸 뒤에 더 씀');

  // 없는 키를 지워도 아무 일도 없다.
  roomDrafts.clearIf('clear-none', '');
  assert.equal(roomDrafts.get('clear-none'), '');
});

test('구독자는 초안이 바뀔 때만 불린다', () => {
  let calls = 0;
  const off = chatDrafts.subscribe(() => {
    calls += 1;
  });
  chatDrafts.set('draft-sub', 'a');
  assert.equal(calls, 1);
  chatDrafts.set('draft-sub', 'b');
  assert.equal(calls, 2);
  // 지금 초안과 다른 원문이면 지우지도, 알리지도 않는다.
  chatDrafts.clearIf('draft-sub', 'a');
  assert.equal(calls, 2);
  chatDrafts.clearIf('draft-sub', 'b');
  assert.equal(calls, 3);
  off();
  chatDrafts.set('draft-sub', 'c');
  assert.equal(calls, 3);
});

test('키가 없으면 빈 문자열이고 쓰기는 아무것도 하지 않는다', () => {
  let rendered = '';
  let setNull: ((text: string) => void) | null = null;
  let notified = 0;
  function Probe(): null {
    const [text, setText] = useDraft(roomDrafts, null);
    rendered = text;
    setNull = setText;
    return null;
  }

  const off = roomDrafts.subscribe(() => {
    notified += 1;
  });
  renderToStaticMarkup(createElement(Probe));
  assert.equal(rendered, '');
  assert.equal(typeof setNull, 'function');
  (setNull as unknown as (text: string) => void)('버려지는 글');
  off();
  assert.equal(notified, 0);
});

test('키가 있으면 저장된 초안을 읽는다', () => {
  let rendered = '';
  function Probe(): null {
    const [text] = useDraft(chatDrafts, 'draft-read');
    rendered = text;
    return null;
  }

  chatDrafts.set('draft-read', '보이는 초안');
  renderToStaticMarkup(createElement(Probe));
  assert.equal(rendered, '보이는 초안');
});
