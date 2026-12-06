import assert from 'node:assert/strict';
import test from 'node:test';
import { DELIVERY_FAILED_PREFIX, deliveryFailedMessage } from '../../shared/bots/delivery.ts';
import { answerResumeFailedMessage, NO_CWD_MESSAGE, NO_SESSION_MESSAGE, NO_TERMINAL_MESSAGE } from './messages.ts';
import { NO_CWD_MESSAGE as REEXPORT_CWD, NO_SESSION_MESSAGE as REEXPORT_SESSION, NO_TERMINAL_MESSAGE as REEXPORT_TERMINAL } from './service.ts';

test('답은 기록했지만 이어 가지 못한 사유를 그대로 붙인다(검토 M-2)', () => {
  assert.equal(answerResumeFailedMessage('받는 세션이 없습니다'), '답은 기록했지만 세션을 이어 가지 못했습니다: 받는 세션이 없습니다');
});

test('전달 실패 문구는 접두어와 사유를 `: ` 로 잇는다', () => {
  assert.equal(deliveryFailedMessage('터미널이 닫혔습니다'), `${DELIVERY_FAILED_PREFIX}: 터미널이 닫혔습니다`);
});

test('service.ts 가 옛 이름으로 다시 내보내는 문구는 messages.ts 와 같다', () => {
  assert.equal(REEXPORT_CWD, NO_CWD_MESSAGE);
  assert.equal(REEXPORT_SESSION, NO_SESSION_MESSAGE);
  assert.equal(REEXPORT_TERMINAL, NO_TERMINAL_MESSAGE);
});
