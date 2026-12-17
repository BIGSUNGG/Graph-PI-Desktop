import assert from 'node:assert/strict';
import test from 'node:test';
import type { IPty } from 'node-pty';
import {
  createTerminalManager,
  isNotWritableError,
  isStaleHandleError,
  type TerminalManagerDeps,
} from './manager.ts';

type SpawnFn = TerminalManagerDeps['spawn'];

class FakePty {
  pid = 4242;
  cols = 0;
  rows = 0;
  written: string[] = [];
  resized: Array<[number, number]> = [];
  kills = 0;
  private dataCb: ((data: string) => void) | null = null;
  private exitCb: ((event: { exitCode: number }) => void) | null = null;

  onData(cb: (data: string) => void): { dispose(): void } {
    this.dataCb = cb;
    return { dispose: () => undefined };
  }

  onExit(cb: (event: { exitCode: number }) => void): { dispose(): void } {
    this.exitCb = cb;
    return { dispose: () => undefined };
  }

  write(data: string): void {
    this.written.push(data);
  }

  resize(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;
    this.resized.push([cols, rows]);
  }

  kill(): void {
    this.kills += 1;
  }

  emitData(data: string): void {
    this.dataCb?.(data);
  }

  exit(exitCode: number): void {
    this.exitCb?.({ exitCode });
  }
}

function fakeSpawn(): {
  spawn: SpawnFn;
  calls: Array<{ file: string; args: string[]; options: Record<string, unknown> }>;
  ptys: FakePty[];
} {
  const calls: Array<{ file: string; args: string[]; options: Record<string, unknown> }> = [];
  const ptys: FakePty[] = [];
  const spawn = ((file: string, args: string[], options: Record<string, unknown>) => {
    const pty = new FakePty();
    calls.push({ file, args, options });
    ptys.push(pty);
    return pty as unknown as IPty;
  }) as unknown as SpawnFn;
  return { spawn, calls, ptys };
}

const baseReq = {
  cwd: 'C:/work',
  title: '테스트',
  command: 'echo hello',
  shell: 'powershell.exe',
  cols: 80,
  rows: 24,
};

test('터미널 생성: id·정보·세션 최신 순서와 spawn 인자', () => {
  const fake = fakeSpawn();
  const manager = createTerminalManager({ spawn: fake.spawn, env: { PATH: 'x' } });
  const first = manager.create({ ...baseReq, sessionId: 's1' });
  const second = manager.create({ ...baseReq, sessionId: 's1', title: '둘째' });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  if (!first.ok || !second.ok) return;

  assert.match(first.result.terminalId, /^term_[0-9a-f]{8}$/);
  assert.notEqual(first.result.terminalId, second.result.terminalId);
  assert.equal(fake.calls.length, 2);
  const call = fake.calls[0]!;
  assert.equal(call.file, 'powershell.exe');
  assert.deepEqual(call.args.slice(0, 2), ['-NoLogo', '-Command']);
  assert.equal(call.args[2], 'echo hello');
  assert.equal(call.options['name'], 'xterm-256color');
  assert.equal((call.options['env'] as Record<string, unknown>)['TERM'], 'xterm-256color');

  assert.equal(manager.get(first.result.terminalId)?.sessionId, 's1');
  assert.equal(manager.bySession('s1')?.id, second.result.terminalId);
  assert.equal(manager.bySession('missing'), null);
  assert.equal(manager.list().length, 2);
  assert.equal(manager.get('nope'), null);
});

test('터미널 출력: seq 누적·onData·attach 스냅샷과 종료 후 화면 유지', async () => {
  const fake = fakeSpawn();
  const manager = createTerminalManager({ spawn: fake.spawn });
  const created = manager.create({ ...baseReq, sessionId: 's2' });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const id = created.result.terminalId;
  const pty = fake.ptys[0]!;
  const data: Array<[string, string, number]> = [];
  const exits: Array<[string, number]> = [];
  manager.onData((terminalId, chunk, seq) => data.push([terminalId, chunk, seq]));
  manager.onExit((terminalId, code) => exits.push([terminalId, code]));

  pty.emitData('hello');
  pty.emitData(' world');
  assert.deepEqual(data, [
    [id, 'hello', 5],
    [id, ' world', 11],
  ]);
  const attached = await manager.attach(id);
  assert.equal(attached.ok, true);
  if (!attached.ok) return;
  assert.equal(attached.result.state, 'running');
  assert.equal(attached.result.seq, 11);
  assert.match(attached.result.snapshot, /hello/);
  assert.match(attached.result.snapshot, /world/);

  pty.exit(7);
  assert.deepEqual(exits, [[id, 7]]);
  assert.equal(manager.get(id)?.state, 'exited');
  assert.equal(manager.get(id)?.exitCode, 7);
  const afterExit = await manager.attach(id);
  assert.equal(afterExit.ok, true);
  if (!afterExit.ok) return;
  assert.equal(afterExit.result.state, 'exited');
  assert.equal(afterExit.result.seq, 11);
  assert.match(afterExit.result.snapshot, /hello/);
});

test('터미널 입력: sendPrompt 지연 제출·줄바꿈 거부·종료/없는 핸들 오류', async () => {
  const fake = fakeSpawn();
  const manager = createTerminalManager({ spawn: fake.spawn, submitDelayMs: 5 });
  const created = manager.create(baseReq);
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const id = created.result.terminalId;
  const pty = fake.ptys[0]!;

  const sent = await manager.sendPrompt(id, '한 줄');
  assert.deepEqual(sent, { ok: true, result: undefined });
  assert.deepEqual(pty.written, ['한 줄', '\r']);
  const bad = await manager.sendPrompt(id, 'a\nb');
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.error, 'terminal_bad_text');
  assert.deepEqual(pty.written, ['한 줄', '\r']);

  const missing = manager.write('missing', 'x');
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.error, 'terminal_not_found');
    assert.equal(isStaleHandleError(missing.error), true);
    assert.equal(isNotWritableError(missing.error), false);
  }

  pty.exit(1);
  const exited = manager.write(id, 'x');
  assert.equal(exited.ok, false);
  if (!exited.ok) {
    assert.equal(exited.error, 'terminal_exited');
    assert.equal(isNotWritableError(exited.error), true);
    assert.equal(isStaleHandleError(exited.error), false);
  }
  const sendExited = await manager.sendPrompt(id, 'x');
  assert.equal(sendExited.ok, false);
  if (!sendExited.ok) assert.equal(sendExited.error, 'terminal_exited');
});

test('터미널 resize·close·dispose·spawn 실패', async () => {
  const fake = fakeSpawn();
  const manager = createTerminalManager({ spawn: fake.spawn });
  const first = manager.create(baseReq);
  const second = manager.create(baseReq);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  if (!first.ok || !second.ok) return;
  const id1 = first.result.terminalId;
  const id2 = second.result.terminalId;

  assert.deepEqual(manager.resize(id1, 100, 40), { ok: true, result: undefined });
  assert.deepEqual(fake.ptys[0]!.resized, [[100, 40]]);
  assert.equal(manager.resize(id1, 0, 40).ok, false);
  assert.equal(manager.resize('missing', 10, 10).ok, false);

  const closing = manager.close(id1);
  assert.equal(manager.get(id1)?.state, 'running');
  fake.ptys[0]!.exit(0);
  assert.deepEqual(await closing, { ok: true, result: undefined });
  assert.equal(fake.ptys[0]!.kills, 1);
  assert.equal(manager.get(id1)?.state, 'exited');
  assert.deepEqual(await manager.close(id1), { ok: true, result: undefined });
  assert.equal(fake.ptys[0]!.kills, 1);

  manager.dispose();
  assert.equal(fake.ptys[1]!.kills, 1);
  assert.equal(manager.get(id2)?.state, 'exited');

  const failing = createTerminalManager({
    spawn: (() => {
      throw new Error('실행 파일 없음');
    }) as unknown as SpawnFn,
  });
  const failed = failing.create(baseReq);
  assert.equal(failed.ok, false);
  if (!failed.ok) assert.match(failed.error, /실행 파일 없음/);
});

test('터미널 close: 프로세스 트리 종료를 기다리고 종료 전에는 상태가 running 이다', async () => {
  const fake = fakeSpawn();
  const treeKills: number[] = [];
  const manager = createTerminalManager({
    spawn: fake.spawn,
    killTree: async (pid) => {
      treeKills.push(pid);
    },
  });
  const created = manager.create(baseReq);
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const id = created.result.terminalId;
  const pty = fake.ptys[0]!;
  let settled = false;
  const closing = manager.close(id).then((result) => {
    settled = true;
    return result;
  });
  await Promise.resolve();
  assert.deepEqual(treeKills, [4242]);
  assert.equal(settled, false);
  assert.equal(manager.get(id)?.state, 'running');

  pty.exit(0);
  assert.deepEqual(await closing, { ok: true, result: undefined });
  assert.equal(pty.kills, 1);
  assert.equal(manager.get(id)?.state, 'exited');
});

test('오류 터미널: PTY 없이 error 상태와 사유를 유지하고 입력·resize 를 거부한다', async () => {
  const manager = createTerminalManager({ spawn: fakeSpawn().spawn });
  const made = manager.createError({ cwd: 'C:/work', title: '시작 실패', error: 'Node.js를 찾을 수 없습니다', sessionId: 's-err' });
  assert.equal(made.ok, true);
  if (!made.ok) return;
  const id = made.result.terminalId;
  const info = manager.get(id);
  assert.equal(info?.state, 'error');
  assert.equal(info?.error, 'Node.js를 찾을 수 없습니다');
  assert.equal(manager.bySession('s-err')?.id, id);
  assert.deepEqual(manager.write(id, 'x'), { ok: false, error: 'terminal_error' });
  assert.deepEqual(manager.resize(id, 80, 24), { ok: false, error: 'terminal_error' });
  const attached = await manager.attach(id);
  assert.deepEqual(attached, {
    ok: true,
    result: { state: 'error', snapshot: '', seq: 0, error: 'Node.js를 찾을 수 없습니다' },
  });
  assert.deepEqual(await manager.close(id), { ok: true, result: undefined });
  manager.dispose();
  assert.equal(manager.get(id)?.state, 'error');
});
