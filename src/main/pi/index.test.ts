import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPiService } from './index.ts';

function writeSession(root: string, id: string, cwd: string): void {
  const header = { type: 'session', version: 3, id, timestamp: '2026-12-06T00:00:00.000Z', cwd };
  writeFileSync(join(root, `2026-12-06T00-00-00-000Z_${id}.jsonl`), `${JSON.stringify(header)}\n`, 'utf8');
}

test('sessions: reuseScan 이면 직전 스캔을 다시 쓰고, 아니면 새로 스캔한다(검토 04b M1)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gpd-pi-index-'));
  try {
    const service = createPiService({ root });
    const roots = ['C:/work/p/g1'];
    writeSession(root, 'aaaa', 'C:/work/p/g1');
    const first = await service.sessions('g1', roots, null, [], { reuseScan: true });
    // 스캔한 적이 없으면 reuseScan 이어도 스캔한다.
    assert.deepEqual(first.sessions.map((s) => s.id), ['aaaa']);

    writeSession(root, 'bbbb', 'C:/work/p/g1');
    const reused = await service.sessions('g1', roots, null, [], { reuseScan: true });
    assert.deepEqual(reused.sessions.map((s) => s.id), ['aaaa'], '직전 스캔을 다시 쓴다');
    const fresh = await service.sessions('g1', roots, null, []);
    assert.deepEqual(fresh.sessions.map((s) => s.id).sort(), ['aaaa', 'bbbb'], '옵션이 없으면 새로 스캔한다');
    const afterFresh = await service.sessions('g1', roots, null, [], { reuseScan: true });
    assert.deepEqual(afterFresh.sessions.map((s) => s.id).sort(), ['aaaa', 'bbbb'], '새 스캔 결과가 이어서 재사용된다');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('실패한 실행 기록은 오류 터미널 탭용 failed 세션으로 남는다', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gpd-pi-index-'));
  try {
    const service = createPiService({ root });
    const oldAt = new Date(Date.now() - 11 * 60_000).toISOString();
    service.noteLaunch({
      cwd: 'C:/work/p/g1',
      at: oldAt,
      terminalId: 'term-failed',
      title: '실패 세션',
      groupId: 'g1',
      model: 'openai/model',
      state: 'failed',
    });
    const result = await service.sessions('g1', ['C:/work/p/g1'], null, []);
    const failed = result.sessions.find((session) => session.id === 'pending:term-failed');
    assert.ok(failed);
    assert.equal(failed.state, 'failed');
    assert.equal(failed.pendingLaunch, false);
    assert.equal(failed.filePath, null);
    assert.equal(failed.title, '실패 세션');
    assert.deepEqual(await service.messages('pending:term-failed'), { messages: [], warnings: [] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
