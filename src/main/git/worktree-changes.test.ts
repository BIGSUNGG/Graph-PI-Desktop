import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { directoryState, git, gitEntryState, gitFailure, gitResultOf, NOT_A_GIT_WORKTREE, worktreeChanges } from './worktree-changes.ts';
import type { DirectoryState, GitEntryState, GitOptions, GitResult, WorktreeChangesDeps } from './worktree-changes.ts';

/** 폴더 상태·.git 상태·git 결과를 정해 둔 가짜. 불린 git 인자와 옵션을 기록한다. */
function fakeDeps(
  folder: DirectoryState,
  status: GitResult,
  dotGit: GitEntryState = { kind: 'present' },
): WorktreeChangesDeps & { gitCalls: (readonly string[])[]; gitOptions: (GitOptions | undefined)[] } {
  const gitCalls: (readonly string[])[] = [];
  const gitOptions: (GitOptions | undefined)[] = [];
  return {
    gitCalls,
    gitOptions,
    directoryState: async () => folder,
    gitEntryState: async () => dotGit,
    git: async (args, options) => {
      gitCalls.push(args);
      gitOptions.push(options);
      return status;
    },
  };
}

const OK = (stdout: string): GitResult => ({ code: 0, stdout, stderr: '' });

test('worktreeChanges: porcelain 출력이 비어 있으면 clean, 있으면 dirty', async () => {
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'directory' }, OK(''))), { kind: 'clean' });
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'directory' }, OK('\n  \n'))), { kind: 'clean' });
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'directory' }, OK('?? new.txt\n'))), { kind: 'dirty' });
});

test('worktreeChanges: 폴더가 없으면 absent 이고 git 을 부르지 않는다', async () => {
  const deps = fakeDeps({ kind: 'absent' }, OK('?? never.txt'));
  assert.deepEqual(await worktreeChanges('C:/gone', deps), { kind: 'absent' });
  assert.deepEqual(deps.gitCalls, []);
});

test('worktreeChanges: 폴더를 읽지 못하면 깨끗하다고 읽지 않고 unchecked(사유 그대로), git 도 부르지 않는다', async () => {
  const deps = fakeDeps({ kind: 'unreadable', reason: 'EACCES: permission denied' }, OK(''));
  assert.deepEqual(await worktreeChanges('C:/locked', deps), { kind: 'unchecked', reason: 'EACCES: permission denied' });
  assert.deepEqual(deps.gitCalls, []);
});

test('worktreeChanges: 폴더에 .git 이 없으면 git 을 부르지 않고 unchecked 다(위쪽 저장소를 읽지 않는다)', async () => {
  const deps = fakeDeps({ kind: 'directory' }, OK('?? from-a-parent-repo.txt'), { kind: 'absent' });
  assert.deepEqual(await worktreeChanges('C:/w', deps), { kind: 'unchecked', reason: NOT_A_GIT_WORKTREE });
  assert.deepEqual(deps.gitCalls, []);
  // .git 을 읽지 못하면 있는 것으로도 없는 것으로도 보지 않고 그 사유로 unchecked.
  const locked = fakeDeps({ kind: 'directory' }, OK(''), { kind: 'unreadable', reason: 'EACCES: permission denied' });
  assert.deepEqual(await worktreeChanges('C:/w', locked), { kind: 'unchecked', reason: 'EACCES: permission denied' });
  assert.deepEqual(locked.gitCalls, []);
  // 폴더 자체가 없으면 .git 을 보기 전에 absent.
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'absent' }, OK(''), { kind: 'absent' })), { kind: 'absent' });
});

test('worktreeChanges: git 이 실패하면 unchecked 이고 stdout 에 변경이 있어도 dirty 로 읽지 않는다', async () => {
  const failed: GitResult = { code: 128, stdout: '?? x', stderr: 'fatal: not a git repository\n' };
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'directory' }, failed)), { kind: 'unchecked', reason: 'git: fatal: not a git repository' });
  // stderr 가 비어 있으면 종료 코드를 사유로 쓴다.
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'directory' }, { code: 3, stdout: '', stderr: '' })), {
    kind: 'unchecked',
    reason: 'git: 종료 코드 3',
  });
  // git 을 실행하지 못한 경우(없음·타임아웃)는 code -1 이고 사유는 래퍼가 stderr 에 적는다. 적지 못한 code -1 은 일반 문구다.
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'directory' }, { code: -1, stdout: '', stderr: '시간 초과(15초)' })), {
    kind: 'unchecked',
    reason: '시간 초과(15초)',
  });
  assert.deepEqual(await worktreeChanges('C:/w', fakeDeps({ kind: 'directory' }, { code: -1, stdout: '', stderr: '' })), {
    kind: 'unchecked',
    reason: 'git 을 실행하지 못했습니다',
  });
});

test('worktreeChanges: 사용자 git 설정에 흔들리지 않도록 추적하지 않는 파일·서브모듈 변경을 명시해 센다', async () => {
  const deps = fakeDeps({ kind: 'directory' }, OK(''));
  await worktreeChanges('C:/some/wt', deps);
  assert.deepEqual(deps.gitCalls, [['-C', 'C:/some/wt', 'status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none']]);
});

test('worktreeChanges: git 이 위쪽 저장소로 올라가지 못하고 index.lock 을 잡지 않도록 부모 폴더 천장과 optional locks 를 넘긴다', async () => {
  const deps = fakeDeps({ kind: 'directory' }, OK(''));
  await worktreeChanges(join('C:/some', 'wt'), deps);
  assert.deepEqual(deps.gitOptions, [{ ceiling: resolve(dirname(join('C:/some', 'wt'))), optionalLocks: true }]);
});

test('worktreeChanges: 중단 신호를 받으면 git 에 그대로 넘긴다(앱 종료 때 git 을 끝내도록)', async () => {
  const deps = fakeDeps({ kind: 'directory' }, OK(''));
  const controller = new AbortController();
  await worktreeChanges(join('C:/some', 'wt'), deps, controller.signal);
  assert.equal(deps.gitOptions[0]?.signal, controller.signal);
});

test('실제 git 래퍼: 중단된 신호면 git 을 끝내고 깨끗하다고 읽지 않도록 code -1 과 사유 `취소됨` 을 돌려준다', async () => {
  const controller = new AbortController();
  controller.abort();
  const result = await git(['--version'], { signal: controller.signal });
  assert.equal(result.code, -1);
  assert.equal(gitFailure(result), '취소됨');
});

test('실제 git: 추적하지 않는 파일은 dirty, 비어 있는 저장소는 clean, .git 이 없는 폴더는 위쪽 저장소와 무관하게 unchecked, 없는 폴더는 absent', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gpd-wtchg-')));
  try {
    const repo = join(root, 'repo');
    mkdirSync(repo);
    execFileSync('git', ['init', '-q'], { cwd: repo, windowsHide: true });
    assert.deepEqual(await worktreeChanges(repo), { kind: 'clean' });
    writeFileSync(join(repo, 'new.txt'), 'x');
    assert.deepEqual(await worktreeChanges(repo), { kind: 'dirty' });

    // 저장소 안쪽 폴더는 git 이 위로 올라가 repo 를 찾지만 .git 이 없으므로 읽지 않는다. OS 임시 폴더 위쪽 환경에 기대지 않는다.
    const inner = join(repo, 'inner');
    mkdirSync(inner);
    assert.deepEqual(await worktreeChanges(inner), { kind: 'unchecked', reason: NOT_A_GIT_WORKTREE });
    const plain = join(root, 'plain');
    mkdirSync(plain);
    assert.deepEqual(await worktreeChanges(plain), { kind: 'unchecked', reason: NOT_A_GIT_WORKTREE });

    assert.deepEqual(await worktreeChanges(join(root, 'nope')), { kind: 'absent' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('실제 git(N5): .git 이 비어 있는 폴더는 위쪽 저장소가 깨끗해도 clean 이 아니라 unchecked 다', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gpd-wtchg-ceil-')));
  try {
    const outer = join(root, 'outer');
    const sub = join(outer, 'sub');
    mkdirSync(join(sub, '.git'), { recursive: true });
    writeFileSync(join(sub, 'u.txt'), 'precious');
    writeFileSync(join(outer, '.gitignore'), 'sub/\n');
    const run = (...args: string[]): string =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: outer, encoding: 'utf8', windowsHide: true });
    run('init', '-q');
    run('add', '.');
    run('commit', '-q', '-m', 'init');
    // 천장이 없으면 git 이 outer 를 찾아 무시된 sub/ 를 보고 "변경 없음" 으로 끝난다(재현 조건 확인).
    assert.equal(run('-C', sub, 'status', '--porcelain').trim(), '');
    const result = await worktreeChanges(sub);
    assert.equal(result.kind, 'unchecked');
    assert.match(result.kind === 'unchecked' ? result.reason : '', /not a git repository/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('실제 git: status.showUntrackedFiles=no 설정이 있어도 추적하지 않는 파일은 dirty 다', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gpd-wtchg-cfg-')));
  try {
    const repo = join(root, 'repo');
    mkdirSync(repo);
    execFileSync('git', ['init', '-q'], { cwd: repo, windowsHide: true });
    execFileSync('git', ['config', 'status.showUntrackedFiles', 'no'], { cwd: repo, windowsHide: true });
    writeFileSync(join(repo, 'new.txt'), 'x');
    // 설정이 실제로 적용되는지 먼저 확인한다(인자 없이 부르는 git status 는 이 파일을 세지 않는다).
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8', windowsHide: true }).trim(), '');
    assert.deepEqual(await worktreeChanges(repo), { kind: 'dirty' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('실제 git: git worktree add 로 만든 워크트리는 천장이 있어도 추적하지 않는 파일이 없으면 clean, 있으면 dirty 다', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gpd-wtchg-wt-')));
  try {
    const repo = join(root, 'repo');
    mkdirSync(repo);
    const run = (cwd: string, ...args: string[]): void => {
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, windowsHide: true });
    };
    run(repo, 'init', '-q');
    writeFileSync(join(repo, 'a.txt'), 'a');
    run(repo, 'add', '.');
    run(repo, 'commit', '-q', '-m', 'init');
    const wt = join(root, 'wt');
    run(repo, 'worktree', 'add', '-q', '-b', 'feat/x', wt);
    assert.deepEqual(await gitEntryState(wt), { kind: 'present' });
    assert.deepEqual(await worktreeChanges(wt), { kind: 'clean' });
    writeFileSync(join(wt, 'dirty.txt'), 'x');
    assert.deepEqual(await worktreeChanges(wt), { kind: 'dirty' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('gitEntryState: 파일·폴더 모두 있음, 없으면 absent, 그 밖의 stat 오류는 unreadable 이다', async () => {
  const isDirectory = (value: boolean) => async () => ({ isDirectory: () => value });
  assert.deepEqual(await gitEntryState('C:/w', isDirectory(true)), { kind: 'present' });
  assert.deepEqual(await gitEntryState('C:/w', isDirectory(false)), { kind: 'present' });
  const paths: string[] = [];
  await gitEntryState('C:/w', async (path) => (paths.push(path), { isDirectory: () => true }));
  assert.deepEqual(paths, [join('C:/w', '.git')]);
  assert.deepEqual(await gitEntryState('C:/w', () => Promise.reject(Object.assign(new Error('nope'), { code: 'ENOENT' }))), { kind: 'absent' });
  assert.deepEqual(await gitEntryState('C:/w', () => Promise.reject(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }))), {
    kind: 'unreadable',
    reason: 'EACCES: permission denied',
  });
});

test('gitResultOf: 시간 초과·실행 파일 없음은 명령줄 없이 짧은 사유로, 종료 코드 실패는 stderr 를 그대로 둔다', () => {
  const commandLine = 'Command failed: git -C C:/very/long/path status --porcelain';
  assert.deepEqual(gitResultOf(null, 'out', ''), { code: 0, stdout: 'out', stderr: '' });
  assert.deepEqual(gitResultOf(Object.assign(new Error(commandLine), { killed: true, signal: 'SIGTERM', code: null }), '', ''), {
    code: -1,
    stdout: '',
    stderr: '시간 초과(15초)',
  });
  // maxBuffer 초과도 Node 가 자식을 SIGTERM 으로 죽이고 killed 를 세우지만 시간 초과가 아니다(N4).
  assert.deepEqual(
    gitResultOf(Object.assign(new Error('stdout maxBuffer length exceeded'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', killed: true, signal: 'SIGTERM' }), 'partial', ''),
    { code: -1, stdout: 'partial', stderr: 'git 출력이 너무 큽니다' },
  );
  // 시간 초과가 아닌 신호(외부에서 죽임)는 신호 이름을 밝힌다. killed 가 아니면 SIGTERM 이어도 시간 초과가 아니다.
  assert.deepEqual(gitResultOf(Object.assign(new Error(commandLine), { signal: 'SIGKILL', code: null }), '', ''), { code: -1, stdout: '', stderr: '신호로 종료됨(SIGKILL)' });
  assert.deepEqual(gitResultOf(Object.assign(new Error(commandLine), { killed: false, signal: 'SIGTERM', code: null }), '', ''), {
    code: -1,
    stdout: '',
    stderr: '신호로 종료됨(SIGTERM)',
  });
  assert.deepEqual(gitResultOf(Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }), '', ''), { code: -1, stdout: '', stderr: 'git 을 찾지 못했습니다' });
  // 종료 코드가 있으면 error.message(명령줄 전체)를 쓰지 않고 stderr 그대로.
  assert.deepEqual(gitResultOf(Object.assign(new Error(commandLine), { code: 128 }), '', 'fatal: bad\n'), { code: 128, stdout: '', stderr: 'fatal: bad\n' });
  assert.deepEqual(gitResultOf(Object.assign(new Error(commandLine), { code: 128 }), '', ''), { code: 128, stdout: '', stderr: '' });
  // 그 밖의 실행 실패(EACCES 등)는 code -1, 사유 없음.
  assert.deepEqual(gitResultOf(Object.assign(new Error('spawn git EACCES'), { code: 'EACCES' }), '', ''), { code: -1, stdout: '', stderr: '' });
});

test('gitFailure: 실행하지 못했으면 래퍼의 사유 그대로, 종료 코드 실패는 git: + stderr 첫 줄(없으면 종료 코드)', () => {
  assert.equal(gitFailure({ code: -1, stdout: '', stderr: '시간 초과(15초)' }), '시간 초과(15초)');
  assert.equal(gitFailure({ code: -1, stdout: '', stderr: 'git 을 찾지 못했습니다' }), 'git 을 찾지 못했습니다');
  assert.equal(gitFailure({ code: -1, stdout: '', stderr: '' }), 'git 을 실행하지 못했습니다');
  assert.equal(gitFailure({ code: 128, stdout: '', stderr: '\nfatal: not a git repository\nsecond line\n' }), 'git: fatal: not a git repository');
  assert.equal(gitFailure({ code: 3, stdout: '', stderr: '  \n' }), 'git: 종료 코드 3');
});

test('실제 git 래퍼: 종료 코드로 실패하면 사유는 stderr 첫 줄 한 줄이고 명령줄을 담지 않는다', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gpd-gitwrap-')));
  try {
    const result = await git(['-C', join(root, 'no-such-folder'), 'status', '--porcelain']);
    assert.notEqual(result.code, 0);
    assert.notEqual(result.code, -1, 'git 이 실행돼 종료 코드를 돌려줘야 한다');
    const reason = gitFailure(result);
    assert.match(reason, /^git: /);
    assert.equal(reason.includes('\n'), false);
    assert.equal(reason.includes('Command failed'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('directoryState: 없는 폴더만 absent 이고 그 밖의 stat 오류는 unreadable 이다', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gpd-dirstate-')));
  try {
    writeFileSync(join(root, 'a.txt'), 'a');
    assert.deepEqual(await directoryState(root), { kind: 'directory' });
    assert.deepEqual(await directoryState(join(root, 'nope')), { kind: 'absent' });
    assert.deepEqual(await directoryState(join(root, 'a.txt')), { kind: 'absent' });
    const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    assert.deepEqual(await directoryState(root, () => Promise.reject(denied)), { kind: 'unreadable', reason: 'EACCES: permission denied' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
