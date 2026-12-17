import assert from 'node:assert/strict';
import test from 'node:test';
import { decideClose, rememberedCloseAction, trayQuitWarning } from './close-policy.ts';

test('창 닫기 설정은 대화상자·숨기기·종료로 흐른다', () => {
  assert.equal(decideClose('ask'), 'ask');
  assert.equal(decideClose('tray'), 'hide');
  assert.equal(decideClose('quit'), 'quit');
});

test('다시 묻지 않기는 tray·quit 만 저장하고 ask 는 저장하지 않는다', () => {
  assert.equal(rememberedCloseAction({ action: 'tray', remember: true }), 'tray');
  assert.equal(rememberedCloseAction({ action: 'quit', remember: true }), 'quit');
  assert.equal(rememberedCloseAction({ action: 'tray', remember: false }), null);
  assert.equal(rememberedCloseAction({ action: 'ask', remember: true }), null);
});

test('트레이 종료 확인은 실행 중 세션이 있을 때만 뜬다', () => {
  assert.equal(trayQuitWarning(0), null);
  const warning = trayQuitWarning(3);
  assert.equal(warning?.title, '앱을 종료할까요?');
  assert.ok(warning?.detail.includes('3개'));
});
