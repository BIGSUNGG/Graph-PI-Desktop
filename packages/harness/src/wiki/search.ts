/**
 * 검색 색인: FTS5 trigram 키워드 검색 + 벡터 코사인 검색을 RRF 로 합친다.
 * SQLite 파일은 파생 캐시다 — 지워도 페이지에서 다시 만든다.
 * 설계: `docs/10-architecture/llm-wiki-v2-design.md` §6.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Result } from './anchors.ts';
import type { WikiKind } from './kinds.ts';
import type { WikiPage, WikiStatus } from './page.ts';

export type SearchHit = {
  slug: string;
  title: string;
  kind: WikiKind;
  status: WikiStatus;
  summary: string;
  score: number;
};

export type SearchOptions = {
  kind?: WikiKind;
  limit?: number;
  includeArchived?: boolean;
  queryVector?: Float32Array;
};

const SCHEMA_VERSION = '1';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pages(
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
  slug UNINDEXED, title, summary, body, tokenize='trigram'
);
CREATE TABLE IF NOT EXISTS vectors(
  slug TEXT NOT NULL, chunk INTEGER NOT NULL, model TEXT NOT NULL, dim INTEGER NOT NULL, vec BLOB NOT NULL,
  PRIMARY KEY(slug, chunk, model)
);
CREATE TABLE IF NOT EXISTS pending(slug TEXT PRIMARY KEY);
`;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function quoteFts(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function toBytes(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength);
}

function fromBytes(bytes: Uint8Array): Float32Array {
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return new Float32Array(copy as ArrayBuffer);
}

/** RRF: 각 목록의 순위(1부터)마다 1/(k+rank) 를 더해 점수 순으로 슬러그를 돌려준다. */
export function rrf(lists: string[][], k = 60): string[] {
  const scores = new Map<string, number>();
  const order: string[] = [];
  for (const list of lists) {
    list.forEach((slug, index) => {
      if (!scores.has(slug)) order.push(slug);
      scores.set(slug, (scores.get(slug) ?? 0) + 1 / (k + index + 1));
    });
  }
  return order.sort((a, b) => scores.get(b)! - scores.get(a)!);
}

function rrfScores(lists: string[][], k = 60): Map<string, number> {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((slug, index) => {
      scores.set(slug, (scores.get(slug) ?? 0) + 1 / (k + index + 1));
    });
  }
  return scores;
}

export class WikiSearchIndex {
  private readonly db: DatabaseSync;
  private readonly pages = new Map<string, WikiPage>();
  private vectorModel = '';
  private vectorDim = 0;
  private closed = false;

  private constructor(db: DatabaseSync) {
    this.db = db;
  }

  static open(file: string, loadPages: () => WikiPage[], signature: string): Result<WikiSearchIndex> {
    const attempt = (): WikiSearchIndex => {
      if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
      let db: DatabaseSync | null = null;
      try {
        db = new DatabaseSync(file);
        db.exec(SCHEMA);
        const index = new WikiSearchIndex(db);
        const version = index.getMeta('schema_version');
        const storedSignature = index.getMeta('pages_signature');
        const loaded = loadPages();
        if (version !== SCHEMA_VERSION) {
          index.resetSchema();
          index.rebuild(loaded, true);
          index.setMeta('schema_version', SCHEMA_VERSION);
          index.setMeta('pages_signature', signature);
        } else if (storedSignature !== signature) {
          index.rebuild(loaded, false);
          index.setMeta('pages_signature', signature);
        } else {
          for (const page of loaded) index.pages.set(page.slug, page);
        }
        return index;
      } catch (error) {
        try {
          db?.close();
        } catch {
          // 이미 닫힌 연결은 무시한다.
        }
        throw error;
      }
    };

    try {
      return { ok: true, value: attempt() };
    } catch (first) {
      if (file !== ':memory:') {
        for (const suffix of ['', '-wal', '-shm']) {
          try {
            rmSync(file + suffix, { force: true });
          } catch {
            // 지울 수 없으면 아래 두 번째 시도가 오류를 보고한다.
          }
        }
      }
      try {
        return { ok: true, value: attempt() };
      } catch (second) {
        return { ok: false, error: `검색 색인을 열지 못했습니다: ${errorText(first)} / ${errorText(second)}` };
      }
    }
  }

  private getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row === undefined ? null : row.value;
  }

  private setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  private resetSchema(): void {
    this.db.exec('DROP TABLE IF EXISTS pages_fts; DROP TABLE IF EXISTS pages; DROP TABLE IF EXISTS vectors; DROP TABLE IF EXISTS pending;');
    this.db.exec(SCHEMA);
  }

  private insertRow(page: WikiPage): void {
    this.db
      .prepare('INSERT INTO pages(slug, title, summary, body, kind, status) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET title=excluded.title, summary=excluded.summary, body=excluded.body, kind=excluded.kind, status=excluded.status')
      .run(page.slug, page.title, page.summary, page.body, page.kind, page.status);
    this.db.prepare('DELETE FROM pages_fts WHERE slug = ?').run(page.slug);
    this.db.prepare('INSERT INTO pages_fts(slug, title, summary, body) VALUES (?, ?, ?, ?)').run(page.slug, page.title, page.summary, page.body);
  }

  private rebuild(loaded: WikiPage[], fresh: boolean): void {
    let oldMap = new Map<string, { slug: string; title: string; summary: string; body: string }>();
    if (fresh) {
      this.resetSchema();
    } else {
      const old = this.db.prepare('SELECT slug, title, summary, body FROM pages').all() as {
        slug: string;
        title: string;
        summary: string;
        body: string;
      }[];
      oldMap = new Map(old.map((row) => [row.slug, row]));
      this.db.exec('DELETE FROM pages_fts; DELETE FROM pages;');
    }
    const slugs = new Set<string>();
    for (const page of loaded) {
      slugs.add(page.slug);
      this.insertRow(page);
      this.pages.set(page.slug, page);
      if (fresh) {
        this.markPending(page.slug);
      } else {
        const before = oldMap.get(page.slug);
        if (
          before === undefined ||
          before.title !== page.title ||
          before.summary !== page.summary ||
          before.body !== page.body
        ) {
          this.markPending(page.slug);
          this.db.prepare('DELETE FROM vectors WHERE slug = ?').run(page.slug);
        }
      }
    }
    if (!fresh) {
      for (const slug of oldMap.keys()) {
        if (!slugs.has(slug)) {
          this.db.prepare('DELETE FROM vectors WHERE slug = ?').run(slug);
          this.db.prepare('DELETE FROM pending WHERE slug = ?').run(slug);
        }
      }
    }
  }

  /** 지금 모델·차원을 기록한다. 벡터 검색은 이 모델의 벡터만 본다. */
  setVectorModel(model: string, dim: number): void {
    this.vectorModel = model;
    this.vectorDim = dim;
  }

  markPending(slug: string): void {
    this.db.prepare('INSERT OR IGNORE INTO pending(slug) VALUES (?)').run(slug);
  }

  pending(): string[] {
    const rows = this.db.prepare('SELECT slug FROM pending ORDER BY slug').all() as { slug: string }[];
    return rows.map((row) => row.slug);
  }

  upsert(page: WikiPage, vectors?: Float32Array[]): void {
    this.pages.set(page.slug, page);
    this.db.exec('BEGIN');
    try {
      this.insertRow(page);
      if (vectors !== undefined) {
        this.db.prepare('DELETE FROM vectors WHERE slug = ?').run(page.slug);
        const insert = this.db.prepare('INSERT INTO vectors(slug, chunk, model, dim, vec) VALUES (?, ?, ?, ?, ?)');
        vectors.forEach((vec, chunk) => {
          const dim = vec.length;
          insert.run(page.slug, chunk, this.vectorModel, dim, toBytes(vec));
        });
        this.db.prepare('DELETE FROM pending WHERE slug = ?').run(page.slug);
      } else {
        this.markPending(page.slug);
        this.db.prepare('DELETE FROM vectors WHERE slug = ?').run(page.slug);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // 트랜잭션이 이미 끝났으면 무시한다.
      }
      throw error;
    }
  }

  private keywordSlugs(query: string, options: SearchOptions): string[] {
    const q = query.trim();
    if (q === '') return [];
    const archived = options.includeArchived ? 1 : 0;
    const kind = options.kind ?? null;
    if ([...q].length >= 3) {
      try {
        const rows = this.db
          .prepare(
            "SELECT pages.slug AS slug FROM pages_fts JOIN pages ON pages.slug = pages_fts.slug WHERE pages_fts MATCH ? AND (? = 1 OR pages.status != 'archived') AND (? IS NULL OR pages.kind = ?) ORDER BY bm25(pages_fts, 0, 5.0, 3.0, 1.0) LIMIT 30",
          )
          .all(quoteFts(q), archived, kind, kind) as { slug: string }[];
        return rows.map((row) => row.slug);
      } catch {
        // FTS 질의가 실패하면 아래 LIKE 로 대신한다.
      }
    }
    const pattern = `%${escapeLike(q)}%`;
    const rows = this.db
      .prepare(
        "SELECT slug FROM pages WHERE (title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\') AND (? = 1 OR pages.status != 'archived') AND (? IS NULL OR pages.kind = ?) ORDER BY slug LIMIT 30",
      )
      .all(pattern, pattern, pattern, archived, kind, kind) as { slug: string }[];
    return rows.map((row) => row.slug);
  }

  private vectorSlugs(queryVector: Float32Array, options: SearchOptions): string[] {
    if (this.vectorModel === '' || queryVector.length !== this.vectorDim) return [];
    const rows = this.db
      .prepare('SELECT slug, dim, vec FROM vectors WHERE model = ? AND dim = ?')
      .all(this.vectorModel, queryVector.length) as { slug: string; dim: number; vec: Uint8Array }[];
    const best = new Map<string, number>();
    for (const row of rows) {
      const page = this.pages.get(row.slug);
      if (page === undefined) continue;
      if (!options.includeArchived && page.status === 'archived') continue;
      if (options.kind !== undefined && page.kind !== options.kind) continue;
      const similarity = cosine(queryVector, fromBytes(row.vec));
      const known = best.get(row.slug);
      if (known === undefined || similarity > known) best.set(row.slug, similarity);
    }
    return [...best.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 30).map(([slug]) => slug);
  }

  search(query: string, options: SearchOptions = {}): SearchHit[] {
    const keyword = this.keywordSlugs(query, options);
    const lists = [keyword];
    if (options.queryVector !== undefined) lists.push(this.vectorSlugs(options.queryVector, options));
    const ordered = rrf(lists);
    const scores = rrfScores(lists);
    const limit = options.limit ?? 10;
    const hits: SearchHit[] = [];
    for (const slug of ordered) {
      const page = this.pages.get(slug);
      if (page === undefined) continue;
      if (!options.includeArchived && page.status === 'archived') continue;
      if (options.kind !== undefined && page.kind !== options.kind) continue;
      hits.push({
        slug: page.slug,
        title: page.title,
        kind: page.kind,
        status: page.status,
        summary: page.summary,
        score: scores.get(slug) ?? 0,
      });
      if (hits.length >= limit) break;
    }
    return hits;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}
