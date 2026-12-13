import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orcaConnected } from './orca-connected.ts';

test('상태가 오면 스냅샷이 한 번 실패해도 main 판정(ok)을 따른다', () => {
  assert.equal(orcaConnected({ orca: 'ok' }, { reachable: false }), true);
});

test('main 판정이 끊김이면 스냅샷과 무관하게 연결 없음이다', () => {
  assert.equal(orcaConnected({ orca: 'offline' }, { reachable: true }), false);
  assert.equal(orcaConnected({ orca: 'unknown' }, { reachable: true }), false);
});

test('상태가 오기 전에는 스냅샷 값을 쓴다', () => {
  assert.equal(orcaConnected(null, { reachable: true }), true);
  assert.equal(orcaConnected(null, { reachable: false }), false);
});
