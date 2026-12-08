import assert from 'node:assert/strict';
import test from 'node:test';
import { createBannerTracker, isDismissibleKind, type BannerInput } from './banner.ts';

const GROUPS = ['g1', 'g2'];

const input = (patch: Partial<BannerInput>): BannerInput => ({
  orcaReachable: true,
  selectedGroupId: 'g1',
  groupIds: GROUPS,
  harness: 'missing',
  looseRemoved: { groups: 0, kept: 0 },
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

test('그룹이 없어도 Orca 끊김 배너는 뜬다', () => {
  const tracker = createBannerTracker();
  assert.equal(kindOf(tracker.pick(input({ selectedGroupId: null, groupIds: [], orcaReachable: false }))), 'orca-off');
});

test('하네스 문제의 종류에 맞는 배너가 뜬다', () => {
  const tracker = createBannerTracker();
  assert.equal(kindOf(tracker.pick(input({ harness: 'missing' }))), 'harness-missing');
  assert.equal(kindOf(tracker.pick(input({ harness: 'version-mismatch' }))), 'harness-version');
  assert.equal(tracker.pick(input({ harness: 'ok' })), null);
});

test('Orca 끊김이 하네스 문제보다 먼저 보인다', () => {
  const tracker = createBannerTracker();
  const banner = tracker.pick(input({ orcaReachable: false, harness: 'missing' }));
  assert.equal(kindOf(banner), 'orca-off');
  assert.equal(banner?.actionLabel, '다시 시도');
});

test('하네스 배너를 닫은 뒤 Orca 가 끊기면 orca-off 가 보인다', () => {
  const tracker = createBannerTracker();
  assert.equal(kindOf(tracker.pick(input({}))), 'harness-missing');
  tracker.dismiss('harness-missing', 'g1');
  assert.equal(tracker.pick(input({})), null);
  assert.equal(kindOf(tracker.pick(input({ orcaReachable: false }))), 'orca-off');
});

test('orca-off 를 닫은 뒤 하네스 문제가 있으면 하네스 배너가 보인다', () => {
  const tracker = createBannerTracker();
  assert.equal(kindOf(tracker.pick(input({ orcaReachable: false }))), 'orca-off');
  tracker.dismiss('orca-off', 'g1');
  assert.equal(kindOf(tracker.pick(input({ orcaReachable: false }))), 'harness-missing');
});

test('문제가 풀리면 닫은 기록을 잊어 같은 문제가 다시 생기면 다시 보인다', () => {
  const tracker = createBannerTracker();
  tracker.dismiss('orca-off', 'g1');
  assert.equal(kindOf(tracker.pick(input({ orcaReachable: false, harness: 'ok' }))), null);
  assert.equal(tracker.pick(input({ harness: 'ok' })), null);
  assert.equal(kindOf(tracker.pick(input({ orcaReachable: false, harness: 'ok' }))), 'orca-off');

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

test('그룹 없이 하네스 배너를 닫는 요청은 무시하고 orca-off 닫기는 그룹과 무관하다', () => {
  const tracker = createBannerTracker();
  tracker.dismiss('harness-missing', null);
  assert.equal(kindOf(tracker.pick(input({}))), 'harness-missing');
  tracker.dismiss('orca-off', null);
  assert.equal(kindOf(tracker.pick(input({ orcaReachable: false, harness: 'ok' }))), null);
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
  for (const kind of ['error', 'nope', 'harness-missing:g1', '__proto__', 'toString', '', 42, null, undefined, {}, ['orca-off'], ['harness-missing']]) {
    tracker.dismiss(kind, 'g1');
    tracker.dismiss(kind, null);
  }
  assert.equal(kindOf(tracker.pick(input({}))), 'harness-missing');
  // 낯선 kind 를 보낸 뒤에도 두 배너가 그대로 보이고, 하나씩 닫아야만 사라진다.
  assert.equal(kindOf(tracker.pick(input({ orcaReachable: false }))), 'orca-off');
  tracker.dismiss('orca-off', 'g1');
  assert.equal(kindOf(tracker.pick(input({ orcaReachable: false }))), 'harness-missing');
  tracker.dismiss('harness-missing', 'g1');
  assert.equal(tracker.pick(input({ orcaReachable: false })), null);
});

test('닫을 수 있는 종류는 orca-off·harness-missing·harness-version 뿐이다', () => {
  assert.deepEqual(
    ['orca-off', 'harness-missing', 'harness-version', 'error', 'x', undefined].map((kind) => isDismissibleKind(kind)),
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
  assert.equal(kept?.message, '프로젝트에 속하지 않은 그룹 2개를 지웠습니다. 워크트리 1개는 미커밋 변경이 있어 Orca 에 남겼습니다.');
});

test('자동 삭제 알림 우선순위: Orca 끊김이 먼저, 그 다음이 자동 삭제 알림, 하네스가 마지막이다', () => {
  const tracker = createBannerTracker();
  const loose = { groups: 1, kept: 0 };
  assert.equal(kindOf(tracker.pick(input({ orcaReachable: false, looseRemoved: loose }))), 'orca-off');
  tracker.dismiss('orca-off', 'g1');
  assert.equal(kindOf(tracker.pick(input({ orcaReachable: false, looseRemoved: loose }))), 'loose-groups-removed');
  tracker.dismiss('loose-groups-removed', 'g1');
  assert.equal(kindOf(tracker.pick(input({ orcaReachable: false, looseRemoved: loose }))), 'harness-missing');
});

test('자동 삭제 알림은 선택된 그룹이 없어도 닫을 수 있고, 닫은 뒤에는 개수가 늘어도 다시 뜨지 않는다', () => {
  const tracker = createBannerTracker();
  const first = input({ selectedGroupId: null, groupIds: [], looseRemoved: { groups: 1, kept: 0 } });
  assert.equal(kindOf(tracker.pick(first)), 'loose-groups-removed');
  tracker.dismiss('loose-groups-removed', null);
  assert.equal(tracker.pick(first), null);
  // 미룬 삭제가 끝나 개수가 늘어도, Orca 가 끊겼다 이어져도 이번 실행에서는 다시 띄우지 않는다.
  const grown = { ...first, looseRemoved: { groups: 3, kept: 1 } };
  assert.equal(tracker.pick({ ...grown, orcaReachable: false })?.kind, 'orca-off');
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
