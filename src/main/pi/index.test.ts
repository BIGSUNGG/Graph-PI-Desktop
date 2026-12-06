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
