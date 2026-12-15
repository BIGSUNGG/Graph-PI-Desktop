import headless from '@xterm/headless';
import { SerializeAddon } from '@xterm/addon-serialize';

const { Terminal } = headless;

export type HeadlessTerminal = {
  write(data: string): void;
  flush(): Promise<void>;
  resize(cols: number, rows: number): void;
  serialize(): string;
  dispose(): void;
};

/** 메인에서 PTY 출력을 항상 해석해 두는 헤드리스 터미널. 탭 화면 복원은 직렬화로 한다. */
export function createHeadlessTerminal(opts: { cols: number; rows: number; scrollback: number }): HeadlessTerminal {
  const term = new Terminal({
    cols: opts.cols,
    rows: opts.rows,
    scrollback: opts.scrollback,
    allowProposedApi: true,
  });
  const serializer = new SerializeAddon();
  term.loadAddon(serializer);
  return {
    write: (data) => {
      term.write(data);
    },
    flush: () =>
      new Promise<void>((resolve) => {
        term.write('', () => resolve());
      }),
    resize: (cols, rows) => {
      term.resize(cols, rows);
    },
    serialize: () => serializer.serialize(),
    dispose: () => {
      term.dispose();
    },
  };
}
