import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  BLOB_ID,
  createGitRunner,
  formatAnchor,
  freshness,
  freshnessKey,
  mainBranch,
  parseAnchor,
  readBlobs,
  repoKeys,
  type Anchor,
  type CurrentEntry,
} from './anchors.ts';

const gitRunner = createGitRunner();

function gitSync(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 't@example.com' },
  });
}

async function initRepo(): Promise<string> {
  const repo = await mkdtemp(join(tmpdir(), 'wiki-anchors-'));
  gitSync(repo, 'init', '-b', 'main');
  gitSync(repo, 'config', 'user.email', 't@example.com');
  gitSync(repo, 'config', 'user.name', 'test');
  return repo;
}

async function commitFiles(repo: string, files: Record<string, string>, message: string): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    const full = join(repo, path);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, content, 'utf8');
  }
  gitSync(repo, 'add', '-A');
  gitSync(repo, 'commit', '-m', message);
}

test('parseAnchor·formatAnchor: 왕복, 기본 브랜치, 거절 형식', () => {
  const parsed = parseAnchor('graph-pi@feature/x:packages/a.ts#0123456789abcdef0123456789abcdef01234567');
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.anchor, {
    repoKey: 'graph-pi',
    branch: 'feature/x',
    path: 'packages/a.ts',
    blob: '0123456789abcdef0123456789abcdef01234567',
  });
  assert.equal(
    formatAnchor(parsed.anchor),
    'graph-pi@feature/x:packages/a.ts#0123456789abcdef0123456789abcdef01234567',
  );

  const noBranch = parseAnchor('graph-pi@src/a.ts');
  assert.equal(noBranch.ok, true);
  if (noBranch.ok) {
    assert.equal(noBranch.anchor.branch, 'main');
    assert.equal(noBranch.anchor.path, 'src/a.ts');
    assert.equal(noBranch.anchor.blob, '');
  }

  for (const bad of [
    '',
    ' no-at',
    'graph-pi@',
    'graph-pi@main:',
    'graph-pi@:a.ts',
    'graph-pi@main:/a.ts',
    'graph-pi@main:a/../b.ts',
    'graph-pi@main:a\\b.ts',
    'graph-pi@main:a.ts#short',
    'bad key@main:a.ts',
  ]) {
    assert.equal(parseAnchor(bad).ok, false, bad);
  }
  assert.equal(BLOB_ID.test('a'.repeat(40)), true);
  assert.equal(BLOB_ID.test('a'.repeat(64)), true);
  assert.equal(BLOB_ID.test('a'.repeat(39)), false);
});

test('repoKeys: basename 소문자, 중복은 -2/-3', () => {
  const keys = repoKeys([
    { path: 'C:\\work\\App' },
    { path: '/home/u/app/' },
    { path: '/x/other' },
  ]);
  assert.deepEqual(
    [...keys.entries()],
    [
      ['app', 'C:\\work\\App'],
      ['app-2', '/home/u/app/'],
      ['other', '/x/other'],
    ],
  );
});

test('mainBranch: 현재 체크아웃 브랜치 감지, 브랜치 전환, detached HEAD 실패', async () => {
  const repo = await initRepo();
  try {
    await commitFiles(repo, { 'a.txt': 'one\n' }, 'init');
    const main = await mainBranch(gitRunner, repo);
    assert.deepEqual(main, { ok: true, value: 'main' });

    gitSync(repo, 'checkout', '-b', 'feature/x');
    const feature = await mainBranch(gitRunner, repo);
    assert.deepEqual(feature, { ok: true, value: 'feature/x' });

    gitSync(repo, 'checkout', '--detach', 'HEAD');
    const detached = await mainBranch(gitRunner, repo);
    assert.equal(detached.ok, false);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test('readBlobs·freshness: 수정·되돌림·삭제·없는 경로·없는 ref 판정', async () => {
  const repo = await initRepo();
  try {
    await commitFiles(repo, { 'a.txt': 'one\n', 'dir/b.txt': 'two\n' }, 'init');
    const initial = await readBlobs(gitRunner, repo, 'refs/heads/main', ['a.txt', 'dir/b.txt', 'missing.txt']);
    assert.equal(initial.ok, true);
    if (!initial.ok) return;
    const blobA = initial.value.get('a.txt');
    const blobB = initial.value.get('dir/b.txt');
    assert.ok(blobA !== undefined && /^[0-9a-f]{40,64}$/.test(blobA));
    assert.ok(blobB !== undefined);
    if (blobA === undefined || blobB === undefined) return;
    assert.equal(initial.value.has('missing.txt'), false);
    assert.equal(blobA, gitSync(repo, 'rev-parse', 'HEAD:a.txt').trim());

    const anchorA: Anchor = { repoKey: 'repo', branch: 'main', path: 'a.txt', blob: blobA };
    const anchorB: Anchor = { repoKey: 'repo', branch: 'main', path: 'dir/b.txt', blob: blobB };
    const anchorMissing: Anchor = { repoKey: 'repo', branch: 'main', path: 'missing.txt', blob: 'f'.repeat(40) };

    const map = (blobs: Map<string, string>, anchors: Anchor[]): Map<string, CurrentEntry> => {
      const current = new Map<string, CurrentEntry>();
      for (const anchor of anchors) {
        const blob = blobs.get(anchor.path);
        if (blob !== undefined) current.set(freshnessKey(anchor), { ok: true, blob });
      }
      return current;
    };

    assert.equal(freshness([anchorA], map(initial.value, [anchorA])).state, 'fresh');
    assert.equal(freshness([anchorA, anchorB], map(initial.value, [anchorA, anchorB])).state, 'fresh');

    // 수정 → stale
    await commitFiles(repo, { 'a.txt': 'one changed\n' }, 'modify');
    let blobs = await readBlobs(gitRunner, repo, 'refs/heads/main', ['a.txt', 'dir/b.txt']);
    assert.equal(blobs.ok, true);
    if (!blobs.ok) return;
    let fresh = freshness([anchorA], map(blobs.value, [anchorA]));
    assert.equal(fresh.state, 'stale');
    assert.deepEqual(fresh.reasons.map((reason) => reason.name), ['stale']);
    assert.equal(fresh.reasons[0]?.path, 'a.txt');

    // 되돌림 → 내용이 같으므로 fresh
    await commitFiles(repo, { 'a.txt': 'one\n' }, 'revert');
    blobs = await readBlobs(gitRunner, repo, 'refs/heads/main', ['a.txt', 'dir/b.txt']);
    assert.equal(blobs.ok, true);
    if (!blobs.ok) return;
    assert.equal(freshness([anchorA], map(blobs.value, [anchorA])).state, 'fresh');

    // 삭제 → anchor-missing → stale
    gitSync(repo, 'rm', 'dir/b.txt');
    gitSync(repo, 'commit', '-m', 'delete');
    blobs = await readBlobs(gitRunner, repo, 'refs/heads/main', ['a.txt', 'dir/b.txt']);
    assert.equal(blobs.ok, true);
    if (!blobs.ok) return;
    assert.equal(blobs.value.has('dir/b.txt'), false);
    fresh = freshness([anchorB], map(blobs.value, [anchorB]));
    assert.equal(fresh.state, 'stale');
    assert.deepEqual(fresh.reasons.map((reason) => reason.name), ['anchor-missing']);

    // 없는 경로도 anchor-missing
    fresh = freshness([anchorMissing], map(blobs.value, [anchorMissing]));
    assert.equal(fresh.state, 'stale');
    assert.equal(fresh.reasons[0]?.name, 'anchor-missing');

    // 없는 ref → git 오류
    const missingRef = await readBlobs(gitRunner, repo, 'refs/heads/nope', ['a.txt']);
    assert.equal(missingRef.ok, false);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test('readBlobs: 경로가 많으면 나눠 조회한다', async () => {
  const repo = await initRepo();
  try {
    await commitFiles(repo, { 'a.txt': 'one\n' }, 'init');
    const paths = Array.from({ length: 205 }, (_, i) => `nope-${i}.txt`);
    paths.push('a.txt');
    const result = await readBlobs(gitRunner, repo, 'refs/heads/main', paths);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.size, 1);
    assert.ok(result.value.has('a.txt'));
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test('freshness: unknown 사유와 stale 우선순위, 앵커 없음', () => {
  const anchor: Anchor = { repoKey: 'r', branch: 'main', path: 'a.ts', blob: 'a'.repeat(40) };
  const unknown = new Map<string, CurrentEntry>([
    [freshnessKey(anchor), { ok: false, reason: 'ref-missing' }],
  ]);
  let result = freshness([anchor], unknown);
  assert.equal(result.state, 'unknown');
  assert.equal(result.reasons[0]?.name, 'ref-missing');

  const repoMissing = new Map<string, CurrentEntry>([
    [freshnessKey(anchor), { ok: false, reason: 'anchor-repo-missing' }],
  ]);
  assert.equal(freshness([anchor], repoMissing).state, 'unknown');

  const mainUnknown = new Map<string, CurrentEntry>([
    [freshnessKey(anchor), { ok: false, reason: 'main-unknown' }],
  ]);
  assert.equal(freshness([anchor], mainUnknown).state, 'unknown');

  const anchor2: Anchor = { ...anchor, path: 'b.ts' };
  const mixed = new Map<string, CurrentEntry>([
    [freshnessKey(anchor), { ok: false, reason: 'ref-missing' }],
    [freshnessKey(anchor2), { ok: true, blob: 'b'.repeat(40) }],
  ]);
  assert.equal(freshness([anchor, anchor2], mixed).state, 'stale');

  assert.equal(freshness([], new Map()).state, 'fresh');
});
