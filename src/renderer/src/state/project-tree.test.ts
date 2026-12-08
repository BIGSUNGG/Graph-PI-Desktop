import assert from 'node:assert/strict';
import test from 'node:test';
import type { GroupSummary } from '../../../shared/contract/app.ts';
import type { Project } from '../../../shared/contract/bots.ts';
import type { OrcaWorktree } from '../../../shared/contract/orca.ts';
import { appFolderRepoIds, buildProjectTree, isAppFolderProject, isHiddenOrcaProject, projectFlag, projectIdOfGroup, visibleOrcaProjects, visibleOrcaWorktrees } from './project-tree.ts';

const project = (id: string, over: Partial<Project> = {}): Project => ({
  id,
  name: id,
  slug: id,
  folder: `C:/ws/${id}`,
  folderRepoId: null,
  repos: [],
  botSessionId: null,
  botTerminalId: 't',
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
  hubRepoId: null,
  ...over,
});

const worktree = (id: string, repoId: string): OrcaWorktree => ({ id, repoId, displayName: id, branch: 'b', path: `C:/wt/${id}`, parentWorktreeId: null }) as unknown as OrcaWorktree;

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

test('앱이 만든 폴더 저장소(프로젝트 폴더·그룹 폴더)를 모아 저장소 목록·워크트리에서 뺀다', () => {
  const hidden = appFolderRepoIds([project('p1', { folderRepoId: 'r-folder' }), project('p2')], [group('g1', 'p1', { hubRepoId: 'r-hub' }), group('g2', 'p2')]);
  assert.deepEqual([...hidden].sort(), ['r-folder', 'r-hub']);
  assert.equal(isAppFolderProject({ id: 'x', repoIds: ['r-hub'] }, hidden), true);
  assert.equal(isAppFolderProject({ id: 'r-folder' }, hidden), true);
  assert.equal(isAppFolderProject({ id: 'user', repoIds: ['r-user'] }, hidden), false);
  assert.deepEqual(visibleOrcaProjects([{ id: 'a', repoIds: ['r-hub'] }, { id: 'b', repoIds: ['r-b'] }], hidden).map((p) => p.id), ['b']);
});

test('visibleOrcaWorktrees: 그룹은 자기 워크트리만(폴더 저장소 제외), 그룹을 모를 때는 폴더 저장소를 뺀 전부를 본다', () => {
  const all = [worktree('w1', 'r-a'), worktree('w2', 'r-a'), worktree('w3', 'r-folder')];
  const hidden = new Set(['r-folder']);
  assert.deepEqual(visibleOrcaWorktrees(all, group('g', 'p1', { worktreeIds: ['w2', 'w3'] }), hidden).map((w) => w.id), ['w2']);
  assert.deepEqual(visibleOrcaWorktrees(all, group('g', 'p1', { worktreeIds: [] }), hidden).map((w) => w.id), []);
  assert.deepEqual(visibleOrcaWorktrees(all, null, hidden).map((w) => w.id), ['w1', 'w2']);
});

test('projectFlag: 삭제 중·삭제 실패·봇 없음일 때만 표시한다', () => {
  assert.equal(projectFlag(project('p')), null);
  assert.deepEqual(projectFlag(project('p', { botTerminalId: null })), { title: '봇 시작 실패' });
  assert.deepEqual(projectFlag(project('p', { deleting: { startedAt: 's', lastError: null } })), { title: '삭제 중' });
  assert.deepEqual(projectFlag(project('p', { deleting: { startedAt: 's', lastError: '삭제하지 못했습니다: x' } })), { title: '삭제 실패' });
});

test('visibleOrcaProjects: Orca 에서 숨긴 저장소만 가진 프로젝트는 빠지고, 하나라도 보이는 저장소가 있거나 저장소를 모르면 남는다(UX-14)', () => {
  const none = new Set<string>();
  const projects = [
    { id: 'hidden-only', repoIds: ['r-h1', 'r-h2'], hiddenRepoIds: ['r-h1', 'r-h2'] },
    { id: 'mixed', repoIds: ['r-h3', 'r-v1'], hiddenRepoIds: ['r-h3'] },
    { id: 'visible', repoIds: ['r-v2'] },
    { id: 'unknown-repos' },
    { id: 'empty-repos', repoIds: [], hiddenRepoIds: [] },
  ];
  assert.deepEqual(visibleOrcaProjects(projects, none).map((p) => p.id), ['mixed', 'visible', 'unknown-repos', 'empty-repos']);
  assert.equal(isHiddenOrcaProject({ repoIds: ['r'], hiddenRepoIds: ['r'] }), true);
  assert.equal(isHiddenOrcaProject({ repoIds: ['r'], hiddenRepoIds: [] }), false);
  assert.equal(isHiddenOrcaProject({ repoIds: ['r'] }), false);
  assert.equal(isHiddenOrcaProject({ repoIds: [], hiddenRepoIds: ['r'] }), false);
});

test('visibleOrcaProjects: 앱 폴더 저장소 제외와 숨긴 저장소 제외는 함께 적용된다(UX-14)', () => {
  const hidden = new Set(['r-hub']);
  const projects = [
    { id: 'app', repoIds: ['r-hub'] },
    { id: 'orca-hidden', repoIds: ['r-x'], hiddenRepoIds: ['r-x'] },
    { id: 'ok', repoIds: ['r-ok'] },
  ];
  assert.deepEqual(visibleOrcaProjects(projects, hidden).map((p) => p.id), ['ok']);
});
