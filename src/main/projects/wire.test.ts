import assert from 'node:assert/strict';
import test from 'node:test';
import type { OrcaProject } from '../../shared/contract/orca.ts';
import { orcaRepoRefs, repoIdOfPath } from './wire.ts';

// 실측(2026-12-07): `ck-darkness` 는 sourceRepoIds[0] 이 숨긴 저장소(C:/Projects/ck-darkness)이고 [1] 이 보이는 저장소다.
const MIXED: OrcaProject = {
  id: 'p-mixed',
  displayName: 'ck-darkness',
  path: 'C:/Projects/DOD/ck-darkness',
  repoIds: ['r-hidden', 'r-shown'],
  hiddenRepoIds: ['r-hidden'],
};
const PLAIN: OrcaProject = { id: 'p-plain', displayName: 'web', path: 'C:/Projects/web', repoIds: ['r-web'] };
const ALL_HIDDEN: OrcaProject = {
  id: 'p-gone',
  displayName: 'smoke',
  path: 'C:/Projects/smoke',
  repoIds: ['r-1', 'r-2'],
  hiddenRepoIds: ['r-1', 'r-2'],
};
const NO_REPOS: OrcaProject = { id: 'p-none', displayName: 'none', path: 'C:/Projects/none' };

test('repoIdOfPath: 허브 create-session 은 섞인 프로젝트에서 숨기지 않은 저장소 id 를 쓴다(UX-14)', () => {
  const projects = [PLAIN, MIXED, ALL_HIDDEN, NO_REPOS];
  assert.equal(repoIdOfPath(projects, 'C:/Projects/DOD/ck-darkness'), 'r-shown');
  assert.equal(repoIdOfPath(projects, 'C:/Projects/DOD/ck-darkness/'), 'r-shown', '끝 구분자가 달라도 같은 키로 찾는다');
  assert.equal(repoIdOfPath(projects, 'C:/Projects/web'), 'r-web');
  assert.equal(repoIdOfPath(projects, 'C:/Projects/smoke'), 'r-1', '모두 숨겼으면 이전처럼 첫 저장소다');
  assert.equal(repoIdOfPath(projects, 'C:/Projects/none'), null, '저장소를 모르는 프로젝트는 null');
  assert.equal(repoIdOfPath(projects, 'C:/Projects/other'), null);
});

test('orcaRepoRefs: 프로젝트 서비스가 경로로 찾는 저장소 id 도 숨기지 않은 첫 저장소다(UX-14)', () => {
  assert.deepEqual(orcaRepoRefs([PLAIN, MIXED, ALL_HIDDEN, NO_REPOS]), [
    { path: 'C:/Projects/web', repoId: 'r-web' },
    { path: 'C:/Projects/DOD/ck-darkness', repoId: 'r-shown' },
    { path: 'C:/Projects/smoke', repoId: 'r-1' },
    { path: 'C:/Projects/none', repoId: null },
  ]);
});
