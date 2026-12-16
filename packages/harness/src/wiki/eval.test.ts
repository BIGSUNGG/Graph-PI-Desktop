import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import type { Embedder } from './embed.ts';
import { chunkPage, createFakeEmbedder } from './embed.ts';
import type { WikiKind } from './kinds.ts';
import { checkPage, lintWiki, type CheckContext, type Issue } from './lint.ts';
import type { WikiPage, WikiStatus } from './page.ts';
import { WikiSearchIndex } from './search.ts';

function page(
  slug: string,
  body: string,
  options: { title?: string; summary?: string; kind?: WikiKind; status?: WikiStatus } = {},
): WikiPage {
  return {
    slug,
    title: options.title ?? slug,
    kind: options.kind ?? 'term',
    summary: options.summary ?? `검색 평가용 페이지 ${slug}의 동작과 근거를 정리한다`,
    status: options.status ?? 'draft',
    revision: 1,
    anchors: [],
    supersedes: [],
    amends: [],
    updated: '2026-12-17T00:00:00.000Z',
    updatedBy: 'eval',
    body,
  };
}

type Topic = { slug: string; title: string; pageTerm: string; synonym: string; query: string };

const TOPICS: Topic[] = [
  { slug: 'wiki-page', title: '위키 페이지 형식', pageTerm: 'frontmatter-check', synonym: '문서 머리말', query: 'frontmatter-check' },
  { slug: 'wiki-link', title: '위키 상호 링크', pageTerm: 'wikilink-token', synonym: '문서 사이 연결', query: 'wikilink-token' },
  { slug: 'stale-anchor', title: '앵커 신선도', pageTerm: 'blob-freshness', synonym: '근거 파일이 낡았는지', query: 'blob-freshness' },
  { slug: 'fts-search', title: 'FTS5 검색 색인', pageTerm: 'trigram-index', synonym: '세 글자 부분어 찾기', query: 'trigram-index' },
  { slug: 'rrf-merge', title: 'RRF 순위 결합', pageTerm: 'reciprocal-rank', synonym: '두 검색 결과 합치기', query: 'reciprocal-rank' },
  { slug: 'embedding-model', title: '로컬 임베딩', pageTerm: 'onnx-vector', synonym: '문장을 숫자 벡터로', query: 'onnx-vector' },
  { slug: 'model-download', title: '모델 내려받기', pageTerm: 'ready-json-check', synonym: '무거운 파일 자동 설치', query: 'ready-json-check' },
  { slug: 'write-conflict', title: '쓰기 충돌', pageTerm: 'base-revision-guard', synonym: '두 사람이 동시에 고칠 때', query: 'base-revision-guard' },
  { slug: 'merge-preset', title: '병합 프리셋', pageTerm: 'merge-worktree-flow', synonym: '작업을 메인에 합치는 절차', query: 'merge-worktree-flow' },
  { slug: 'merger-role', title: '병합자 역할', pageTerm: 'fast-forward-only', synonym: '충돌을 푸는 전담 요원', query: 'fast-forward-only' },
  { slug: 'knowledge-manager', title: '지식 관리자', pageTerm: 'wiki-writer-registry', synonym: '위키를 책임지는 세션', query: 'wiki-writer-registry' },
  { slug: 'root-reflection', title: '루트 반영', pageTerm: 'reflected-event', synonym: '그룹 지식을 프로젝트로 올리기', query: 'reflected-event' },
  { slug: 'group-work-page', title: '작업 현황 페이지', pageTerm: 'work-state-line', synonym: '그룹 진행 기록', query: 'work-state-line' },
  { slug: 'page-lint', title: '기계 검사 규칙', pageTerm: 'lint-warning-level', synonym: '형식 위반 자동 점검', query: 'lint-warning-level' },
  { slug: 'write-guard', title: '쓰기 가드', pageTerm: 'knowledge-only-write', synonym: '권한 없는 편집 차단', query: 'knowledge-only-write' },
  { slug: 'cli-command', title: '위키 명령행', pageTerm: 'wiki-reflected-command', synonym: '터미널에서 지식 다루기', query: 'wiki-reflected-command' },
  { slug: 'status-catalog', title: '현황 문서 생성', pageTerm: 'status-table-render', synonym: '그룹 목록 한눈에 보기', query: 'status-table-render' },
  { slug: 'event-log', title: '사건 기록', pageTerm: 'jsonl-append-log', synonym: '변경 이력 남기기', query: 'jsonl-append-log' },
  { slug: 'directory-lock', title: '디렉터리 잠금', pageTerm: 'pid-lock-stale', synonym: '동시 수정 막는 잠금', query: '잠금' },
  { slug: 'anchor-git', title: '깃 앵커 판정', pageTerm: 'git-blob-compare', synonym: '소스 위치가 바뀌었나', query: '깃 앵커' },
  { slug: 'root-kr', title: '루트 지식 요청', pageTerm: 'open-knowledge-request', synonym: '설명이 필요한 질문', query: '루트 지식' },
  { slug: 'group-delete', title: '그룹 삭제', pageTerm: 'remove-group-approved', synonym: '승인 뒤 작업방 정리', query: '그룹 삭제' },
  { slug: 'bot-orchestrator', title: '봇 조정자', pageTerm: 'merge-group-creation', synonym: '사용자 대신 방을 만드는 존재', query: '봇 조정자' },
  { slug: 'question-flow', title: '질문과 답', pageTerm: 'pending-question-answer', synonym: '막히면 물어보기', query: '질문과 답' },
  { slug: 'worktree-isolation', title: '워크트리 격리', pageTerm: 'branch-sandbox-path', synonym: '작업별 별도 폴더', query: '워크트리' },
  { slug: 'session-resume', title: '세션 이어가기', pageTerm: 'session-jsonl-resume', synonym: '멈춘 대화 다시 열기', query: '세션 이어가기' },
  { slug: 'role-model', title: '역할별 모델', pageTerm: 'slot-thinking-level', synonym: '일마다 다른 인공지능 고르기', query: '역할별 모델' },
  { slug: 'banner-status', title: '알림 배너', pageTerm: 'download-progress-banner', synonym: '화면 위쪽 진행 알림', query: '알림 배너' },
  { slug: 'tool-permission', title: '도구 권한', pageTerm: 'role-arg-restriction', synonym: '역할이 못 쓰는 기능', query: '도구 권한' },
  { slug: 'evaluation-fixture', title: '평가용 자료', pageTerm: 'recall-at-five', synonym: '검색 품질 숫자로 재기', query: '평가용 자료' },
];

function topicPage(topic: Topic): WikiPage {
  const summary = `${topic.title}의 동작과 근거를 정리한다`;
  return page(topic.slug, `## 정의\n${topic.pageTerm} 규칙을 정리한다.`, {
    title: topic.title,
    summary,
  });
}

/** 평가용 뜻 기반 임베더. 실제 모델 품질이 아니라 의미 검색 경로만 검증한다. */
function conceptEmbedder(topics: Topic[]): Embedder {
  return {
    model: 's16-concept-fixture',
    dim: topics.length,
    async embed(texts: string[], kind: 'query' | 'doc'): Promise<Float32Array[]> {
      return texts.map((text) => {
        const vec = new Float32Array(topics.length);
        topics.forEach((topic, index) => {
          const phrase = kind === 'doc' ? topic.pageTerm : topic.synonym;
          if (text.includes(phrase)) vec[index] = 1;
        });
        return vec;
      });
    },
    async close(): Promise<void> {},
  };
}

type SearchMetrics = { recallAt5: number; mrr: number };

function measure(hitsFor: (query: string) => string[], queries: { query: string; expected: string }[]): SearchMetrics {
  let recall = 0;
  let reciprocal = 0;
  for (const { query, expected } of queries) {
    const hits = hitsFor(query);
    const rank = hits.indexOf(expected);
    if (rank >= 0 && rank < 5) recall += 1;
    if (rank >= 0) reciprocal += 1 / (rank + 1);
  }
  return { recallAt5: recall / queries.length, mrr: reciprocal / queries.length };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function rounded(value: number): number {
  return Number(value.toFixed(4));
}

test('S16 search recall and MRR compare keyword with hybrid', async (t) => {
  const pages = TOPICS.map(topicPage);
  const allText = pages.map((p) => `${p.title}\n${p.summary}\n${p.body}`).join('\n');
  const duplicateQueries = new Set(TOPICS.map((topic) => topic.query)).size !== TOPICS.length;
  assert.equal(duplicateQueries, false);
  for (const topic of TOPICS) {
    assert.ok(allText.includes(topic.query), `query missing from fixture: ${topic.query}`);
    const matching = pages.filter((p) => `${p.title}\n${p.summary}\n${p.body}`.includes(topic.query));
    assert.deepEqual(matching.map((p) => p.slug), [topic.slug], `query is not unique: ${topic.query}`);
    for (const other of pages) {
      if (other.slug === topic.slug) continue;
      assert.ok(!`${other.title}\n${other.summary}\n${other.body}`.includes(topic.synonym), `synonym leaked: ${topic.synonym}`);
    }
  }

  const opened = WikiSearchIndex.open(':memory:', () => pages, 's16-eval-v1');
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  const index = opened.value;
  try {
    const embedder = conceptEmbedder(TOPICS);
    index.setVectorModel(embedder.model, embedder.dim);
    for (const p of pages) {
      const vectors = await embedder.embed(chunkPage(p), 'doc');
      assert.ok(vectors.length > 0);
      index.upsert(p, vectors);
    }

    const keywordQueries = TOPICS.map((topic) => ({ query: topic.query, expected: topic.slug }));
    const semanticQueries = TOPICS.slice(10).map((topic) => ({ query: topic.synonym, expected: topic.slug }));
    const queries = [...keywordQueries, ...semanticQueries];
    const hybridHits = async (query: string): Promise<string[]> => {
      const [queryVector] = await embedder.embed([query], 'query');
      return index.search(query, { limit: 5, queryVector }).map((hit) => hit.slug);
    };

    const keyword = measure((query) => index.search(query, { limit: 5 }).map((hit) => hit.slug), queries);
    const hybrid: SearchMetrics = { recallAt5: 0, mrr: 0 };
    for (const { query, expected } of queries) {
      const hits = await hybridHits(query);
      const rank = hits.indexOf(expected);
      if (rank >= 0 && rank < 5) hybrid.recallAt5 += 1 / queries.length;
      if (rank >= 0) hybrid.mrr += 1 / (rank + 1) / queries.length;
    }

    assert.ok(hybrid.recallAt5 >= 0.85, `hybrid recall@5 too low: ${hybrid.recallAt5}`);
    assert.ok(hybrid.recallAt5 >= keyword.recallAt5, 'hybrid must not be worse than keyword');
    t.diagnostic(
      `[S16 search] ${JSON.stringify({
        pages: pages.length,
        questions: queries.length,
        keyword: { recallAt5: rounded(keyword.recallAt5), mrr: rounded(keyword.mrr) },
        hybrid: { recallAt5: rounded(hybrid.recallAt5), mrr: rounded(hybrid.mrr) },
        embedder: 'synthetic concept fixture (not a real model)',
      })}`,
    );
    await embedder.close();
  } finally {
    index.close();
  }
});

test('S16 search latency on 500 synthetic pages stays within targets', async (t) => {
  const count = 500;
  const pages = Array.from({ length: count }, (_, i) =>
    page(`bench-${i}`, `## 개요\nbench-term-${i} 검색 색인 문서 ${i}`, {
      title: `벤치 페이지 ${i}`,
      summary: `벤치 페이지 ${i}의 검색 색인 동작과 지연을 확인한다`,
    }),
  );
  const embedder = createFakeEmbedder('s16-bench', 32);
  const embedStart = performance.now();
  const vectors = await embedder.embed(pages.map((p) => chunkPage(p)[0]!), 'doc');
  const embedMs = performance.now() - embedStart;

  const openStart = performance.now();
  const opened = WikiSearchIndex.open(':memory:', () => pages, 's16-bench-v1');
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  const index = opened.value;
  const openMs = performance.now() - openStart;
  try {
    index.setVectorModel(embedder.model, embedder.dim);
    for (const [i, p] of pages.entries()) index.upsert(p, [vectors[i]!]);

    const keywordTimes: number[] = [];
    const hybridTimes: number[] = [];
    for (let i = 0; i < 100; i += 1) {
      const query = `bench-term-${(i * 37) % count}`;
      const keywordStart = performance.now();
      index.search(query, { limit: 5 });
      keywordTimes.push(performance.now() - keywordStart);

      const hybridStart = performance.now();
      const [queryVector] = await embedder.embed([query], 'query');
      index.search(query, { limit: 5, queryVector });
      hybridTimes.push(performance.now() - hybridStart);
    }
    const keywordMedian = median(keywordTimes);
    const hybridMedian = median(hybridTimes);
    const embedPerPage = embedMs / count;

    assert.ok(keywordMedian < 100, `keyword median too slow: ${keywordMedian}ms`);
    assert.ok(hybridMedian < 3000, `hybrid median too slow: ${hybridMedian}ms`);
    assert.ok(embedPerPage < 2000, `embedding per page too slow: ${embedPerPage}ms`);
    t.diagnostic(
      `[S16 latency] ${JSON.stringify({
        pages: count,
        indexOpenMs: Number(openMs.toFixed(3)),
        keywordMedianMs: Number(keywordMedian.toFixed(3)),
        hybridMedianMs: Number(hybridMedian.toFixed(3)),
        embed500Ms: Number(embedMs.toFixed(3)),
        embedPerPageMs: Number(embedPerPage.toFixed(4)),
        note: 'in-process index + synthetic embedder; real ONNX model and CLI startup excluded',
      })}`,
    );
    await embedder.close();
  } finally {
    index.close();
  }
});

function qualityPage(strong: boolean, i: number, linkedSlug?: string): WikiPage {
  const slug = strong ? `strong-${i}` : `weak-${i}`;
  const title = strong ? `강한 검색 페이지 ${i}` : `약한 검색 페이지 ${i}`;
  const summary = strong
    ? `강한 검색 페이지 ${i}는 색인과 벡터 결합 동작을 근거와 함께 설명한다`
    : `약한 검색 페이지 ${i}는 검색 결과를 충분히 확인하지 않고 추측으로 설명한다`;
  const link = linkedSlug === undefined ? '' : ` 참고 [[${linkedSlug}]].`;
  const body = strong
    ? `## 책임\n검색 결과를 만든다.${link}\n\n## 구성 요소\n색인과 벡터를 합친다.\n\n## 근거\n검색 시험을 확인했다.`
    : '## 책임\n검색 결과를 아마 만든다.\n\n## 구성 요소\n색인과 벡터를 합친다.\n\n## 근거\n검색 시험을 확인했다.\n\n> [!conflict]\n검색 결과가 빠를 수도 있다.';
  return page(slug, body, { title, summary, kind: 'structure' });
}

function warnings(issues: Issue[]): Issue[] {
  return issues.filter((issue) => issue.level === 'W');
}

test('S16 quality fixture separates strong pages from weak warning pages', (t) => {
  const strong = Array.from({ length: 5 }, (_, i) => qualityPage(true, i, `strong-${(i + 1) % 5}`));
  const weak = Array.from({ length: 5 }, (_, i) => qualityPage(false, i));
  const all = [...strong, ...weak];
  const ctx: CheckContext = { scope: 'root', mainBranch: new Map([['repo', 'main']]) };
  const issues = [...all.flatMap((p) => checkPage(p, ctx)), ...lintWiki(all, new Map(), 'root', { rootSlugs: new Set() })];
  const strongWarnings = warnings(issues).filter((issue) => issue.slug.startsWith('strong-'));
  const weakWarnings = warnings(issues).filter((issue) => issue.slug.startsWith('weak-'));
  const errors = issues.filter((issue) => issue.level === 'E');

  assert.equal(errors.length, 0, `fixture must not rely on errors: ${errors.map((e) => `${e.slug}:${e.rule}`).join(', ')}`);
  assert.equal(strongWarnings.length, 0, `strong fixture warnings: ${strongWarnings.map((e) => e.rule).join(', ')}`);
  for (const p of weak) {
    assert.ok(weakWarnings.some((issue) => issue.slug === p.slug), `weak page has no warning: ${p.slug}`);
  }

  const backfill = Array.from({ length: 500 }, (_, i) => {
    const summary = `백필 페이지 ${i}는 검색 색인과 위키 링크 동작을 근거와 함께 설명한다`;
    return page(`backfill-${i}`, `## 책임\n검색을 담당한다. 참고 [[backfill-${(i + 1) % 500}]].\n\n## 구성 요소\n검색 모듈이 있다.\n\n## 근거\n구현을 확인했다.`, {
      title: `백필 페이지 ${i}`,
      summary,
      kind: 'structure',
    });
  });
  const lintStart = performance.now();
  const backfillIssues = [
    ...backfill.flatMap((p) => checkPage(p, ctx)),
    ...lintWiki(backfill, new Map(), 'root', { rootSlugs: new Set() }),
  ];
  const lintMs = performance.now() - lintStart;
  assert.equal(backfillIssues.length, 0, `backfill fixture issues: ${backfillIssues[0]?.rule ?? 'none'}`);
  assert.ok(lintMs < 5000, `500-page lint too slow: ${lintMs}ms`);

  t.diagnostic(
    `[S16 quality] ${JSON.stringify({
      strongPages: strong.length,
      weakPages: weak.length,
      strongWarnings: strongWarnings.length,
      weakWarnings: weakWarnings.length,
      errors: errors.length,
      lint500Ms: Number(lintMs.toFixed(3)),
      note: 'synthetic strong/weak fixture; not an actual model comparison',
    })}`,
  );
});
