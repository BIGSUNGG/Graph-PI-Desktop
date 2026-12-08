import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROOM_USER } from '../../shared/bots/names.ts';
import { EMPTY_HARNESS_SNAPSHOT, type AgentMessageRecord } from '../../shared/contract/harness.ts';
import type { PiSession } from '../../shared/contract/pi.ts';
import { deliverBatch, type DeliverBatchInput } from './deliver.ts';

function session(id: string, state: PiSession['state'] = 'running', cwd: string | null = `C:/wt/${id}`): PiSession {
  return {
    id,
    groupId: 'g',
    title: id,
    worktreeId: cwd,
    model: null,
    state,
    startedAt: '2026-12-08T00:00:00.000Z',
    lastActivityAt: '2026-12-08T00:00:00.000Z',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    parentSessionId: null,
    isAudit: false,
    isHub: false,
    filePath: null,
    pendingLaunch: false,
  };
}

function message(id: string, to: string, body: unknown = '본문'): AgentMessageRecord {
  return {
    type: 'message',
    id,
    groupId: 'g',
    seq: 5,
    at: '2026-12-08T00:00:00.000Z',
    schemaVersion: 1,
    writer: 'fe',
    fromSessionId: 'fe',
    toSessionId: to,
    body: body as string,
    status: 'pending',
    createdAt: '2026-12-08T00:00:00.000Z',
    deliveredAt: null,
    failureReason: null,
    resumeAttempted: false,
  };
}

/** 가짜 터미널·재개·기록. 기록은 호출 순서대로 모인다. */
function setup(pending: AgentMessageRecord[], sessions: PiSession[], options: { sendFails?: boolean; resumeFails?: boolean } = {}) {
  const records: AgentMessageRecord[] = [];
  const sent: Array<{ terminalId: string; text: string }> = [];
  const resumed: Array<{ sessionId: string; cwd: string | null; prompt: string }> = [];
  const input: DeliverBatchInput = {
    groupId: 'g',
    hubSessionId: 'hub',
    cliPath: 'C:/cli.mjs',
    snapshot: { ...EMPTY_HARNESS_SNAPSHOT, messages: pending },
    pending,
    sessions,
    terminalIdFor: (found) => `t-${found.id}`,
    sendPrompt: async (terminalId, text) => {
      sent.push({ terminalId, text });
      return options.sendFails === true ? { ok: false, error: '전송 실패' } : { ok: true, result: undefined };
    },
    resume: async (request) => {
      resumed.push(request);
      return options.resumeFails === true ? { ok: false, error: '재개 실패' } : { ok: true, result: { terminalId: 't-new' } };
    },
    append: async (record) => {
      records.push(record);
    },
  };
  return { input, records, sent, resumed };
}

test('실행 중인 세션에는 터미널로 보내고 delivered 로 적는다. seq 는 스냅샷 최대값 다음부터 이어진다', async () => {
  const { input, records, sent } = setup([message('m1', 'be'), message('m2', 'be')], [session('be')]);
  await deliverBatch(input);
  assert.deepEqual(sent.map((item) => item.terminalId), ['t-be', 't-be']);
  assert.match(sent[0]?.text ?? '', /^\[에이전트 메시지\]/u);
  assert.deepEqual(records.map((record) => [record.id, record.status, record.seq, record.resumeAttempted]), [['m1', 'delivered', 6, false], ['m2', 'delivered', 7, false]]);
});

test('전송이 실패하면 그 메시지만 failed 로 적고 다음 메시지를 계속 처리한다', async () => {
  const { input, records } = setup([message('m1', 'be'), message('m2', 'user')], [session('be')], { sendFails: true });
  await deliverBatch(input);
  assert.deepEqual(records.map((record) => [record.id, record.status, record.failureReason]), [['m1', 'failed', '전송 실패'], ['m2', 'failed', '수신 세션을 찾을 수 없습니다']]);
});

test('사용자에게 가는 메시지는 보낼 곳 없이 delivered 가 되고, 본문이 문자열이 아닌 메시지는 failed 가 된다', async () => {
  const { input, records, sent } = setup([message('m1', ROOM_USER), message('m2', 'be', 42)], [session('be')]);
  await deliverBatch(input);
  assert.deepEqual(sent, []);
  assert.deepEqual(records.map((record) => [record.id, record.status]), [['m1', 'delivered'], ['m2', 'failed']]);
  assert.match(records[1]?.failureReason ?? '', /문자열이 아닙니다/u);
});

test('비활성 세션은 같은 cwd 로 재개하고 resumeAttempted 를 켠다. 같은 배치의 다음 메시지는 재개 없이 터미널로 간다', async () => {
  const { input, records, sent, resumed } = setup([message('m1', 'be'), message('m2', 'be')], [session('be', 'idle')]);
  await deliverBatch(input);
  assert.equal(resumed.length, 1);
  assert.equal(resumed[0]?.cwd, 'C:/wt/be');
  assert.equal(sent.length, 1, '두 번째 메시지는 재개한 세션을 실행 중으로 보고 터미널로 보낸다');
  assert.deepEqual(records.map((record) => [record.id, record.status, record.resumeAttempted]), [['m1', 'delivered', true], ['m2', 'delivered', false]]);
});

test('재개가 실패하면 failed 와 사유를 적고 세션은 실행 중으로 바꾸지 않는다', async () => {
  const { input, records, sent } = setup([message('m1', 'be'), message('m2', 'be')], [session('be', 'done')], { resumeFails: true });
  await deliverBatch(input);
  assert.equal(sent.length, 0);
  assert.deepEqual(records.map((record) => [record.status, record.failureReason, record.resumeAttempted]), [['failed', '재개 실패', true], ['failed', '재개 실패', true]]);
});
