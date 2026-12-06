import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * 앱과 하네스가 공유하는 데이터 경로. Electron 밖(Pi 확장)에서도 같은 규칙을 쓰도록
 * `app.getPath` 대신 홈 기준 경로를 쓴다. `GRAPH_PI_DATA_DIR` 로 덮어쓸 수 있다.
 */
export function dataDir(): string {
  const override = process.env['GRAPH_PI_DATA_DIR'];
  return override !== undefined && override.length > 0 ? override : join(homedir(), '.graph-pi', 'data');
}

export function groupsDir(): string {
  return join(dataDir(), 'groups');
}

export function groupStateFile(groupId: string): string {
  return join(groupsDir(), groupId, 'state.jsonl');
}

export function indexDbPath(): string {
  return join(dataDir(), 'index.sqlite');
}

export function appSettingsFile(): string {
  return join(dataDir(), 'app-settings.json');
}

/** 프로젝트 작업 폴더의 루트. 프로젝트 폴더는 `<루트>/<슬러그>`다(결정 9, Q-A1). 테스트는 `GRAPH_PI_WORKSPACES_DIR` 로 덮어쓴다. */
export function workspacesDir(): string {
  const override = process.env['GRAPH_PI_WORKSPACES_DIR'];
  return override !== undefined && override.length > 0 ? override : join(homedir(), 'orca', 'workspaces');
}

export function projectsFile(): string {
  return join(dataDir(), 'projects.json');
}

export function projectsDir(): string {
  return join(dataDir(), 'projects');
}

/** 프로젝트 범위 하네스 상태. 하네스 패키지(`packages/harness/src/paths.ts`)와 같은 규칙이다. */
export function projectStateFile(projectId: string): string {
  return join(projectsDir(), projectId, 'state.jsonl');
}

/** 역할 세션 시작 파일(`system.md`·`first.md`·`resume-<n>.md`) 폴더. `pi/launch.ts` 의 `launchDirOf` 와 같은 규칙이다. */
export function launchDir(sessionId: string): string {
  return join(dataDir(), 'launch', sessionId);
}
