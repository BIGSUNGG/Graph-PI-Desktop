/**
 * 위키 앵커(`<repoKey>@<branch>:<path>#<blob>`) 파싱·포맷과 git 기반 freshness 판정.
 * 설계: `docs/10-architecture/llm-wiki-v2-design.md` §3.3·§5.
 */
import { execFile } from 'node:child_process';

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

/** git 같은 외부 프로세스 호출 결과. stdout 만 value 로 돌려준다. */
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** 저장소 경로와 git 인자 목록을 받아 stdout 을 돌려주는 주입 지점. */
export type GitRunner = (repo: string, args: string[]) => Promise<Result<string>>;

/** 호스트 git CLI 를 부르는 기본 GitRunner. */
export function createGitRunner(): GitRunner {
  return (repo, args) => {
    return new Promise((resolve) => {
      execFile(
        'git',
        ['-C', repo, ...args],
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true },
        (error: Error | null, stdout: string, stderr: string) => {
          if (error !== null) {
            const detail = (stderr || error.message).trim();
            resolve({ ok: false, error: detail === '' ? error.message : detail });
            return;
          }
          resolve({ ok: true, value: stdout });
        },
      );
    });
  };
}

/**
 * 본 체크아웃에서 지금 체크아웃된 브랜치를 메인 브랜치로 읽는다(§5.1).
 * detached HEAD 등으로 읽을 수 없으면 `main-unknown` 을 돌려준다.
 */
export async function mainBranch(git: GitRunner, repoPath: string): Promise<Result<string>> {
  const result = await git(repoPath, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (!result.ok) return { ok: false, error: `main-unknown: ${result.error}` };
  const branch = result.value.split(/\r?\n/)[0]?.trim() ?? '';
  if (branch === '') return { ok: false, error: 'main-unknown: 빈 브랜치 이름' };
  return { ok: true, value: branch };
}

/** 명령줄 길이 한도를 피하기 위해 ls-tree 인자를 나누는 최대 경로 수. */
const LS_TREE_CHUNK = 200;

/**
 * 주어진 ref 의 경로별 blob id 를 한 번(또는 길이 한도만큼 나눠) 조회한다(§5.2).
 * 없는 경로는 결과 맵에 없다. git 호출이 실패하면 `{ok:false}`.
 */
export async function readBlobs(
  git: GitRunner,
  repo: string,
  ref: string,
  paths: string[],
): Promise<Result<Map<string, string>>> {
  const unique = [...new Set(paths)];
  const blobs = new Map<string, string>();
  if (unique.length === 0) return { ok: true, value: blobs };
  for (let offset = 0; offset < unique.length; offset += LS_TREE_CHUNK) {
    const chunk = unique.slice(offset, offset + LS_TREE_CHUNK);
    const result = await git(repo, ['ls-tree', '-z', ref, '--', ...chunk]);
    if (!result.ok) return { ok: false, error: result.error };
    for (const record of result.value.split('\0')) {
      if (record === '') continue;
      const tab = record.indexOf('\t');
      if (tab < 0) continue;
      const meta = record.slice(0, tab).split(' ');
      const type = meta[1];
      const blob = meta[2];
      const path = record.slice(tab + 1);
      if (type === 'blob' && blob !== undefined) blobs.set(path, blob);
    }
  }
  return { ok: true, value: blobs };
}

export type FreshnessReasonName =
  | 'stale'
  | 'anchor-missing'
  | 'anchor-repo-missing'
  | 'ref-missing'
  | 'main-unknown';

export type FreshnessReason = {
  name: FreshnessReasonName;
  repoKey: string;
  branch: string;
  path: string;
};

export type Freshness = {
  state: 'fresh' | 'stale' | 'unknown';
  reasons: FreshnessReason[];
};

/** 앵커별 현재 상태 조회 결과. 맵 키는 `freshnessKey(anchor)`. */
export type CurrentEntry =
  | { ok: true; blob: string }
  | { ok: false; reason: 'anchor-repo-missing' | 'ref-missing' | 'main-unknown' };

/** `freshness` 의 current 맵 키. */
export function freshnessKey(anchor: Anchor): string {
  return `${anchor.repoKey}@${anchor.branch}:${anchor.path}`;
}

/**
 * 앵커와 현재 blob 을 비교해 페이지 freshness 를 접는다(§5.2).
 * stale·anchor-missing 이 하나라도 있으면 `stale`, 알 수 없음 사유만 있으면 `unknown`, 없으면 `fresh`.
 */
export function freshness(anchors: Anchor[], current: Map<string, CurrentEntry>): Freshness {
  const reasons: FreshnessReason[] = [];
  for (const anchor of anchors) {
    const entry = current.get(freshnessKey(anchor));
    if (entry === undefined) {
      reasons.push({ name: 'anchor-missing', repoKey: anchor.repoKey, branch: anchor.branch, path: anchor.path });
      continue;
    }
    if (!entry.ok) {
      reasons.push({ name: entry.reason, repoKey: anchor.repoKey, branch: anchor.branch, path: anchor.path });
      continue;
    }
    if (entry.blob !== anchor.blob) {
      reasons.push({ name: 'stale', repoKey: anchor.repoKey, branch: anchor.branch, path: anchor.path });
    }
  }
  const stale = reasons.some((reason) => reason.name === 'stale' || reason.name === 'anchor-missing');
  const state: Freshness['state'] = stale ? 'stale' : reasons.length > 0 ? 'unknown' : 'fresh';
  return { state, reasons };
}

/** freshness 를 화면·CLI 한 줄 표기에 쓰는 문자열로 바꾼다. */
export function freshnessLabel(value: Freshness): 'fresh' | 'stale' | 'unknown' {
  return value.state;
}
