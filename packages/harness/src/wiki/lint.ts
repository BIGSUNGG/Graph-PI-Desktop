/**
 * 위키 기계 검사(§4.8). 순수 함수만 둔다 — 파일·git 호출은 store 가 한다.
 * `checkPage` 는 페이지 하나의 규칙, `lintWiki` 는 페이지 사이·freshness 규칙을 검사한다.
 * 쓰기 검사(`wiki write`)와 전체 lint(`wiki lint`)가 같은 함수를 쓴다.
 */
import type { Freshness } from './anchors.ts';
import { extractLinks, sections } from './page.ts';
import type { WikiPage } from './page.ts';
import {
  HEDGE_WORDS,
  KIND_SPECS,
  LONG_PAGE_LINES,
  SUMMARY_GENERIC_PREFIXES,
  SUMMARY_MAX,
  SUMMARY_MIN,
  WORK_STATES,
  isWikiKind,
} from './kinds.ts';
import type { WikiKind } from './kinds.ts';

export type LintRule = keyof typeof LINT_RULES;

export type LintRuleMeta = { level: 'E' | 'W'; filesRequest: boolean };

/** 규칙 id → 등급·KR 생성 여부. §4.8 표의 단일 기준. */
export const LINT_RULES = {
  'front-matter': { level: 'E', filesRequest: false },
  'kind-unknown': { level: 'E', filesRequest: false },
  'missing-section': { level: 'E', filesRequest: false },
  'empty-section': { level: 'E', filesRequest: false },
  placeholder: { level: 'E', filesRequest: false },
  'summary-shape': { level: 'E', filesRequest: false },
  'summary-generic': { level: 'E', filesRequest: false },
  'verified-no-anchor': { level: 'E', filesRequest: false },
  'root-anchor-branch': { level: 'E', filesRequest: false },
  'root-links-group': { level: 'E', filesRequest: false },
  'amends-in-root': { level: 'E', filesRequest: false },
  hedge: { level: 'W', filesRequest: false },
  'unanchored-path': { level: 'W', filesRequest: false },
  'no-link': { level: 'W', filesRequest: false },
  'duplicate-title': { level: 'W', filesRequest: false },
  'long-page': { level: 'W', filesRequest: false },
  'work-state': { level: 'W', filesRequest: false },
  'howto-steps': { level: 'W', filesRequest: false },
  stale: { level: 'W', filesRequest: true },
  'anchor-missing': { level: 'W', filesRequest: true },
  'anchor-repo-missing': { level: 'W', filesRequest: true },
  'ref-missing': { level: 'W', filesRequest: false },
  'broken-link': { level: 'W', filesRequest: true },
  orphan: { level: 'W', filesRequest: false },
  conflict: { level: 'W', filesRequest: true },
  'superseded-active': { level: 'W', filesRequest: false },
  'main-unknown': { level: 'W', filesRequest: false },
} as const satisfies Record<string, LintRuleMeta>;

export type Issue = {
  rule: LintRule;
  level: 'E' | 'W';
  slug: string;
  detail: string;
  filesRequest: boolean;
};

export function makeIssue(rule: LintRule, slug: string, detail: string): Issue {
  const meta = LINT_RULES[rule];
  return { rule, level: meta.level, slug, detail, filesRequest: meta.filesRequest };
}

/** 앞머리 파싱 실패를 front-matter 이슈로 바꾼다. */
export function frontMatterIssue(slug: string, error: string): Issue {
  return makeIssue('front-matter', slug, error);
}

export type CheckContext = {
  scope: 'root' | 'group';
  /** repoKey → 메인 브랜치 이름. 모르는 저장소는 없다. */
  mainBranch: Map<string, string>;
};

const CODE_FENCE = /^\s*(```+|~~~+)/;

/** 펜스 코드 블록을 건너뛰며 본문 줄을 순회한다. `inFence` 는 펜스 안 여부. */
function proseLines(body: string, visit: (line: string, inFence: boolean) => void): void {
  let fence: string | null = null;
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    const marker = CODE_FENCE.exec(line);
    if (marker !== null) {
      const token = marker[1]!;
      if (fence === null) fence = token.slice(0, 3);
      else if (token.startsWith(fence)) fence = null;
      visit(line, true);
      continue;
    }
    visit(line, fence !== null);
  }
}

function stripInlineCode(line: string): string {
  return line.replace(/`+[^`\n]*`+/g, ' ');
}

/** 백틱(인라인·펜스) 안의 코드 문자열을 모두 꺼낸다. */
function codeTexts(body: string): string[] {
  const out: string[] = [];
  let fence: string | null = null;
  let fenceLines: string[] = [];
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    const marker = CODE_FENCE.exec(line);
    if (marker !== null) {
      const token = marker[1]!;
      if (fence === null) {
        fence = token.slice(0, 3);
        fenceLines = [];
      } else if (token.startsWith(fence)) {
        out.push(fenceLines.join('\n'));
        fence = null;
        fenceLines = [];
      }
      continue;
    }
    if (fence !== null) {
      fenceLines.push(line);
      continue;
    }
    const re = /`+([^`\n]+)`+/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(line)) !== null) out.push(match[1]!);
  }
  if (fence !== null) out.push(fenceLines.join('\n'));
  return out;
}

const PLACEHOLDER = /<[^<>\n]{1,40}>|\bTODO\b|\bTBD\b|\?\?\?|…\(작성\)/;
const UNANCHORED_PATH = /[\w.-]+\/[\w./-]+\.\w+/g;

/** 페이지 하나에 대한 검사(§4.8). 등급 E·W 를 모두 돌려준다. */
export function checkPage(page: WikiPage, ctx: CheckContext): Issue[] {
  const issues: Issue[] = [];
  const add = (rule: LintRule, detail: string): void => {
    issues.push(makeIssue(rule, page.slug, detail));
  };

  const kindIsKnown = isWikiKind(page.kind);
  if (!kindIsKnown) {
    add('kind-unknown', `알 수 없는 종류입니다: ${String(page.kind)}. wiki template 로 목록을 보세요`);
  }

  const bodySections = sections(page.body);
  if (kindIsKnown) {
    const spec = KIND_SPECS[page.kind as WikiKind];
    for (const section of spec.sections) {
      if (!section.required) continue;
      const found = bodySections.find((candidate) => candidate.title === section.title);
      if (found === undefined) {
        add(
          'missing-section',
          `필수 절이 없습니다: '## ${section.title}'. wiki template --kind ${page.kind} 를 보고 채우세요`,
        );
      } else if (found.text.trim() === '') {
        add('empty-section', `필수 절이 비어 있습니다: '## ${section.title}'`);
      }
    }
  }

  // placeholder: 백틱 밖 본문만 본다.
  let placeholderFound = false;
  proseLines(page.body, (line, inFence) => {
    if (inFence || placeholderFound) return;
    const stripped = stripInlineCode(line);
    const match = PLACEHOLDER.exec(stripped);
    if (match !== null) {
      placeholderFound = true;
      add('placeholder', `채우지 않은 자리표시자가 있습니다: ${match[0]}`);
    }
  });
  // 펜스 안 자리표시자는 검사하지 않는다(위 루프에서 inFence 제외).

  const summaryLength = page.summary.length;
  if (page.summary.includes('\n') || summaryLength < SUMMARY_MIN || summaryLength > SUMMARY_MAX) {
    add('summary-shape', `summary 는 20~200자 한 줄이어야 합니다: 지금 ${summaryLength}자`);
  }
  const trimmedSummary = page.summary.trim();
  if (SUMMARY_GENERIC_PREFIXES.some((prefix) => trimmedSummary.startsWith(prefix))) {
    add(
      'summary-generic',
      `summary 는 내용을 바로 말해야 합니다. '이 문서는' 으로 시작하지 마세요`,
    );
  }

  if (page.status === 'verified' && page.anchors.length === 0) {
    add('verified-no-anchor', 'verified 페이지는 앵커가 하나 이상 있어야 합니다');
  }

  if (ctx.scope === 'root') {
    for (const anchor of page.anchors) {
      const main = ctx.mainBranch.get(anchor.repoKey);
      if (main !== undefined && anchor.branch !== main) {
        add('root-anchor-branch', `Root 위키 앵커는 메인 브랜치(${main}) 기준이어야 합니다`);
      }
    }
  }

  const links = extractLinks(page.body);
  if (ctx.scope === 'root') {
    for (const link of links) {
      if (link.scope === 'group') {
        add('root-links-group', `Root 위키는 그룹 위키를 링크할 수 없습니다: ${link.slug}`);
      }
    }
    if (page.amends.length > 0) {
      add('amends-in-root', 'amends 는 그룹 위키에서만 씁니다');
    }
  }

  // hedge: 펜스·인용·인라인 백틱 밖 본문.
  let hedgeFound = false;
  proseLines(page.body, (line, inFence) => {
    if (inFence || hedgeFound) return;
    const trimmed = line.trim();
    if (trimmed.startsWith('>')) return;
    const stripped = stripInlineCode(line);
    const lower = stripped.toLowerCase();
    const hit = HEDGE_WORDS.find((word) => lower.includes(word.toLowerCase()));
    if (hit !== undefined) {
      hedgeFound = true;
      const excerpt = trimmed.length > 80 ? `${trimmed.slice(0, 80)}…` : trimmed;
      add(
        'hedge',
        `추측 표현이 있습니다: ${excerpt}. 확인한 것만 쓰고 모르는 것은 '## 미정' 에 적으세요`,
      );
    }
  });

  // unanchored-path: 백틱 안 경로가 앵커 경로에 없는지.
  const anchorPaths = new Set(page.anchors.map((anchor) => anchor.path));
  const reportedPaths = new Set<string>();
  for (const code of codeTexts(page.body)) {
    const withoutUrls = code.replace(/https?:\/\/\S+/g, ' ');
    UNANCHORED_PATH.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = UNANCHORED_PATH.exec(withoutUrls)) !== null) {
      const raw = match[0].replace(/^\.\//, '');
      if (anchorPaths.has(raw) || reportedPaths.has(raw)) continue;
      reportedPaths.add(raw);
      add('unanchored-path', `앵커 없는 코드 경로입니다: ${raw}. --anchor 로 다세요`);
    }
  }

  if (page.kind === 'work') {
    const changed = bodySections.find((section) => section.title === '바뀐 지식');
    const hasLink = changed !== undefined && extractLinks(changed.text).length > 0;
    if (!hasLink) add('no-link', '다른 페이지로 가는 링크가 없습니다');
  } else if (links.length === 0) {
    add('no-link', '다른 페이지로 가는 링크가 없습니다');
  }

  const bodyLineCount = page.body === '' ? 0 : page.body.split('\n').length;
  if (bodyLineCount > LONG_PAGE_LINES) {
    add('long-page', `페이지가 깁니다(${bodyLineCount}줄). 주제를 나누세요`);
  }

  if (page.kind === 'work') {
    const stateSection = bodySections.find((section) => section.title === '상태');
    const firstLine = stateSection?.text.split('\n')[0]?.trim() ?? '';
    if (!WORK_STATES.some((state) => firstLine.startsWith(state))) {
      add('work-state', '## 상태 첫 줄은 진행 중·병합됨·중단·완료 중 하나여야 합니다');
    }
  }

  if (page.kind === 'howto') {
    const steps = bodySections.find((section) => section.title === '절차');
    const text = steps?.text ?? '';
    const hasNumbered = /^\s*\d+\. /m.test(text);
    const hasCommand = /`[^`\n]+`/.test(text);
    if (!hasNumbered || !hasCommand) {
      add('howto-steps', '## 절차 는 번호 목록과 백틱으로 감싼 명령으로 씁니다');
    }
  }

  return issues;
}

const FRESHNESS_DETAIL: Record<string, (reason: { repoKey: string; branch: string; path: string }) => string> = {
  stale: (reason) => `근거 파일이 바뀌었습니다: ${reason.path}`,
  'anchor-missing': (reason) => `근거 파일이 없습니다: ${reason.path}`,
  'anchor-repo-missing': (reason) => `프로젝트에 없는 저장소입니다: ${reason.repoKey}`,
  'ref-missing': (reason) => `브랜치가 없습니다: ${reason.branch}`,
  'main-unknown': (reason) => `메인 브랜치를 알 수 없습니다: ${reason.repoKey}`,
};

function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/\s+/g, '');
}

export type LintWikiOptions = {
  /** Group Wiki 가 Root 페이지를 링크할 때 존재 확인에 쓴다. */
  rootSlugs?: Set<string>;
};

/**
 * 페이지 사이·freshness 규칙(§4.8). 페이지 하나짜리 규칙은 `checkPage` 가 맡는다.
 * 전체 lint 는 두 결과를 합친다.
 */
export function lintWiki(
  pages: WikiPage[],
  fresh: Map<string, Freshness>,
  scope: 'root' | 'group',
  options: LintWikiOptions = {},
): Issue[] {
  const issues: Issue[] = [];
  const add = (rule: LintRule, slug: string, detail: string): void => {
    issues.push(makeIssue(rule, slug, detail));
  };
  const pageBySlug = new Map(pages.map((page) => [page.slug, page]));
  const active = pages.filter((page) => page.status !== 'archived');

  // freshness 규칙
  for (const page of pages) {
    const freshness = fresh.get(page.slug);
    if (freshness === undefined) continue;
    for (const reason of freshness.reasons) {
      const rule = reason.name;
      if (!(rule in LINT_RULES)) continue;
      add(rule as LintRule, page.slug, FRESHNESS_DETAIL[rule]!(reason));
    }
  }

  // broken-link
  for (const page of pages) {
    for (const link of extractLinks(page.body)) {
      let missing = false;
      if (link.scope === 'same') {
        missing = !pageBySlug.has(link.slug);
      } else if (link.scope === 'root') {
        if (scope === 'root') missing = !pageBySlug.has(link.slug);
        else if (options.rootSlugs !== undefined) missing = !options.rootSlugs.has(link.slug);
      }
      if (missing) add('broken-link', page.slug, `없는 페이지를 링크합니다: [[${link.slug}]]`);
    }
  }

  // incoming 링크 계산(활성 페이지의 같은 위키 링크만).
  const incoming = new Map<string, Set<string>>();
  for (const page of active) {
    for (const link of extractLinks(page.body)) {
      if (link.scope !== 'same' || link.slug === page.slug) continue;
      const target = pageBySlug.get(link.slug);
      if (target === undefined || target.status === 'archived') continue;
      let sources = incoming.get(link.slug);
      if (sources === undefined) {
        sources = new Set<string>();
        incoming.set(link.slug, sources);
      }
      sources.add(page.slug);
    }
  }
  for (const page of active) {
    if (page.kind === 'work') continue;
    if ((incoming.get(page.slug)?.size ?? 0) === 0) {
      add('orphan', page.slug, '이 페이지를 링크하는 페이지가 없습니다');
    }
  }

  // conflict
  for (const page of pages) {
    let conflict = false;
    proseLines(page.body, (line, inFence) => {
      if (!inFence && /^\s*>\s*\[!conflict\]/i.test(line)) conflict = true;
    });
    if (conflict) add('conflict', page.slug, '해소되지 않은 모순이 있습니다');
  }

  // superseded-active
  for (const page of pages) {
    for (const slug of page.supersedes) {
      const target = pageBySlug.get(slug);
      if (target !== undefined && target.status !== 'archived') {
        add('superseded-active', page.slug, `대체된 페이지가 아직 활성입니다: [[${slug}]]`);
      }
    }
  }

  // duplicate-title: 활성 페이지끼리 정규화 제목이 같으면 서로를 가리킨다.
  const sortedActive = [...active].sort((a, b) => a.slug.localeCompare(b.slug));
  for (const page of sortedActive) {
    const key = normalizeTitle(page.title);
    const other = sortedActive.find(
      (candidate) => candidate.slug !== page.slug && normalizeTitle(candidate.title) === key,
    );
    if (other !== undefined) {
      add('duplicate-title', page.slug, `제목이 같은 페이지가 있습니다: [[${other.slug}]]`);
    }
  }

  return issues;
}
