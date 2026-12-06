/**
 * 앱 로컬 JSON 저장소(`groups.json`·`projects.json`)가 같이 쓰는 읽기·쓰기 도구.
 *
 * - 읽기: 파일이 없을 때만 "처음"으로 본다. 깨진 JSON·읽기 권한 오류는 처음으로 보지 않는다 — 빈 목록으로 읽어 두면
 *   다음 쓰기가 같은 파일을 덮어써 그룹·프로젝트가 통째로 사라진다(검토 04b H1). 손상 파일은 그대로 두고 옆에 복사본을 남긴 뒤
 *   저장소가 쓰기를 거부하게 한다.
 * - 쓰기: 순차 큐 + tmp·rename 이다. 한 번 실패해도 큐가 거부 상태로 남지 않는다(검토 04b M3).
 */
import { copyFileSync, readFileSync, readdirSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

export type LoadedJson =
  /** 파일이 없다 — 처음 실행. */
  | { kind: 'missing' }
  | { kind: 'ok'; value: unknown }
  /** 읽을 수 없거나 JSON 이 아니다. `backup` 은 만든 복사본 경로(복사에 실패하면 null). */
  | { kind: 'broken'; error: string; backup: string | null };

/** 손상 파일 옆에 남기는 복사본 이름: `<파일>.broken-<밀리초>`. */
export function brokenCopyPath(filePath: string, at: number): string {
  return `${filePath}.broken-${at}`;
}

export function loadJsonFile(filePath: string, now: () => number = Date.now): LoadedJson {
  let text: string;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' };
    return { kind: 'broken', error: errorText(error), backup: copyAside(filePath, now) };
  }
  try {
    return { kind: 'ok', value: JSON.parse(text) as unknown };
  } catch (error) {
    return { kind: 'broken', error: errorText(error), backup: copyAside(filePath, now) };
  }
}

/** 모양이 다른 JSON(루트가 객체가 아니거나 목록 필드가 배열이 아님)도 손상으로 다룬다. 복사본을 남기고 손상 결과를 돌려준다. */
export function brokenShape(filePath: string, error: string, now: () => number = Date.now): LoadedJson {
  return { kind: 'broken', error, backup: copyAside(filePath, now) };
}

/**
 * 손상 파일의 복사본을 옆에 남긴다. 같은 내용의 복사본이 이미 있으면 그것을 쓴다 —
 * 고치지 않고 앱을 다시 켤 때마다 복사본이 쌓이지 않게 한다(검토 04c R-16).
 */
function copyAside(filePath: string, now: () => number): string | null {
  try {
    const existing = identicalCopy(filePath);
    if (existing !== null) return existing;
    const target = brokenCopyPath(filePath, now());
    copyFileSync(filePath, target);
    return target;
  } catch {
    return null;
  }
}

function identicalCopy(filePath: string): string | null {
  const prefix = `${basename(filePath)}.broken-`;
  const current = readFileSync(filePath);
  for (const name of readdirSync(dirname(filePath))) {
    if (!name.startsWith(prefix)) continue;
    const candidate = join(dirname(filePath), name);
    try {
      if (readFileSync(candidate).equals(current)) return candidate;
    } catch {
      // 읽을 수 없는 복사본은 건너뛴다.
    }
  }
  return null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 사용자에게 그대로 보이는 쓰기 거부 문구. 복사본이 있으면 위치를 함께 알린다. */
export function brokenWriteMessage(fileName: string, loaded: Extract<LoadedJson, { kind: 'broken' }>): string {
  const where = loaded.backup === null ? '' : ` 복사본: ${loaded.backup}`;
  return `${fileName} 을 읽을 수 없어 저장하지 않습니다(${loaded.error}). 파일을 고치거나 옮긴 뒤 앱을 다시 시작하세요.${where}`;
}

/**
 * 순차 쓰기. 호출마다 실행 결과를 그 호출자에게 돌려주고, 앞 호출이 실패해도 뒤 호출은 그대로 이어서 실행한다.
 * 부분 쓰기를 막으려고 tmp 에 쓴 뒤 rename 한다.
 */
export function createSerialWriter(filePath: string): (data: unknown) => Promise<void> {
  let queue: Promise<void> = Promise.resolve();
  return (data) => {
    const run = queue.then(async () => {
      await mkdir(dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp`;
      await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
      await rename(tmp, filePath);
    });
    queue = run.catch(() => undefined);
    return run;
  };
}

/**
 * 메모리 상태 + 디스크 쓰기를 묶는다. `commit(next)` 는 메모리를 먼저 바꾸고(목록은 동기 API 라서) 쓰기를 기다린다.
 * 쓰기가 실패하고 그 사이 다른 변경이 없으면 메모리를 마지막으로 디스크에 쓴 상태로 되돌려 화면과 디스크가 어긋나지 않게 한다.
 * 다른 변경이 이어졌으면 그 변경이 앞 변경까지 담아 다시 쓰므로 되돌리지 않는다.
 */
export function createCommitter<T>(
  initial: T,
  write: (data: T) => Promise<void>,
  guard: () => void = () => undefined,
): { get(): T; commit(next: T): Promise<void> } {
  let current = initial;
  let committed = initial;
  return {
    get: () => current,
    async commit(next) {
      guard();
      current = next;
      try {
        await write(next);
        committed = next;
      } catch (error) {
        if (current === next) current = committed;
        throw error;
      }
    },
  };
}
