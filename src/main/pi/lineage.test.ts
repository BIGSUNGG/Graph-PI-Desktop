/**
 * 계보 규칙 중 프로젝트 봇 세션 제외(검토 B2)를 지킨다. 실행: `node --test src/main/pi/lineage.test.ts`
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionFileInfo } from '../../shared/contract/pi.ts';
import { groupSessions } from './lineage.ts';

function file(sessionId: string, cwd: string | null, parentSessionId: string | null = null): SessionFileInfo {
  return {
    sessionId,
    filePath: `/sessions/${sessionId}.jsonl`,
    cwd,
    parentSessionId,
    createdAt: '2026-12-06T00:00:00.000Z',
    mtimeMs: Date.parse('2026-12-06T00:00:00.000Z'),
    sizeBytes: 1,
  };
}

const PROJECT = 'C:/ws/nimbus';
const HUB_A = `${PROJECT}/login`;
const HUB_B = `${PROJECT}/billing`;

const FILES = [
  file('bot', PROJECT),
  file('hub-a', HUB_A),
  file('hub-b', HUB_B),
  file('impl-a', 'C:/repos/web-wt-a'),
];

test('제외하지 않으면 프로젝트 폴더의 봇 세션이 허브 폴더의 상위라서 모든 그룹의 허브로 잡힌다(B2 재현)', () => {
  for (const hub of [HUB_A, HUB_B]) {
    const bot = groupSessions(FILES, { groupId: 'g', groupRoots: [hub], primarySessionId: null }).find((s) => s.id === 'bot');
    assert.equal(bot?.isHub, true, `${hub} 계보에 봇이 허브로 섞이지 않았습니다`);
  }
});

test('excludeSessionIds 로 봇 세션을 빼면 어느 그룹 계보에도 나타나지 않는다', () => {
  for (const [hub, own] of [[HUB_A, 'hub-a'], [HUB_B, 'hub-b']] as const) {
    const sessions = groupSessions(FILES, {
      groupId: 'g',
      groupRoots: [hub],
      primarySessionId: own,
      excludeSessionIds: ['bot'],
    });
    assert.deepEqual(sessions.map((s) => s.id), [own]);
    assert.equal(sessions[0]?.isHub, true);
  }
});

test('제외한 세션은 허브 지정(primarySessionId)이나 그룹 폴더 안에 있어도 나오지 않는다', () => {
  const sessions = groupSessions([file('hub-a', HUB_A)], {
    groupId: 'g',
    groupRoots: [HUB_A],
    primarySessionId: 'hub-a',
    excludeSessionIds: ['hub-a'],
  });
  assert.deepEqual(sessions, []);
});

test('제외 목록이 없거나 비어 있으면 이전 동작 그대로다', () => {
  const base = groupSessions(FILES, { groupId: 'g', groupRoots: [HUB_A], primarySessionId: 'hub-a' });
  assert.deepEqual(groupSessions(FILES, { groupId: 'g', groupRoots: [HUB_A], primarySessionId: 'hub-a', excludeSessionIds: [] }), base);
  assert.deepEqual(base.map((s) => s.id), ['bot', 'hub-a']);
});
