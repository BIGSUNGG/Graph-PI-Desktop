/**
 * 위키 저장소 회귀 테스트(계획 W1·§4.1). 필수 3종:
 *  1) 비지식 역할 쓰기 거부  2) 검색·읽기  3) 소스 변경 → stale
 * 실행: `node --test packages/harness/src/wiki/store.test.ts`
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { WikiMeta } from './page.ts';
import {
  addRequest,
  addWikiWriter,
  listRequests,
  readPage,
  resolveRequest,
  searchPages,
  stalePages,
  wikiDir,
  writePage,
} from './store.ts';

type Fixture = { data: string; repo: string };

function fixture(): Fixture {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-wiki-'));
  const data = join(base, 'data');
  const repo = join(base, 'repo');
  mkdirSync(data, { recursive: true });
  mkdirSync(join(repo, 'src'), { recursive: true });
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'src', 'auth.ts'), "export const AUTH = 'one';\n");
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'first');
  return { data, repo };
}

/** 사용자 설정과 무관하게 동작하도록 신원을 매 호출에 준다. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();
}

function head(repo: string): string {
  return git(repo, 'rev-parse', 'HEAD');
}

function meta(patch: Partial<WikiMeta> = {}): Omit<WikiMeta, 'updated' | 'updatedBy'> {
  return {
    title: '인증 흐름',
    module: 'auth',
    level: 2,
    status: 'draft',
    repo: null,
    verifiedCommit: null,
    sourceFiles: [],
    relatedPages: [],
    ...patch,
  };
}

test('비지식 역할은 페이지를 쓰거나 요청을 닫을 수 없고, 지식 관리자는 쓸 수 있다', async () => {
  const { data } = fixture();
  await addWikiWriter(data, 'p_t', 'km');

  const denied = await writePage(data, 'p_t', 'impl', 'architecture/auth.md', meta(), '본문');
  assert.equal(denied.ok, false);
  if (denied.ok) return;
  assert.equal(denied.code, 1);
  assert.equal(denied.error, '위키는 지식 관리자만 쓸 수 있습니다');
  // 거부는 아무것도 남기지 않는다 — 페이지도 log.md 도 없다.
  assert.equal(existsSync(join(wikiDir(data, 'p_t'), 'architecture', 'auth.md')), false);
  assert.equal(existsSync(join(wikiDir(data, 'p_t'), 'log.md')), false);

  const ok = await writePage(data, 'p_t', 'km', 'architecture/auth.md', meta(), '본문');
  assert.deepEqual(ok, { ok: true, path: 'architecture/auth.md' });
  const root = wikiDir(data, 'p_t');
  assert.equal(readFileSync(join(root, 'architecture', 'auth.md'), 'utf8').startsWith('---\ntitle: "인증 흐름"\n'), true);
  assert.match(readFileSync(join(root, 'index.md'), 'utf8'), /\(architecture\/auth\.md\)/);
  assert.match(readFileSync(join(root, 'log.md'), 'utf8'), /km\tarchitecture\/auth\.md\tdraft/);
  assert.equal(existsSync(join(root, 'SCHEMA.md')), true);

  const request = await addRequest(data, 'p_t', { requestedBy: 'impl', question: '왜?', reason: '모름', scope: ['src/auth.ts'] });
  const resolvedDenied = await resolveRequest(data, 'p_t', 'impl', request.id, 'architecture/auth.md', []);
  assert.equal(resolvedDenied.ok, false);
  if (resolvedDenied.ok) return;
  assert.equal(resolvedDenied.code, 1);
  assert.equal(resolvedDenied.error, '위키는 지식 관리자만 쓸 수 있습니다');
});

test('검색은 제목 일치를 먼저 내고 점수 0 페이지는 빼며, 읽기는 왕복하고 잘못된 경로는 거부한다', async () => {
  const { data } = fixture();
  await addWikiWriter(data, 'p_t', 'km');
  await writePage(data, 'p_t', 'km', 'architecture/auth.md', meta({ title: '토큰 검증' }), '토큰 검증은 서명으로 한다.');
  await writePage(data, 'p_t', 'km', 'implementation/board.md', meta({ title: '보드 그리기' }), '캔버스에 카드를 그린다.');

  const hits = await searchPages(data, 'p_t', '토큰 검증', 10);
  assert.equal(hits[0]?.path, 'architecture/auth.md');
  assert.equal(hits[0]?.title, '토큰 검증');
  assert.equal(hits[0]?.status, 'draft');
  assert.match(hits[0]?.snippet ?? '', /토큰 검증은 서명으로 한다/);
  assert.deepEqual(
    hits.map((hit) => hit.path),
    ['architecture/auth.md'],
  );
  assert.deepEqual(await searchPages(data, 'p_t', '없는단어', 10), []);

  const read = await readPage(data, 'p_t', 'architecture/auth.md');
  assert.ok(read.ok);
  if (!read.ok) return;
  assert.equal(read.page.meta.title, '토큰 검증');
  assert.equal(read.page.body, '토큰 검증은 서명으로 한다.');
  assert.equal(read.status, 'draft');
  assert.equal(read.staleReason, null);

  for (const bad of ['../x.md', 'C:/x.md', 'other/x.md']) {
    const result = await readPage(data, 'p_t', bad);
    assert.equal(result.ok, false);
  }
});

test('소스 파일이 바뀌면 verified 페이지가 stale 이 되고, 관계없는 변경은 그대로다', async () => {
  const { data, repo } = fixture();
  await addWikiWriter(data, 'p_t', 'km');
  const first = head(repo);
  const verified = meta({
    status: 'verified',
    repo,
    verifiedCommit: first,
    sourceFiles: ['src/auth.ts'],
  });
  assert.deepEqual(
    await writePage(data, 'p_t', 'km', 'architecture/auth.md', verified, 'AUTH 는 one 이다.'),
    { ok: true, path: 'architecture/auth.md' },
  );

  const before = await readPage(data, 'p_t', 'architecture/auth.md');
  assert.ok(before.ok);
  if (!before.ok) return;
  assert.equal(before.status, 'verified');

  // 관계없는 파일만 바뀌면 verified 를 유지한다.
  writeFileSync(join(repo, 'README.md'), 'readme\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'readme');
  const unrelated = await readPage(data, 'p_t', 'architecture/auth.md');
  assert.ok(unrelated.ok);
  if (!unrelated.ok) return;
  assert.equal(unrelated.status, 'verified');

  // 기준 커밋 이후 소스가 바뀌면 stale 이고 이유에 파일이 보인다.
  writeFileSync(join(repo, 'src', 'auth.ts'), "export const AUTH = 'two';\n");
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'change auth');
  const changed = await readPage(data, 'p_t', 'architecture/auth.md');
  assert.ok(changed.ok);
  if (!changed.ok) return;
  assert.equal(changed.status, 'stale');
  assert.match(changed.staleReason ?? '', /src\/auth\.ts/);
  const stale = await stalePages(data, 'p_t');
  assert.deepEqual(
    stale.map((page) => page.path),
    ['architecture/auth.md'],
  );

  // 기준 커밋을 확인할 수 없으면 stale 이고 이유가 그 문구다.
  await writePage(
    data,
    'p_t',
    'km',
    'implementation/unknown.md',
    meta({ status: 'verified', repo, verifiedCommit: 'b'.repeat(40), sourceFiles: ['src/auth.ts'] }),
    '모르는 커밋',
  );
  const unknown = await readPage(data, 'p_t', 'implementation/unknown.md');
  assert.ok(unknown.ok);
  if (!unknown.ok) return;
  assert.equal(unknown.status, 'stale');
  assert.equal(unknown.staleReason, '기준 커밋을 확인할 수 없습니다');
});

test('지식 요청은 번호가 늘고, 같은 id 의 마지막 줄이 이긴다', async () => {
  const { data } = fixture();
  await addWikiWriter(data, 'p_t', 'km');
  const one = await addRequest(data, 'p_t', { requestedBy: 'impl', question: '첫 질문', reason: '이유', scope: [] });
  const two = await addRequest(data, 'p_t', { requestedBy: 'rev', question: '둘째 질문', reason: '이유', scope: ['src/a.ts'] });
  assert.equal(one.id, 'KR-001');
  assert.equal(two.id, 'KR-002');

  await writePage(data, 'p_t', 'km', 'known-issues/why.md', meta(), '답');
  const resolved = await resolveRequest(data, 'p_t', 'km', one.id, 'known-issues/why.md', ['모르는 점']);
  assert.deepEqual(resolved, { ok: true, path: 'known-issues/why.md' });

  const missed = await resolveRequest(data, 'p_t', 'km', 'KR-999', 'known-issues/why.md', []);
  assert.equal(missed.ok, false);
  if (missed.ok) return;
  assert.equal(missed.error, '없는 지식 요청입니다: KR-999');

  const listed = await listRequests(data, 'p_t');
  assert.deepEqual(
    listed.map((request) => `${request.id}:${request.status}`),
    ['KR-001:resolved', 'KR-002:open'],
  );
  assert.equal(listed[0]?.page, 'known-issues/why.md');
  assert.deepEqual(listed[0]?.unknowns, ['모르는 점']);
});
