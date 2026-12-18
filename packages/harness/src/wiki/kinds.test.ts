import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KIND_SPECS, WIKI_KINDS, isWikiKind, renderTemplate } from './kinds.ts';

test('kind 는 9종이고 모두 라벨·목적·필수 절이 있다', () => {
  assert.equal(WIKI_KINDS.length, 9);
  assert.deepEqual(WIKI_KINDS, [
    'structure',
    'feature',
    'plan',
    'term',
    'work',
    'decision',
    'issue',
    'attempt',
    'howto',
  ]);
  for (const kind of WIKI_KINDS) {
    const spec = KIND_SPECS[kind];
    assert.notEqual(spec.label.trim(), '', kind);
    assert.notEqual(spec.purpose.trim(), '', kind);
    assert.ok(spec.sections.some((s) => s.required), kind);
    assert.equal(spec.sections.at(-1)?.title, '근거', kind);
    assert.equal(spec.sections.at(-1)?.required, true, kind);
  }
  assert.equal(isWikiKind('feature'), true);
  assert.equal(isWikiKind('nope'), false);
});

test('renderTemplate 은 절 제목과 안내 줄을 출력한다', () => {
  for (const kind of WIKI_KINDS) {
    const text = renderTemplate(kind);
    for (const section of KIND_SPECS[kind].sections) {
      assert.ok(text.includes(`## ${section.title}\n`), `${kind}: ${section.title}`);
    }
    assert.ok(text.endsWith('\n'), kind);
    assert.ok(!text.includes('(필수)'), kind);
  }
});

test('필수 절 제목은 kind 마다 겹치지 않고 순서가 고정돼 있다', () => {
  assert.deepEqual(
    KIND_SPECS.howto.sections.filter((s) => s.required).map((s) => s.title),
    ['목적', '전제', '절차', '성공 판정', '근거'],
  );
  assert.deepEqual(
    KIND_SPECS.work.sections.filter((s) => s.required).map((s) => s.title),
    ['목적', '상태', '한 일', '바뀐 지식', '근거'],
  );
});
