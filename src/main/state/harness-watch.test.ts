import assert from 'node:assert/strict';
import test from 'node:test';
import { createHarnessWatch } from './harness-watch.ts';

test('아직 상태를 만든 적이 없으면 고른 그룹의 판정은 바뀐 것으로 본다', () => {
  const watch = createHarnessWatch();
  assert.equal(watch.changed('g1', 'g1', 'ok'), true);
});

test('상태에 실린 판정과 같으면 바뀌지 않았다', () => {
  const watch = createHarnessWatch();
  watch.record('g1', 'missing');
  assert.equal(watch.changed('g1', 'g1', 'missing'), false);
});

test('파일이 생기고 사라지는 판정 변화를 모두 잡는다: missing → ok → missing, ok → version-mismatch', () => {
  const watch = createHarnessWatch();
  watch.record('g1', 'missing');
  assert.equal(watch.changed('g1', 'g1', 'ok'), true);
  watch.record('g1', 'ok');
  assert.equal(watch.changed('g1', 'g1', 'ok'), false);
  assert.equal(watch.changed('g1', 'g1', 'version-mismatch'), true);
  assert.equal(watch.changed('g1', 'g1', 'missing'), true);
  watch.record('g1', 'missing');
  assert.equal(watch.changed('g1', 'g1', 'missing'), false);
});

test('고르지 않은 그룹의 판정은 상태에 실리지 않으므로 바뀌어도 밀지 않는다', () => {
  const watch = createHarnessWatch();
  watch.record('g1', 'missing');
  assert.equal(watch.changed('g1', 'g2', 'ok'), false);
  assert.equal(watch.changed(null, 'g2', 'ok'), false);
});

test('고른 그룹이 바뀌면 기준도 새 그룹의 판정으로 옮겨 간다', () => {
  const watch = createHarnessWatch();
  watch.record('g1', 'ok');
  // g2 로 옮긴 직후 상태(`app:settings:set`)가 g2 의 판정을 기록한다.
  watch.record('g2', 'ok');
  assert.equal(watch.changed('g2', 'g2', 'ok'), false);
  assert.equal(watch.changed('g2', 'g2', 'missing'), true);
  // 옮기기 전 그룹의 판정은 이제 고른 그룹이 아니므로 무시한다.
  assert.equal(watch.changed('g2', 'g1', 'missing'), false);
});

test('같은 판정이라도 기억한 그룹과 다른 그룹이면 바뀐 것으로 본다', () => {
  const watch = createHarnessWatch();
  watch.record('g1', 'ok');
  assert.equal(watch.changed('g2', 'g2', 'ok'), true);
});
