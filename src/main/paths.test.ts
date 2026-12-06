import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { dataDir, launchDir, projectStateFile, projectsDir, projectsFile, workspacesDir } from './paths.ts';
import { launchDirOf } from './pi/launch.ts';

/** 환경 변수를 바꿔 실행하고 되돌린다. */
function withEnv(name: string, value: string | undefined, run: () => void): void {
  const before = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    run();
  } finally {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  }
}

test('workspacesDir: GRAPH_PI_WORKSPACES_DIR 가 있으면 그 값, 없으면 홈의 orca/workspaces', () => {
  withEnv('GRAPH_PI_WORKSPACES_DIR', join(homedir(), 'custom-root'), () => {
    assert.equal(workspacesDir(), join(homedir(), 'custom-root'));
  });
  withEnv('GRAPH_PI_WORKSPACES_DIR', '', () => {
    assert.equal(workspacesDir(), join(homedir(), 'orca', 'workspaces'));
  });
  withEnv('GRAPH_PI_WORKSPACES_DIR', undefined, () => {
    assert.equal(workspacesDir(), join(homedir(), 'orca', 'workspaces'));
  });
});

test('프로젝트 상태 경로는 dataDir 아래 projects 이고 하네스와 같은 규칙이다', () => {
  withEnv('GRAPH_PI_DATA_DIR', join(homedir(), 'gpd-test-data'), () => {
    assert.equal(projectsFile(), join(dataDir(), 'projects.json'));
    assert.equal(projectsDir(), join(dataDir(), 'projects'));
    assert.equal(projectStateFile('p_1'), join(dataDir(), 'projects', 'p_1', 'state.jsonl'));
  });
});

test('launchDir 은 pi/launch.ts 의 launchDirOf 와 같은 경로다', () => {
  withEnv('GRAPH_PI_DATA_DIR', join(homedir(), 'gpd-test-data'), () => {
    assert.equal(launchDir('sess-1'), launchDirOf(dataDir(), 'sess-1'));
  });
});
