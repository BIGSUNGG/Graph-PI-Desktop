import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * 하네스 상태 경로. 앱의 `src/main/paths.ts` 와 같은 규칙을 쓴다(패키지 경계를 넘는 import 를 만들지 않으려고 규칙만 맞춘다).
 */
export function dataDir(): string {
  const override = process.env['GRAPH_PI_DATA_DIR'];
  return override !== undefined && override.length > 0 ? override : join(homedir(), '.graph-pi', 'data');
}

export function defaultProjectFolder(name: string): string {
  return join(dataDir(), 'projects', name);
}

export function rootDir(projectFolder: string): string {
  return join(projectFolder, 'root');
}

export function stateFile(dir: string): string {
  return join(dir, '.graph-pi', 'state.jsonl');
}

export function launchDir(dir: string, sessionId: string): string {
  return join(dir, '.graph-pi', 'launch', sessionId);
}

export function artifactDir(groupFolder: string, listItemId: string | null): string {
  return listItemId === null
    ? join(groupFolder, '.graph-pi', 'artifacts')
    : join(groupFolder, '.graph-pi', 'artifacts', listItemId);
}

export function wikiDir(projectFolder: string): string {
  return join(rootDir(projectFolder), 'wiki');
}
