/**
 * 위키 페이지 형식 회귀 테스트(계획 W1). 실행: `node --test packages/harness/src/wiki/page.test.ts`
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WikiMeta } from './page.ts';
import { SCHEMA_TEXT, WIKI_DIRS, parsePage, serializePage, validateMeta, validatePagePath } from './page.ts';

const COMMIT = 'a'.repeat(40);

const base: WikiMeta = {
  title: '인증 흐름',
  module: 'auth',
  level: 2,
  status: 'verified',
  repo: 'C:/work/app',
  verifiedCommit: COMMIT,
  sourceFiles: ['src/auth.ts'],
  relatedPages: ['architecture/session.md'],
  updated: '2026-12-12T10:00:00.000Z',
  updatedBy: 'km',
};

test('직렬화와 파싱이 앞머리·본문을 그대로 되돌린다', () => {
  const text = serializePage(base, '\n두 번째 줄\n세 번째 줄\n\n');
  const parsed = parsePage('architecture/auth.md', text);
  assert.ok(!('error' in parsed));
  assert.deepEqual(parsed.meta, base);
  assert.equal(parsed.body, '두 번째 줄\n세 번째 줄');
  // 키 순서는 고정이다.
  const keys = text.split('\n').slice(1, 11).map((line) => line.slice(0, line.indexOf(': ')));
  assert.deepEqual(keys, [
    'title',
    'module',
    'level',
    'status',
    'repo',
    'verified_commit',
    'source_files',
    'related_pages',
    'updated',
    'updated_by',
  ]);
});

test('draft 는 저장소·커밋·소스 파일이 없어도 직렬화·파싱된다', () => {
  const draft: WikiMeta = {
    ...base,
    status: 'draft',
    repo: null,
    verifiedCommit: null,
    sourceFiles: [],
    relatedPages: [],
  };
  const parsed = parsePage('business/a.md', serializePage(draft, '메모'));
  assert.ok(!('error' in parsed));
  assert.deepEqual(parsed.meta, draft);
  assert.equal(parsed.body, '메모');
});

test('앞머리가 없거나 값이 JSON 이 아니면 오류를 돌려준다', () => {
  assert.deepEqual(parsePage('architecture/a.md', '본문만 있음'), { error: '앞머리를 읽을 수 없습니다: architecture/a.md' });
  const broken = serializePage(base, '본문').replace('"auth"', 'auth');
  assert.ok('error' in parsePage('architecture/a.md', broken));
  // 모르는 키는 버리고 아는 키만 쓴다.
  const extra = serializePage(base, '본문').replace('---\n', '---\nakuma: 1\n');
  const parsed = parsePage('architecture/a.md', extra);
  assert.ok(!('error' in parsed));
  assert.deepEqual(parsed.meta, base);
  // 값 형식이 틀리면(level 문자열) 오류다.
  const wrongLevel = serializePage(base, '본문').replace('level: 2', 'level: "2"');
  assert.ok('error' in parsePage('architecture/a.md', wrongLevel));
});

test('verified 는 저장소·40자 커밋·소스 파일이 모두 필요하다', () => {
  assert.equal(validateMeta(base), null);
  assert.equal(validateMeta({ ...base, repo: null }), 'verified 페이지에는 --repo, --commit, --source 가 필요합니다');
  assert.equal(validateMeta({ ...base, verifiedCommit: 'abc' }), 'verified 페이지에는 --repo, --commit, --source 가 필요합니다');
  assert.equal(validateMeta({ ...base, sourceFiles: [] }), 'verified 페이지에는 --repo, --commit, --source 가 필요합니다');
  assert.equal(validateMeta({ ...base, status: 'draft', repo: null, verifiedCommit: null, sourceFiles: [] }), null);
  assert.equal(validateMeta({ ...base, level: 4 as 1 }), '--level 은 1|2|3 중 하나여야 합니다');
  assert.equal(validateMeta({ ...base, title: ' ' }), '--title 값이 필요합니다');
  assert.equal(validateMeta({ ...base, module: '' }), '--module 값이 필요합니다');
  assert.equal(
    validateMeta({ ...base, sourceFiles: ['C:/outside.ts'] }),
    '소스 경로는 저장소 기준 상대 경로여야 합니다: C:/outside.ts',
  );
});

test('페이지 경로는 허용 폴더의 slug.md 만 받는다', () => {
  for (const dir of WIKI_DIRS) assert.equal(validatePagePath(`${dir}/auth-2.md`), null);
  assert.match(validatePagePath('../x.md') ?? '', /\.\. 또는 절대 경로/);
  assert.match(validatePagePath('C:/x.md') ?? '', /\.\. 또는 절대 경로/);
  assert.match(validatePagePath('other/x.md') ?? '', /형식이어야 합니다/);
  assert.match(validatePagePath('architecture/Auth.md') ?? '', /형식이어야 합니다/);
  assert.match(validatePagePath('architecture/auth.txt') ?? '', /형식이어야 합니다/);
  assert.match(validatePagePath('architecture\\auth.md') ?? '', /형식이어야 합니다/);
  assert.match(validatePagePath('architecture/auth.md') ?? '', /^$/);
});

test('SCHEMA.md 안내는 폴더 목록과 형식 예시를 담는다', () => {
  for (const dir of WIKI_DIRS) assert.ok(SCHEMA_TEXT.includes(`${dir}/`));
  assert.ok(SCHEMA_TEXT.includes('verified_commit'));
  assert.ok(SCHEMA_TEXT.includes('stale'));
});
