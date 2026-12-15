/** 작업 결과를 IPC 경계에서 throw 없이 전달한다. */
export type RunResult<T> = { ok: true; result: T } | { ok: false; error: string };
