/**
 * 위키 하나(Root 또는 Group)의 진입점 — 작성자 검사, 쓰기 트랜잭션, 검색·lint 조합.
 * 설계: `docs/10-architecture/llm-wiki-v2-design.md` §4·§5·§6·§8·§11.3.
 */
import {
  readFileSync,
  readdirSync,
  statSync,
} from 'node:fs';
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import {
  formatAnchor,
  freshness,
  freshnessKey,
  mainBranch,
  parseAnchor,
  readBlobs,
} from './anchors.ts';
import type { Anchor, Freshness, GitRunner } from './anchors.ts';
import {
  groupKey,
  lastChange as changeText,
  renderIndex,
  renderLog,
  renderSchema,
  renderStatus,
  statusLabel,
  statusSummary,
} from './catalog.ts';
import type { StatusSummary } from './catalog.ts';
import { chunkPage } from './embed.ts';
import type { Embedder } from './embed.ts';
import {
  appendEvent,
  foldGroups,
  foldRequests,
  isGroupReflected,
  nextRequestId,
  pageHistory,
  pendingGroups,
  readEvents,
} from './events.ts';
import type {
  EventBy,
  GroupEvent,
  GroupStatus,
  HistoryEntry,
  MigrateEvent,
  RequestRecord,
  WikiEvent,
} from './events.ts';
import { KIND_SPECS, isWikiKind } from './kinds.ts';
import type { WikiKind } from './kinds.ts';
import {
  checkPage,
  frontMatterIssue,
  lintWiki,
  LINT_RULES,
} from './lint.ts';
import type { Issue } from './lint.ts';
import { withLock } from './lock.ts';
import {
  extractLinks,
  parsePage,
  renderPage,
  validateSlug,
} from './page.ts';
import type { WikiPage, WikiStatus } from './page.ts';
import { WikiSearchIndex } from './search.ts';

/** 허브·봇이 위키를 쓸 수 없는 세션이면 CLI 가 이 문구로 거부한다(exit 1). */
export const WIKI_WRITER_ONLY = '위키는 지식 관리자만 쓸 수 있습니다';

export type WikiFailure = { ok: false; error: string; code?: 1 | 2 };
export type WikiResult<T> = { ok: true; value: T } | WikiFailure;

export type Actor = { sessionId: string; role: string };

export type WikiScope = 'root' | 'group';

export type RepoRef = { key: string; path: string };

export type EventContext = { groupId: string | null; listItemId: string | null };

export type WikiStoreOptions = {
  dir: string;
  scope: WikiScope;
  repos: RepoRef[];
  git: GitRunner;
  embedder: () => Promise<Embedder | null>;
  rootDir?: string;
};

type ActorInput = { actor?: Actor };
type ContextInput = { context?: EventContext };

export type WriteInput = ActorInput &
  ContextInput & {
    slug: string;
    baseRevision: number;
    title: string;
    kind: string;
    summary: string;
    body: string;
    status?: WikiStatus;
    anchors?: string[];
    supersedes?: string[];
    amends?: string[];
    kr?: string | null;
    reason: string;
  };

export type ArchiveInput = ActorInput &
  ContextInput & {
    slug: string;
    baseRevision: number;
    reason: string;
  };

export type RequestInput = ActorInput &
  ContextInput & {
    question: string;
    reason: string;
    scope?: string[];
    page?: string | null;
  };

export type ResolveInput = ActorInput & {
  id: string;
  page?: string | null;
  unknown?: string[];
};

export type ReflectedInput = ActorInput & {
  groupId: string;
  pages: string[];
};

export type LintInput = ActorInput & {
  page?: string;
  fileRequests?: boolean;
};

export type WriteResult = {
  slug: string;
  revision: number;
  warnings: Issue[];
  notes: string[];
};

export type ArchiveResult = {
  slug: string;
  revision: number;
  notes: string[];
};

export type ReadResult = {
  page: WikiPage;
  freshness: Freshness;
  backlinks: string[];
};

export type SearchOutput = {
  slug: string;
  title: string;
  kind: WikiKind;
  status: WikiStatus;
  summary: string;
  score: number;
  freshness: Freshness;
};

export type SearchResult = {
  hits: SearchOutput[];
  mode: 'hybrid' | 'keyword';
  reason?: 'model-missing' | 'model-error';
  error?: string;
};

export type RequestResult = {
  id: string;
  duplicate: boolean;
};

export type LintResult = {
  issues: Issue[];
  requestsCount: number;
  createdRequests: string[];
  notes: string[];
};

export type StatusRow = {
  groupId: string;
  name: string;
  label: string;
  startedAt: string;
  lastChange: string;
  summary: string;
  pending: boolean;
};

export type PendingRow = {
  groupId: string;
  name: string;
  mergedAt: string;
  mergeHubSessionId: string | null;
};

export type StatusResult = {
  rows: StatusRow[];
  pending: PendingRow[];
};

export type ReflectedResult = {
  groupId: string;
  name: string;
  pages: string[];
};

export type WikiStore = {
  search: (
    query: string,
    options?: { kind?: string; limit?: number; includeArchived?: boolean },
  ) => Promise<WikiResult<SearchResult>>;
  read: (slug: string) => Promise<WikiResult<ReadResult>>;
  write: (input: WriteInput, actor?: Actor) => Promise<WikiResult<WriteResult>>;
  archive: (input: ArchiveInput, actor?: Actor) => Promise<WikiResult<ArchiveResult>>;
  history: (slug: string) => Promise<WikiResult<HistoryEntry[]>>;
  request: (input: RequestInput, actor?: Actor) => Promise<WikiResult<RequestResult>>;
  requests: (filter?: { status?: 'open' | 'resolved'; id?: string }) => Promise<WikiResult<RequestRecord[]>>;
  resolve: (input: ResolveInput, actor?: Actor) => Promise<WikiResult<{ id: string; page: string | null; unknown: string[] }>>;
  lint: (input?: LintInput, actor?: Actor) => Promise<WikiResult<LintResult>>;
  status: (options?: { pending?: boolean }) => Promise<WikiResult<StatusResult>>;
  reflected: (input: ReflectedInput, actor?: Actor) => Promise<WikiResult<ReflectedResult>>;
};

// ── 공통 유틸 ───────────────────────────────────────────────────

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function nowIso(): string {
  return new Date().toISOString();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

function fail<T = never>(error: string, code: 1 | 2 = 1): WikiResult<T> {
  return { ok: false, error, code };
}

function failure(error: string, code: 1 | 2 = 1): WikiFailure {
  return { ok: false, error, code };
}

/** tmp+rename. Windows 의 짧은 파일 잠금(EPERM·EBUSY)은 몇 번 다시 시도한다. */
async function writeAtomic(path: string, content: string): Promise<void> {
  const tmp = `${path}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, content, 'utf8');
  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await rename(tmp, path);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if ((code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') && attempt < 5) {
          await sleep(25);
          continue;
        }
        throw error;
      }
    }
  } catch (error) {
    try {
      await unlink(tmp);
    } catch {
      // 정리 실패는 원래 오류를 가리지 않는다.
    }
    throw error;
  }
}

async function ensureLayout(dir: string): Promise<void> {
  await mkdir(join(dir, 'pages'), { recursive: true });
  await mkdir(join(dir, '.wiki'), { recursive: true });
}

function pagePath(dir: string, slug: string): string {
  return join(dir, 'pages', `${slug}.md`);
}

async function locked<T>(
  dir: string,
  fn: () => Promise<WikiResult<T>>,
): Promise<WikiResult<T>> {
  try {
    const result = await withLock(dir, fn);
    if (!result.ok) return fail(result.error, 1);
    return result.value;
  } catch (error) {
    return fail(`위키 작업에 실패했습니다: ${errorText(error)}`, 1);
  }
}

// ── 파일 스캔 ───────────────────────────────────────────────────

type PageScan = {
  pages: WikiPage[];
  /** 깨진 앞머리 파일: slug → 오류 문구 */
  invalid: Map<string, string>;
};

async function scanPages(dir: string): Promise<PageScan> {
  const pages: WikiPage[] = [];
  const invalid = new Map<string, string>();
  let names: string[];
  try {
    names = await readdir(join(dir, 'pages'));
  } catch {
    return { pages, invalid };
  }
  for (const name of names.filter((entry) => entry.endsWith('.md')).sort()) {
    const slug = name.slice(0, -3);
    const text = await readText(join(dir, 'pages', name));
    if (text === null) continue;
    const parsed = parsePage(slug, text);
    if (parsed.ok) pages.push(parsed.page);
    else invalid.set(slug, parsed.error);
  }
  return { pages, invalid };
}

function loadPagesSync(dir: string): WikiPage[] {
  const pages: WikiPage[] = [];
  let names: string[];
  try {
    names = readdirSync(join(dir, 'pages'));
  } catch {
    return pages;
  }
  for (const name of names.filter((entry) => entry.endsWith('.md')).sort()) {
    const slug = name.slice(0, -3);
    let text: string;
    try {
      text = readFileSync(join(dir, 'pages', name), 'utf8');
    } catch {
      continue;
    }
    const parsed = parsePage(slug, text);
    if (parsed.ok) pages.push(parsed.page);
  }
  return pages;
}

/** 페이지 수 + 가장 늦은 mtime. 사람이 Obsidian 에서 고친 것을 감지한다. */
function pagesSignature(dir: string): string {
  let names: string[] = [];
  try {
    names = readdirSync(join(dir, 'pages'));
  } catch {
    return '0:0';
  }
  const md = names.filter((name) => name.endsWith('.md'));
  let max = 0;
  for (const name of md) {
    try {
      const info = statSync(join(dir, 'pages', name));
      if (info.mtimeMs > max) max = info.mtimeMs;
    } catch {
      // 사라진 파일은 무시한다.
    }
  }
  return `${md.length}:${max}`;
}

// ── git · freshness ─────────────────────────────────────────────

async function computeMainBranches(
  repos: RepoRef[],
  git: GitRunner,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const repo of repos) {
    const result = await mainBranch(git, repo.path);
    if (result.ok) out.set(repo.key, result.value);
  }
  return out;
}

async function buildCurrent(
  anchors: Anchor[],
  options: WikiStoreOptions,
  mains?: Map<string, string>,
): Promise<Map<string, { ok: true; blob: string } | { ok: false; reason: 'anchor-repo-missing' | 'ref-missing' | 'main-unknown' }>> {
  const current = new Map<
    string,
    { ok: true; blob: string } | { ok: false; reason: 'anchor-repo-missing' | 'ref-missing' | 'main-unknown' }
  >();
  const repoByKey = new Map(options.repos.map((repo) => [repo.key, repo.path]));
  const mainBranches = options.scope === 'root' ? (mains ?? (await computeMainBranches(options.repos, options.git))) : new Map<string, string>();
  const groups = new Map<string, { repoPath: string; ref: string; anchors: Anchor[] }>();

  for (const anchor of anchors) {
    const key = freshnessKey(anchor);
    const repoPath = repoByKey.get(anchor.repoKey);
    if (repoPath === undefined) {
      current.set(key, { ok: false, reason: 'anchor-repo-missing' });
      continue;
    }
    let branch = anchor.branch;
    if (options.scope === 'root') {
      const main = mainBranches.get(anchor.repoKey);
      if (main === undefined) {
        current.set(key, { ok: false, reason: 'main-unknown' });
        continue;
      }
      branch = main;
    }
    const ref = `refs/heads/${branch}`;
    const groupKeyName = `${repoPath}\0${ref}`;
    let group = groups.get(groupKeyName);
    if (group === undefined) {
      group = { repoPath, ref, anchors: [] };
      groups.set(groupKeyName, group);
    }
    group.anchors.push(anchor);
  }

  for (const group of groups.values()) {
    const result = await readBlobs(
      options.git,
      group.repoPath,
      group.ref,
      group.anchors.map((anchor) => anchor.path),
    );
    if (!result.ok) {
      for (const anchor of group.anchors) {
        current.set(freshnessKey(anchor), { ok: false, reason: 'ref-missing' });
      }
      continue;
    }
    for (const anchor of group.anchors) {
      const blob = result.value.get(anchor.path);
      if (blob !== undefined) current.set(freshnessKey(anchor), { ok: true, blob });
    }
  }
  return current;
}

async function computeFreshness(
  pages: WikiPage[],
  options: WikiStoreOptions,
  mains?: Map<string, string>,
): Promise<Map<string, Freshness>> {
  const allAnchors = pages.flatMap((page) => page.anchors);
  const current = await buildCurrent(allAnchors, options, mains);
  const out = new Map<string, Freshness>();
  for (const page of pages) out.set(page.slug, freshness(page.anchors, current));
  return out;
}

// ── 작성자 목록 ─────────────────────────────────────────────────

function writersFile(wikiDirPath: string): string {
  return join(wikiDirPath, '.wiki', 'writers.json');
}

/** 위키를 쓸 수 있는 세션 id 목록. 파일이 없거나 깨졌으면 빈 목록이다. */
export async function wikiWriters(wikiDirPath: string): Promise<string[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(writersFile(wikiDirPath), 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item !== '');
  } catch {
    return [];
  }
}

export async function isWikiWriter(wikiDirPath: string, sessionId: string): Promise<boolean> {
  return (await wikiWriters(wikiDirPath)).includes(sessionId);
}

/** 앱 전용: 지식 관리자 세션을 띄우기 전에 그 id 를 등록한다. 이미 있으면 아무것도 하지 않는다. */
export async function addWikiWriter(wikiDirPath: string, sessionId: string): Promise<void> {
  if (sessionId.trim() === '') throw new Error('세션 id 가 필요합니다');
  const current = await wikiWriters(wikiDirPath);
  if (current.includes(sessionId)) return;
  const file = writersFile(wikiDirPath);
  await mkdir(dirname(file), { recursive: true });
  await writeAtomic(file, `${JSON.stringify([...current, sessionId], null, 2)}\n`);
}

// ── v1 이전 ─────────────────────────────────────────────────────

function localDate(): string {
  const now = new Date();
  const y = String(now.getFullYear());
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

/**
 * v1 위키 폴더(`.wiki` 없음, `.meta` 있음)면 옆으로 이름을 바꾸고 새 v2 폴더를 만든다.
 * 원본 자료를 복사하지 않는다. 이름 바꾸면 첫 사건 `migrate` 를 남긴다.
 */
export async function ensureV2(
  dir: string,
): Promise<{ ok: true; value: { renamedTo: string | null } } | WikiFailure> {
  try {
    if (!(await exists(dir))) {
      await ensureLayout(dir);
      return { ok: true, value: { renamedTo: null } };
    }
    if (await exists(join(dir, '.wiki'))) {
      await ensureLayout(dir);
      return { ok: true, value: { renamedTo: null } };
    }
    const parent = dirname(dir);
    const base = basename(dir);
    const stamp = localDate();
    let target = join(parent, `${base}.v1-${stamp}`);
    let n = 2;
    while (await exists(target)) {
      target = join(parent, `${base}.v1-${stamp}-${n}`);
      n += 1;
    }
    try {
      await rename(dir, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && (await exists(join(dir, '.wiki')))) {
        return { ok: true, value: { renamedTo: null } };
      }
      if ((error as NodeJS.ErrnoException).code === 'EEXIST' || (error as NodeJS.ErrnoException).code === 'EPERM') {
        // 다른 프로세스가 먼저 옮겼을 수 있다.
        if (await exists(join(dir, '.wiki'))) {
          await ensureLayout(dir);
          return { ok: true, value: { renamedTo: null } };
        }
      }
      throw error;
    }
    await ensureLayout(dir);
    const event: MigrateEvent = { type: 'migrate', at: nowIso(), renamedTo: target };
    await appendEvent(dir, event);
    await writeAtomic(join(dir, 'log.md'), renderLog([event]));
    return { ok: true, value: { renamedTo: target } };
  } catch (error) {
    return failure(`v1 위키 폴더를 옮기지 못했습니다: ${errorText(error)}`, 1);
  }
}

// ── STATUS 요약 ─────────────────────────────────────────────────

async function collectStatusSummaries(
  rootWikiDir: string,
  groups: GroupStatus[],
  rootPages: WikiPage[],
): Promise<Map<string, StatusSummary>> {
  const summaries = new Map<string, StatusSummary>();
  const rootBySlug = new Map(rootPages.map((page) => [page.slug, page]));
  const projectFolder = dirname(dirname(rootWikiDir));

  for (const group of groups) {
    const entry: StatusSummary = {};
    const key = groupKey(group.groupId);
    if (group.last === 'reflected' || (group.last === 'deleted' && group.reflected)) {
      const page = rootBySlug.get(`work-${key}`);
      if (page !== undefined) entry.summary = page.summary;
    }
    if (group.last === 'created' || group.last === 'merged') {
      const folder = `group_${group.name}`;
      const text = await readText(join(projectFolder, folder, 'wiki', 'pages', 'work.md'));
      if (text !== null) {
        const parsed = parsePage('work', text);
        if (parsed.ok) {
          entry.summary = parsed.page.summary;
          entry.workUpdatedAt = parsed.page.updated;
          entry.folderName = folder;
        }
      }
    }
    if (Object.keys(entry).length > 0) summaries.set(group.groupId, entry);
  }
  return summaries;
}

async function renderRootStatusFile(rootWikiDir: string, rootPages?: WikiPage[]): Promise<void> {
  const events = await readEvents(rootWikiDir);
  const groups = foldGroups(events);
  const pages = rootPages ?? (await scanPages(rootWikiDir)).pages;
  const summaries = await collectStatusSummaries(rootWikiDir, groups, pages);
  await mkdir(rootWikiDir, { recursive: true });
  await writeAtomic(join(rootWikiDir, 'STATUS.md'), renderStatus(groups, summaries));
}

// ── 생성 문서·검색 색인 ─────────────────────────────────────────

async function regenerateDocs(dir: string, options: WikiStoreOptions): Promise<void> {
  await ensureLayout(dir);
  const scan = await scanPages(dir);
  const events = await readEvents(dir);
  const fresh = await computeFreshness(scan.pages, options);
  await writeAtomic(join(dir, 'index.md'), renderIndex(scan.pages, fresh));
  await writeAtomic(join(dir, 'log.md'), renderLog(events));
  await writeAtomic(join(dir, 'SCHEMA.md'), renderSchema(KIND_SPECS, LINT_RULES));
  if (options.scope === 'root') await renderRootStatusFile(dir, scan.pages);
}

async function openIndex(dir: string): Promise<WikiResult<WikiSearchIndex>> {
  const opened = WikiSearchIndex.open(
    join(dir, '.wiki', 'search.sqlite'),
    () => loadPagesSync(dir),
    pagesSignature(dir),
  );
  if (!opened.ok) return fail(opened.error, 1);
  return { ok: true, value: opened.value };
}

async function updateIndexPage(
  dir: string,
  options: WikiStoreOptions,
  page: WikiPage,
): Promise<void> {
  const opened = await openIndex(dir);
  if (!opened.ok) return;
  const index = opened.value;
  try {
    let embedder: Embedder | null = null;
    try {
      embedder = await options.embedder();
    } catch {
      embedder = null;
    }
    if (embedder === null) {
      index.upsert(page);
    } else {
      let vectors: Float32Array[] | undefined;
      try {
        index.setVectorModel(embedder.model, embedder.dim);
        const chunks = chunkPage(page);
        vectors = await embedder.embed(chunks, 'doc');
      } catch {
        vectors = undefined;
      }
      index.upsert(page, vectors);
      try {
        await embedder.close();
      } catch {
        // 닫기 실패는 무시한다.
      }
    }
  } finally {
    index.close();
  }
}

async function embedPending(dir: string, options: WikiStoreOptions): Promise<void> {
  let embedder: Embedder | null = null;
  try {
    embedder = await options.embedder();
  } catch {
    return;
  }
  if (embedder === null) return;
  const opened = await openIndex(dir);
  if (!opened.ok) {
    try {
      await embedder.close();
    } catch {
      // ignore
    }
    return;
  }
  const index = opened.value;
  try {
    index.setVectorModel(embedder.model, embedder.dim);
    const pending = index.pending();
    if (pending.length === 0) return;
    const pages = new Map(loadPagesSync(dir).map((page) => [page.slug, page]));
    for (const slug of pending) {
      const page = pages.get(slug);
      if (page === undefined) continue;
      try {
        const vectors = await embedder.embed(chunkPage(page), 'doc');
        index.upsert(page, vectors);
      } catch {
        // 한 페이지 실패는 다음 lint 에서 다시 시도한다.
      }
    }
  } finally {
    index.close();
    try {
      await embedder.close();
    } catch {
      // ignore
    }
  }
}

// ── 앵커 채움 ───────────────────────────────────────────────────

type AnchorResolution = { ok: true; anchors: Anchor[] } | WikiFailure;

function branchOmitted(raw: string): boolean {
  const at = raw.indexOf('@');
  if (at < 0) return false;
  let rest = raw.slice(at + 1);
  const hash = rest.lastIndexOf('#');
  if (hash >= 0) rest = rest.slice(0, hash);
  return !rest.includes(':');
}

async function resolveAnchors(
  rawAnchors: string[],
  slug: string,
  options: WikiStoreOptions,
  mains: Map<string, string>,
): Promise<AnchorResolution> {
  const repoByKey = new Map(options.repos.map((repo) => [repo.key, repo.path]));
  const anchors: Anchor[] = [];
  for (const raw of rawAnchors) {
    const parsed = parseAnchor(raw);
    if (!parsed.ok) return failure(parsed.error, 2);
    const anchor = { ...parsed.anchor };
    const repoPath = repoByKey.get(anchor.repoKey);
    if (repoPath === undefined) return failure(`프로젝트에 없는 저장소입니다: ${anchor.repoKey}`, 1);
    if (branchOmitted(raw)) {
      const main = mains.get(anchor.repoKey);
      if (main === undefined) return failure(`메인 브랜치를 알 수 없습니다: ${anchor.repoKey}`, 1);
      anchor.branch = main;
    }
    if (options.scope === 'root') {
      const main = mains.get(anchor.repoKey);
      if (main !== undefined && anchor.branch !== main) {
        return failure(`Root 위키 앵커는 메인 브랜치(${main}) 기준이어야 합니다`, 2);
      }
    }
    anchors.push(anchor);
  }

  // 저장소·ref 쌍마다 한 번만 ls-tree 를 부른다.
  const groups = new Map<string, { repoPath: string; ref: string; anchors: Anchor[] }>();
  for (const anchor of anchors) {
    const repoPath = repoByKey.get(anchor.repoKey)!;
    const ref = `refs/heads/${anchor.branch}`;
    const key = `${repoPath}\0${ref}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { repoPath, ref, anchors: [] };
      groups.set(key, group);
    }
    group.anchors.push(anchor);
  }
  for (const group of groups.values()) {
    const result = await readBlobs(
      options.git,
      group.repoPath,
      group.ref,
      group.anchors.map((anchor) => anchor.path),
    );
    if (!result.ok) {
      const branch = group.ref.replace(/^refs\/heads\//, '');
      return failure(`앵커 브랜치를 찾지 못했습니다: ${branch}`, 1);
    }
    for (const anchor of group.anchors) {
      const blob = result.value.get(anchor.path);
      if (blob === undefined) {
        return failure(`앵커 경로를 찾지 못했습니다: ${anchor.repoKey}@${anchor.branch}:${anchor.path}`, 1);
      }
      anchor.blob = blob;
    }
  }
  // slug 는 향후 메시지에 쓰기 위해 남겨 둔다.
  void slug;
  return { ok: true, anchors };
}

// ── 작성자 판정 ─────────────────────────────────────────────────

async function checkWriter(
  dir: string,
  actor: Actor | undefined,
): Promise<WikiFailure | null> {
  if (actor === undefined || actor.role !== 'knowledge') {
    return failure(WIKI_WRITER_ONLY, 1);
  }
  if (!(await isWikiWriter(dir, actor.sessionId))) {
    return failure(WIKI_WRITER_ONLY, 1);
  }
  return null;
}

function pickActor(input: ActorInput, actor?: Actor): Actor | undefined {
  return actor ?? input.actor;
}

function eventBy(actor: Actor): EventBy {
  return { sessionId: actor.sessionId, role: actor.role };
}

// ── 스토어 ─────────────────────────────────────────────────────

export function createWikiStore(options: WikiStoreOptions): WikiStore {
  const { dir, scope } = options;

  async function prepared(): Promise<WikiFailure | null> {
    if (scope !== 'root') return null;
    const migrated = await ensureV2(dir);
    if (!migrated.ok) return failure(migrated.error, 1);
    return null;
  }

  async function refreshRootStatus(): Promise<string | null> {
    if (scope !== 'group' || options.rootDir === undefined) return null;
    const rootDir = options.rootDir;
    const ready = await ensureV2(rootDir);
    if (!ready.ok) return 'STATUS.md 갱신을 미뤘습니다';
    const result = await locked(rootDir, async () => {
      await renderRootStatusFile(rootDir);
      return { ok: true, value: null };
    });
    return result.ok ? null : 'STATUS.md 갱신을 미뤘습니다';
  }

  async function statusTotals(): Promise<{
    events: WikiEvent[];
    groups: GroupStatus[];
    summaries: Map<string, StatusSummary>;
    pages: WikiPage[];
  }> {
    const events = await readEvents(dir);
    const groups = foldGroups(events);
    const pages = (await scanPages(dir)).pages;
    const summaries =
      scope === 'root' ? await collectStatusSummaries(dir, groups, pages) : new Map<string, StatusSummary>();
    const result = { events, groups, summaries, pages };
    return result;
  }

  return {
    async search(query, searchOptions = {}) {
      const prep = await prepared();
      if (prep !== null) return prep;
      const q = query.trim();
      if (q === '') return fail('검색어가 비어 있습니다', 2);
      const opened = await openIndex(dir);
      if (!opened.ok) return opened;
      const index = opened.value;

      let embedder: Embedder | null = null;
      let reason: SearchResult['reason'];
      let errorDetail: string | undefined;
      try {
        embedder = await options.embedder();
      } catch (error) {
        reason = 'model-error';
        errorDetail = errorText(error);
      }
      if (embedder === null && reason === undefined) reason = 'model-missing';

      let queryVector: Float32Array | undefined;
      let mode: SearchResult['mode'] = 'keyword';
      if (embedder !== null) {
        index.setVectorModel(embedder.model, embedder.dim);
        try {
          const vectors = await embedder.embed([q], 'query');
          const first = vectors[0];
          if (first === undefined) {
            reason = 'model-error';
          } else {
            queryVector = first;
            mode = 'hybrid';
            reason = undefined;
          }
        } catch (error) {
          reason = 'model-error';
          errorDetail = errorText(error);
        }
      }

      try {
        const kind = searchOptions.kind !== undefined && isWikiKind(searchOptions.kind) ? searchOptions.kind : undefined;
        const hitsRaw =
          searchOptions.kind !== undefined && kind === undefined
            ? []
            : index.search(q, {
                kind,
                limit: searchOptions.limit ?? 10,
                includeArchived: searchOptions.includeArchived ?? false,
                queryVector,
              });
        const pages = loadPagesSync(dir);
        const bySlug = new Map(pages.map((page) => [page.slug, page]));
        const anchors = hitsRaw.flatMap((hit) => bySlug.get(hit.slug)?.anchors ?? []);
        const mains = scope === 'root' ? await computeMainBranches(options.repos, options.git) : undefined;
        const current = await buildCurrent(anchors, options, mains);
        const hits: SearchOutput[] = hitsRaw.map((hit) => {
          const page = bySlug.get(hit.slug);
          return {
            ...hit,
            freshness: freshness(page?.anchors ?? [], current),
          };
        });
        const value: SearchResult = { hits, mode };
        if (reason !== undefined) value.reason = reason;
        if (errorDetail !== undefined) value.error = errorDetail;
        return { ok: true, value };
      } finally {
        index.close();
        if (embedder !== null) {
          try {
            await embedder.close();
          } catch {
            // ignore
          }
        }
      }
    },

    async read(slug) {
      const prep = await prepared();
      if (prep !== null) return prep;
      const scan = await scanPages(dir);
      const page = scan.pages.find((candidate) => candidate.slug === slug);
      if (page === undefined) {
        const invalid = scan.invalid.get(slug);
        if (invalid !== undefined) return fail(invalid, 1);
        return fail(`없는 위키 페이지입니다: ${slug}`, 1);
      }
      const mains = scope === 'root' ? await computeMainBranches(options.repos, options.git) : undefined;
      const current = await buildCurrent(page.anchors, options, mains);
      const backlinks: string[] = [];
      for (const candidate of scan.pages) {
        if (candidate.slug === slug) continue;
        const links = extractLinks(candidate.body);
        if (links.some((link) => link.scope === 'same' && link.slug === slug)) backlinks.push(candidate.slug);
      }
      backlinks.sort();
      return {
        ok: true,
        value: {
          page,
          freshness: freshness(page.anchors, current),
          backlinks,
        },
      };
    },

    async write(input, actorArg) {
      const actor = pickActor(input, actorArg);
      const writerError = await checkWriter(dir, actor);
      if (writerError !== null) return writerError;
      if (actor === undefined) return fail(WIKI_WRITER_ONLY, 1);

      const slugError = validateSlug(input.slug);
      if (slugError !== null) return fail(slugError, 2);
      if (!Number.isInteger(input.baseRevision) || input.baseRevision < 0) {
        return fail('base-revision 은 0 이상의 정수여야 합니다', 2);
      }
      if (input.title.trim() === '') return fail('title 이 비어 있습니다', 2);
      if (input.reason.trim() === '') return fail('이유가 비어 있습니다', 2);
      const status = input.status ?? 'draft';
      if (status !== 'draft' && status !== 'verified') {
        return fail(`상태는 draft 또는 verified 여야 합니다: ${status}`, 2);
      }
      const prep = await prepared();
      if (prep !== null) return prep;

      return locked(dir, async () => {
        await ensureLayout(dir);
        const scan = await scanPages(dir);
        const existing = scan.pages.find((page) => page.slug === input.slug);
        const invalidExisting = scan.invalid.get(input.slug);
        if (invalidExisting !== undefined) return fail(invalidExisting, 1);
        const currentRevision = existing?.revision ?? 0;
        if (input.baseRevision !== currentRevision) {
          return fail(`conflict rev=${currentRevision}`, 1);
        }

        const mains = await computeMainBranches(options.repos, options.git);
        const resolved = await resolveAnchors(
          input.anchors ?? [],
          input.slug,
          options,
          mains,
        );
        if (!resolved.ok) return resolved;

        const supersedes = input.supersedes ?? [];
        for (const target of supersedes) {
          if (!scan.pages.some((page) => page.slug === target)) {
            return fail(`없는 페이지를 supersedes 로 적었습니다: ${target}`, 2);
          }
        }
        const amends = input.amends ?? [];
        if (scope === 'group' && amends.length > 0 && options.rootDir !== undefined) {
          const rootPages = (await scanPages(options.rootDir)).pages;
          for (const target of amends) {
            if (!rootPages.some((page) => page.slug === target)) {
              return fail(`없는 Root 페이지를 amends 로 적었습니다: ${target}`, 2);
            }
          }
        }

        const now = nowIso();
        const page: WikiPage = {
          slug: input.slug,
          title: input.title,
          kind: input.kind as WikiKind,
          summary: input.summary,
          status,
          revision: currentRevision + 1,
          anchors: resolved.anchors,
          supersedes: [...supersedes],
          amends: [...amends],
          updated: now,
          updatedBy: actor.sessionId,
          body: input.body,
        };

        const pageIssues = checkPage(page, { scope, mainBranch: mains });
        const errors = pageIssues.filter((issue) => issue.level === 'E');
        if (errors.length > 0) {
          return fail(errors.map((issue) => issue.detail).join('\n'), 2);
        }

        // 쓰기 경고: 이 페이지에 대한 checkPage W + 페이지 사이 W.
        const candidatePages = [...scan.pages.filter((candidate) => candidate.slug !== page.slug), page];
        const fresh = await computeFreshness(candidatePages, options, mains);
        let rootSlugs: Set<string> | undefined;
        if (scope === 'group' && options.rootDir !== undefined) {
          rootSlugs = new Set((await scanPages(options.rootDir)).pages.map((candidate) => candidate.slug));
        }
        const wikiIssues = lintWiki(
          candidatePages,
          fresh,
          scope,
          rootSlugs === undefined ? {} : { rootSlugs },
        );
        const warnings = [
          ...pageIssues.filter((issue) => issue.level === 'W'),
          ...wikiIssues.filter((issue) => issue.level === 'W' && issue.slug === page.slug),
        ];

        const file = pagePath(dir, page.slug);
        if (existing !== undefined) {
          const historyDir = join(dir, '.wiki', 'history', page.slug);
          await mkdir(historyDir, { recursive: true });
          await copyFile(file, join(historyDir, `${currentRevision}.md`)).catch(() => undefined);
        }
        await writeAtomic(file, renderPage(page));

        const event = {
          type: 'write' as const,
          at: now,
          page: page.slug,
          revision: page.revision,
          prevRevision: currentRevision === 0 ? null : currentRevision,
          by: eventBy(actor),
          reason: input.reason,
          kr: input.kr ?? null,
          anchors: page.anchors.map(formatAnchor),
          ...(input.context === undefined ? {} : { context: input.context }),
        };
        await appendEvent(dir, event);

        await updateIndexPage(dir, options, page);
        await regenerateDocs(dir, options);
        const notes: string[] = [];
        if (scope === 'group' && page.slug === 'work') {
          const note = await refreshRootStatus();
          if (note !== null) notes.push(note);
        }
        return {
          ok: true,
          value: { slug: page.slug, revision: page.revision, warnings, notes },
        };
      });
    },

    async archive(input, actorArg) {
      const actor = pickActor(input, actorArg);
      const writerError = await checkWriter(dir, actor);
      if (writerError !== null) return writerError;
      if (actor === undefined) return fail(WIKI_WRITER_ONLY, 1);
      const slugError = validateSlug(input.slug);
      if (slugError !== null) return fail(slugError, 2);
      if (!Number.isInteger(input.baseRevision) || input.baseRevision < 0) {
        return fail('base-revision 은 0 이상의 정수여야 합니다', 2);
      }
      if (input.reason.trim() === '') return fail('이유가 비어 있습니다', 2);
      const prep = await prepared();
      if (prep !== null) return prep;

      return locked(dir, async () => {
        await ensureLayout(dir);
        const scan = await scanPages(dir);
        const invalid = scan.invalid.get(input.slug);
        if (invalid !== undefined) return fail(invalid, 1);
        const existing = scan.pages.find((page) => page.slug === input.slug);
        if (existing === undefined) return fail(`없는 위키 페이지입니다: ${input.slug}`, 1);
        if (input.baseRevision !== existing.revision) {
          return fail(`conflict rev=${existing.revision}`, 1);
        }
        const now = nowIso();
        const page: WikiPage = {
          ...existing,
          status: 'archived',
          revision: existing.revision + 1,
          updated: now,
          updatedBy: actor.sessionId,
        };
        const file = pagePath(dir, page.slug);
        const historyDir = join(dir, '.wiki', 'history', page.slug);
        await mkdir(historyDir, { recursive: true });
        await copyFile(file, join(historyDir, `${existing.revision}.md`)).catch(() => undefined);
        await writeAtomic(file, renderPage(page));
        const event = {
          type: 'archive' as const,
          at: now,
          page: page.slug,
          revision: page.revision,
          prevRevision: existing.revision,
          by: eventBy(actor),
          reason: input.reason,
          ...(input.context === undefined ? {} : { context: input.context }),
        };
        await appendEvent(dir, event);
        await updateIndexPage(dir, options, page);
        await regenerateDocs(dir, options);
        const notes: string[] = [];
        if (scope === 'group' && page.slug === 'work') {
          const note = await refreshRootStatus();
          if (note !== null) notes.push(note);
        }
        return { ok: true, value: { slug: page.slug, revision: page.revision, notes } };
      });
    },

    async history(slug) {
      const prep = await prepared();
      if (prep !== null) return prep;
      const events = await readEvents(dir);
      const entries = pageHistory(events, slug);
      if (entries.length === 0 && !(await exists(pagePath(dir, slug)))) {
        return fail(`없는 위키 페이지입니다: ${slug}`, 1);
      }
      return { ok: true, value: entries };
    },

    async request(input, actorArg) {
      const actor = pickActor(input, actorArg);
      if (actor === undefined) return fail(WIKI_WRITER_ONLY, 1);
      const question = input.question.trim();
      if (question === '') return fail('질문이 비어 있습니다', 2);
      if (input.reason.trim() === '') return fail('이유가 비어 있습니다', 2);
      const prep = await prepared();
      if (prep !== null) return prep;

      return locked<RequestResult>(dir, async () => {
        await ensureLayout(dir);
        const events = await readEvents(dir);
        const existing = foldRequests(events).find(
          (record) => record.status === 'open' && record.question === question,
        );
        if (existing !== undefined) {
          return { ok: true, value: { id: existing.id, duplicate: true } };
        }
        const id = nextRequestId(events);
        const event = {
          type: 'request' as const,
          at: nowIso(),
          id,
          question,
          reason: input.reason,
          scope: [...(input.scope ?? [])],
          page: input.page ?? null,
          by: eventBy(actor),
          ...(input.context === undefined ? {} : { context: input.context }),
        };
        await appendEvent(dir, event);
        if (scope === 'root') await regenerateDocs(dir, options);
        else await writeAtomic(join(dir, 'log.md'), renderLog(await readEvents(dir)));
        return { ok: true, value: { id, duplicate: false } };
      });
    },

    async requests(filter = {}) {
      const prep = await prepared();
      if (prep !== null) return prep;
      const events = await readEvents(dir);
      let records = foldRequests(events);
      if (filter.status !== undefined) records = records.filter((record) => record.status === filter.status);
      if (filter.id !== undefined) records = records.filter((record) => record.id === filter.id);
      return { ok: true, value: records };
    },

    async resolve(input, actorArg) {
      const actor = pickActor(input, actorArg);
      const writerError = await checkWriter(dir, actor);
      if (writerError !== null) return writerError;
      if (actor === undefined) return fail(WIKI_WRITER_ONLY, 1);
      const page = input.page ?? null;
      const unknown = [...(input.unknown ?? [])];
      if (page === null && unknown.length === 0) {
        return fail('해결 대상이 필요합니다 (--page 또는 --unknown)', 2);
      }
      const prep = await prepared();
      if (prep !== null) return prep;

      return locked(dir, async () => {
        const events = await readEvents(dir);
        const records = foldRequests(events);
        const record = records.find((candidate) => candidate.id === input.id);
        if (record === undefined) return fail(`없는 지식 요청입니다: ${input.id}`, 1);
        if (record.status === 'resolved') return fail(`이미 해결한 요청입니다: ${input.id}`, 1);
        if (page !== null) {
          const scan = await scanPages(dir);
          if (!scan.pages.some((candidate) => candidate.slug === page)) {
            return fail(`없는 위키 페이지입니다: ${page}`, 1);
          }
        }
        await appendEvent(dir, {
          type: 'resolve',
          at: nowIso(),
          id: input.id,
          page,
          unknown,
          by: eventBy(actor),
        });
        if (scope === 'root') await regenerateDocs(dir, options);
        else await writeAtomic(join(dir, 'log.md'), renderLog(await readEvents(dir)));
        return { ok: true, value: { id: input.id, page, unknown } };
      });
    },

    async lint(input = {}, actorArg) {
      const fileRequests = input.fileRequests ?? false;
      if (scope === 'group' && fileRequests) {
        return fail('그룹 위키에서는 --file-requests 를 쓸 수 없습니다', 2);
      }
      const actor = pickActor(input, actorArg);
      const prep = await prepared();
      if (prep !== null) return prep;

      return locked(dir, async () => {
        const scan = await scanPages(dir);
        if (input.page !== undefined) {
          const slugError = validateSlug(input.page);
          if (slugError !== null) return fail(slugError, 2);
          if (!(await exists(pagePath(dir, input.page)))) {
            return fail(`없는 위키 페이지입니다: ${input.page}`, 1);
          }
        }
        const target = input.page;
        const mains = await computeMainBranches(options.repos, options.git);
        const fresh = await computeFreshness(scan.pages, options, mains);
        let rootSlugs: Set<string> | undefined;
        if (scope === 'group' && options.rootDir !== undefined) {
          rootSlugs = new Set((await scanPages(options.rootDir)).pages.map((page) => page.slug));
        }
        const issues: Issue[] = [];
        for (const [slug, error] of scan.invalid) {
          if (target === undefined || target === slug) issues.push(frontMatterIssue(slug, error));
        }
        for (const page of scan.pages) {
          if (target !== undefined && page.slug !== target) continue;
          issues.push(...checkPage(page, { scope, mainBranch: mains }));
        }
        const wikiIssues = lintWiki(
          scan.pages,
          fresh,
          scope,
          rootSlugs === undefined ? {} : { rootSlugs },
        );
        for (const issue of wikiIssues) {
          if (target === undefined || issue.slug === target) issues.push(issue);
        }

        const createdRequests: string[] = [];
        if (fileRequests) {
          const events = await readEvents(dir);
          const open = new Set(
            foldRequests(events)
              .filter((record) => record.status === 'open')
              .map((record) => record.question),
          );
          const by = eventBy(actor ?? { sessionId: 'wiki', role: 'cli' });
          for (const issue of issues) {
            if (!issue.filesRequest) continue;
            const question = `${issue.rule}: ${issue.slug} — ${issue.detail}`;
            if (open.has(question)) continue;
            const id = nextRequestId(events);
            const event = {
              type: 'request' as const,
              at: nowIso(),
              id,
              question,
              reason: 'lint --file-requests',
              scope: [],
              page: issue.slug,
              by,
            };
            await appendEvent(dir, event);
            events.push(event);
            open.add(question);
            createdRequests.push(id);
          }
        }

        await embedPending(dir, options);
        if (scope === 'root' && createdRequests.length > 0) {
          await writeAtomic(join(dir, 'log.md'), renderLog(await readEvents(dir)));
          await renderRootStatusFile(dir);
        }

        return {
          ok: true,
          value: {
            issues,
            requestsCount: createdRequests.length,
            createdRequests,
            notes: [],
          },
        };
      });
    },

    async status(statusOptions = {}) {
      if (scope !== 'root') {
        return fail('status 는 Root 위키에서만 씁니다', 2);
      }
      const prep = await prepared();
      if (prep !== null) return prep;
      return locked(dir, async () => {
        await ensureLayout(dir);
        const totals = await statusTotals();
        await writeAtomic(join(dir, 'STATUS.md'), renderStatus(totals.groups, totals.summaries));
        const rows: StatusRow[] = totals.groups.map((group) => {
          const entry = totals.summaries.get(group.groupId);
          return {
            groupId: group.groupId,
            name: group.name,
            label: statusLabel(group),
            startedAt: group.startedAt,
            lastChange: changeText(group, entry),
            summary: statusSummary(group, entry),
            pending: group.pending,
          };
        });
        const pendingRows: PendingRow[] = pendingGroups(totals.events).map((group) => ({
          groupId: group.groupId,
          name: group.name,
          mergedAt: group.mergedAt ?? '',
          mergeHubSessionId: group.mergeHubSessionId,
        }));
        void statusOptions;
        return { ok: true, value: { rows, pending: pendingRows } };
      });
    },

    async reflected(input, actorArg) {
      if (scope !== 'root') return fail('reflected 는 Root 위키에서만 씁니다', 2);
      const actor = pickActor(input, actorArg);
      const writerError = await checkWriter(dir, actor);
      if (writerError !== null) return writerError;
      if (actor === undefined) return fail(WIKI_WRITER_ONLY, 1);
      if (input.pages.length === 0) return fail('반영한 페이지가 필요합니다 (--pages)', 2);
      for (const slug of input.pages) {
        const slugError = validateSlug(slug);
        if (slugError !== null) return fail(slugError, 2);
      }
      const prep = await prepared();
      if (prep !== null) return prep;
      return locked(dir, async () => {
        const events = await readEvents(dir);
        const group = foldGroups(events).find((candidate) => candidate.groupId === input.groupId);
        if (group === undefined || !group.pending || group.last !== 'merged') {
          return fail(`반영 대기 상태가 아닙니다: ${input.groupId}`, 1);
        }
        const scan = await scanPages(dir);
        for (const slug of input.pages) {
          if (!scan.pages.some((page) => page.slug === slug)) {
            return fail(`없는 Root 페이지입니다: ${slug}`, 1);
          }
        }
        await appendEvent(dir, {
          type: 'group',
          at: nowIso(),
          groupId: group.groupId,
          name: group.name,
          state: 'reflected',
          by: eventBy(actor),
          pages: [...input.pages],
        });
        await regenerateDocs(dir, options);
        return {
          ok: true,
          value: { groupId: group.groupId, name: group.name, pages: [...input.pages] },
        };
      });
    },
  };
}

// ── 앱용 공개 함수 ──────────────────────────────────────────────

export type GroupEventInput = Omit<GroupEvent, 'type' | 'at' | 'by'> & {
  at?: string;
  by?: GroupEvent['by'];
};

/** 앱 전용: Root 에 group 사건을 남기고 log.md·STATUS.md 를 다시 그린다. */
export async function appendGroupEvent(rootWikiDir: string, input: GroupEventInput): Promise<void> {
  const ready = await ensureV2(rootWikiDir);
  if (!ready.ok) throw new Error(ready.error);
  const result = await withLock(rootWikiDir, async () => {
    const event: GroupEvent = {
      type: 'group',
      at: input.at ?? nowIso(),
      groupId: input.groupId,
      name: input.name,
      state: input.state,
      by: input.by ?? { actor: 'app' },
      ...(input.mergeGroupId === undefined ? {} : { mergeGroupId: input.mergeGroupId }),
      ...(input.mergeHubSessionId === undefined ? {} : { mergeHubSessionId: input.mergeHubSessionId }),
      ...(input.pages === undefined ? {} : { pages: [...input.pages] }),
    };
    await appendEvent(rootWikiDir, event);
    await writeAtomic(join(rootWikiDir, 'log.md'), renderLog(await readEvents(rootWikiDir)));
    await renderRootStatusFile(rootWikiDir);
  });
  if (!result.ok) throw new Error(result.error);
}

/** 앱 전용: Root 에서 이 그룹이 반영 완료(`merged` 뒤 `reflected`)인지 본다. */
export async function isReflected(rootWikiDir: string, groupId: string): Promise<boolean> {
  const events = await readEvents(rootWikiDir);
  return isGroupReflected(events, groupId);
}

/** 앱 전용: Root 에서 이 그룹의 반영 상태를 본다. merged 뒤 reflected 전이면 pending, 없으면 none. */
export async function groupReflectionInfo(
  rootWikiDir: string,
  groupId: string,
): Promise<{ state: 'none' | 'pending' | 'reflected'; mergeGroupId: string | null }> {
  try {
    const events = await readEvents(rootWikiDir);
    const status = foldGroups(events).find((group) => group.groupId === groupId);
    if (status === undefined || status.mergedAt === null) return { state: 'none', mergeGroupId: null };
    if (status.pending) return { state: 'pending', mergeGroupId: status.mergeGroupId };
    return { state: status.reflected ? 'reflected' : 'none', mergeGroupId: status.mergeGroupId };
  } catch {
    return { state: 'none', mergeGroupId: null };
  }
}

export async function groupReflectionState(rootWikiDir: string, groupId: string): Promise<'none' | 'pending' | 'reflected'> {
  return (await groupReflectionInfo(rootWikiDir, groupId)).state;
}

/** 앱 전용: Group Wiki 에 보관되지 않은 활성 페이지가 있는지 본다. 폴더가 없거나 읽지 못하면 false. */
export async function hasActiveWikiPages(wikiDirPath: string): Promise<boolean> {
  try {
    const scan = await scanPages(wikiDirPath);
    return scan.pages.some((page) => page.status !== 'archived');
  } catch {
    return false;
  }
}
