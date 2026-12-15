import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import type { GitRunner } from './anchors.ts';
import type { Embedder } from './embed.ts';
import { readEvents } from './events.ts';
import { WikiSearchIndex } from './search.ts';
import {
  addWikiWriter,
  appendGroupEvent,
  createWikiStore,
  ensureV2,
  isReflected,
  isWikiWriter,
  WIKI_WRITER_ONLY,
} from './store.ts';
import type { WriteInput } from './store.ts';

type FakeRepo = { main: string; branches: Record<string, Record<string, string>> };

function fakeGit(repos: Record<string, FakeRepo>): GitRunner {
  return async (repo, args) => {
    const state = repos[repo];
    if (state === undefined) return { ok: false, error: `unknown repo ${repo}` };
    if (args[0] === 'symbolic-ref') {
      return state.main === ''
        ? { ok: false, error: 'detached HEAD' }
        : { ok: true, value: `${state.main}\n` };
    }
    if (args[0] === 'ls-tree') {
      const ref = args[2] ?? '';
      const start = args.indexOf('--');
      const paths = start < 0 ? [] : args.slice(start + 1);
      const branch = ref.replace(/^refs\/heads\//, '');
      const files = state.branches[branch];
      if (files === undefined) return { ok: false, error: `bad ref ${ref}` };
      const lines = paths
        .filter((path) => path in files)
        .map((path) => `100644 blob ${files[path]}\t${path}`)
        .join('\0');
      return { ok: true, value: lines };
    }
    return { ok: false, error: `unexpected git args ${args.join(' ')}` };
  };
}

const BLOB_A = 'a'.repeat(40);
const BLOB_B = 'b'.repeat(40);
const auth = { sessionId: 'sess-k', role: 'knowledge' };
const nonKnowledge = { sessionId: 'sess-h', role: 'hub' };
const missingWriter = { sessionId: 'sess-other', role: 'knowledge' };

function termBody(link = 'other-page'): string {
  return [
    '## 정의',
    '프로젝트 지식을 한곳에 적어 두는 위키 페이지다.',
    '',
    '## 쓰는 곳',
    `- [[${link}]] 에서 쓰인다.`,
    '',
    '## 근거',
    '- 확인한 내용만 적는다.',
  ].join('\n');
}

function baseWrite(overrides: Partial<WriteInput> = {}): WriteInput {
  return {
    slug: 'alpha',
    baseRevision: 0,
    title: '알파 페이지',
    kind: 'term',
    summary: '알파 페이지는 테스트용 위키 페이지의 정의를 담는다.',
    body: termBody(),
    reason: '테스트 작성',
    ...overrides,
  };
}

async function setupRoot(opts: { repos?: Record<string, FakeRepo>; embedder?: () => Promise<Embedder | null>; withRoot?: boolean } = {}) {
  const tmp = await mkdtemp(join(tmpdir(), 'wiki-store-'));
  const project = join(tmp, 'project');
  const dir = join(project, 'root', 'wiki');
  await mkdir(dir, { recursive: true });
  const repos = opts.repos ?? { '/repos/app': { main: 'main', branches: { main: { 'src/a.ts': BLOB_A } } } };
  const store = createWikiStore({
    dir,
    scope: 'root',
    repos: [{ key: 'app', path: '/repos/app' }],
    git: fakeGit(repos),
    embedder: opts.embedder ?? (async () => null),
  });
  await addWikiWriter(dir, auth.sessionId);
  return { tmp, project, dir, store, repos };
}

async function setupGroup(opts: { embedder?: () => Promise<Embedder | null> } = {}) {
  const root = await setupRoot({ embedder: opts.embedder });
  const groupFolder = join(root.project, 'group_로그인');
  const dir = join(groupFolder, 'wiki');
  await mkdir(dir, { recursive: true });
  const group = createWikiStore({
    dir,
    scope: 'group',
    repos: [{ key: 'app', path: '/repos/app' }],
    git: fakeGit(root.repos),
    embedder: opts.embedder ?? (async () => null),
    rootDir: root.dir,
  });
  await addWikiWriter(dir, auth.sessionId);
  return { ...root, groupDir: dir, group };
}

function fakeEmbedder(model = 'fake', dim = 4): Embedder {
  return {
    model,
    dim,
    async embed(texts, kind) {
      return texts.map((text) => {
        const vec = new Float32Array(dim);
        for (let i = 0; i < text.length; i += 1) vec[i % dim]! += text.charCodeAt(i) % 7;
        if (kind === 'query') vec[0]! += 0.5;
        let norm = 0;
        for (const x of vec) norm += x * x;
        norm = Math.sqrt(norm) || 1;
        for (let i = 0; i < dim; i += 1) vec[i]! /= norm;
        return vec;
      });
    },
    async close() {},
  };
}

// ── 작성자 ──────────────────────────────────────────────────────

test('작성자 목록: addWikiWriter 는 중복 없이 등록하고 isWikiWriter 가 확인한다', async () => {
  const { dir } = await setupRoot();
  assert.equal(await isWikiWriter(dir, auth.sessionId), true);
  assert.equal(await isWikiWriter(dir, 'nobody'), false);
  await addWikiWriter(dir, 'nobody');
  await addWikiWriter(dir, 'nobody');
  const raw = await readFile(join(dir, '.wiki', 'writers.json'), 'utf8');
  assert.deepEqual(JSON.parse(raw), [auth.sessionId, 'nobody']);
});

test('쓰기 권한: 비지식 역할과 등록되지 않은 세션은 WIKI_WRITER_ONLY 로 거절한다', async () => {
  const { dir, store } = await setupRoot();
  const hub = await store.write(baseWrite({ slug: 'one' }), nonKnowledge);
  assert.equal(hub.ok, false);
  if (!hub.ok) assert.equal(hub.error, WIKI_WRITER_ONLY);
  const other = await store.write(baseWrite({ slug: 'one' }), missingWriter);
  assert.equal(other.ok, false);
  if (!other.ok) assert.equal(other.error, WIKI_WRITER_ONLY);
  const events = await readEvents(dir);
  assert.equal(events.length, 0);
});

// ── write / archive / history ──────────────────────────────────

test('write: 새 페이지는 rev 1, 사건과 파일을 남기고 update 는 스냅숏과 rev 를 올린다', async () => {
  const { dir, store } = await setupRoot();
  const first = await store.write(baseWrite({ slug: 'alpha' }), auth);
  assert.equal(first.ok, true);
  if (first.ok) assert.equal(first.value.revision, 1);
  const file = join(dir, 'pages', 'alpha.md');
  assert.match(await readFile(file, 'utf8'), /revision: 1/);

  const second = await store.write(
    baseWrite({ slug: 'alpha', baseRevision: 1, title: '알파 페이지 수정', reason: '수정' }),
    auth,
  );
  assert.equal(second.ok, true);
  if (second.ok) assert.equal(second.value.revision, 2);
  assert.match(await readFile(join(dir, '.wiki', 'history', 'alpha', '1.md'), 'utf8'), /revision: 1/);
  const events = await readEvents(dir);
  assert.equal(events.length, 2);
  assert.equal(events[0]?.type, 'write');
  if (events[0]?.type === 'write') {
    assert.equal(events[0].prevRevision, null);
    assert.equal(events[0].by.sessionId, auth.sessionId);
    assert.equal(events[0].reason, '테스트 작성');
  }
  const history = await store.history('alpha');
  assert.equal(history.ok, true);
  if (history.ok) assert.deepEqual(history.value.map((entry) => entry.rev), [1, 2]);
});

test('write: base-revision 충돌은 conflict rev=<현재> 로 거절하고 덮어쓰지 않는다', async () => {
  const { dir, store } = await setupRoot();
  await store.write(baseWrite({ slug: 'alpha' }), auth);
  const before = await readFile(join(dir, 'pages', 'alpha.md'), 'utf8');
  const conflict = await store.write(baseWrite({ slug: 'alpha', baseRevision: 0 }), auth);
  assert.equal(conflict.ok, false);
  if (!conflict.ok) {
    assert.equal(conflict.error, 'conflict rev=1');
    assert.equal(conflict.code, 1);
  }
  assert.equal(await readFile(join(dir, 'pages', 'alpha.md'), 'utf8'), before);
  assert.equal((await readEvents(dir)).length, 1);
});

test('write: E 규칙 위반은 exit 2 로 거절하고 페이지·사건을 쓰지 않는다', async () => {
  const { dir, store } = await setupRoot();
  const bad = await store.write(
    baseWrite({ slug: 'bad', body: '## 정의\n\n## 쓰는 곳\n없음\n\n## 근거\n없음' }),
    auth,
  );
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.equal(bad.code, 2);
    assert.match(bad.error, /필수 절이 비어 있습니다/);
  }
  const placeholder = await store.write(
    baseWrite({ slug: 'bad2', body: termBody().replace('프로젝트 지식을 한곳에 적어 두는 위키 페이지다.', '<정의를 적는다>') }),
    auth,
  );
  assert.equal(placeholder.ok, false);
  if (!placeholder.ok) {
    assert.equal(placeholder.code, 2);
    assert.match(placeholder.error, /자리표시자/);
  }
  assert.equal((await readEvents(dir)).length, 0);
});

test('write: verified 는 앵커가 없으면 거절하고, 앵커는 git blob 으로 채워진다', async () => {
  const { store } = await setupRoot();
  const noAnchor = await store.write(baseWrite({ slug: 'v1', status: 'verified' }), auth);
  assert.equal(noAnchor.ok, false);
  if (!noAnchor.ok) assert.match(noAnchor.error, /verified 페이지는 앵커가 하나 이상/);

  const withAnchor = await store.write(
    baseWrite({ slug: 'v2', status: 'verified', anchors: ['app@main:src/a.ts'] }),
    auth,
  );
  assert.equal(withAnchor.ok, true);
  if (withAnchor.ok) {
    const read = await store.read('v2');
    assert.equal(read.ok, true);
    if (read.ok) {
      assert.deepEqual(
        read.value.page.anchors.map((anchor) => [anchor.repoKey, anchor.branch, anchor.path, anchor.blob]),
        [['app', 'main', 'src/a.ts', BLOB_A]],
      );
    }
  }
});

test('write: 브랜치를 생략하면 메인 브랜치를 쓰고 Root 에서 비메인 브랜치는 E 로 거절한다', async () => {
  const repos = {
    '/repos/app': {
      main: 'trunk',
      branches: { trunk: { 'src/a.ts': BLOB_A }, 'feature/x': { 'src/a.ts': BLOB_A } },
    },
  };
  const { store } = await setupRoot({ repos });
  const omitted = await store.write(baseWrite({ slug: 'a1', anchors: ['app@src/a.ts'] }), auth);
  assert.equal(omitted.ok, true);
  if (omitted.ok) {
    const read = await store.read('a1');
    if (read.ok) assert.equal(read.value.page.anchors[0]?.branch, 'trunk');
  }
  const wrong = await store.write(
    baseWrite({ slug: 'a2', anchors: ['app@feature/x:src/a.ts'] }),
    auth,
  );
  assert.equal(wrong.ok, false);
  if (!wrong.ok) {
    assert.equal(wrong.code, 2);
    assert.match(wrong.error, /Root 위키 앵커는 메인 브랜치\(trunk\)/);
  }
});

test('write: 없는 앵커 경로·브랜치는 exit 1 로 거절한다', async () => {
  const { store } = await setupRoot();
  const noPath = await store.write(baseWrite({ slug: 'p1', anchors: ['app@main:src/nope.ts'] }), auth);
  assert.equal(noPath.ok, false);
  if (!noPath.ok) {
    assert.equal(noPath.code, 1);
    assert.match(noPath.error, /앵커 경로를 찾지 못했습니다/);
  }
  const bare = await setupRoot({ repos: { '/repos/app': { main: 'main', branches: {} } } });
  const noBranch = await bare.store.write(baseWrite({ slug: 'p2', anchors: ['app@main:src/a.ts'] }), auth);
  assert.equal(noBranch.ok, false);
  if (!noBranch.ok) {
    assert.equal(noBranch.code, 1);
    assert.match(noBranch.error, /앵커 브랜치를 찾지 못했습니다/);
  }
});

test('write: W 규칙은 warnings 로 돌려주고 페이지는 쓴다', async () => {
  const { store } = await setupRoot();
  const result = await store.write(
    baseWrite({ slug: 'warn', body: termBody().replace('확인한 내용만 적는다.', '아마 확인한 내용만 적는다.') }),
    auth,
  );
  assert.equal(result.ok, true);
  if (result.ok) assert.ok(result.value.warnings.some((issue) => issue.rule === 'hedge'));
});

test('write: supersedes 대상이 없으면 거절하고 amends 는 Group 에서 Root 존재를 확인한다', async () => {
  const { store } = await setupRoot();
  const bad = await store.write(baseWrite({ slug: 's1', supersedes: ['ghost'] }), auth);
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.code, 2);

  const { group } = await setupGroup();
  const badAmend = await group.write(baseWrite({ slug: 'g1', amends: ['ghost-root'] }), auth);
  assert.equal(badAmend.ok, false);
  if (!badAmend.ok) assert.match(badAmend.error, /Root 페이지/);
});

test('archive: status archived, rev 증가, history 에 남고 검색 기본 결과에서 빠진다', async () => {
  const { dir, store } = await setupRoot();
  await store.write(baseWrite({ slug: 'alpha' }), auth);
  await store.write(baseWrite({ slug: 'beta', body: termBody('alpha') }), auth);
  const archived = await store.archive({ slug: 'alpha', baseRevision: 1, reason: '더 이상 유효하지 않음' }, auth);
  assert.equal(archived.ok, true);
  if (archived.ok) assert.equal(archived.value.revision, 2);
  const read = await store.read('alpha');
  assert.equal(read.ok, true);
  if (read.ok) assert.equal(read.value.page.status, 'archived');
  assert.match(await readFile(join(dir, '.wiki', 'history', 'alpha', '1.md'), 'utf8'), /revision: 1/);

  const events = await readEvents(dir);
  assert.equal(events.some((event) => event.type === 'archive'), true);
  const history = await store.history('alpha');
  if (history.ok) assert.deepEqual(history.value.map((entry) => entry.type), ['write', 'archive']);

  const search = await store.search('위키');
  assert.equal(search.ok, true);
  if (search.ok) assert.equal(search.value.hits.some((hit) => hit.slug === 'alpha'), false);
  const all = await store.search('위키', { includeArchived: true });
  if (all.ok) assert.equal(all.value.hits.some((hit) => hit.slug === 'alpha'), true);
});

test('archive: 작성자 아님·충돌은 거절한다', async () => {
  const { store } = await setupRoot();
  await store.write(baseWrite({ slug: 'alpha' }), auth);
  const noWriter = await store.archive({ slug: 'alpha', baseRevision: 1, reason: 'x' }, nonKnowledge);
  assert.equal(noWriter.ok, false);
  if (!noWriter.ok) assert.equal(noWriter.error, WIKI_WRITER_ONLY);
  const conflict = await store.archive({ slug: 'alpha', baseRevision: 0, reason: 'x' }, auth);
  assert.equal(conflict.ok, false);
  if (!conflict.ok) assert.equal(conflict.error, 'conflict rev=1');
});

test('read: 없는 페이지는 exit 1, freshness 와 backlinks 를 돌려준다', async () => {
  const repos = {
    '/repos/app': { main: 'main', branches: { main: { 'src/a.ts': BLOB_A } } },
  };
  const { store } = await setupRoot({ repos });
  const missing = await store.read('ghost');
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.code, 1);

  await store.write(baseWrite({ slug: 'alpha', anchors: ['app@main:src/a.ts'] }), auth);
  await store.write(baseWrite({ slug: 'beta', body: termBody('alpha') }), auth);
  const fresh = await store.read('alpha');
  assert.equal(fresh.ok, true);
  if (fresh.ok) {
    assert.equal(fresh.value.freshness.state, 'fresh');
    assert.deepEqual(fresh.value.backlinks, ['beta']);
  }
  repos['/repos/app'].branches.main['src/a.ts'] = BLOB_B;
  const stale = await store.read('alpha');
  if (stale.ok) {
    assert.equal(stale.value.freshness.state, 'stale');
    assert.equal(stale.value.freshness.reasons[0]?.name, 'stale');
  }
});

// ── search / lint / embed ──────────────────────────────────────

test('search: 빈 query 는 exit 2, 모델이 없으면 keyword 와 reason=model-missing', async () => {
  const { store } = await setupRoot();
  const empty = await store.search('  ');
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.code, 2);
  await store.write(baseWrite({ slug: 'alpha' }), auth);
  const keyword = await store.search('위키');
  assert.equal(keyword.ok, true);
  if (keyword.ok) {
    assert.equal(keyword.value.mode, 'keyword');
    assert.equal(keyword.value.reason, 'model-missing');
    assert.equal(keyword.value.hits.length > 0, true);
  }
});

test('search: 임베더가 있으면 hybrid 로 검색하고 hit 에 freshness 를 붙인다', async () => {
  const { store } = await setupRoot({ embedder: async () => fakeEmbedder() });
  await store.write(baseWrite({ slug: 'alpha', anchors: ['app@main:src/a.ts'] }), auth);
  const result = await store.search('위키', { limit: 5 });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value.mode, 'hybrid');
    assert.equal(result.value.reason, undefined);
    assert.equal(result.value.hits[0]?.slug, 'alpha');
    assert.equal(result.value.hits[0]?.freshness.state, 'fresh');
  }
});

test('lint: issues 를 보고하고 --file-requests 는 중복 없이 KR 을 만들고 인덱스 pending 을 임베딩한다', async () => {
  let embedCalls = 0;
  const embedder = (): Embedder => ({
    ...fakeEmbedder(),
    async embed(texts) {
      embedCalls += 1;
      return texts.map(() => new Float32Array([1, 0, 0, 0]));
    },
  });
  const { dir, store } = await setupRoot();
  await store.write(
    baseWrite({ slug: 'alpha', body: termBody('ghost-link') }),
    auth,
  );
  const lint = await store.lint({ fileRequests: true }, auth);
  assert.equal(lint.ok, true);
  if (lint.ok) {
    assert.ok(lint.value.issues.length > 0);
    assert.ok(lint.value.issues.some((issue) => issue.rule === 'broken-link'));
    assert.ok(lint.value.requestsCount > 0);
  }
  const requests = await store.requests({ status: 'open' });
  assert.equal(requests.ok, true);
  if (requests.ok) {
    assert.ok(requests.value.length > 0);
    assert.match(requests.value[0]!.question, /^(broken-link|orphan|stale): alpha — /);
    assert.equal(requests.value[0]!.reason, 'lint --file-requests');
  }
  const again = await store.lint({ fileRequests: true }, auth);
  assert.equal(again.ok, true);
  if (again.ok) assert.equal(again.value.requestsCount, 0);

  const before = embedCalls;
  const withEmbedder = createWikiStore({
    dir,
    scope: 'root',
    repos: [{ key: 'app', path: '/repos/app' }],
    git: fakeGit({ '/repos/app': { main: 'main', branches: { main: { 'src/a.ts': BLOB_A } } } }),
    embedder: async () => embedder(),
  });
  const lint2 = await withEmbedder.lint({});
  assert.equal(lint2.ok, true);
  assert.ok(embedCalls > before);
  const index = WikiSearchIndex.open(
    join(dir, '.wiki', 'search.sqlite'),
    () => [],
    '',
  );
  if (index.ok) {
    assert.deepEqual(index.value.pending(), []);
    index.value.close();
  }
});

test('lint: group 에서 --file-requests 는 exit 2, page 필터는 해당 페이지만 돌려준다', async () => {
  const { store, group } = await setupGroup();
  await store.write(baseWrite({ slug: 'alpha' }), auth);
  await store.write(baseWrite({ slug: 'beta', body: termBody('alpha') }), auth);
  const groupLint = await group.lint({ fileRequests: true });
  assert.equal(groupLint.ok, false);
  if (!groupLint.ok) assert.equal(groupLint.code, 2);
  const one = await store.lint({ page: 'alpha' });
  assert.equal(one.ok, true);
  if (one.ok) assert.ok(one.value.issues.every((issue) => issue.slug === 'alpha'));
  const noPage = await store.lint({ page: 'ghost' });
  assert.equal(noPage.ok, false);
  if (!noPage.ok) assert.equal(noPage.code, 1);
});

test('검색 인덱스 갱신: write 후 search.sqlite 에 페이지가 들어가고 수동 수정 시 재구축된다', async () => {
  const { dir, store } = await setupRoot();
  await store.write(baseWrite({ slug: 'alpha' }), auth);
  const search = await store.search('위키');
  assert.equal(search.ok, true);
  if (search.ok) assert.equal(search.value.hits.some((hit) => hit.slug === 'alpha'), true);

  // 사람이 파일을 직접 고치면 signature 가 달라져 재구축된다.
  const file = join(dir, 'pages', 'alpha.md');
  const text = await readFile(file, 'utf8');
  await writeFile(file, text.replace('프로젝트 지식을', '수정된 지식을'), 'utf8');
  const relocated = await store.search('수정된');
  assert.equal(relocated.ok, true);
  if (relocated.ok) assert.equal(relocated.value.hits.some((hit) => hit.slug === 'alpha'), true);
});

// ── requests / resolve ─────────────────────────────────────────

test('request: 같은 질문이 열려 있으면 duplicate, resolve 후 다시 열면 새 번호', async () => {
  const { store } = await setupRoot();
  const first = await store.request({ question: '이 값은 어디서 오나?', reason: '확인 필요' }, nonKnowledge);
  assert.equal(first.ok, true);
  if (first.ok) {
    assert.equal(first.value.duplicate, false);
    assert.match(first.value.id, /^KR-\d{3,}$/);
  }
  const dup = await store.request({ question: '이 값은 어디서 오나?', reason: '또 확인' }, nonKnowledge);
  if (dup.ok) assert.equal(dup.value.duplicate, true);

  await store.write(baseWrite({ slug: 'alpha' }), auth);
  const id = first.ok ? first.value.id : '';
  const resolved = await store.resolve({ id, page: 'alpha' }, auth);
  assert.equal(resolved.ok, true);
  const listedOpen = await store.requests({ status: 'open' });
  if (listedOpen.ok) assert.equal(listedOpen.value.length, 0);
  const listedResolved = await store.requests({ status: 'resolved' });
  if (listedResolved.ok) {
    assert.equal(listedResolved.value.length, 1);
    assert.equal(listedResolved.value[0]?.resolvedPage, 'alpha');
  }
  const reopened = await store.request({ question: '이 값은 어디서 오나?', reason: '새 질문' }, nonKnowledge);
  assert.equal(reopened.ok, true);
  if (reopened.ok && first.ok) assert.notEqual(reopened.value.id, first.value.id);
});

test('resolve: 작성자 아님·없는 KR·이미 해결을 거절하고 resolve 대상이 없으면 exit 2', async () => {
  const { store } = await setupRoot();
  await store.write(baseWrite({ slug: 'alpha' }), auth);
  const req = await store.request({ question: '질문 내용입니다', reason: '이유' }, nonKnowledge);
  const id = req.ok ? req.value.id : 'KR-001';
  const noWriter = await store.resolve({ id, page: 'alpha' }, nonKnowledge);
  assert.equal(noWriter.ok, false);
  if (!noWriter.ok) assert.equal(noWriter.code, 1);
  const noTarget = await store.resolve({ id }, auth);
  assert.equal(noTarget.ok, false);
  if (!noTarget.ok) assert.equal(noTarget.code, 2);
  const missing = await store.resolve({ id: 'KR-999', page: 'alpha' }, auth);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.code, 1);
  await store.resolve({ id, page: 'alpha' }, auth);
  const twice = await store.resolve({ id, page: 'alpha' }, auth);
  assert.equal(twice.ok, false);
  if (!twice.ok) assert.match(twice.error, /이미 해결/);
});

test('request: 빈 질문은 exit 2', async () => {
  const { store } = await setupRoot();
  const empty = await store.request({ question: '  ', reason: '이유' }, nonKnowledge);
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.code, 2);
});

// ── status / reflected / group events / STATUS.md ──────────────

test('status: 그룹 사건을 접어 진행 중·병합됨·반영 완료를 보여 주고 STATUS.md 를 갱신한다', async () => {
  const { dir, store } = await setupRoot();
  await appendGroupEvent(dir, { groupId: 'g_1', name: '로그인', state: 'created' });
  const created = await store.status();
  assert.equal(created.ok, true);
  if (created.ok) {
    assert.equal(created.value.rows.length, 1);
    assert.equal(created.value.rows[0]?.label, '진행 중');
    assert.equal(created.value.pending.length, 0);
  }
  await appendGroupEvent(dir, {
    groupId: 'g_1',
    name: '로그인',
    state: 'merged',
    mergeGroupId: 'g_m',
    mergeHubSessionId: 'hub-1',
  });
  const pending = await store.status({ pending: true });
  assert.equal(pending.ok, true);
  if (pending.ok) {
    assert.equal(pending.value.rows[0]?.label, '병합됨·반영 대기');
    assert.equal(pending.value.pending.length, 1);
    assert.equal(pending.value.pending[0]?.mergeHubSessionId, 'hub-1');
  }
  assert.equal(await isReflected(dir, 'g_1'), false);
});

test('group work 쓰기는 Root STATUS.md 의 요약과 마지막 변화를 갱신한다', async () => {
  const { dir, store, group, groupDir } = await setupGroup();
  await appendGroupEvent(dir, { groupId: 'g_1', name: '로그인', state: 'created' });
  const workBody = [
    '## 목적',
    '로그인 기능을 만든다.',
    '',
    '## 상태',
    '진행 중 — 설계 중이다.',
    '',
    '## 한 일',
    '- 2026-12-15 페이지를 만들었다.',
    '',
    '## 바뀐 지식',
    '- [[alpha]] — 정의를 적었다.',
    '',
    '## 근거',
    '- 브랜치 `feature/login`, 커밋 `abc1234`',
  ].join('\n');
  const wrote = await group.write(
    baseWrite({
      slug: 'work',
      kind: 'work',
      title: '로그인 작업 현황',
      summary: '로그인 기능을 설계하는 중이고 다음으로 구현을 진행한다.',
      body: workBody,
    }),
    auth,
  );
  assert.equal(wrote.ok, true);
  const statusMd = await readFile(join(dir, 'STATUS.md'), 'utf8');
  assert.match(statusMd, /로그인/);
  assert.match(statusMd, /로그인 기능을 설계하는 중이고/);
  assert.match(statusMd, /그룹 위키 갱신/);
  // 그룹 위키 자체에는 STATUS.md 가 없다.
  await assert.rejects(readFile(join(groupDir, 'STATUS.md'), 'utf8'));
  const status = await store.status();
  assert.equal(status.ok, true);
});

test('reflected: merged 상태가 아니면 거절하고, merged 면 Root 페이지 확인 후 reflected 사건을 남긴다', async () => {
  const { dir, store } = await setupRoot();
  await store.write(baseWrite({ slug: 'alpha' }), auth);
  await appendGroupEvent(dir, { groupId: 'g_1', name: '로그인', state: 'created' });
  const early = await store.reflected({ groupId: 'g_1', pages: ['alpha'] }, auth);
  assert.equal(early.ok, false);
  if (!early.ok) assert.equal(early.error, '반영 대기 상태가 아닙니다: g_1');
  await appendGroupEvent(dir, { groupId: 'g_1', name: '로그인', state: 'merged', mergeHubSessionId: 'hub-1' });
  const ghost = await store.reflected({ groupId: 'g_1', pages: ['ghost'] }, auth);
  assert.equal(ghost.ok, false);
  if (!ghost.ok) assert.equal(ghost.code, 1);
  const noWriter = await store.reflected({ groupId: 'g_1', pages: ['alpha'] }, nonKnowledge);
  assert.equal(noWriter.ok, false);
  if (!noWriter.ok) assert.equal(noWriter.code, 1);
  const done = await store.reflected({ groupId: 'g_1', pages: ['alpha'] }, auth);
  assert.equal(done.ok, true);
  if (done.ok) assert.equal(done.value.pages.length, 1);
  assert.equal(await isReflected(dir, 'g_1'), true);
  const pending = await store.status({ pending: true });
  if (pending.ok) assert.equal(pending.value.pending.length, 0);
  const status = await store.status();
  if (status.ok) assert.equal(status.value.rows[0]?.label, '반영 완료');
  const again = await store.reflected({ groupId: 'g_1', pages: ['alpha'] }, auth);
  assert.equal(again.ok, false);
});

test('status: group 스토어에서는 exit 2, reflected 는 Root 전용', async () => {
  const { group } = await setupGroup();
  const status = await group.status();
  assert.equal(status.ok, false);
  if (!status.ok) assert.equal(status.code, 2);
  const reflected = await group.reflected({ groupId: 'g_1', pages: ['x'] }, auth);
  assert.equal(reflected.ok, false);
  if (!reflected.ok) assert.equal(reflected.code, 2);
});

test('appendGroupEvent: 사건을 남기고 log.md 를 갱신한다', async () => {
  const { dir, store } = await setupRoot();
  await appendGroupEvent(dir, { groupId: 'g_7f3a', name: '로그인', state: 'created' });
  const events = await readEvents(dir);
  assert.equal(events.length, 1);
  if (events[0]?.type === 'group') {
    assert.deepEqual(events[0].by, { actor: 'app' });
    assert.equal(events[0].state, 'created');
  }
  const log = await readFile(join(dir, 'log.md'), 'utf8');
  assert.match(log, /group \| 로그인/);
  const status = await store.status();
  assert.equal(status.ok, true);
});

// ── v1 이전 ─────────────────────────────────────────────────────

test('ensureV2: v1 폴더를 옆으로 옮기고 migrate 사건을 남기며 두 번째 호출은 아무것도 하지 않는다', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'wiki-v1-'));
  const project = join(tmp, 'project');
  const dir = join(project, 'root', 'wiki');
  await mkdir(join(dir, '.meta'), { recursive: true });
  await writeFile(join(dir, 'SCHEMA.md'), 'v1 schema', 'utf8');

  const first = await ensureV2(dir);
  assert.equal(first.ok, true);
  if (first.ok) {
    assert.notEqual(first.value.renamedTo, null);
    assert.match(basename(first.value.renamedTo!), /^wiki\.v1-\d{8}$/);
    assert.equal(await readFile(join(first.value.renamedTo!, 'SCHEMA.md'), 'utf8'), 'v1 schema');
  }
  const events = await readEvents(dir);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.type, 'migrate');
  if (events[0]?.type === 'migrate') assert.match(events[0].renamedTo, /wiki\.v1-\d{8}/);
  assert.match(await readFile(join(dir, 'log.md'), 'utf8'), /migrate/);

  const second = await ensureV2(dir);
  assert.equal(second.ok, true);
  if (second.ok) assert.equal(second.value.renamedTo, null);
  assert.equal((await readEvents(dir)).length, 1);
});

test('ensureV2: 같은 날 두 번째 v1 이름 충돌에는 -2 를 붙인다', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'wiki-v1b-'));
  const project = join(tmp, 'project');
  const root = join(project, 'root');
  const dir = join(root, 'wiki');
  await mkdir(join(dir, '.meta'), { recursive: true });
  const first = await ensureV2(dir);
  assert.equal(first.ok, true);
  if (!first.ok || first.value.renamedTo === null) return;
  // 옛 이름 폴더를 다시 만들고 두번째 v1 처럼 만든다.
  await mkdir(join(dir, '.meta'), { recursive: true });
  const second = await ensureV2(dir);
  assert.equal(second.ok, true);
  if (second.ok && second.value.renamedTo !== null) {
    assert.notEqual(second.value.renamedTo, first.value.renamedTo);
    assert.match(second.value.renamedTo, /-2$/);
  }
});
