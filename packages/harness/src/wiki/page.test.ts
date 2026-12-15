import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractLinks, parsePage, renderPage, sections, validateSlug, type WikiPage } from './page.ts';

const anchor = { repoKey: 'graph-pi', branch: 'main', path: 'src/a.ts', blob: 'a'.repeat(40) };

const page = (): WikiPage => ({
  slug: 'exit-codes',
  title: '하네스 CLI 종료 코드 규칙',
  kind: 'structure',
  summary: '입력 오류는 2, 상태·권한·충돌 오류는 1, 성공은 0 으로 끝난다.',
  status: 'verified',
  revision: 3,
  anchors: [anchor],
  supersedes: [],
  amends: [],
  updated: '2026-12-15T08:00:00.000Z',
  updatedBy: 'sess-abc (knowledge)',
  body: '## 책임\nCLI 입력을 검증한다.\n\n## 근거\n- `src/a.ts` — 종료 코드.\n',
});

test('renderPage 와 parsePage 는 왕복한다', () => {
  const rendered = renderPage(page());
  assert.ok(rendered.startsWith('---\ntitle: "하네스 CLI 종료 코드 규칙"\nkind: "structure"\n'));
  assert.ok(rendered.includes(`anchors: ["graph-pi@main:src/a.ts#${'a'.repeat(40)}"]\n`));
  assert.ok(rendered.endsWith('\n'));
  const parsed = parsePage('exit-codes', rendered);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.page, { ...page(), body: page().body.replace(/\s+$/, '') });
  assert.equal(renderPage(parsed.page), rendered);
});

test('키 순서는 고정이고 updated·updated_by·anchors 를 보존한다', () => {
  const text = renderPage({
    ...page(),
    supersedes: ['old-page'],
    amends: ['root-page'],
    status: 'archived',
    revision: 0,
  });
  const keys = text
    .split('\n')
    .slice(1, 11)
    .map((line) => line.slice(0, line.indexOf(':')));
  assert.deepEqual(keys, [
    'title',
    'kind',
    'summary',
    'status',
    'revision',
    'anchors',
    'supersedes',
    'amends',
    'updated',
    'updated_by',
  ]);
  const parsed = parsePage('exit-codes', text);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.page.supersedes, ['old-page']);
  assert.deepEqual(parsed.page.amends, ['root-page']);
  assert.equal(parsed.page.status, 'archived');
});

test('앞머리 오류는 어느 필드인지 알려준다', () => {
  const text = renderPage(page());
  assert.deepEqual(parsePage('x', 'no front matter'), {
    ok: false,
    error: '앞머리 형식이 잘못됐습니다: front',
  });
  assert.deepEqual(parsePage('x', text.replace('revision: 3', 'revision: "3"')), {
    ok: false,
    error: '앞머리 형식이 잘못됐습니다: revision',
  });
  assert.deepEqual(parsePage('x', text.replace('status: "verified"', 'status: "stale"')), {
    ok: false,
    error: '앞머리 형식이 잘못됐습니다: status',
  });
  assert.deepEqual(parsePage('x', text.replace(/#[a-f]{40}/, '#short')), {
    ok: false,
    error: '앞머리 형식이 잘못됐습니다: anchors',
  });
  assert.deepEqual(parsePage('x', text.replace('amends: []', 'amends: ["Bad Slug"]')), {
    ok: false,
    error: '앞머리 형식이 잘못됐습니다: amends',
  });
  assert.deepEqual(parsePage('x', text.replace('updated_by: "sess-abc (knowledge)"\n', '')), {
    ok: false,
    error: '앞머리 형식이 잘못됐습니다: updated_by',
  });
  assert.deepEqual(parsePage('x', text.replace('revision: 3', 'revision 3')), {
    ok: false,
    error: '앞머리 형식이 잘못됐습니다: front',
  });
});

test('validateSlug 는 [a-z0-9-]+ 만 허용한다', () => {
  assert.equal(validateSlug('ok-slug-1'), null);
  assert.match(validateSlug('Bad Slug') ?? '', /\[a-z0-9-\]\+/);
  assert.match(validateSlug('a/b') ?? '', /slug/);
});

test('sections 는 ## 제목으로 나누고 펜스 코드 블록 안 제목은 무시한다', () => {
  const body = [
    'intro',
    '## 책임',
    '맡는 일',
    '## 예시',
    '```md',
    '## not a heading',
    '```',
    '## 근거',
    '',
  ].join('\n');
  assert.deepEqual(sections(body), [
    { title: '책임', text: '맡는 일' },
    { title: '예시', text: '```md\n## not a heading\n```' },
    { title: '근거', text: '' },
  ]);
});

test('extractLinks 는 같은 위키·Root·그룹 링크를 구분하고 코드는 건너뛴다', () => {
  const body = [
    '본문 [[other-page]] 와 [[other-page|별칭]], [[root/wiki/pages/root-page|root-page]].',
    '그룹 경로 [[group_login/wiki/pages/work]].',
    '예시 `[[inline-code]]` 와 [[other-page]] 중복.',
    '```md',
    '[[fenced]]',
    '```',
    '[[not a slug]] [[#heading]]',
  ].join('\n');
  assert.deepEqual(extractLinks(body), [
    { scope: 'same', slug: 'other-page' },
    { scope: 'root', slug: 'root-page' },
    { scope: 'group', slug: 'group_login/wiki/pages/work' },
  ]);
});
