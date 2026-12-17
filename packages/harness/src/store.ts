/**
 * 범위(그룹 또는 프로젝트) 단위 append-only JSONL 저장소. 앱은 같은 파일을 `src/main/harness/bridge.ts` 로 읽는다.
 * 메서드의 첫 인자는 범위 id 다: `scope: 'group'` 이면 그룹 id, `'project'` 면 프로젝트 id(ADR-0013).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFile, mkdir, open, readFile, stat, unlink } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { HarnessRecord, HarnessSnapshot } from '../../../src/shared/contract/harness.ts';
import { EMPTY_HARNESS_SNAPSHOT } from '../../../src/shared/contract/harness.ts';
import { nextSeq } from './envelope.ts';
import { applyRecords } from './records.ts';

export type HarnessScope = 'group' | 'project';

export type HarnessStore = {
  append(scopeId: string, record: HarnessRecord): Promise<void>;
  read(scopeId: string): Promise<HarnessRecord[]>;
  snapshot(scopeId: string): Promise<HarnessSnapshot>;
  nextSeqFor(scopeId: string): Promise<number>;
  /** 읽기→판단→append 같은 읽기-수정-쓰기 전체를 같은 프로세스·다른 프로세스에 대해 직렬화한다. 안쪽 작업은 모두 await 해야 한다. */
  transaction<T>(scopeId: string, run: () => Promise<T>): Promise<T>;
};

const LOCK_RETRY_MS = 10;
const LOCK_TIMEOUT_MS = 30_000;
const LOCK_STALE_MS = 30_000;
const lockedFiles = new AsyncLocalStorage<ReadonlySet<string>>();
const localQueues = new Map<string, Promise<void>>();

const sleep = (ms: number): Promise<void> => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

/** 같은 파일을 쓰는 모든 호출을 프로세스 안(큐)과 프로세스 밖(`<file>.lock`)에서 직렬화한다. */
async function withFileLock<T>(file: string, run: () => Promise<T>): Promise<T> {
  const key = resolve(file);
  if (lockedFiles.getStore()?.has(key) === true) return await run();

  const previous = localQueues.get(key) ?? Promise.resolve();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolveGate) => {
    release = resolveGate;
  });
  const tail = previous.then(() => gate);
  localQueues.set(key, tail);
  await previous;

  let lockFile: string | null = null;
  try {
    await mkdir(dirname(key), { recursive: true });
    lockFile = `${key}.lock`;
    await acquireLockFile(lockFile);
    const held = new Set(lockedFiles.getStore() ?? []);
    held.add(key);
    return await lockedFiles.run(held, run);
  } finally {
    if (lockFile !== null) await unlink(lockFile).catch(() => {});
    release();
    if (localQueues.get(key) === tail) localQueues.delete(key);
  }
}

async function acquireLockFile(lockFile: string): Promise<void> {
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  for (;;) {
    try {
      const handle = await open(lockFile, 'wx');
      try {
        await handle.writeFile(`${process.pid}\n`, 'utf8');
      } finally {
        await handle.close();
      }
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    try {
      const info = await stat(lockFile);
      if (Date.now() - info.mtimeMs > LOCK_STALE_MS) {
        await unlink(lockFile).catch(() => {});
        continue;
      }
    } catch {
      continue;
    }
    if (Date.now() >= deadline) throw new Error(`상태 파일 잠금을 기다리다 시간 초과: ${lockFile}`);
    await sleep(LOCK_RETRY_MS);
  }
}

/** 앱 브리지처럼 store 밖에서 state.jsonl 에 쓰는 코드도 같은 잠금을 쓰도록 이 함수로 append 한다. */
export async function appendStateRecord(file: string, record: HarnessRecord): Promise<void> {
  await withFileLock(file, async () => {
    await mkdir(dirname(file), { recursive: true });
    await appendFile(file, `${JSON.stringify(record)}\n`, 'utf8');
  });
}

export function createHarnessStore(input: { stateFile: string; scope?: HarnessScope }): HarnessStore {
  const scope = input.scope ?? 'group';
  const fileOf = (_scopeId: string): string => input.stateFile;
  return {
    async append(scopeId, record) {
      await appendStateRecord(fileOf(scopeId), record);
    },
    async transaction(_scopeId, run) {
      return await withFileLock(input.stateFile, run);
    },
    async read(scopeId) {
      const { records } = await readRecords(fileOf(scopeId));
      return records;
    },
    async snapshot(scopeId) {
      const { records, skipped, found } = await readRecords(fileOf(scopeId));
      // 파일이 없으면 앱과 같이 `missing` 으로 알린다(#4 안내 표시 근거).
      if (!found) {
        return scope === 'project'
          ? { ...EMPTY_HARNESS_SNAPSHOT, projectId: scopeId }
          : { ...EMPTY_HARNESS_SNAPSHOT, groupId: scopeId };
      }
      const snapshot = applyRecords(records);
      // 깨진 줄 수는 재생 결과에만 담는다(읽기 자체는 조용히 계속한다).
      if (skipped > 0) snapshot.warnings.unshift(`${skipped}개 레코드를 읽지 못했습니다`);
      return snapshot;
    },
    async nextSeqFor(scopeId) {
      const { records } = await readRecords(fileOf(scopeId));
      return nextSeq(records);
    },
  };
}

async function readRecords(
  file: string,
): Promise<{ records: HarnessRecord[]; skipped: number; found: boolean }> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return { records: [], skipped: 0, found: false };
  }

  const records: HarnessRecord[] = [];
  let skipped = 0;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.length === 0) continue;
    const record = parseRecord(line);
    if (record === null) {
      skipped += 1;
      continue;
    }
    records.push(record);
  }
  return { records, skipped, found: true };
}

function parseRecord(line: string): HarnessRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  return isRecord(parsed) ? parsed : null;
}

function isRecord(value: unknown): value is HarnessRecord {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  // 봉투는 groupId 와 projectId 중 정확히 하나만 가진다(ADR-0013). 둘 다·둘 다 없음·빈 projectId 는 깨진 줄로 센다.
  const hasGroup = typeof candidate['groupId'] === 'string';
  const hasProject = typeof candidate['projectId'] === 'string' && candidate['projectId'] !== '';
  return (
    typeof candidate['id'] === 'string' &&
    typeof candidate['type'] === 'string' &&
    hasGroup !== hasProject &&
    typeof candidate['seq'] === 'number' &&
    typeof candidate['schemaVersion'] === 'number'
  );
}
