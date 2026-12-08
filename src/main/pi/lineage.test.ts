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

test('프로젝트 폴더의 세션(봇)은 허브 폴더의 상위라도 제외하지 않아도 어느 그룹의 허브로도 잡히지 않는다', () => {
  for (const hub of [HUB_A, HUB_B]) {
    const sessions = groupSessions(FILES, { groupId: 'g', groupRoots: [hub], primarySessionId: null });
    assert.equal(sessions.some((s) => s.id === 'bot'), false, `${hub} 계보에 봇이 섞였습니다`);
    assert.equal(sessions.some((s) => s.isHub), false);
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
  assert.deepEqual(base.map((s) => s.id), ['hub-a']);
});

// ── 결정 32: 그룹의 허브는 기록된 세션 id 로만 판정한다 ─────────────────────

test('프로젝트 폴더에서 사용자가 직접 띄운 세션은 어느 그룹에서도 허브가 되지 않고 계보에도 없다', () => {
  const userInProject = file('user-direct', PROJECT);
  for (const [hub, own] of [[HUB_A, 'hub-a'], [HUB_B, 'hub-b']] as const) {
    const sessions = groupSessions([...FILES, userInProject], {
      groupId: 'g',
      groupRoots: [hub],
      primarySessionId: own,
      excludeSessionIds: ['bot'],
    });
    assert.deepEqual(sessions.map((s) => s.id), [own]);
    assert.equal(sessions.every((s) => s.isHub === (s.id === own)), true);
  }
});

test('허브는 primarySessionId 와 같은 세션만이고 그룹 폴더·워크트리 안 세션은 그대로 보인다', () => {
  const worktree = 'C:/repos/web-wt-a';
  const sessions = groupSessions([...FILES, file('in-hub-folder', HUB_A)], {
    groupId: 'g',
    groupRoots: [worktree, HUB_A],
    primarySessionId: 'hub-a',
    excludeSessionIds: ['bot'],
  });
  assert.deepEqual(sessions.map((s) => [s.id, s.isHub]).sort(), [['hub-a', true], ['impl-a', false], ['in-hub-folder', false]]);
});

test('기록된 허브 세션 파일이 없으면 같은 폴더의 다른 세션을 허브로 잡지 않는다(결정 35)', () => {
  const sessions = groupSessions([file('someone-else', HUB_A)], { groupId: 'g', groupRoots: [HUB_A], primarySessionId: 'hub-a' });
  assert.deepEqual(sessions.map((s) => [s.id, s.isHub]), [['someone-else', false]]);
});
