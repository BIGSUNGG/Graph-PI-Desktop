import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as pty from 'node-pty';
import type { IPty } from 'node-pty';
import type { RunResult } from '../run-result.ts';
import { createHeadlessTerminal, type HeadlessTerminal } from './headless.ts';

export type TerminalState = 'running' | 'exited' | 'error';

export type TerminalInfo = {
  id: string;
  title: string;
  cwd: string;
  sessionId: string | null;
  state: TerminalState;
  exitCode: number | null;
  /** `error` 상태에서 터미널 탭에 보여 줄 사유. */
  error: string | null;
  createdAt: string;
};

export type CreateTerminalRequest = {
  cwd: string;
  title: string;
  command: string;
  shell: string;
  sessionId?: string;
  cols?: number;
  rows?: number;
};

export type CreateErrorTerminalRequest = {
  cwd: string;
  title: string;
  error: string;
  sessionId?: string;
};

export type TerminalManagerDeps = {
  spawn?: typeof import('node-pty').spawn;
  env?: NodeJS.ProcessEnv;
  submitDelayMs?: number;
  scrollback?: number;
  killTree?: (pid: number) => Promise<void>;
};

export type TerminalManager = {
  create(req: CreateTerminalRequest): RunResult<{ terminalId: string }>;
  /** PTY 없이 오류 상태 터미널을 만든다(런처 시작 실패를 세션 탭에 보여 준다). */
  createError(req: CreateErrorTerminalRequest): RunResult<{ terminalId: string }>;
  sendPrompt(terminalId: string, text: string): Promise<RunResult<void>>;
  write(terminalId: string, data: string): RunResult<void>;
  resize(terminalId: string, cols: number, rows: number): RunResult<void>;
  attach(terminalId: string): Promise<RunResult<{ state: TerminalState; snapshot: string; seq: number; error?: string }>>;
  close(terminalId: string): Promise<RunResult<void>>;
  get(terminalId: string): TerminalInfo | null;
  bySession(sessionId: string): TerminalInfo | null;
  list(): TerminalInfo[];
  onData(cb: (terminalId: string, data: string, seq: number) => void): () => void;
  onExit(cb: (terminalId: string, exitCode: number) => void): () => void;
  dispose(): void;
};

const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 30;
const DEFAULT_SUBMIT_DELAY_MS = 50;
const DEFAULT_SCROLLBACK = 3000;
const NOT_FOUND = 'terminal_not_found';
const EXITED = 'terminal_exited';
const ERRORED = 'terminal_error';
const BAD_TEXT = 'terminal_bad_text';

type TerminalRecord = {
  info: TerminalInfo;
  pty: IPty | null;
  headless: HeadlessTerminal | null;
  error: string | null;
  seq: number;
  order: number;
  disposable?: { dispose(): void };
  exitPromise: Promise<number>;
  closing?: Promise<RunResult<void>>;
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPositiveInt(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

export function createTerminalManager(deps: TerminalManagerDeps = {}): TerminalManager {
  const spawn = deps.spawn ?? pty.spawn;
  const submitDelayMs = deps.submitDelayMs ?? DEFAULT_SUBMIT_DELAY_MS;
  const scrollback = deps.scrollback ?? DEFAULT_SCROLLBACK;
  const killTree =
    deps.killTree ??
    (process.platform === 'win32' && deps.spawn === undefined
      ? (pid: number) =>
          new Promise<void>((resolve) => {
            execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve());
          })
      : null);
  const records = new Map<string, TerminalRecord>();
  const latestBySession = new Map<string, string>();
  const dataListeners = new Set<(terminalId: string, data: string, seq: number) => void>();
  const exitListeners = new Set<(terminalId: string, exitCode: number) => void>();
  let nextOrder = 0;

  const copyInfo = (info: TerminalInfo): TerminalInfo => ({ ...info });

  const makeId = (): string => {
    for (;;) {
      const id = `term_${randomBytes(4).toString('hex')}`;
      if (!records.has(id)) return id;
    }
  };

  const emitData = (terminalId: string, data: string, seq: number): void => {
    for (const cb of [...dataListeners]) {
      try {
        cb(terminalId, data, seq);
      } catch {
        // 구독자 예외가 다른 구독자나 PTY 처리를 막지 않는다.
      }
    }
  };

  const emitExit = (terminalId: string, exitCode: number): void => {
    for (const cb of [...exitListeners]) {
      try {
        cb(terminalId, exitCode);
      } catch {
        // 구독자 예외를 무시한다.
      }
    }
  };

  const requireRecord = (terminalId: string): RunResult<TerminalRecord> => {
    const record = records.get(terminalId);
    if (record === undefined) return { ok: false, error: NOT_FOUND };
    return { ok: true, result: record };
  };

  const writeRecord = (record: TerminalRecord, data: string): RunResult<void> => {
    if (record.info.state === 'error') return { ok: false, error: ERRORED };
    if (record.info.state === 'exited') return { ok: false, error: EXITED };
    try {
      record.pty?.write(data);
      return { ok: true, result: undefined };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  };

  return {
    create(req: CreateTerminalRequest): RunResult<{ terminalId: string }> {
      const cols = req.cols ?? DEFAULT_COLS;
      const rows = req.rows ?? DEFAULT_ROWS;
      if (!isPositiveInt(cols) || !isPositiveInt(rows)) {
        return { ok: false, error: 'terminal_invalid_size' };
      }
      const id = makeId();
      let child: IPty;
      try {
        child = spawn(req.shell, ['-NoLogo', '-Command', req.command], {
          name: 'xterm-256color',
          cols,
          rows,
          cwd: req.cwd,
          env: {
            ...(deps.env ?? process.env),
            TERM: 'xterm-256color',
            COLORTERM: 'truecolor',
          },
        });
      } catch (error) {
        return { ok: false, error: errorText(error) };
      }
      let headless: HeadlessTerminal;
      try {
        headless = createHeadlessTerminal({ cols, rows, scrollback });
      } catch (error) {
        try {
          child.kill();
        } catch {
          // 이미 종료된 프로세스 정리 실패는 무시한다.
        }
        return { ok: false, error: errorText(error) };
      }
      const sessionId = req.sessionId ?? null;
      let resolveExit!: (exitCode: number) => void;
      const exitPromise = new Promise<number>((resolve) => {
        resolveExit = resolve;
      });
      const record: TerminalRecord = {
        info: {
          id,
          title: req.title,
          cwd: req.cwd,
          sessionId,
          state: 'running',
          exitCode: null,
          error: null,
          createdAt: new Date().toISOString(),
        },
        pty: child,
        headless,
        error: null,
        seq: 0,
        order: ++nextOrder,
        exitPromise,
      };
      records.set(id, record);
      if (sessionId !== null) latestBySession.set(sessionId, id);

      record.disposable = child.onData((data: string) => {
        record.seq += data.length;
        record.headless?.write(data);
        emitData(id, data, record.seq);
      });
      child.onExit(({ exitCode }: { exitCode: number }) => {
        record.info.state = 'exited';
        record.info.exitCode = exitCode;
        resolveExit(exitCode);
        emitExit(id, exitCode);
      });
      return { ok: true, result: { terminalId: id } };
    },

    createError(req: CreateErrorTerminalRequest): RunResult<{ terminalId: string }> {
      const id = makeId();
      const sessionId = req.sessionId ?? null;
      const record: TerminalRecord = {
        info: {
          id,
          title: req.title,
          cwd: req.cwd,
          sessionId,
          state: 'error',
          exitCode: null,
          error: req.error,
          createdAt: new Date().toISOString(),
        },
        pty: null,
        headless: null,
        error: req.error,
        seq: 0,
        order: ++nextOrder,
        exitPromise: Promise.resolve(1),
      };
      records.set(id, record);
      if (sessionId !== null) latestBySession.set(sessionId, id);
      return { ok: true, result: { terminalId: id } };
    },

    async sendPrompt(terminalId: string, text: string): Promise<RunResult<void>> {
      if (text.includes('\r') || text.includes('\n')) return { ok: false, error: BAD_TEXT };
      const found = requireRecord(terminalId);
      if (!found.ok) return found;
      const first = writeRecord(found.result, text);
      if (!first.ok) return first;
      await delay(submitDelayMs);
      const current = requireRecord(terminalId);
      if (!current.ok) return current;
      return writeRecord(current.result, '\r');
    },

    write(terminalId: string, data: string): RunResult<void> {
      const found = requireRecord(terminalId);
      if (!found.ok) return found;
      return writeRecord(found.result, data);
    },

    resize(terminalId: string, cols: number, rows: number): RunResult<void> {
      if (!isPositiveInt(cols) || !isPositiveInt(rows)) return { ok: false, error: 'terminal_invalid_size' };
      const found = requireRecord(terminalId);
      if (!found.ok) return found;
      const record = found.result;
      if (record.info.state === 'error') return { ok: false, error: ERRORED };
      if (record.info.state === 'exited') return { ok: false, error: EXITED };
      try {
        record.pty?.resize(cols, rows);
        record.headless?.resize(cols, rows);
        return { ok: true, result: undefined };
      } catch (error) {
        return { ok: false, error: errorText(error) };
      }
    },

    async attach(terminalId: string): Promise<RunResult<{ state: TerminalState; snapshot: string; seq: number; error?: string }>> {
      const found = requireRecord(terminalId);
      if (!found.ok) return found;
      const record = found.result;
      if (record.info.state === 'error') {
        return {
          ok: true,
          result: { state: 'error', snapshot: '', seq: 0, error: record.info.error ?? '' },
        };
      }
      try {
        await record.headless?.flush();
        const snapshot = record.headless?.serialize() ?? '';
        return {
          ok: true,
          result: { state: record.info.state, snapshot, seq: record.seq },
        };
      } catch (error) {
        return { ok: false, error: errorText(error) };
      }
    },

    async close(terminalId: string): Promise<RunResult<void>> {
      const found = requireRecord(terminalId);
      if (!found.ok) return found;
      const record = found.result;
      if (record.info.state === 'exited' || record.info.state === 'error') return { ok: true, result: undefined };
      if (record.closing !== undefined) return record.closing;
      const closing = (async (): Promise<RunResult<void>> => {
        try {
          const pid = record.pty?.pid;
          if (record.pty === null) {
            // 오류 상태 레코드는 프로세스가 없다.
          } else if (killTree !== null && pid !== undefined && Number.isInteger(pid) && pid > 0) {
            await killTree(pid);
            try {
              record.pty.kill();
            } catch {
              // taskkill 이 이미 프로세스 트리를 끝냈을 수 있다.
            }
          } else {
            record.pty.kill();
          }
        } catch (error) {
          return { ok: false, error: errorText(error) };
        }
        // 종료 이벤트가 오지 않아도 삭제 흐름이 멈추지 않게 5초까지만 기다린다.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const exited = await Promise.race([
          record.exitPromise.then(() => true),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(false), 5000);
          }),
        ]);
        clearTimeout(timer);
        if (!exited) return { ok: false, error: '터미널 프로세스가 5초 안에 종료되지 않았습니다' };
        return { ok: true, result: undefined };
      })();
      record.closing = closing;
      const result = await closing;
      if (!result.ok) record.closing = undefined;
      return result;
    },

    get(terminalId: string): TerminalInfo | null {
      const record = records.get(terminalId);
      return record === undefined ? null : copyInfo(record.info);
    },

    bySession(sessionId: string): TerminalInfo | null {
      const id = latestBySession.get(sessionId);
      if (id === undefined) return null;
      const record = records.get(id);
      return record === undefined ? null : copyInfo(record.info);
    },

    list(): TerminalInfo[] {
      return [...records.values()].sort((a, b) => a.order - b.order).map((record) => copyInfo(record.info));
    },

    onData(cb): () => void {
      dataListeners.add(cb);
      return () => {
        dataListeners.delete(cb);
      };
    },

    onExit(cb): () => void {
      exitListeners.add(cb);
      return () => {
        exitListeners.delete(cb);
      };
    },

    dispose(): void {
      for (const record of records.values()) {
        if (record.info.state === 'running') {
          try {
            record.pty?.kill();
          } catch {
            // 종료 중 실패는 무시한다.
          }
          record.info.state = 'exited';
        }
        try {
          record.headless?.dispose();
        } catch {
          // 이미 정리된 헤드리스는 무시한다.
        }
        record.disposable?.dispose();
      }
      dataListeners.clear();
      exitListeners.clear();
    },
  };
}

export function isStaleHandleError(error: string): boolean {
  return /\bterminal_not_found\b/.test(error);
}

export function isNotWritableError(error: string): boolean {
  return /\bterminal_exited\b/.test(error);
}
