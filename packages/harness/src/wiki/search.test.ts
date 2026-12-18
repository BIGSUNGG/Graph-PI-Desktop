import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chunkPage, createFakeEmbedder } from './embed.ts';
import type { WikiKind } from './kinds.ts';
import type { WikiPage, WikiStatus } from './page.ts';
import { rrf, WikiSearchIndex } from './search.ts';

function page(
  slug: string,
  body: string,
  options: { title?: string; summary?: string; kind?: WikiKind; status?: WikiStatus } = {},
): WikiPage {
  return {
    slug,
    title: options.title ?? slug,
    kind: options.kind ?? 'term',
    summary: options.summary ?? '요약',
    status: options.status ?? 'verified',
    revision: 1,
    anchors: [],
    supersedes: [],
    amends: [],
    updated: '2026-12-15',
    updatedBy: 'tester',
    body,
  };
}

function openIndex(pages: WikiPage[], signature = 'sig-1', dir = mkdtempSync(join(tmpdir(), 'wiki-search-'))): WikiSearchIndex {
  const result = WikiSearchIndex.open(join(dir, 'index.db'), () => pages, signature);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

test('rrf merges rankings by 1/(k+rank)', () => {
  assert.deepEqual(rrf([['a', 'b'], ['b', 'c']]), ['b', 'a', 'c']);
  assert.deepEqual(rrf([[]]), []);
  assert.deepEqual(rrf([['a'], ['a']]), ['a']);
  assert.deepEqual(rrf([['a', 'b'], ['b', 'a']], 0), ['a', 'b']);
});

test('chunkPage splits by ## sections and prefixes title and heading', () => {
  const p = page('alpha', '## 첫 절\n내용 하나\n\n## 둘째 절\n내용 둘\n', { title: '알파' });
  assert.deepEqual(chunkPage(p), ['알파\n첫 절\n내용 하나', '알파\n둘째 절\n내용 둘']);
  assert.deepEqual(chunkPage(page('plain', '절이 없는 본문', { title: '제목' })), ['제목\n절이 없는 본문']);
});

test('fake embedder is deterministic and unit-normalized', async () => {
  const embedder = createFakeEmbedder('fake', 8);
  const [a] = await embedder.embed(['위키 검색'], 'doc');
  const [b] = await embedder.embed(['위키 검색'], 'query');
  assert.equal(a!.length, 8);
  assert.deepEqual([...a!], [...b!]);
  let norm = 0;
  for (const value of a!) norm += value * value;
  assert.ok(Math.abs(norm - 1) < 1e-5);
  await embedder.close();
});

test('trigram FTS finds Korean substrings of 3+ characters', () => {
  const index = openIndex([
    page('wiki', '## 개요\n위키페이지는 지식을 모은다', { title: '위키' }),
    page('other', '## 개요\n관련 없는 문서', { title: '다른 문서' }),
  ]);
  const hits = index.search('위키페');
  assert.deepEqual(hits.map((hit) => hit.slug), ['wiki']);
  assert.equal(hits[0]!.title, '위키');
  assert.equal(hits[0]!.kind, 'term');
  index.close();
});

test('queries shorter than 3 characters fall back to LIKE', () => {
  const index = openIndex([page('short', '## 개요\n위키 문서', { title: '위키' })]);
  assert.deepEqual(index.search('위키').map((hit) => hit.slug), ['short']);
  assert.deepEqual(index.search('없는').map((hit) => hit.slug), []);
  assert.deepEqual(index.search('   '), []);
  index.close();
});

test('title matches rank above body-only matches', () => {
  const index = openIndex([
    page('body', '## 개요\n여기 위키페가 본문에만 있다'),
    page('title', '## 개요\n본문에는 없다', { title: '위키페 제목' }),
  ]);
  assert.deepEqual(index.search('위키페').map((hit) => hit.slug), ['title', 'body']);
  index.close();
});

test('kind and archived filters apply', () => {
  const index = openIndex([
    page('a', '## 개요\n공통 검색어', { kind: 'term' }),
    page('b', '## 개요\n공통 검색어', { kind: 'work' }),
    page('c', '## 개요\n공통 검색어', { status: 'archived' }),
  ]);
  assert.deepEqual(index.search('공통 검색').map((hit) => hit.slug), ['a', 'b']);
  assert.deepEqual(index.search('공통 검색', { kind: 'work' }).map((hit) => hit.slug), ['b']);
  assert.deepEqual(index.search('공통 검색', { includeArchived: true }).map((hit) => hit.slug).sort(), ['a', 'b', 'c']);
});

test('upsert makes a page searchable immediately and respects limit', () => {
  const index = openIndex([]);
  index.upsert(page('one', '## 개요\n새 페이지 내용'));
  index.upsert(page('two', '## 개요\n새 페이지 내용 둘'));
  assert.deepEqual(index.search('새 페이지', { limit: 1 }).length, 1);
  assert.deepEqual(index.search('새 페이지').map((hit) => hit.slug).sort(), ['one', 'two']);
  index.close();
});

test('pending tracks missing embeddings and clears on upsert with vectors', () => {
  const index = openIndex([page('a', '## 개요\n본문')]);
  assert.deepEqual(index.pending(), ['a']);
  index.setVectorModel('fake', 2);
  index.upsert(page('a', '## 개요\n본문 바뀜'), [new Float32Array([1, 0])]);
  assert.deepEqual(index.pending(), []);
  index.upsert(page('a', '## 개요\n또 바뀜'));
  assert.deepEqual(index.pending(), ['a']);
  index.close();
});

test('vector search ranks by cosine similarity and combines with keyword via RRF', () => {
  const index = openIndex([
    page('a', '## 개요\n공통 검색어 문서', { title: '가' }),
    page('b', '## 개요\n공통 검색어 문서', { title: '나' }),
  ]);
  index.setVectorModel('fake', 2);
  index.upsert(page('a', '## 개요\n공통 검색어 문서', { title: '가' }), [new Float32Array([1, 0])]);
  index.upsert(page('b', '## 개요\n공통 검색어 문서', { title: '나' }), [new Float32Array([0, 1])]);

  assert.deepEqual(index.search('', { queryVector: new Float32Array([1, 0]) }).map((hit) => hit.slug).slice(0, 2), ['a', 'b']);
  const combined = index.search('나', { queryVector: new Float32Array([0, 1]) });
  assert.deepEqual(combined.map((hit) => hit.slug), ['b', 'a']);
  index.close();
});

test('open persists FTS and vectors across reopen with the same signature', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wiki-search-'));
  const file = join(dir, 'index.db');
  const pages = [page('a', '## 개요\n지식 문서', { title: '지식' })];
  const first = WikiSearchIndex.open(file, () => pages, 'sig-1');
  if (!first.ok) throw new Error(first.error);
  first.value.setVectorModel('fake', 2);
  first.value.upsert(pages[0]!, [new Float32Array([1, 0])]);
  first.value.close();

  const second = WikiSearchIndex.open(file, () => pages, 'sig-1');
  if (!second.ok) throw new Error(second.error);
  second.value.setVectorModel('fake', 2);
  assert.deepEqual(second.value.search('지식').map((hit) => hit.slug), ['a']);
  assert.deepEqual(second.value.search('', { queryVector: new Float32Array([1, 0]) }).map((hit) => hit.slug), ['a']);
  assert.deepEqual(second.value.pending(), []);
  second.value.close();
});

test('signature change rebuilds FTS and marks changed pages pending', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wiki-search-'));
  const file = join(dir, 'index.db');
  const first = WikiSearchIndex.open(file, () => [page('a', '## 개요\n옛 내용')], 'sig-1');
  if (!first.ok) throw new Error(first.error);
  first.value.setVectorModel('fake', 2);
  first.value.upsert(page('a', '## 개요\n옛 내용'), [new Float32Array([1, 0])]);
  first.value.close();

  const changed = [page('a', '## 개요\n바뀐 본문'), page('b', '## 개요\n새 문서')];
  const second = WikiSearchIndex.open(file, () => changed, 'sig-2');
  if (!second.ok) throw new Error(second.error);
  assert.deepEqual(second.value.search('바뀐').map((hit) => hit.slug), ['a']);
  assert.deepEqual(second.value.search('옛').map((hit) => hit.slug), []);
  assert.deepEqual(second.value.search('새 문서').map((hit) => hit.slug), ['b']);
  assert.deepEqual(second.value.pending(), ['a', 'b']);
  assert.deepEqual(second.value.search('', { queryVector: new Float32Array([1, 0]) }), []);
  second.value.close();
});

test('removed pages disappear on signature rebuild along with their vectors', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wiki-search-'));
  const file = join(dir, 'index.db');
  const first = WikiSearchIndex.open(file, () => [page('gone', '## 개요\n사라질 문서'), page('stay', '## 개요\n남는 문서')], 'sig-1');
  if (!first.ok) throw new Error(first.error);
  first.value.setVectorModel('fake', 2);
  first.value.upsert(page('gone', '## 개요\n사라질 문서'), [new Float32Array([1, 0])]);
  first.value.close();

  const second = WikiSearchIndex.open(file, () => [page('stay', '## 개요\n남는 문서')], 'sig-2');
  if (!second.ok) throw new Error(second.error);
  assert.deepEqual(second.value.search('사라질'), []);
  assert.deepEqual(second.value.search('', { queryVector: new Float32Array([1, 0]) }), []);
  assert.deepEqual(second.value.pending(), ['stay']);
  second.value.close();
});

test('corrupt index file is deleted and rebuilt from pages', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wiki-search-'));
  const file = join(dir, 'index.db');
  writeFileSync(file, 'this is not a sqlite database');
  const result = WikiSearchIndex.open(file, () => [page('a', '## 개요\n복구된 문서')], 'sig-1');
  if (!result.ok) throw new Error(result.error);
  assert.deepEqual(result.value.search('복구된').map((hit) => hit.slug), ['a']);
  result.value.close();
});

test('search excludes archived pages even when keyword matched', () => {
  const index = openIndex([page('old', '## 개요\n옛날 검색어', { status: 'archived' })]);
  assert.deepEqual(index.search('옛날 검색'), []);
  assert.deepEqual(index.search('옛날 검색', { includeArchived: true }).map((hit) => hit.slug), ['old']);
  index.close();
});
