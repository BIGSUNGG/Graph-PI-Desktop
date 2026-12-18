import assert from 'node:assert/strict';
import test from 'node:test';
import {
  groupKey,
  renderIndex,
  renderLog,
  renderSchema,
  renderStatus,
  type StatusSummary,
} from './catalog.ts';
import { foldGroups, type GroupEvent, type WikiEvent } from './events.ts';
import type { Freshness } from './anchors.ts';
import { LINT_RULES } from './lint.ts';
import type { WikiPage } from './page.ts';

function page(overrides: Partial<WikiPage> = {}): WikiPage {
  return {
    slug: 'search-arch',
    title: '검색 구조',
    kind: 'structure',
    summary: '검색은 FTS5 색인과 임베딩을 합쳐 순위를 매긴다',
    status: 'draft',
    revision: 1,
    anchors: [],
    supersedes: [],
    amends: [],
    updated: '2026-12-15T00:00:00.000Z',
    updatedBy: 'knowledge',
    body: '',
    ...overrides,
  };
}

test('groupKey slugifies group ids', () => {
  assert.equal(groupKey('g-7f3a'), 'g-7f3a');
  assert.equal(groupKey('Group 7F3A!!'), 'group-7f3a');
  assert.equal(groupKey('  --  '), 'group');
});

test('renderIndex groups by kind order and shows summary status freshness', () => {
  const fresh = new Map<string, Freshness>([['search-arch', { state: 'stale', reasons: [] }]]);
  const text = renderIndex(
    [
      page({ slug: 'z-term', kind: 'term', summary: '용어 하나를 설명하는 요약 문장이다', status: 'verified' }),
      page({ slug: 'b-struct', kind: 'structure', status: 'archived' }),
      page({ slug: 'a-struct', kind: 'structure' }),
    ],
    fresh,
  );
  const lines = text.split('\n');
  assert.equal(lines[0], '# 위키 색인');
  const structureHeader = lines.indexOf('## 구조 (structure)');
  const termHeader = lines.indexOf('## 용어 (term)');
  assert.ok(structureHeader > 0 && termHeader > structureHeader);
  assert.ok(lines.includes('- [[a-struct]] — 검색은 FTS5 색인과 임베딩을 합쳐 순위를 매긴다 · draft · unknown'));
  assert.ok(lines.includes('- [[b-struct]] — 검색은 FTS5 색인과 임베딩을 합쳐 순위를 매긴다 · archived · unknown'));
  assert.ok(lines.includes('- [[z-term]] — 용어 하나를 설명하는 요약 문장이다 · verified · unknown'));
  assert.ok(!text.includes('## 기능 (feature)'));
});

test('renderIndex includes stale state and handles empty wiki', () => {
  const fresh = new Map<string, Freshness>([['search-arch', { state: 'stale', reasons: [] }]]);
  const text = renderIndex([page()], fresh);
  assert.match(text, /\[\[search-arch\]\].*· draft · stale/);
  assert.equal(renderIndex([], new Map()), '# 위키 색인\n');
});

function at(day: number): string {
  return `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`;
}

const events: WikiEvent[] = [
  { type: 'write', at: at(1), page: 'a', revision: 1, prevRevision: null, by: { sessionId: 's1', role: 'knowledge' }, reason: '처음 씀', anchors: [] },
  { type: 'request', at: at(2), id: 'KR-001', question: '모르는 것?', reason: '확인 필요', scope: [], page: null, by: { sessionId: 's1', role: 'knowledge' } },
  { type: 'resolve', at: at(3), id: 'KR-001', page: 'a', unknown: [], by: { sessionId: 's2', role: 'knowledge' } },
  { type: 'group', at: at(4), groupId: 'g1', name: '로그인', state: 'created', by: { actor: 'app' } },
  { type: 'archive', at: at(5), page: 'a', revision: 2, prevRevision: 1, by: { sessionId: 's1', role: 'knowledge' }, reason: '지움' },
  { type: 'migrate', at: at(6), renamedTo: 'wiki.v1-20261215' },
];

test('renderLog keeps the last limit events in time order with dated headings', () => {
  const all = renderLog(events, 10);
  assert.match(all, /^# 위키 기록\n/);
  const headings = all.split('\n').filter((line) => line.startsWith('## ['));
  assert.equal(headings.length, 6);
  assert.equal(headings[0], '## [2026-12-01] write | a');
  assert.ok(headings.includes('## [2026-12-02] request | KR-001'));
  assert.ok(headings.includes('## [2026-12-04] group | 로그인'));
  assert.ok(headings.includes('## [2026-12-06] migrate | wiki.v1-20261215'));

  const lastTwo = renderLog(events, 2);
  const recentHeadings = lastTwo.split('\n').filter((line) => line.startsWith('## ['));
  assert.deepEqual(recentHeadings, ['## [2026-12-05] archive | a', '## [2026-12-06] migrate | wiki.v1-20261215']);
  assert.equal(renderLog([], 10), '# 위키 기록\n\n(사건 없음)\n');
  assert.equal(renderLog(events, 0), '# 위키 기록\n\n(사건 없음)\n');
});

test('renderSchema renders kinds, templates, checklist, rules and examples', () => {
  const text = renderSchema(undefined, LINT_RULES);
  assert.match(text, /^# 위키 스키마\n/);
  assert.ok(text.includes('| structure | 구조 |'));
  assert.ok(text.includes('| howto | 절차 |'));
  assert.ok(text.includes('### work — 작업 현황'));
  assert.ok(text.includes('## 바뀐 지식'));
  assert.ok(text.includes('1. `wiki search` 로 같은 주제의 페이지가 이미 있는지 찾았다.'));
  assert.ok(text.includes('| `placeholder` | E | — |'));
  assert.ok(text.includes('| `stale` | W | O |'));
  assert.ok(text.includes('## 예시'));
  assert.ok(text.includes('`이 문서는 CLI 의 종료 코드에 대해 설명합니다.`'));
  assert.ok(text.includes('`wiki reflected --project <id> --group <G> --pages <slug> …`'));
});

function groupEvents(): GroupEvent[] {
  return [
    { type: 'group', at: at(1), groupId: 'g-7f3a', name: '검색 개선', state: 'created', by: { actor: 'app' } },
  ];
}

test('renderStatus shows ongoing row with group work summary and path', () => {
  const groups = foldGroups(groupEvents());
  const summaries = new Map<string, StatusSummary>([
    ['g-7f3a', { summary: '색인 구현 중', workUpdatedAt: '2026-12-03T09:00:00.000Z', folderName: 'group_검색' }],
  ]);
  const text = renderStatus(groups, summaries);
  const lines = text.split('\n');
  assert.equal(lines[0], '# 작업 현황');
  assert.equal(lines[1], '| 그룹 | 상태 | 시작 | 마지막 변화 | 요약 | 기록 |');
  assert.equal(lines[2], '| --- | --- | --- | --- | --- | --- |');
  assert.equal(
    lines[3],
    '| 검색 개선 | 진행 중 | 2026-12-01 | 2026-12-03 그룹 위키 갱신 | 색인 구현 중 | group_검색/wiki/pages/work.md |',
  );
});

test('renderStatus falls back to group_<name> and 그룹 생성 without work update', () => {
  const text = renderStatus(foldGroups(groupEvents()));
  assert.ok(
    text.includes('| 검색 개선 | 진행 중 | 2026-12-01 | 2026-12-01 그룹 생성 | - | group_검색 개선/wiki/pages/work.md |'),
  );
});

test('renderStatus shows merged pending, reflected, deleted states', () => {
  const merged = foldGroups([
    ...groupEvents(),
    { type: 'group', at: at(2), groupId: 'g-7f3a', name: '검색 개선', state: 'merged', by: { actor: 'app' }, mergeGroupId: 'merge-1', mergeHubSessionId: 'hub-1' },
  ]);
  const mergedText = renderStatus(merged);
  assert.ok(mergedText.includes('| 검색 개선 | 병합됨·반영 대기 | 2026-12-01 | 2026-12-02 병합됨 | - | group_검색 개선/wiki/pages/work.md |'));

  const reflected = foldGroups([
    ...groupEvents(),
    { type: 'group', at: at(2), groupId: 'g-7f3a', name: '검색 개선', state: 'merged', by: { actor: 'app' } },
    { type: 'group', at: at(3), groupId: 'g-7f3a', name: '검색 개선', state: 'reflected', by: { actor: 'app' }, pages: ['work-g-7f3a'] },
  ]);
  const reflectedText = renderStatus(
    reflected,
    new Map([['g-7f3a', { summary: 'FTS5 검색으로 교체' }]]),
  );
  assert.ok(
    reflectedText.includes('| 검색 개선 | 반영 완료 | 2026-12-01 | 2026-12-03 반영 완료 | FTS5 검색으로 교체 | [[work-g-7f3a]] |'),
  );

  const deletedReflected = foldGroups([
    ...groupEvents(),
    { type: 'group', at: at(2), groupId: 'g-7f3a', name: '검색 개선', state: 'merged', by: { actor: 'app' } },
    { type: 'group', at: at(3), groupId: 'g-7f3a', name: '검색 개선', state: 'reflected', by: { actor: 'app' } },
    { type: 'group', at: at(4), groupId: 'g-7f3a', name: '검색 개선', state: 'deleted', by: { actor: 'app' } },
  ]);
  const deletedReflectedText = renderStatus(deletedReflected, new Map([['g-7f3a', { summary: '완료 기록' }]]));
  assert.ok(
    deletedReflectedText.includes('| 검색 개선 | 반영 완료(삭제됨) | 2026-12-01 | 2026-12-04 그룹 삭제 | 완료 기록 | [[work-g-7f3a]] |'),
  );

  const deletedUnreflected = foldGroups([
    ...groupEvents(),
    { type: 'group', at: at(4), groupId: 'g-7f3a', name: '검색 개선', state: 'deleted', by: { actor: 'app' } },
  ]);
  const deletedUnreflectedText = renderStatus(deletedUnreflected);
  assert.ok(
    deletedUnreflectedText.includes('| 검색 개선 | 삭제됨·미반영 | 2026-12-01 | 2026-12-04 그룹 삭제 | - | - |'),
  );
});

test('renderStatus escapes pipes and newlines in cells', () => {
  const groups = foldGroups(groupEvents());
  const text = renderStatus(
    groups,
    new Map([['g-7f3a', { summary: 'a | b\nc' }]]),
  );
  assert.ok(text.includes('| a \\| b c |'));
});
