import assert from 'node:assert/strict';
import test from 'node:test';
import { createOrcaHealth } from './health.ts';

test('이번 실행에서 성공한 적이 없으면 첫 실패부터 끊긴 것이다(D2)', () => {
  const health = createOrcaHealth();
  assert.equal(health.observe(false), 'offline');
  assert.equal(health.current(), 'offline');
});

test('성공한 뒤의 첫 실패는 아직 연결됨이다 — 한 번 실패로 배너가 깜박이지 않는다(D1)', () => {
  const health = createOrcaHealth();
  assert.equal(health.observe(true), 'ok');
  assert.equal(health.observe(false), 'ok');
  assert.equal(health.current(), 'ok');
});

test('2회 연속 실패하면 끊긴 것으로 본다 — 배너·pill·실행 버튼이 함께 따른다(D1·D3·D4)', () => {
  const health = createOrcaHealth();
  health.observe(true);
  health.observe(false);
  assert.equal(health.observe(false), 'offline');
  assert.equal(health.current(), 'offline');
});

test('성공이 실패 횟수를 되돌린다: 실패·성공·실패는 아직 연결됨이다(D1)', () => {
  const health = createOrcaHealth();
  health.observe(true);
  assert.equal(health.observe(false), 'ok');
  assert.equal(health.observe(true), 'ok');
  assert.equal(health.observe(false), 'ok');
  assert.equal(health.observe(false), 'offline');
});

test('끊긴 뒤 성공하면 곧바로 연결됨으로 돌아온다', () => {
  const health = createOrcaHealth();
  health.observe(true);
  health.observe(false);
  health.observe(false);
  assert.equal(health.observe(true), 'ok');
});

test('첫 관찰 전 값은 빈 스냅샷 판정과 같은 offline 이다(D3)', () => {
  const health = createOrcaHealth();
  assert.equal(health.current(), 'offline');
});
