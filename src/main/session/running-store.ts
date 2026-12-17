/**
 * 앱이 띄워 실행 중인 세션 기록(결정 100). 앱을 껐다 켜면 이 기록으로 세션을 다시 이어한다.
 * 터미널이 정상 종료하면 지우므로, 남아 있는 것은 "앱이 꺼질 때 아직 실행 중이던 세션" 뿐이다.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { RoleSlot, ThinkingLevel } from '../../shared/contract/bots.ts';
import type { LaunchRole, LaunchScope } from '../pi/launch.ts';

export type RunningSessionRecord = {
  sessionId: string;
  role: LaunchRole;
  modelSlot: RoleSlot | null;
  title: string;
  cwd: string;
  scope: LaunchScope;
  startedAt: string;
  /** user-direct 세션이 고른 모델. 재개 때 같은 모델로 이어하기 위해 남긴다. */
  model?: string | null;
  thinking?: ThinkingLevel | null;
};

export type RunningStore = {
  filePath: string;
  list(): RunningSessionRecord[];
  add(record: RunningSessionRecord): void;
  remove(sessionId: string): void;
};

type RunningFile = { version: 1; sessions: RunningSessionRecord[] };

export function runningSessionsFile(dataDirPath: string): string {
  return join(dataDirPath, 'running-sessions.json');
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function parseRecord(value: unknown): RunningSessionRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (!isString(raw['sessionId']) || !isString(raw['role']) || !isString(raw['cwd'])) return null;
  const scope = raw['scope'];
  if (typeof scope !== 'object' || scope === null) return null;
  const { projectDir, groupDir, stateDir } = scope as Record<string, unknown>;
  if (!isString(projectDir) || !isString(stateDir)) return null;
  if (groupDir !== null && !isString(groupDir)) return null;
  return {
    sessionId: raw['sessionId'],
    role: raw['role'] as LaunchRole,
    modelSlot: isString(raw['modelSlot']) ? (raw['modelSlot'] as RoleSlot) : null,
    title: isString(raw['title']) ? raw['title'] : (raw['role'] as string),
    cwd: raw['cwd'],
    scope: { projectDir, groupDir: groupDir ?? null, stateDir },
    startedAt: isString(raw['startedAt']) ? raw['startedAt'] : '',
    ...(isString(raw['model']) ? { model: raw['model'] } : {}),
    ...(isString(raw['thinking']) ? { thinking: raw['thinking'] as ThinkingLevel } : {}),
  };
}

export function createRunningStore(filePath: string): RunningStore {
  const read = (): RunningSessionRecord[] => {
    try {
      const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
      const sessions =
        typeof parsed === 'object' && parsed !== null ? (parsed as { sessions?: unknown }).sessions : undefined;
      if (!Array.isArray(sessions)) return [];
      return sessions.map(parseRecord).filter((record): record is RunningSessionRecord => record !== null);
    } catch {
      // 파일이 없거나 깨졌으면 이어할 세션이 없는 것으로 본다.
      return [];
    }
  };
  const write = (sessions: RunningSessionRecord[]): void => {
    mkdirSync(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.tmp`;
    const body: RunningFile = { version: 1, sessions };
    writeFileSync(tmp, JSON.stringify(body, null, 2), 'utf8');
    renameSync(tmp, filePath);
  };
  return {
    filePath,
    list: read,
    add(record) {
      const next = read().filter((existing) => existing.sessionId !== record.sessionId);
      next.push(record);
      write(next);
    },
    remove(sessionId) {
      const current = read();
      const next = current.filter((existing) => existing.sessionId !== sessionId);
      if (next.length !== current.length) write(next);
    },
  };
}

const stores = new Map<string, RunningStore>();

/** 같은 데이터 디렉터리에는 같은 저장소 인스턴스를 쓴다(런처와 앱이 같은 파일을 본다). */
export function runningStoreFor(dataDirPath: string): RunningStore {
  const filePath = runningSessionsFile(dataDirPath);
  let store = stores.get(filePath);
  if (store === undefined) {
    store = createRunningStore(filePath);
    stores.set(filePath, store);
  }
  return store;
}
