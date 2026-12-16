import assert from 'node:assert/strict';
import test from 'node:test';
import type { GroupSummary } from '../../../shared/contract/app.ts';
import type { Project } from '../../../shared/contract/bots.ts';
import type { WorktreeRow } from '../../../shared/contract/worktrees.ts';
import { buildProjectTree, projectFlag, projectIdOfGroup, visibleWorktrees } from './project-tree.ts';

const project = (id: string, over: Partial<Project> = {}): Project => ({
  id,
  name: id,
  slug: id,
  folder: `C:/ws/${id}`,
  repos: [],
  botSessionId: null,
  botTerminalId: 't',
  querySessions: {},
  deleting: null,
  createdAt: '',
  ...over,
});

const group = (id: string, projectId: string | null, over: Partial<GroupSummary> = {}): GroupSummary => ({
  id,
  name: id,
  note: '',
  projectId,
  worktreeNames: {},
  sessionNames: {},
  worktreeIds: [],
  hubCwd: '',
  ...over,
});

const worktree = (id: string): WorktreeRow => ({
  id,
  displayName: id,
  branch: 'b',
  path: `C:/wt/${id}`,
  repoId: 'r-a',
  parentWorktreeId: null,
  isMainWorktree: false,
});

test('buildProjectTree: 프로젝트마다 자기 그룹을 입력 순서로 나눈다', () => {
  const tree = buildProjectTree([project('p1'), project('p2')], [group('g1', 'p2'), group('g3', 'p1'), group('g4', 'p2')]);
  assert.deepEqual(tree.projects.map((node) => [node.project.id, node.groups.map((g) => g.id)]), [['p1', ['g3']], ['p2', ['g1', 'g4']]]);
});

test('buildProjectTree: 프로젝트에 속하지 않은 그룹(프로젝트 없음·없는 프로젝트)은 어느 프로젝트에도 그리지 않는다', () => {
  const tree = buildProjectTree([project('p1')], [group('g1', 'gone'), group('g2', null), group('g3', 'p1')]);
  assert.deepEqual(tree.projects.map((node) => [node.project.id, node.groups.map((g) => g.id)]), [['p1', ['g3']]]);
  assert.deepEqual(buildProjectTree([], []), { projects: [] });
});

test('projectIdOfGroup: 그룹의 프로젝트 id 를 돌려주고, 그룹을 모르면 null 이다', () => {
  const groups = [group('g1', 'p1'), group('g2', null)];
  assert.equal(projectIdOfGroup(groups, 'g1'), 'p1');
  assert.equal(projectIdOfGroup(groups, 'g2'), null);
  assert.equal(projectIdOfGroup(groups, 'zz'), null);
  assert.equal(projectIdOfGroup(groups, null), null);
});

test('visibleWorktrees: 그룹은 자기 워크트리만, 그룹을 모를 때는 전부를 본다', () => {
  const all = [worktree('w1'), worktree('w2'), worktree('w3')];
  assert.deepEqual(visibleWorktrees(all, group('g', 'p1', { worktreeIds: ['w2', 'w3'] })).map((w) => w.id), ['w2', 'w3']);
  assert.deepEqual(visibleWorktrees(all, group('g', 'p1', { worktreeIds: [] })).map((w) => w.id), []);
  assert.deepEqual(visibleWorktrees(all, null).map((w) => w.id), ['w1', 'w2', 'w3']);
});

test('projectFlag: 삭제 중·삭제 실패·봇 없음일 때만 표시한다', () => {
  assert.equal(projectFlag(project('p')), null);
  assert.deepEqual(projectFlag(project('p', { botTerminalId: null })), { title: '봇 시작 실패' });
  assert.deepEqual(projectFlag(project('p', { deleting: { startedAt: 's', lastError: null } })), { title: '삭제 중' });
  assert.deepEqual(projectFlag(project('p', { deleting: { startedAt: 's', lastError: '삭제하지 못했습니다: x' } })), { title: '삭제 실패' });
});
