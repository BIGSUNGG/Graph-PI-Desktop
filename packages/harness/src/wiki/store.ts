/**
 * 프로젝트 위키 저장소 — 페이지 읽기·쓰기, 작성자 목록, 지식 요청 기록, 검색, stale 계산.
 * 설계: `docs/20-decisions/ADR-0016-llm-wiki.md`, `docs/30-specs/SPEC-llm-wiki.md`.
 *
 * 쓰기는 지식 관리자만 한다(결정 4). CLI 가 `writerFor` 값을 `.meta/writers.json` 과 대조하고,
 * 앱이 지식 관리자 세션 id 를 실행 전에 등록한다. 페이지는 tmp+rename 으로 원자적으로 쓴다.
 */
import { execFile } from 'node:child_process';
import { appendFile, mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { EffectiveStatus, WikiMeta, WikiPage } from './page.ts';
import { SCHEMA_TEXT, parsePage, serializePage, validateMeta, validatePagePath } from './page.ts';

/** 허브·봇이 위키를 쓸 수 없는 세션이면 CLI 가 이 문구로 거부한다(exit 1). */
export const WIKI_WRITER_ONLY = '위키는 지식 관리자만 쓸 수 있습니다';

/** `<dataDir>/projects/<projectId>/wiki`. 앱의 `src/main/paths.ts` `wikiDir` 과 같은 규칙이다. */
export function wikiDir(dataDir: string, projectId: string): string {
  const error = validateProjectId(projectId);
  if (error !== null) throw new Error(error);
  return join(dataDir, 'projects', projectId, 'wiki');
}

/** 프로젝트 id 형식 검사(경로 조작 방지). 앱이 만드는 id 는 `p_` + 소문자·숫자지만, 기존 테스트·문서처럼 `p1` 도 받는다. */
export function validateProjectId(projectId: string): string | null {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(projectId) ? null : `프로젝트 id 가 올바르지 않습니다: ${projectId}`;
}

export type WriteResult = { ok: true; path: string } | { ok: false; error: string; code: 1 | 2 };

type MetaInput = Omit<WikiMeta, 'updated' | 'updatedBy'>;

// ── 작성자 목록 ─────────────────────────────────────────────────

function writersFile(dataDir: string, projectId: string): string {
  return join(wikiDir(dataDir, projectId), '.meta', 'writers.json');
}

/** 위키를 쓸 수 있는 세션 id 목록. 파일이 없거나 깨졌으면 빈 목록이다(쓰기 거부 쪽으로 기운다). */
export async function wikiWriters(dataDir: string, projectId: string): Promise<string[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(writersFile(dataDir, projectId), 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item !== '');
  } catch {
    return [];
  }
}

export async function isWikiWriter(dataDir: string, projectId: string, sessionId: string): Promise<boolean> {
  return (await wikiWriters(dataDir, projectId)).includes(sessionId);
}

/** 앱 전용: 지식 관리자 세션을 띄우기 전에 그 id 를 등록한다. 이미 있으면 아무것도 하지 않는다. */
export async function addWikiWriter(dataDir: string, projectId: string, sessionId: string): Promise<void> {
  if (sessionId.trim() === '') throw new Error('세션 id 가 필요합니다');
  const current = await wikiWriters(dataDir, projectId);
  if (current.includes(sessionId)) return;
  const file = writersFile(dataDir, projectId);
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${Date.now().toString(36)}`;
  await writeFile(temp, `${JSON.stringify([...current, sessionId], null, 2)}\n`, 'utf8');
  await rename(temp, file);
}

// ── 페이지 ─────────────────────────────────────────────────────

/** 위키 폴더의 모든 페이지 경로(위키 폴더 기준 상대 경로, `/` 구분자). 없는 폴더는 건너뛴다. */
export async function listPages(dataDir: string, projectId: string): Promise<string[]> {
  const root = wikiDir(dataDir, projectId);
  const out: string[] = [];
  for (const dir of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!dir.isDirectory()) continue;
    for (const file of await readdir(join(root, dir.name), { withFileTypes: true }).catch(() => [])) {
      if (!file.isFile() || !file.name.endsWith('.md')) continue;
      out.push(`${dir.name}/${file.name}`);
    }
  }
  return out.sort();
}

/** 페이지 파일 읽기. 없거나 앞머리가 깨졌으면 오류 문구를 돌려준다. */
async function loadPage(
  dataDir: string,
  projectId: string,
  path: string,
): Promise<{ ok: true; page: WikiPage } | { ok: false; error: string }> {
  let text: string;
  try {
    text = await readFile(join(wikiDir(dataDir, projectId), path), 'utf8');
  } catch {
    return { ok: false, error: `없는 위키 페이지입니다: ${path}` };
  }
  const parsed = parsePage(path, text);
  return 'error' in parsed ? { ok: false, error: parsed.error } : { ok: true, page: parsed };
}

/**
 * 페이지 쓰기. 순서: 경로·앞머리 검증(2) → 작성자 검사(1) → SCHEMA.md → 페이지(tmp+rename) → index.md → log.md.
 * 같은 페이지를 여럿이 쓰면 마지막이 이긴다(log.md 에 모두 남는다).
 */
export async function writePage(
  dataDir: string,
  projectId: string,
  writer: string,
  path: string,
  meta: MetaInput,
  body: string,
): Promise<WriteResult> {
  const pathError = validatePagePath(path);
  if (pathError !== null) return { ok: false, error: pathError, code: 2 };
  const metaError = validateMeta(meta);
  if (metaError !== null) return { ok: false, error: metaError, code: 2 };
  if (!(await isWikiWriter(dataDir, projectId, writer))) {
    return { ok: false, error: WIKI_WRITER_ONLY, code: 1 };
  }

  const root = wikiDir(dataDir, projectId);
  const file = join(root, path);
  await mkdir(dirname(file), { recursive: true });
  const schema = join(root, 'SCHEMA.md');
  if (!(await exists(schema))) await writeFile(schema, SCHEMA_TEXT, 'utf8');

  const full: WikiMeta = { ...meta, updated: new Date().toISOString(), updatedBy: writer };
  const temp = `${file}.tmp-${process.pid}-${Date.now().toString(36)}`;
  await writeFile(temp, serializePage(full, body), 'utf8');
  await rename(temp, file);

  await writeIndex(dataDir, projectId);
  await appendFile(
    join(root, 'log.md'),
    `${full.updated}\t${writer}\t${path}\t${full.status}\n`,
    'utf8',
  );
  return { ok: true, path };
}

/** index.md 를 페이지 폴더에서 다시 만든다(쓰기마다). 읽지 못한 페이지는 `?` 로 표시해 남긴다. */
async function writeIndex(dataDir: string, projectId: string): Promise<void> {
  const root = wikiDir(dataDir, projectId);
  const lines = ['<!-- wiki write 가 다시 만든다. 직접 고치지 않는다. -->', '# 위키 페이지', ''];
  for (const path of await listPages(dataDir, projectId)) {
    const loaded = await loadPage(dataDir, projectId, path);
    if (!loaded.ok) {
      lines.push(`- [${path}](${path}) — ?`);
      continue;
    }
    const title = loaded.page.meta.title.replace(/[[\]\n\r]/g, ' ').trim() || path;
    lines.push(`- [${title}](${path}) — ${loaded.page.meta.module} · ${loaded.page.meta.status}`);
  }
  await writeFile(join(root, 'index.md'), `${lines.join('\n')}\n`, 'utf8');
}

/** 페이지 읽기 + 계산된 상태(stale 은 저장하지 않는다). */
export async function readPage(
  dataDir: string,
  projectId: string,
  path: string,
): Promise<
  | { ok: true; page: WikiPage; status: EffectiveStatus; staleReason: string | null }
  | { ok: false; error: string }
> {
  const pathError = validatePagePath(path);
  if (pathError !== null) return { ok: false, error: pathError };
  const loaded = await loadPage(dataDir, projectId, path);
  if (!loaded.ok) return loaded;
  const effective = await effectiveStatus(loaded.page.meta);
  return { ok: true, page: loaded.page, status: effective.status, staleReason: effective.reason };
}

/** `verified` 페이지의 소스가 기준 커밋 이후 바뀌었는지 git 으로 계산한다(결정 6). */
export async function effectiveStatus(
  meta: Pick<WikiMeta, 'status' | 'repo' | 'verifiedCommit' | 'sourceFiles'>,
): Promise<{ status: EffectiveStatus; reason: string | null }> {
  if (meta.status === 'draft') return { status: 'draft', reason: null };
  const repo = meta.repo?.trim() ?? '';
  const commit = meta.verifiedCommit ?? '';
  if (repo === '' || commit === '' || meta.sourceFiles.length === 0) {
    return { status: 'stale', reason: '기준 커밋을 확인할 수 없습니다' };
  }
  const result = await git(['-C', repo, 'diff', '--name-only', commit, 'HEAD', '--', ...meta.sourceFiles]);
  if (!result.ok) return { status: 'stale', reason: '기준 커밋을 확인할 수 없습니다' };
  const changed = result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return changed.length === 0
    ? { status: 'verified', reason: null }
    : { status: 'stale', reason: changed.join(', ') };
}

function git(args: string[]): Promise<{ ok: true; stdout: string } | { ok: false }> {
  return new Promise((resolve) => {
    execFile('git', args, { windowsHide: true, timeout: 10_000 }, (error, stdout) => {
      resolve(error === null ? { ok: true, stdout } : { ok: false });
    });
  });
}

/** stale 페이지 목록(읽기 전용). `wiki sync` 가 그대로 출력한다. */
export async function stalePages(
  dataDir: string,
  projectId: string,
): Promise<{ path: string; reason: string }[]> {
  const out: { path: string; reason: string }[] = [];
  for (const path of await listPages(dataDir, projectId)) {
    const loaded = await loadPage(dataDir, projectId, path);
    if (!loaded.ok) continue;
    const effective = await effectiveStatus(loaded.page.meta);
    if (effective.status === 'stale') out.push({ path, reason: effective.reason ?? '' });
  }
  return out;
}

export type SearchHit = { path: string; status: EffectiveStatus; title: string; snippet: string };

/**
 * 전수 검색(결정 5). 질의 단어를 공백으로 나눠 소문자로 비교하고, 제목 일치 가중 3·module 2·본문 1 로 점수를 센다.
 * 점수 0 은 빼고 점수 높은 순으로 자른다.
 * shortcut: 전수 스캔, 페이지가 수천 개가 되면 색인으로 바꾼다
 */
export async function searchPages(
  dataDir: string,
  projectId: string,
  query: string,
  limit: number,
): Promise<SearchHit[]> {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '');
  if (words.length === 0) return [];
  const scored: { page: WikiPage; score: number }[] = [];
  for (const path of await listPages(dataDir, projectId)) {
    const loaded = await loadPage(dataDir, projectId, path);
    if (!loaded.ok) continue;
    const { title, module } = loaded.page.meta;
    const body = loaded.page.body;
    let score = 0;
    for (const word of words) {
      score += countOf(title, word) * 3 + countOf(module, word) * 2 + countOf(body, word);
    }
    if (score > 0) scored.push({ page: loaded.page, score });
  }
  scored.sort((a, b) => b.score - a.score || a.page.path.localeCompare(b.page.path));
  const hits: SearchHit[] = [];
  for (const { page } of scored.slice(0, Math.max(0, limit))) {
    const effective = await effectiveStatus(page.meta);
    hits.push({
      path: page.path,
      status: effective.status,
      title: page.meta.title,
      snippet: snippetOf(page.body, words),
    });
  }
  return hits;
}

function countOf(haystack: string, word: string): number {
  const text = haystack.toLowerCase();
  let count = 0;
  let at = text.indexOf(word);
  while (at >= 0) {
    count += 1;
    at = text.indexOf(word, at + word.length);
  }
  return count;
}

function snippetOf(body: string, words: readonly string[]): string {
  const flat = body.replace(/\s+/g, ' ');
  const lower = flat.toLowerCase();
  let at = -1;
  for (const word of words) {
    const found = lower.indexOf(word);
    if (found >= 0 && (at < 0 || found < at)) at = found;
  }
  if (at < 0) return flat.slice(0, 80).trim();
  const start = Math.max(0, at - 40);
  return flat.slice(start, start + 80).trim();
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

// ── 지식 요청(KR) ──────────────────────────────────────────────

export type KnowledgeRequest = {
  id: string;
  requestedBy: string;
  question: string;
  reason: string;
  scope: string[];
  status: 'open' | 'resolved';
  page: string | null;
  unknowns: string[];
  createdAt: string;
  resolvedAt: string | null;
};

function requestsFile(dataDir: string, projectId: string): string {
  return join(wikiDir(dataDir, projectId), '.meta', 'requests.jsonl');
}

export type AddRequestInput = { requestedBy: string; question: string; reason: string; scope: string[] };

/** 지식 요청을 남긴다(모든 역할). 번호는 기록의 마지막 번호 + 1 이다. */
export async function addRequest(
  dataDir: string,
  projectId: string,
  input: AddRequestInput,
): Promise<KnowledgeRequest> {
  const known = await listRequests(dataDir, projectId);
  const last = known.reduce((max, request) => {
    const number = Number.parseInt(request.id.replace(/^KR-/, ''), 10);
    return Number.isFinite(number) && number > max ? number : max;
  }, 0);
  const request: KnowledgeRequest = {
    id: `KR-${String(last + 1).padStart(3, '0')}`,
    requestedBy: input.requestedBy,
    question: input.question,
    reason: input.reason,
    scope: input.scope,
    status: 'open',
    page: null,
    unknowns: [],
    createdAt: new Date().toISOString(),
    resolvedAt: null,
  };
  const file = requestsFile(dataDir, projectId);
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, `${JSON.stringify(request)}\n`, 'utf8');
  return request;
}

/** 요청 하나를 페이지로 닫는다. 같은 id 의 새 줄을 덧붙이고 마지막 줄이 이긴다. */
export async function resolveRequest(
  dataDir: string,
  projectId: string,
  writer: string,
  id: string,
  page: string,
  unknowns: string[],
): Promise<WriteResult> {
  if (!(await isWikiWriter(dataDir, projectId, writer))) {
    return { ok: false, error: WIKI_WRITER_ONLY, code: 1 };
  }
  const pathError = validatePagePath(page);
  if (pathError !== null) return { ok: false, error: pathError, code: 2 };
  const known = await listRequests(dataDir, projectId);
  const found = known.find((request) => request.id === id);
  if (found === undefined) return { ok: false, error: `없는 지식 요청입니다: ${id}`, code: 1 };
  if (!(await exists(join(wikiDir(dataDir, projectId), page)))) {
    return { ok: false, error: `없는 위키 페이지입니다: ${page}`, code: 1 };
  }
  const resolved: KnowledgeRequest = {
    ...found,
    status: 'resolved',
    page,
    unknowns,
    resolvedAt: new Date().toISOString(),
  };
  const file = requestsFile(dataDir, projectId);
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, `${JSON.stringify(resolved)}\n`, 'utf8');
  return { ok: true, path: page };
}

/** 요청 목록(id 별 마지막 줄). id 오름차순이다. */
export async function listRequests(dataDir: string, projectId: string): Promise<KnowledgeRequest[]> {
  let text: string;
  try {
    text = await readFile(requestsFile(dataDir, projectId), 'utf8');
  } catch {
    return [];
  }
  const byId = new Map<string, KnowledgeRequest>();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const request = asRequest(parsed);
    if (request !== null) byId.set(request.id, request);
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function asRequest(value: unknown): KnowledgeRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row['id'] !== 'string' || typeof row['question'] !== 'string') return null;
  if (typeof row['requestedBy'] !== 'string' || typeof row['reason'] !== 'string') return null;
  if (row['status'] !== 'open' && row['status'] !== 'resolved') return null;
  return {
    id: row['id'],
    requestedBy: row['requestedBy'],
    question: row['question'],
    reason: row['reason'],
    scope: Array.isArray(row['scope']) ? row['scope'].filter((item): item is string => typeof item === 'string') : [],
    status: row['status'],
    page: typeof row['page'] === 'string' ? row['page'] : null,
    unknowns: Array.isArray(row['unknowns'])
      ? row['unknowns'].filter((item): item is string => typeof item === 'string')
      : [],
    createdAt: typeof row['createdAt'] === 'string' ? row['createdAt'] : '',
    resolvedAt: typeof row['resolvedAt'] === 'string' ? row['resolvedAt'] : null,
  };
}
