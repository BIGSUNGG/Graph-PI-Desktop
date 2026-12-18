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

/** Pi 런타임 전용 에이전트 설정 폴더. 사용자 홈의 `~/.pi/agent` 를 쓰지 않는다. */
export function piAgentDir(): string {
  return join(dataDir(), 'pi', 'agent');
}

/** 앱이 띄우는 Pi 세션 기록 폴더. */
export function piSessionsDir(): string {
  return join(dataDir(), 'pi', 'sessions');
}

export function appSettingsFile(): string {
  return join(dataDir(), 'app-settings.json');
}

export function projectsFile(): string {
  return join(dataDir(), 'projects.json');
}

export function terminalLayoutFile(): string {
  return join(dataDir(), 'terminal-layout.json');
}

/** 프로젝트 폴더 기본 경로. `<dataDir>/projects/<프로젝트 이름>`. */
export function defaultProjectFolder(name: string): string {
  const trimmed = name.trim();
  return trimmed === '' ? join(dataDir(), 'projects') : join(dataDir(), 'projects', trimmed);
}

/** 프로젝트 작업 폴더의 루트. 봇·질의 세션 cwd 이고 위키·상태·시작 파일이 그 아래에 둔다. */
export function rootDir(projectFolder: string): string {
  return join(projectFolder, 'root');
}

/** 그룹/프로젝트 상태 파일. `<dir>/.graph-pi/state.jsonl`. */
export function stateFile(dir: string): string {
  return join(dir, '.graph-pi', 'state.jsonl');
}

/** 역할 세션 시작 파일(`system.md`·`first.md`·`launch.json`) 폴더. `<dir>/.graph-pi/launch/<sessionId>`. */
export function launchDir(dir: string, sessionId: string): string {
  return join(dir, '.graph-pi', 'launch', sessionId);
}

/** 그룹 산출물 폴더. `<groupFolder>/.graph-pi/artifacts/<listItemId>`. item 이 없으면 산출물 루트. */
export function artifactDir(groupFolder: string, listItemId: string | null): string {
  return listItemId === null
    ? join(groupFolder, '.graph-pi', 'artifacts')
    : join(groupFolder, '.graph-pi', 'artifacts', listItemId);
}

/** 프로젝트 위키 폴더. `<projectFolder>/root/wiki`. */
export function wikiDir(projectFolder: string): string {
  return join(rootDir(projectFolder), 'wiki');
}

/** 임베딩 모델 폴더. `<dataDir>/models`. 프로젝트가 공유한다. */
export function modelsDir(): string {
  return join(dataDir(), 'models');
}
