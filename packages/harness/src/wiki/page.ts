/**
 * 위키 페이지 형식·직렬화·절·링크 추출(순수 함수). 파일 시스템을 만지지 않는다.
 * 설계: `docs/10-architecture/llm-wiki-v2-design.md` §3.3·§8.
 *
 * 앞머리는 한 줄에 JSON 값 하나다. JSON 스칼라·배열은 YAML 로도 유효해서 Obsidian 이 읽고,
 * 파서는 줄마다 JSON.parse 로 끝난다(의존성 없음). 키 순서는 고정이다.
 */
import { formatAnchor, parseAnchor } from './anchors.ts';
import type { Anchor } from './anchors.ts';
import type { WikiKind } from './kinds.ts';

export type WikiStatus = 'draft' | 'verified' | 'archived';

export type WikiPage = {
  slug: string;
  title: string;
  kind: WikiKind;
  summary: string;
  status: WikiStatus;
  revision: number;
  anchors: Anchor[];
  supersedes: string[];
  amends: string[];
  updated: string;
  updatedBy: string;
  body: string;
};

export type ParsedPage = { ok: true; page: WikiPage } | { ok: false; error: string };

export type Link = { scope: 'same' | 'root' | 'group'; slug: string };

export const STATUSES: readonly WikiStatus[] = ['draft', 'verified', 'archived'];

const SLUG = /^[a-z0-9-]+$/;

/** 페이지 slug 검증. 규칙 밖이면 오류 문구, 맞으면 null. */
export function validateSlug(slug: string): string | null {
  if (!SLUG.test(slug)) return `페이지 slug 는 [a-z0-9-]+ 형식이어야 합니다: ${slug}`;
  return null;
}

const quote = (value: string): string => JSON.stringify(value);

/** 페이지 직렬화. 키 순서 고정, 값은 한 줄 JSON, 본문은 앞뒤 빈 줄을 정리하고 한 줄바꿈으로 끝낸다. */
export function renderPage(page: WikiPage): string {
  const lines = [
    '---',
    `title: ${quote(page.title)}`,
    `kind: ${quote(page.kind)}`,
    `summary: ${quote(page.summary)}`,
    `status: ${quote(page.status)}`,
    `revision: ${page.revision}`,
    `anchors: ${JSON.stringify(page.anchors.map(formatAnchor))}`,
    `supersedes: ${JSON.stringify(page.supersedes)}`,
    `amends: ${JSON.stringify(page.amends)}`,
    `updated: ${quote(page.updated)}`,
    `updated_by: ${quote(page.updatedBy)}`,
    '---',
  ];
  const body = page.body.replace(/^\n+/, '').replace(/\s+$/, '');
  return `${lines.join('\n')}\n${body === '' ? '' : `${body}\n`}`;
}

type FrontFields = Record<string, unknown>;

/** 페이지 파싱. 앞머리 형식이 틀리면 `앞머리 형식이 잘못됐습니다: <필드>` 를 돌려준다. */
export function parsePage(slug: string, text: string): ParsedPage {
  const normalized = text.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) return bad('front');
  const end = normalized.indexOf('\n---', 3);
  if (end < 0) return bad('front');
  const after = end + '\n---'.length;
  if (after < normalized.length && normalized[after] !== '\n') return bad('front');
  const head = normalized.slice(4, end);
  const body = normalized.slice(after).replace(/^\n/, '').replace(/\s+$/, '');

  const fields: FrontFields = {};
  for (const line of head.split('\n')) {
    if (line === '') continue;
    const at = line.indexOf(': ');
    if (at <= 0) return bad('front');
    const key = line.slice(0, at);
    try {
      fields[key] = JSON.parse(line.slice(at + 2)) as unknown;
    } catch {
      return bad(key);
    }
  }

  const title = fields['title'];
  const kind = fields['kind'];
  const summary = fields['summary'];
  const status = fields['status'];
  const revision = fields['revision'];
  const rawAnchors = fields['anchors'];
  const supersedes = fields['supersedes'];
  const amends = fields['amends'];
  const updated = fields['updated'];
  const updatedBy = fields['updated_by'];

  if (typeof title !== 'string' || title.trim() === '') return bad('title');
  if (typeof kind !== 'string' || kind === '') return bad('kind');
  if (typeof summary !== 'string') return bad('summary');
  if (typeof status !== 'string' || !STATUSES.includes(status as WikiStatus)) return bad('status');
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) return bad('revision');
  if (!isStringArray(rawAnchors)) return bad('anchors');
  const anchors: Anchor[] = [];
  for (const raw of rawAnchors) {
    const parsed = parseAnchor(raw);
    if (!parsed.ok || parsed.anchor.blob === '') return bad('anchors');
    anchors.push(parsed.anchor);
  }
  if (!isStringArray(supersedes) || !supersedes.every(slugOk)) return bad('supersedes');
  if (!isStringArray(amends) || !amends.every(slugOk)) return bad('amends');
  if (typeof updated !== 'string') return bad('updated');
  if (typeof updatedBy !== 'string') return bad('updated_by');

  return {
    ok: true,
    page: {
      slug,
      title,
      kind: kind as WikiKind,
      summary,
      status: status as WikiStatus,
      revision,
      anchors,
      supersedes,
      amends,
      updated,
      updatedBy,
      body,
    },
  };
}

function bad(field: string): ParsedPage {
  return { ok: false, error: `앞머리 형식이 잘못됐습니다: ${field}` };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function slugOk(value: string): boolean {
  return SLUG.test(value);
}

/** `## <제목>` 절 목록. 펜스 코드 블록 안의 제목 줄은 무시한다. */
export function sections(body: string): { title: string; text: string }[] {
  const out: { title: string; text: string }[] = [];
  let current: { title: string; lines: string[] } | null = null;
  let fence: string | null = null;
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    const marker = line.match(/^\s*(```+|~~~+)/);
    if (marker !== null) {
      const token = marker[1]!;
      if (fence === null) fence = token.slice(0, 3);
      else if (token.startsWith(fence)) fence = null;
      if (current !== null) current.lines.push(line);
      continue;
    }
    if (fence === null) {
      const heading = /^## (.+?)\s*$/.exec(line);
      if (heading !== null) {
        if (current !== null) out.push({ title: current.title, text: current.lines.join('\n').trim() });
        current = { title: heading[1]!, lines: [] };
        continue;
      }
    }
    if (current !== null) current.lines.push(line);
  }
  if (current !== null) out.push({ title: current.title, text: current.lines.join('\n').trim() });
  return out;
}

/**
 * 본문에서 위키링크를 뽑는다. 펜스 코드 블록과 인라인 백틱 안은 제외한다.
 * 같은 위키는 `[[slug]]`, Group→Root 는 `[[root/wiki/pages/<slug>|<별칭>]]` 이다.
 * 그룹 경로(`group_…`)를 가리키는 링크는 scope `group` 으로 잡는다(Root 에서는 lint 가 거부).
 */
export function extractLinks(body: string): Link[] {
  const out: Link[] = [];
  const seen = new Set<string>();
  let fence: string | null = null;
  for (const raw of body.replace(/\r\n/g, '\n').split('\n')) {
    const marker = raw.match(/^\s*(```+|~~~+)/);
    if (marker !== null) {
      const token = marker[1]!;
      if (fence === null) fence = token.slice(0, 3);
      else if (token.startsWith(fence)) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const line = stripInlineCode(raw);
    const re = /\[\[([^\[\]\n]+)\]\]/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(line)) !== null) {
      const link = classifyLink(match[1]!);
      if (link === null) continue;
      const key = `${link.scope}:${link.slug}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(link);
    }
  }
  return out;
}

function stripInlineCode(line: string): string {
  return line.replace(/`+[^`]*`+/g, ' ');
}

function classifyLink(content: string): Link | null {
  const target = content.split('|')[0]!.trim();
  if (target === '') return null;
  const rootPath = /^root\/wiki\/pages\/([^/]+?)(?:\.md)?$/.exec(target);
  if (rootPath !== null) {
    const slug = rootPath[1]!;
    return SLUG.test(slug) ? { scope: 'root', slug } : null;
  }
  if (target.includes('group_')) return { scope: 'group', slug: target };
  if (SLUG.test(target)) return { scope: 'same', slug: target };
  return null;
}
