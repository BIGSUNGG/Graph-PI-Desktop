import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { artifactDir, dataDir, defaultProjectFolder, launchDir, projectsFile, rootDir, stateFile, wikiDir } from './paths.ts';
import { launchDirOf } from './pi/launch.ts';
import { stateFile as harnessStateFile } from '../../packages/harness/src/paths.ts';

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

test('프로젝트 폴더 기본값은 <dataDir>/projects/<name> 이다', () => {
  withEnv('GRAPH_PI_DATA_DIR', join(homedir(), 'gpd-test-data'), () => {
    assert.equal(projectsFile(), join(dataDir(), 'projects.json'));
    assert.equal(defaultProjectFolder('Nimbus 웹'), join(dataDir(), 'projects', 'Nimbus 웹'));
    assert.equal(defaultProjectFolder('  '), join(dataDir(), 'projects'));
  });
});

test('프로젝트·그룹 폴더 경로 규칙: root·state·launch·wiki·artifacts', () => {
  const project = join('C:', 'projects', 'nimbus');
  assert.equal(rootDir(project), join(project, 'root'));
  assert.equal(stateFile(join(project, 'root')), join(project, 'root', '.graph-pi', 'state.jsonl'));
  assert.equal(stateFile(join(project, 'group_login')), join(project, 'group_login', '.graph-pi', 'state.jsonl'));
  assert.equal(stateFile(join(project, 'root')), harnessStateFile(join(project, 'root')));
  assert.equal(launchDir(join(project, 'root'), 's1'), join(project, 'root', '.graph-pi', 'launch', 's1'));
  assert.equal(launchDir(join(project, 'root'), 's1'), launchDirOf(join(project, 'root'), 's1'));
  assert.equal(wikiDir(project), join(project, 'root', 'wiki'));
  assert.equal(artifactDir(join(project, 'group_login'), 'item-1'), join(project, 'group_login', '.graph-pi', 'artifacts', 'item-1'));
  assert.equal(artifactDir(join(project, 'group_login'), null), join(project, 'group_login', '.graph-pi', 'artifacts'));
});
