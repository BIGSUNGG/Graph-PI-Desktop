import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LINT_RULES,
  checkPage,
  frontMatterIssue,
  lintWiki,
  type CheckContext,
  type Issue,
  type LintRule,
} from './lint.ts';
import type { Freshness } from './anchors.ts';
import type { WikiKind } from './kinds.ts';
import type { WikiPage } from './page.ts';

const ctx: CheckContext = { scope: 'root', mainBranch: new Map([['repo', 'main']]) };
const groupCtx: CheckContext = { scope: 'group', mainBranch: new Map([['repo', 'main']]) };

const SUMMARY = '검색은 FTS5 색인과 임베딩을 합쳐 순위를 매긴다';

function bodyOf(extra = '', link = '[[other]]'): string {
  return [
    '## 책임',
    `검색을 담당한다. 참고 ${link}`,
    '',
    '## 구성 요소',
    '검색 모듈이 있다.',
    '',
    '## 근거',
    '검색 구현을 확인했다.',
    extra === '' ? '' : `\n${extra}`,
  ].join('\n');
}

function makePage(overrides: Partial<WikiPage> = {}): WikiPage {
  return {
    slug: 'search-arch',
    title: '검색 구조',
    kind: 'structure',
    summary: SUMMARY,
    status: 'draft',
    revision: 1,
    anchors: [],
    supersedes: [],
    amends: [],
    updated: '2026-12-15T00:00:00.000Z',
    updatedBy: 'knowledge',
    body: bodyOf(),
    ...overrides,
  };
}

function baseOther(): WikiPage {
  return makePage({
    slug: 'other',
    title: '다른 페이지',
    body: bodyOf('', '[[search-arch]]'),
  });
}

function rules(issues: Issue[]): LintRule[] {
  return issues.map((issue) => issue.rule);
}

function freshWith(name: 'stale' | 'anchor-missing' | 'anchor-repo-missing' | 'ref-missing' | 'main-unknown'): Map<string, Freshness> {
  return new Map([
    ['search-arch', { state: name === 'stale' || name === 'anchor-missing' ? 'stale' : 'unknown', reasons: [{ name, repoKey: 'repo', branch: 'main', path: 'src/a.ts' }] }],
  ]);
}

test('clean fixture has no checkPage or lintWiki issues', () => {
  const a = makePage();
  const b = baseOther();
  assert.deepEqual(checkPage(a, ctx), []);
  assert.deepEqual(checkPage(b, ctx), []);
  assert.deepEqual(lintWiki([a, b], new Map(), 'root', { rootSlugs: new Set(['search-arch']) }), []);
});

type Case = {
  name: string;
  expected: LintRule[];
  run: () => Issue[];
};

const cases: Case[] = [
  {
    name: 'front-matter',
    expected: ['front-matter'],
    run: () => [frontMatterIssue('bad', 'front matter 가 없습니다')],
  },
  {
    name: 'kind-unknown',
    expected: ['kind-unknown'],
    run: () => checkPage(makePage({ kind: 'mystery' as WikiKind }), ctx),
  },
  {
    name: 'missing-section',
    expected: ['missing-section'],
    run: () => checkPage(makePage({ body: '## 책임\n검색을 담당한다. [[other]]\n\n## 근거\n확인했다.\n' }), ctx),
  },
  {
    name: 'empty-section',
    expected: ['empty-section'],
    run: () => checkPage(makePage({ body: bodyOf().replace('검색 모듈이 있다.', '   ') }), ctx),
  },
  {
    name: 'placeholder',
    expected: ['placeholder'],
    run: () => checkPage(makePage({ body: bodyOf('TODO: 고치기') }), ctx),
  },
  {
    name: 'summary-shape (short)',
    expected: ['summary-shape'],
    run: () => checkPage(makePage({ summary: '짧음' }), ctx),
  },
  {
    name: 'summary-shape (newline)',
    expected: ['summary-shape'],
    run: () => checkPage(makePage({ summary: `${SUMMARY}\n둘째 줄` }), ctx),
  },
  {
    name: 'summary-generic',
    expected: ['summary-generic'],
    run: () => checkPage(makePage({ summary: '이 문서는 검색 구조를 설명한다' }), ctx),
  },
  {
    name: 'verified-no-anchor',
    expected: ['verified-no-anchor'],
    run: () => checkPage(makePage({ status: 'verified' }), ctx),
  },
  {
    name: 'root-anchor-branch',
    expected: ['root-anchor-branch'],
    run: () =>
      checkPage(
        makePage({ anchors: [{ repoKey: 'repo', branch: 'feature', path: 'src/a.ts', blob: 'a'.repeat(40) }] }),
        ctx,
      ),
  },
  {
    name: 'root-links-group',
    expected: ['root-links-group'],
    run: () => checkPage(makePage({ body: bodyOf('', '[[group_login/wiki/pages/work]]') }), ctx),
  },
  {
    name: 'amends-in-root',
    expected: ['amends-in-root'],
    run: () => checkPage(makePage({ amends: ['other'] }), ctx),
  },
  {
    name: 'hedge',
    expected: ['hedge'],
    run: () => checkPage(makePage({ body: bodyOf('아마 검색이 빠를 것이다.') }), ctx),
  },
  {
    name: 'unanchored-path',
    expected: ['unanchored-path'],
    run: () => checkPage(makePage({ body: bodyOf('코드는 `src/app.ts` 에 있다.') }), ctx),
  },
  {
    name: 'no-link',
    expected: ['no-link'],
    run: () => checkPage(makePage({ body: bodyOf('', '참고 링크 없음') }), ctx),
  },
  {
    name: 'long-page',
    expected: ['long-page'],
    run: () => checkPage(makePage({ body: bodyOf(Array.from({ length: 310 }, () => '줄').join('\n')) }), ctx),
  },
  {
    name: 'work-state',
    expected: ['work-state'],
    run: () =>
      checkPage(
        makePage({
          kind: 'work',
          body: [
            '## 목적',
            '검색을 개선한다.',
            '## 상태',
            '알 수 없음',
            '## 한 일',
            '- 2026-12-15 작업함',
            '## 바뀐 지식',
            '- [[other]] — 검색 구조',
            '## 근거',
            '- 커밋 abc',
          ].join('\n\n'),
        }),
        ctx,
      ),
  },
  {
    name: 'howto-steps',
    expected: ['howto-steps'],
    run: () =>
      checkPage(
        makePage({
          kind: 'howto',
          body: [
            '## 목적',
            '검색을 다시 색인한다.',
            '## 전제',
            '- node 설치',
            '## 절차',
            '그냥 실행한다. [[other]]',
            '## 성공 판정',
            '출력에 ok 가 나온다.',
            '## 근거',
            '직접 확인했다.',
          ].join('\n\n'),
        }),
        ctx,
      ),
  },
];

const seen = new Set<LintRule>();
function record(issues: Issue[]): void {
  for (const rule of rules(issues)) seen.add(rule);
}

for (const testCase of cases) {
  test(`detects ${testCase.name}`, () => {
    const issues = testCase.run();
    record(issues);
    const found = rules(issues);
    for (const expected of testCase.expected) assert.ok(found.includes(expected), `${testCase.name}: ${found.join(',')}`);
  });
}

test('detects duplicate-title', () => {
  const a = makePage({ slug: 'a-page', title: '같은 제목', body: bodyOf('', '[[b-page]]') });
  const b = makePage({ slug: 'b-page', title: '같은  제목', body: bodyOf('', '[[a-page]]') });
  const issues = lintWiki([a, b], new Map(), 'root');
  record(issues);
  assert.ok(rules(issues).includes('duplicate-title'), rules(issues).join(','));
});

for (const name of ['stale', 'anchor-missing', 'anchor-repo-missing', 'ref-missing', 'main-unknown'] as const) {
  test(`detects ${name}`, () => {
    const issues = lintWiki([makePage()], freshWith(name), 'root');
    record(issues);
    assert.ok(rules(issues).includes(name), rules(issues).join(','));
  });
}

test('detects broken-link', () => {
  const issues = lintWiki([makePage({ body: bodyOf('', '[[missing]]') })], new Map(), 'root');
  record(issues);
  assert.ok(rules(issues).includes('broken-link'));
});

test('detects orphan', () => {
  const issues = lintWiki([makePage()], new Map(), 'root');
  record(issues);
  assert.ok(rules(issues).includes('orphan'));
});

test('detects conflict', () => {
  const issues = checkPageOrWiki(makePage({ body: bodyOf('> [!conflict]\n> 두 주장이 다르다.') }));
  record(issues);
  assert.ok(rules(issues).includes('conflict'));
});

test('detects superseded-active', () => {
  const a = makePage({ supersedes: ['other'] });
  const b = baseOther();
  const issues = lintWiki([a, b], new Map(), 'root');
  record(issues);
  assert.ok(rules(issues).includes('superseded-active'));
});

test('every rule is covered by a detecting case', () => {
  const missing = Object.keys(LINT_RULES).filter((rule) => !seen.has(rule as LintRule));
  assert.deepEqual(missing, [], `rules without detecting case: ${missing.join(',')}`);
});

function checkPageOrWiki(page: WikiPage): Issue[] {
  return lintWiki([page], new Map(), 'root');
}

test('rule metadata matches the spec table', () => {
  const errors: LintRule[] = [
    'front-matter',
    'kind-unknown',
    'missing-section',
    'empty-section',
    'placeholder',
    'summary-shape',
    'summary-generic',
    'verified-no-anchor',
    'root-anchor-branch',
    'root-links-group',
    'amends-in-root',
  ];
  for (const rule of Object.keys(LINT_RULES) as LintRule[]) {
    const meta = LINT_RULES[rule];
    assert.equal(meta.level, errors.includes(rule) ? 'E' : 'W', rule);
  }
  const fileRules: LintRule[] = ['stale', 'anchor-missing', 'anchor-repo-missing', 'broken-link', 'conflict'];
  for (const rule of Object.keys(LINT_RULES) as LintRule[]) {
    assert.equal(LINT_RULES[rule].filesRequest, fileRules.includes(rule), rule);
  }
});

test('issue metadata and detail text', () => {
  const issues = lintWiki([makePage()], freshWith('stale'), 'root');
  const stale = issues.find((issue) => issue.rule === 'stale');
  if (stale === undefined) throw new Error('stale issue missing');
  assert.equal(stale.level, 'W');
  assert.equal(stale.filesRequest, true);
  assert.equal(stale.detail, '근거 파일이 바뀌었습니다: src/a.ts');

  const fm = frontMatterIssue('bad', 'front matter 가 없습니다');
  assert.deepEqual(fm, {
    rule: 'front-matter',
    level: 'E',
    slug: 'bad',
    detail: 'front matter 가 없습니다',
    filesRequest: false,
  });
});

test('exceptions: group covers root anchors, placeholder ignores quotes and inline code', () => {
  const page = makePage({
    body: bodyOf(
      '```\nTODO: 코드 안\n```\n> 아마 인용 안은 제외\n`TODO 아마`',
      '[[root/wiki/pages/search-arch]]',
    ),
  });
  const issues = checkPage(page, groupCtx);
  assert.deepEqual(rules(issues), []);
});

test('exceptions: unanchored-path still checks fenced code blocks', () => {
  const page = makePage({ body: bodyOf('```\nsrc/app.ts\n```') });
  assert.deepEqual(rules(checkPage(page, ctx)), ['unanchored-path']);
});

test('exceptions: anchor path in backticks and hedge in inline code pass', () => {
  const page = makePage({
    anchors: [{ repoKey: 'repo', branch: 'main', path: 'src/app.ts', blob: 'a'.repeat(40) }],
    body: bodyOf('코드는 `src/app.ts` 와 `아마` 다.'),
  });
  assert.deepEqual(rules(checkPage(page, ctx)), []);
});

test('exceptions: group wiki accepts amends and work links from 바뀐 지식 only', () => {
  const page = makePage({
    kind: 'work',
    amends: ['other'],
    body: [
      '## 목적',
      '검색을 개선한다.',
      '## 상태',
      '진행 중 — 2026-12-15 작업 중',
      '## 한 일',
      '- 2026-12-15 색인 수정',
      '## 바뀐 지식',
      '- [[root/wiki/pages/search-arch]] — 검색 구조',
      '## 근거',
      '- 브랜치 `feature`, 커밋 `abc`',
    ].join('\n\n'),
  });
  assert.deepEqual(rules(checkPage(page, groupCtx)), []);
});
