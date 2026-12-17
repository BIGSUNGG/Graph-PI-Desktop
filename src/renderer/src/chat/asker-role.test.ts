import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PiSession } from '../../../shared/contract/index.ts';
import { askerRoleLabel } from './asker-role.ts';

function session(id: string, fields: Partial<PiSession> = {}): PiSession {
  return {
    id,
    groupId: 'g1',
    title: '',
    worktreeId: null,
    model: null,
    state: 'done',
    startedAt: '',
    lastActivityAt: '',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    parentSessionId: null,
    isAudit: false,
    isHub: false,
    role: null,
    filePath: null,
    pendingLaunch: false,
    ...fields,
  };
}

const projects = [{ botSessionId: 'bot-1' }, { botSessionId: null }];
const sessionsByGroup = {
  g1: [
    session('hub-1', { isHub: true }),
    session('planner-1', { role: 'planner' }),
    session('architect-1', { role: 'architect' }),
    session('impl-1', { role: 'implementer' }),
    session('plain-1'),
  ],
};
const projectSessions = { p1: [session('q-1', { groupId: '', role: 'querier', projectId: 'p1' })] };

test('askerRoleLabel: 봇·허브·역할 세션은 해당 라벨을 돌려준다', () => {
  const sources = { projects, sessionsByGroup, projectSessions };
  assert.equal(askerRoleLabel('bot-1', sources), '봇');
  assert.equal(askerRoleLabel('hub-1', sources), '허브');
  assert.equal(askerRoleLabel('planner-1', sources), '기획자');
  assert.equal(askerRoleLabel('architect-1', sources), '설계자');
  assert.equal(askerRoleLabel('impl-1', sources), '구현자');
  assert.equal(askerRoleLabel('q-1', sources), '질의자');
});

test('askerRoleLabel: 역할 없는 세션과 모르는 세션은 null(호출부가 에이전트로 대체)', () => {
  const sources = { projects, sessionsByGroup, projectSessions };
  assert.equal(askerRoleLabel('plain-1', sources), null);
  assert.equal(askerRoleLabel('missing', sources), null);
  assert.equal(askerRoleLabel('bot-1', { projects: [{ botSessionId: null }], sessionsByGroup }), null);
});
