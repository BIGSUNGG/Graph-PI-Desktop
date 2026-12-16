import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionRole } from '../../shared/contract/bots.ts';
import { recordedSessionIds, recordedSessions } from './recorded.ts';

const project = { botSessionId: 'bot-1', knowledgeSessionId: null, querySessions: {} };
type TestGroup = { hubSessionId: string | null; sessionRoles: Record<string, SessionRole> };
const groups: TestGroup[] = [
  { hubSessionId: 'hub-a', sessionRoles: { 'impl-1': 'implementer', 'plan-1': 'planner' } },
  { hubSessionId: null, sessionRoles: {} },
  { hubSessionId: 'hub-b', sessionRoles: { 'rev-1': 'reviewer' } },
];

test('앱이 기록한 세션 = 봇 + 그룹 허브 + sessionRoles 의 키', () => {
  assert.deepEqual([...recordedSessionIds(project, groups)].sort(), ['bot-1', 'hub-a', 'hub-b', 'impl-1', 'plan-1', 'rev-1']);
});

test('봇 세션이 아직 없으면 봇은 빠진다', () => {
  assert.deepEqual([...recordedSessionIds({ botSessionId: null, knowledgeSessionId: null, querySessions: {} }, groups.slice(1, 2))], []);
});

test('recordedSessions: 사용자가 직접 띄운 세션(cwd 가 그룹 폴더 안이거나 상위)은 목록에 있어도 거른다', () => {
  const all = [
    { id: 'bot-1', cwd: 'C:/ws/nimbus' },
    { id: 'hub-a', cwd: 'C:/ws/nimbus/feature' },
    { id: 'impl-1', cwd: 'C:/wt/web-login' },
    { id: 'user-in-worktree', cwd: 'C:/wt/web-login' },
    { id: 'user-in-group-folder', cwd: 'C:/ws/nimbus/feature' },
    { id: 'user-in-parent', cwd: 'C:/ws' },
  ];
  assert.deepEqual(recordedSessions(project, groups, all).map((session) => session.id), ['bot-1', 'hub-a', 'impl-1']);
});
