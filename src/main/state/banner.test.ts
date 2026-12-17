import assert from 'node:assert/strict';
import test from 'node:test';
import { createBannerTracker, isDismissibleKind, type BannerInput } from './banner.ts';

const GROUPS = ['g1', 'g2'];

const input = (patch: Partial<BannerInput>): BannerInput => ({
  selectedGroupId: 'g1',
  groupIds: GROUPS,
  harness: 'missing',
  looseRemoved: { groups: 0, kept: 0 },
  loginRequired: false,
  ...patch,
});

const kindOf = (banner: { kind: string } | null): string | null => (banner === null ? null : banner.kind);

test('그룹이 없으면 하네스 배너를 만들지 않는다: 고른 그룹이 null 이거나 목록에 없는 id 일 때', () => {
  const tracker = createBannerTracker();
  assert.equal(tracker.pick(input({ selectedGroupId: null, groupIds: [] })), null);
  assert.equal(tracker.pick(input({ selectedGroupId: null })), null);
  assert.equal(tracker.pick(input({ selectedGroupId: 'gone' })), null);
  assert.equal(tracker.pick(input({ selectedGroupId: null, harness: 'version-mismatch' })), null);
});

test('하네스 문제의 종류에 맞는 배너가 뜬다', () => {
  const tracker = createBannerTracker();
  assert.equal(kindOf(tracker.pick(input({ harness: 'missing' }))), 'harness-missing');
  assert.equal(kindOf(tracker.pick(input({ harness: 'version-mismatch' }))), 'harness-version');
  assert.equal(tracker.pick(input({ harness: 'ok' })), null);
});

test('문제가 풀리면 닫은 기록을 잊어 같은 문제가 다시 생기면 다시 보인다', () => {
  const tracker = createBannerTracker();
  tracker.dismiss('harness-missing', 'g1');
  assert.equal(tracker.pick(input({ harness: 'missing' })), null);
  assert.equal(tracker.pick(input({ harness: 'ok' })), null);
  assert.equal(kindOf(tracker.pick(input({ harness: 'missing' }))), 'harness-missing');
});

test('하네스 문제의 종류가 바뀌면 닫은 기록을 잊는다', () => {
  const tracker = createBannerTracker();
  tracker.dismiss('harness-missing', 'g1');
  assert.equal(kindOf(tracker.pick(input({ harness: 'version-mismatch' }))), 'harness-version');
  assert.equal(kindOf(tracker.pick(input({ harness: 'missing' }))), 'harness-missing');
});

test('다른 그룹으로 옮겼다 돌아와도 닫은 하네스 배너는 숨은 채다', () => {
  const tracker = createBannerTracker();
  tracker.dismiss('harness-missing', 'g1');
  assert.equal(tracker.pick(input({ selectedGroupId: 'g1' })), null);
  // g2 는 정상이다. g1 에서 옮긴 것만으로는 g1 의 기록을 지우지 않는다.
  assert.equal(tracker.pick(input({ selectedGroupId: 'g2', harness: 'ok' })), null);
  assert.equal(tracker.pick(input({ selectedGroupId: 'g1', harness: 'missing' })), null);
});

test('다른 그룹의 같은 kind 는 보인다', () => {
  const tracker = createBannerTracker();
  tracker.dismiss('harness-missing', 'g1');
  assert.equal(kindOf(tracker.pick(input({ selectedGroupId: 'g2', harness: 'missing' }))), 'harness-missing');
  assert.equal(tracker.pick(input({ selectedGroupId: 'g1', harness: 'missing' })), null);
});

test('그룹 없이 하네스 배너를 닫는 요청은 무시한다', () => {
  const tracker = createBannerTracker();
  tracker.dismiss('harness-missing', null);
  assert.equal(kindOf(tracker.pick(input({}))), 'harness-missing');
});

test('닫기 기억은 트래커마다 따로다: 새 트래커는 비어 있다', () => {
  const first = createBannerTracker();
  first.dismiss('harness-missing', 'g1');
  const second = createBannerTracker();
  assert.equal(kindOf(second.pick(input({}))), 'harness-missing');
});

test('렌더러가 보낸 kind 가 낯설면 아무것도 기억하지 않는다: error·모르는 문자열·키 모양·비문자열·undefined·배열', () => {
  const tracker = createBannerTracker();
  // 배열 `['harness-missing']` 은 키 템플릿에서 문자열 `harness-missing` 이 되어 `harness-missing:g1` 과 같아진다.
  // 허용 목록(`isDismissibleKind`)이 없으면 하네스 배너가 숨으므로 이 값이 허용 목록을 지키는 단언이다.
  for (const kind of ['error', 'nope', 'harness-missing:g1', '__proto__', 'toString', '', 42, null, undefined, {}, ['harness-missing']]) {
    tracker.dismiss(kind, 'g1');
    tracker.dismiss(kind, null);
  }
  assert.equal(kindOf(tracker.pick(input({}))), 'harness-missing');
  tracker.dismiss('harness-missing', 'g1');
  assert.equal(tracker.pick(input({})), null);
});

test('닫을 수 있는 종류는 loose-groups-removed·harness-missing·harness-version 뿐이다', () => {
  assert.deepEqual(
    ['loose-groups-removed', 'harness-missing', 'harness-version', 'error', 'x', undefined].map((kind) => isDismissibleKind(kind)),
    [true, true, true, false, false, false],
  );
});

test('자동 삭제 알림: 지운 그룹이 없으면 없고, 있으면 개수를 보이며 남긴 워크트리가 0개면 첫 문장만 쓴다', () => {
  const tracker = createBannerTracker();
  assert.equal(tracker.pick(input({ harness: 'ok' })), null);
  const banner = tracker.pick(input({ harness: 'ok', looseRemoved: { groups: 2, kept: 0 } }));
  assert.equal(kindOf(banner), 'loose-groups-removed');
  assert.equal(banner?.message, '프로젝트에 속하지 않은 그룹 2개를 지웠습니다.');
  assert.equal(banner?.actionLabel, null);
  const kept = tracker.pick(input({ harness: 'ok', looseRemoved: { groups: 2, kept: 1 } }));
  assert.equal(kept?.message, '프로젝트에 속하지 않은 그룹 2개를 지웠습니다. 워크트리 1개는 지우지 못해 남았습니다.');
});

test('자동 삭제 알림 우선순위: 자동 삭제 알림이 하네스보다 먼저다', () => {
  const tracker = createBannerTracker();
  const loose = { groups: 1, kept: 0 };
  assert.equal(kindOf(tracker.pick(input({ harness: 'missing', looseRemoved: loose }))), 'loose-groups-removed');
  tracker.dismiss('loose-groups-removed', 'g1');
  assert.equal(kindOf(tracker.pick(input({ harness: 'missing', looseRemoved: loose }))), 'harness-missing');
});

test('자동 삭제 알림은 선택된 그룹이 없어도 닫을 수 있고, 닫은 뒤에는 개수가 늘어도 다시 뜨지 않는다', () => {
  const tracker = createBannerTracker();
  const first = input({ selectedGroupId: null, groupIds: [], looseRemoved: { groups: 1, kept: 0 } });
  assert.equal(kindOf(tracker.pick(first)), 'loose-groups-removed');
  tracker.dismiss('loose-groups-removed', null);
  assert.equal(tracker.pick(first), null);
  const grown = { ...first, looseRemoved: { groups: 3, kept: 1 } };
  assert.equal(tracker.pick(grown), null);
});

test('닫지 않은 자동 삭제 알림은 개수가 늘면 같은 배너의 문구가 갱신된다', () => {
  const tracker = createBannerTracker();
  const base = input({ harness: 'ok' });
  assert.equal(tracker.pick({ ...base, looseRemoved: { groups: 1, kept: 0 } })?.message, '프로젝트에 속하지 않은 그룹 1개를 지웠습니다.');
  assert.equal(tracker.pick({ ...base, looseRemoved: { groups: 3, kept: 0 } })?.message, '프로젝트에 속하지 않은 그룹 3개를 지웠습니다.');
});

test('isDismissibleKind: 자동 삭제 알림은 닫을 수 있다', () => {
  assert.equal(isDismissibleKind('loose-groups-removed'), true);
});

test('로그인된 제공자가 없으면 no-login 배너가 뜨고, 닫은 뒤에는 다시 뜨지 않는다', () => {
  const tracker = createBannerTracker();
  const base = input({ harness: 'ok', loginRequired: true });
  assert.equal(kindOf(tracker.pick(base)), 'no-login');
  assert.equal(tracker.pick(base)?.actionLabel, '설정에서 로그인');
  tracker.dismiss('no-login', null);
  assert.equal(tracker.pick(base), null);
  assert.equal(isDismissibleKind('no-login'), true);
});

test('로그인된 제공자가 있으면 no-login 배너는 뜨지 않는다', () => {
  const tracker = createBannerTracker();
  assert.equal(kindOf(tracker.pick(input({ harness: 'ok', loginRequired: false }))), null);
});
