/**
 * 위키 페이지 형식·경로 규칙(순수 함수). 파일 시스템을 만지지 않는다 — 쓰기·읽기는 `store.ts` 가 한다.
 * 설계: `docs/20-decisions/ADR-0016-llm-wiki.md` 결정 1·2, `docs/30-specs/SPEC-llm-wiki.md` §데이터.
 *
 * 앞머리 값은 줄마다 JSON 값이다. JSON 값은 YAML 로도 유효해 Obsidian 에서 읽히고, 파서는 줄마다 JSON.parse 로 끝난다
 * (의존성 추가 없음). 키 순서는 고정이고 모르는 키는 버린다.
 */

/** 페이지를 둘 수 있는 폴더. 이 목록 밖의 경로는 쓰지도 읽지도 않는다. */
export const WIKI_DIRS = [
  'business',
  'architecture',
  'implementation',
  'decisions',
  'known-issues',
  'failed-attempts',
] as const;

/** 저장하는 상태. `stale` 은 저장하지 않고 읽을 때 계산한다(결정 6). */
export type WikiStatus = 'verified' | 'draft';

export type EffectiveStatus = WikiStatus | 'stale';

export type WikiLevel = 1 | 2 | 3;

export type WikiMeta = {
  title: string;
  module: string;
  level: WikiLevel;
  status: WikiStatus;
  /** stale 판정에 쓸 저장소 절대 경로. draft 는 null 이어도 된다. */
  repo: string | null;
  /** 검증한 커밋(40자 16진수). draft 는 null 이어도 된다. */
  verifiedCommit: string | null;
  /** 저장소 기준 상대 경로(`/` 구분자). */
  sourceFiles: string[];
  relatedPages: string[];
  updated: string;
  updatedBy: string;
};

export type WikiPage = { path: string; meta: WikiMeta; body: string };

export const LEVELS: readonly WikiLevel[] = [1, 2, 3];
export const STATUSES: readonly WikiStatus[] = ['verified', 'draft'];

const SLUG = /^[a-z0-9-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;
const ABSOLUTE = /^(?:[A-Za-z]:|\/)/;

const quote = (value: string): string => JSON.stringify(value);

/**
 * 페이지 경로 검증. 위키 폴더가 아닌 곳·`..`·절대 경로·역슬래시·잘못된 파일명을 거부한다(신뢰 경계).
 * 규칙 밖이면 오류 문구, 맞으면 null.
 */
export function validatePagePath(path: string): string | null {
  const text = path.trim();
  if (text !== path || text === '') return formatError(path);
  if (path.includes('..') || ABSOLUTE.test(path)) {
    return `페이지 경로에 .. 또는 절대 경로를 쓸 수 없습니다: ${path}`;
  }
  const parts = path.split('/');
  if (parts.length !== 2) return formatError(path);
  const [dir, file] = parts as [string, string];
  const folder = WIKI_DIRS.find((candidate) => candidate === dir);
  if (folder === undefined) return formatError(path);
  if (!file.endsWith('.md')) return formatError(path);
  if (!SLUG.test(file.slice(0, -'.md'.length))) return formatError(path);
  return null;
}

function formatError(path: string): string {
  return `페이지 경로는 <폴더>/<이름>.md 형식이어야 합니다: ${path}`;
}

/** 앞머리 검증. `verified` 는 저장소·커밋·소스 파일이 모두 있어야 한다(결정 2). */
export function validateMeta(meta: Omit<WikiMeta, 'updated' | 'updatedBy'>): string | null {
  if (meta.title.trim() === '') return '--title 값이 필요합니다';
  if (meta.module.trim() === '') return '--module 값이 필요합니다';
  if (!LEVELS.includes(meta.level)) return '--level 은 1|2|3 중 하나여야 합니다';
  if (!STATUSES.includes(meta.status)) return '--status 는 verified|draft 중 하나여야 합니다';
  for (const file of meta.sourceFiles) {
    if (!sourceFileOk(file)) return `소스 경로는 저장소 기준 상대 경로여야 합니다: ${file}`;
  }
  for (const page of meta.relatedPages) {
    if (validatePagePath(page) !== null) return `관련 페이지 경로가 올바르지 않습니다: ${page}`;
  }
  if (meta.status !== 'verified') return null;
  const repo = meta.repo?.trim() ?? '';
  const commit = meta.verifiedCommit ?? '';
  if (repo === '' || !COMMIT.test(commit) || meta.sourceFiles.length === 0) {
    return 'verified 페이지에는 --repo, --commit, --source 가 필요합니다';
  }
  return null;
}

function sourceFileOk(file: string): boolean {
  const text = file.trim();
  if (text === '' || text !== file) return false;
  if (text.includes('\\') || text.includes('..') || ABSOLUTE.test(text)) return false;
  return true;
}

/**
 * 페이지 직렬화. 키 순서는 고정이고 값은 한 줄 JSON 이다. 본문은 앞뒤 빈 줄을 정리하고 마지막 줄바꿈 하나로 끝낸다.
 * 되돌릴 때 `parsePage` 가 같은 `body` 를 준다(왕복).
 */
export function serializePage(meta: WikiMeta, body: string): string {
  const lines = [
    '---',
    `title: ${quote(meta.title)}`,
    `module: ${quote(meta.module)}`,
    `level: ${meta.level}`,
    `status: ${quote(meta.status)}`,
    `repo: ${meta.repo === null ? 'null' : quote(meta.repo)}`,
    `verified_commit: ${meta.verifiedCommit === null ? 'null' : quote(meta.verifiedCommit)}`,
    `source_files: ${JSON.stringify(meta.sourceFiles)}`,
    `related_pages: ${JSON.stringify(meta.relatedPages)}`,
    `updated: ${quote(meta.updated)}`,
    `updated_by: ${quote(meta.updatedBy)}`,
    '---',
  ];
  const text = body.replace(/^\n+/, '').replace(/\s+$/, '');
  return `${lines.join('\n')}\n${text === '' ? '' : `${text}\n`}`;
}

type ParsedFields = Record<string, unknown>;

/**
 * 페이지 파싱. 앞머리가 없거나 값 형식이 틀리면 오류 문구를 담아 돌려준다(호출부는 그 페이지를 건너뛴다).
 * 모르는 키는 버린다 — 형식이 늘어나도 옛 리더가 깨지지 않게.
 */
export function parsePage(path: string, text: string): WikiPage | { error: string } {
  const bad = { error: `앞머리를 읽을 수 없습니다: ${path}` };
  const normalized = text.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) return bad;
  const end = normalized.indexOf('\n---', 3);
  if (end < 0) return bad;
  const head = normalized.slice(4, end);
  const body = normalized.slice(end + '\n---'.length).replace(/^\n/, '').replace(/\s+$/, '');

  const fields: ParsedFields = {};
  for (const line of head.split('\n')) {
    if (line === '') continue;
    const at = line.indexOf(': ');
    if (at <= 0) return bad;
    const key = line.slice(0, at);
    try {
      fields[key] = JSON.parse(line.slice(at + 2)) as unknown;
    } catch {
      return bad;
    }
  }

  const title = fields['title'];
  const module = fields['module'];
  const level = fields['level'];
  const status = fields['status'];
  const repo = fields['repo'];
  const commit = fields['verified_commit'];
  const sources = fields['source_files'];
  const related = fields['related_pages'];
  const updated = fields['updated'];
  const updatedBy = fields['updated_by'];
  if (typeof title !== 'string' || typeof module !== 'string') return bad;
  if (!LEVELS.includes(level as WikiLevel)) return bad;
  if (!STATUSES.includes(status as WikiStatus)) return bad;
  if (repo !== null && typeof repo !== 'string') return bad;
  if (commit !== null && typeof commit !== 'string') return bad;
  if (!isStringArray(sources) || !isStringArray(related)) return bad;
  if (typeof updated !== 'string' || typeof updatedBy !== 'string') return bad;

  return {
    path,
    meta: {
      title,
      module,
      level: level as WikiLevel,
      status: status as WikiStatus,
      repo: repo as string | null,
      verifiedCommit: commit as string | null,
      sourceFiles: sources,
      relatedPages: related,
      updated,
      updatedBy,
    },
    body,
  };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/** 첫 쓰기 때 만드는 형식 안내. 상수에서 만들므로 코드와 문구가 갈라지지 않는다. */
export const SCHEMA_TEXT = [
  '# 위키 페이지 형식',
  '',
  '이 폴더는 지식 관리자만 쓴다. 쓰기는 `wiki write`, 읽기는 `wiki search`·`wiki read` 를 쓴다.',
  '이 파일은 첫 쓰기 때 코드가 만들며, 직접 고치지 않는다.',
  '',
  '## 폴더',
  '',
  ...WIKI_DIRS.map((dir) => `- \`${dir}/\``),
  '',
  '## 페이지 경로',
  '',
  '`<위 폴더>/<이름>.md`. 이름은 `[a-z0-9-]+` 이다. `..`·절대 경로·역슬래시·다른 폴더는 거부한다.',
  '',
  '## 앞머리',
  '',
  '```markdown',
  '---',
  'title: "인증 흐름"',
  'module: "auth"',
  'level: 2',
  'status: "verified"',
  'repo: "C:/work/app"',
  'verified_commit: "3f2a…(40자)"',
  'source_files: ["src/auth.ts"]',
  'related_pages: ["architecture/session.md"]',
  'updated: "2026-12-12T10:00:00.000Z"',
  'updated_by: "<세션 id>"',
  '---',
  '본문…',
  '```',
  '',
  '- 값은 줄마다 하나의 JSON 값이다.',
  '- `level` 은 1·2·3(상세도), `status` 는 `verified`·`draft` 둘뿐이다.',
  '- `verified` 는 `repo`·`verified_commit`(40자 16진수)·`source_files`(1개 이상)가 필요하다. 확인하지 않은 내용은 `draft` 로 쓴다.',
  '- `stale` 은 저장하지 않는다. 읽을 때 `git diff <verified_commit> HEAD -- <source_files>` 로 계산한다.',
  '',
].join('\n');
