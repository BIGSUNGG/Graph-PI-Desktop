/**
 * 위키 앵커(`<repoKey>@<branch>:<path>#<blob>`) 파싱·포맷과 git 기반 freshness 판정.
 * 설계: `docs/10-architecture/llm-wiki-v2-design.md` §3.3·§5.
 */

export type Anchor = {
  repoKey: string;
  branch: string;
  /** 저장소 기준 상대 경로(`/` 구분자). */
  path: string;
  /** git blob id(40 또는 64자 16진수). CLI 입력 시에는 빈 문자열이다. */
  blob: string;
};

export const BLOB_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export type ParseAnchorResult = { ok: true; anchor: Anchor } | { ok: false; error: string };

/**
 * 앵커 문자열 파싱. 입력 형식은 `<repoKey>@[<branch>:]<path>[#<blob>]` 이고 브랜치를 생략하면 `main` 이다.
 * 설계 표기(`<repoKey>@<branch>:<path>#<blob>`)를 먼저 보므로 `repo@path` 는 브랜치 생략으로 읽는다.
 * git 브랜치 이름에는 `:` 가 없으므로 첫 `:` 가 브랜치와 경로의 경계다.
 */
export function parseAnchor(input: string): ParseAnchorResult {
  const text = input.trim();
  if (text !== input || text === '') return bad(`앵커 형식이 올바르지 않습니다: ${input}`);
  const at = text.indexOf('@');
  if (at <= 0) return bad(`앵커 형식이 올바르지 않습니다: ${input}`);
  const repoKey = text.slice(0, at);
  if (!/^[A-Za-z0-9._-]+$/.test(repoKey)) return bad(`앵커 저장소 키가 올바르지 않습니다: ${repoKey}`);

  let rest = text.slice(at + 1);
  let blob = '';
  const hash = rest.lastIndexOf('#');
  if (hash >= 0) {
    const candidate = rest.slice(hash + 1);
    if (!BLOB_ID.test(candidate)) return bad(`앵커 blob id 가 올바르지 않습니다: ${input}`);
    blob = candidate;
    rest = rest.slice(0, hash);
  }

  const colon = rest.indexOf(':');
  const branch = colon >= 0 ? rest.slice(0, colon) : 'main';
  const path = colon >= 0 ? rest.slice(colon + 1) : rest;
  if (branch === '') return bad(`앵커 브랜치가 비어 있습니다: ${input}`);
  if (path === '') return bad(`앵커 경로가 비어 있습니다: ${input}`);
  if (path.includes('\\') || path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.split('/').includes('..')) {
    return bad(`앵커 경로는 저장소 기준 상대 경로여야 합니다: ${path}`);
  }
  return { ok: true, anchor: { repoKey, branch, path, blob } };
}

function bad(error: string): ParseAnchorResult {
  return { ok: false, error };
}

/** 저장 형식으로 직렬화한다. `<repoKey>@<branch>:<path>#<blob>`. */
export function formatAnchor(anchor: Anchor): string {
  return `${anchor.repoKey}@${anchor.branch}:${anchor.path}#${anchor.blob}`;
}

/**
 * 프로젝트 저장소 목록에서 repoKey 를 만든다. 폴더 이름(basename)을 소문자로 쓰고
 * 같은 이름이 둘 이상이면 프로젝트 기록 순서대로 `-2`, `-3` 을 붙인다.
 */
export function repoKeys(repos: { path: string }[]): Map<string, string> {
  const out = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const repo of repos) {
    const base = repo.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop()?.toLowerCase() ?? '';
    const count = (counts.get(base) ?? 0) + 1;
    counts.set(base, count);
    const key = count === 1 ? base : `${base}-${count}`;
    out.set(key, repo.path);
  }
  return out;
}
