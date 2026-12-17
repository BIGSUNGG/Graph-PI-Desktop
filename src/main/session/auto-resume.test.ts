import assert from 'node:assert/strict';
import test from 'node:test';
import { createAutoResumer, type ResumeOutcome } from './auto-resume.ts';
import type { RunningSessionRecord } from './running-store.ts';

function record(sessionId: string, role: RunningSessionRecord['role'] = 'implementer'): RunningSessionRecord {
  return {
    sessionId,
    role,
    modelSlot: role === 'user-direct' ? null : 'implementer',
    title: sessionId,
    cwd: '/project',
    scope: { projectDir: '/project', groupDir: null, stateDir: '/project/root/.graph-pi' },
    startedAt: '',
  };
}

test('시작 직후 기록을 순서대로 이어하고 진행 보고를 보낸다', async () => {
  const order: string[] = [];
  const reports: string[][] = [];
  const resumer = createAutoResumer({
    records: [record('a'), record('b')],
    projectIdOf: () => 'p1',
    resumeRole: async (input) => {
      order.push(input.sessionId);
      return { ok: true, error: null };
    },
    resumeDirect: async () => ({ ok: true, error: null }),
    onReport: (report) => reports.push(report.items.map((item) => `${item.sessionId}:${item.state}`)),
  });
  await resumer.start();
  assert.deepEqual(order, ['a', 'b']);
  assert.deepEqual(reports.at(-1), ['a:done', 'b:done']);
  assert.deepEqual(
    resumer.report().items.map((item) => item.state),
    ['done', 'done'],
  );
});

test('실패한 항목은 원인을 남기고 재시도로 다시 이어한다', async () => {
  let failFirst = true;
  const reports: string[][] = [];
  const resumer = createAutoResumer({
    records: [record('a')],
    projectIdOf: () => 'p1',
    resumeRole: async (): Promise<ResumeOutcome> => {
      if (failFirst) {
        failFirst = false;
        return { ok: false, error: '세션을 찾을 수 없습니다' };
      }
      return { ok: true, error: null };
    },
    resumeDirect: async () => ({ ok: true, error: null }),
    onReport: (report) => reports.push(report.items.map((item) => `${item.sessionId}:${item.state}`)),
  });
  await resumer.start();
  assert.equal(resumer.report().items[0]?.state, 'failed');
  assert.equal(resumer.report().items[0]?.reason, '세션을 찾을 수 없습니다');
  assert.equal((await resumer.retry('missing')).ok, false);
  assert.equal((await resumer.retry('a')).ok, true);
  assert.equal(resumer.report().items[0]?.state, 'done');
  assert.deepEqual(reports.at(-1), ['a:done']);
});

test('프로젝트를 찾지 못하면 실패로 남긴다', async () => {
  const resumer = createAutoResumer({
    records: [record('a')],
    projectIdOf: () => null,
    resumeRole: async () => ({ ok: true, error: null }),
    resumeDirect: async () => ({ ok: true, error: null }),
  });
  await resumer.start();
  assert.equal(resumer.report().items[0]?.state, 'failed');
  assert.equal(resumer.report().items[0]?.reason, '프로젝트를 찾을 수 없습니다');
});
