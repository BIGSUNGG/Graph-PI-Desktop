/** 한 터미널 탭의 xterm 화면. attach 스냅샷과 seq 이후 push 만 그려 중복·유실을 막는다. */
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { Button } from '@astryxdesign/core';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { PushEvent } from '../../../shared/contract/index.ts';
import { readApi } from '../chat/MessageStream.tsx';
import { useDispatch } from '../state/hooks.ts';
import { cx } from '../styles/cx.ts';
import { layout } from '../styles/layout.stylex.ts';
import { terminalStyles } from './terminal.stylex.ts';

type Status =
  | { kind: 'loading' }
  | { kind: 'ready'; state: 'running' | 'exited'; exitCode: number | null }
  | { kind: 'missing'; error: string }
  | { kind: 'error'; error: string };

const THEME = {
  background: '#0d0f12',
  foreground: '#d7dae0',
  cursor: '#d7dae0',
  cursorAccent: '#0d0f12',
  selectionBackground: '#31435f',
  black: '#1a1d23',
  red: '#ff6b7a',
  green: '#69d49a',
  yellow: '#f3c969',
  blue: '#79b8ff',
  magenta: '#c79bff',
  cyan: '#68d6d6',
  white: '#d7dae0',
  brightBlack: '#6b7280',
  brightRed: '#ff8e99',
  brightGreen: '#8ee7b5',
  brightYellow: '#ffe08a',
  brightBlue: '#a5d1ff',
  brightMagenta: '#ddbcff',
  brightCyan: '#95eeee',
  brightWhite: '#ffffff',
} as const;

export type TerminalViewProps = {
  sessionId: string;
  leafId: string;
};

export function TerminalView(props: TerminalViewProps): ReactElement {
  const actions = useDispatch();
  const hostRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [resuming, setResuming] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);

  useEffect(() => {
    const api = readApi();
    const host = hostRef.current;
    if (api === null || host === null) {
      setStatus({ kind: 'error', error: '터미널 브리지를 찾을 수 없습니다' });
      return;
    }
    host.innerHTML = '';
    setStatus({ kind: 'loading' });
    setResumeError(null);

    let disposed = false;
    let attachedId: string | null = null;
    let lastSeq = -1;
    let exitCode: number | null = null;
    const buffered: { terminalId: string; data: string; seq: number }[] = [];
    const exits = new Map<string, number>();
    const typed: string[] = [];

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12,
      fontFamily: layout.monoFont,
      scrollback: 5000,
      theme: THEME,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);

    const write = (data: string): void => {
      if (!disposed) term.write(data);
    };

    const unsubscribe = api.subscribe((event: PushEvent) => {
      if (disposed) return;
      if (event.type === 'terminal-exit') {
        if (attachedId !== null && event.terminalId === attachedId) {
          exitCode = event.exitCode;
          setStatus({ kind: 'ready', state: 'exited', exitCode });
        } else if (attachedId === null) {
          // attach 응답보다 exit push 가 먼저 올 수 있다. 터미널 id 를 안 뒤에 확인한다.
          exits.set(event.terminalId, event.exitCode);
        }
        return;
      }
      if (event.type !== 'terminal-data') return;
      if (attachedId === null) {
        buffered.push({ terminalId: event.terminalId, data: event.data, seq: event.seq });
        return;
      }
      if (event.terminalId !== attachedId || event.seq <= lastSeq) return;
      lastSeq = event.seq;
      write(event.data);
    });

    const inputSub = term.onData((data: string) => {
      if (disposed) return;
      if (attachedId === null) {
        typed.push(data);
        return;
      }
      void api.invoke('terminal:input', { terminalId: attachedId, data });
    });

    let raf = 0;
    const refit = (): void => {
      if (disposed || host.clientWidth === 0 || host.clientHeight === 0) return;
      try {
        fit.fit();
      } catch {
        // 숨겨진 중간 레이아웃 등으로 잴 수 없으면 다음 resize 에서 다시 맞춘다.
      }
    };
    raf = requestAnimationFrame(refit);

    const resizeSub = term.onResize(({ cols, rows }) => {
      if (attachedId !== null && !disposed) void api.invoke('terminal:resize', { terminalId: attachedId, cols, rows });
    });
    const observer = new ResizeObserver(refit);
    observer.observe(host);

    void (async (): Promise<void> => {
      refit();
      const res = await api.invoke('terminal:attach', { sessionId: props.sessionId, cols: term.cols, rows: term.rows });
      if (disposed) return;
      if (!res.ok) {
        if (res.reason === 'unknown-session') {
          actions.closeTerminalTab(props.leafId, props.sessionId);
          return;
        }
        if (res.reason === 'no-terminal' && res.error.includes('세션을 시작하지 못했습니다')) {
          setStatus({ kind: 'error', error: res.error });
          return;
        }
        setStatus({ kind: 'missing', error: res.error });
        return;
      }
      if (res.state === 'error') {
        setStatus({ kind: 'error', error: res.error ?? '세션을 시작하지 못했습니다' });
        return;
      }
      attachedId = res.terminalId;
      lastSeq = res.seq;
      write(res.snapshot);
      for (const item of buffered) {
        if (item.terminalId !== attachedId || item.seq <= lastSeq) continue;
        lastSeq = item.seq;
        write(item.data);
      }
      buffered.length = 0;
      const earlyExit = exits.get(attachedId);
      setStatus(
        earlyExit === undefined
          ? { kind: 'ready', state: res.state, exitCode: null }
          : { kind: 'ready', state: 'exited', exitCode: earlyExit },
      );
      for (const data of typed) void api.invoke('terminal:input', { terminalId: attachedId, data });
      typed.length = 0;
      void api.invoke('terminal:resize', { terminalId: attachedId, cols: term.cols, rows: term.rows });
      term.focus();
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      unsubscribe();
      inputSub.dispose();
      resizeSub.dispose();
      term.dispose();
      host.innerHTML = '';
    };
  }, [actions, attempt, props.leafId, props.sessionId]);

  const resume = async (): Promise<void> => {
    const api = readApi();
    if (api === null) return;
    setResuming(true);
    setResumeError(null);
    const result = await api.invoke('pi:send', { sessionId: props.sessionId, text: '', mode: 'resume' });
    setResuming(false);
    if (!result.ok) {
      setResumeError(result.error ?? '세션을 재개하지 못했습니다');
      return;
    }
    // 새 터미널이 기록되면 attach 부터 다시 한다.
    setAttempt((value) => value + 1);
  };

  return (
    <div
      className={cx('term', terminalStyles.term)}
      data-term={props.sessionId}
      data-term-state={status.kind === 'ready' ? (status.state === 'running' ? 'connected' : 'exited') : status.kind === 'missing' ? 'no-terminal' : status.kind === 'error' ? 'error' : 'loading'}
    >
      <div className={cx('term-host', terminalStyles.termHost)} ref={hostRef} />
      {status.kind === 'missing' ? (
        <div className={cx('term-pick', terminalStyles.termCover)}>
          <div className={cx('term-pick-msg', terminalStyles.termCoverTitle)}>세션 터미널이 없습니다</div>
          <div className={cx('dim', terminalStyles.termCoverText)}>재개하면 같은 세션을 새 터미널에서 이어 갑니다.</div>
          <Button
            label={resuming ? '재개 중…' : '재개'}
            variant="primary"
            size="sm"
            isDisabled={resuming}
            onClick={() => void resume()}
          />
          {resumeError === null ? null : <div className={cx('warn', terminalStyles.termCoverError)} role="alert">{resumeError}</div>}
        </div>
      ) : null}
      {status.kind === 'error' ? (
        <div className={cx('term-error', terminalStyles.termCover)} role="alert">
          <div className={cx('term-pick-msg', terminalStyles.termCoverTitle)}>세션을 시작하지 못했습니다</div>
          <div className={cx('warn', terminalStyles.termCoverError)} role="alert">{status.error}</div>
        </div>
      ) : null}
      {status.kind === 'ready' && status.state === 'exited' ? (
        <div className={cx('term-exit', terminalStyles.termExit)}>
          <span>세션 종료{status.exitCode === null ? '' : ` · 코드 ${String(status.exitCode)}`}</span>
        </div>
      ) : null}
    </div>
  );
}
