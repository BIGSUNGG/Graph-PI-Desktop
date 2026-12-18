/**
 * 한 위키 폴더에 대한 짧은 배타 잠금. 같은 폴더에 페이지를 쓰거나 페이지 이름을 바꾸는
 * 동작(store 쓰기·삭제·제목 변경·반영)이 겹치지 않게 한다.
 * 설계: `docs/10-architecture/llm-wiki-v2-design.md` §4.7.
 */
import { mkdir, open, stat, unlink, utimes } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export type LockOptions = { waitMs?: number; staleMs?: number };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function lockPath(dir: string): string {
  return join(dir, '.wiki', 'lock');
}

/**
 * 잠금을 얻은 뒤 `fn`을 실행하고, 끝나면(예외 포함) 푼다.
 * `waitMs` 안에 얻지 못하거나 `staleMs` 를 넘긴 잠금 파일을 정리하지 못하면 실패를 돌려준다.
 */
export async function withLock<T>(
  dir: string,
  fn: () => Promise<T>,
  options: LockOptions = {},
): Promise<Result<T>> {
  const waitMs = options.waitMs ?? 5000;
  const staleMs = options.staleMs ?? 30_000;
  const file = lockPath(dir);
  await mkdir(dirname(file), { recursive: true });
  const deadline = Date.now() + waitMs;

  let acquired = false;
  let lastError = '잠금을 얻지 못했습니다';
  while (!acquired) {
    try {
      const handle = await open(file, 'wx');
      try {
        await handle.writeFile(`${process.pid}\n${new Date().toISOString()}\n`, 'utf8');
      } finally {
        await handle.close();
      }
      acquired = true;
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') {
        lastError = `잠금 파일을 만들지 못했습니다: ${error instanceof Error ? error.message : String(error)}`;
        break;
      }
      try {
        const info = await stat(file);
        if (Date.now() - info.mtimeMs > staleMs) {
          await unlink(file);
          continue;
        }
      } catch (statError) {
        const statCode = (statError as NodeJS.ErrnoException).code;
        if (statCode === 'ENOENT') continue;
      }
      if (Date.now() >= deadline) {
        lastError = `다른 작업이 위키를 쓰고 있어 잠금을 얻지 못했습니다 (${file})`;
        break;
      }
      await sleep(100);
    }
  }

  if (!acquired) return { ok: false, error: lastError };

  try {
    const value = await fn();
    return { ok: true, value };
  } finally {
    try {
      await unlink(file);
    } catch {
      // 이미 풀렸거나 사라진 잠금 파일은 무시한다.
    }
  }
}

/** 테스트용: 잠금 파일의 mtime 을 과거로 되돌린다. */
export async function ageLock(dir: string, ageMs: number): Promise<void> {
  const file = lockPath(dir);
  const when = new Date(Date.now() - ageMs);
  await utimes(file, when, when);
}
