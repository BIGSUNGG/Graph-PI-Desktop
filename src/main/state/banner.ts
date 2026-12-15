/**
 * 앱 배너 판정과 닫기 기억(UX-02). 화면에는 배너가 한 번에 하나만 뜬다.
 *
 * - 후보는 우선순위 순서로 만든다: Orca 끊김(`orca-off`) → 시작 시 자동 삭제 알림(`loose-groups-removed`) → 고른 그룹의 하네스 문제(`harness-missing`·`harness-version`).
 *   닫은 배너가 아닌 첫 후보를 보이므로, 하나를 닫아도 다른 문제는 보인다.
 * - 고른 그룹이 없거나 목록에 없는 id 면 하네스 배너는 만들지 않는다. "이 그룹" 이 가리킬 대상이 없다.
 * - 닫은 배너는 키로 기억한다. `orca-off` 와 `loose-groups-removed` 는 종류 자체가 키이고, 하네스 배너는 `<kind>:<groupId>` 다.
 *   그래서 다른 그룹의 같은 문제는 다시 보이고, 다른 그룹으로 옮겼다 돌아와도 닫은 배너는 숨은 채다.
 * - 문제가 풀리면 그 키를 잊는다: Orca 가 연결되면 `orca-off`, 고른 그룹이 `ok` 거나 다른 종류의 문제가 되면 그 그룹의 하네스 키.
 *   다른 그룹으로 옮긴 것만으로는 잊지 않는다. 기억은 메모리에만 있어 앱을 다시 켜면 비워진다.
 * - 자동 삭제 알림은 풀리는 문제가 아니라 이번 실행에서 일어난 일이다. 그래서 닫은 기록을 잊지 않는다: 닫지 않았으면 미룬 삭제가 끝나 개수가 늘 때 문구가 갱신되고,
 *   닫은 뒤에는 개수가 늘어도 다시 보이지 않는다. 지운 그룹이 없으면 알림도 없다.
 */
import type { Banner, BannerKind, HarnessAvailability } from '../../shared/contract/app.ts';

export type BannerInput = {
  /** Orca CLI 가 응답하는가(`OrcaSnapshot.reachable`). */
  orcaReachable: boolean;
  /** 사용자가 고른 그룹(`settings.lastGroupId`). 없으면 null. */
  selectedGroupId: string | null;
  /** 지금 있는 그룹 id. 고른 그룹이 여기 없으면 그룹이 없는 것으로 본다. */
  groupIds: readonly string[];
  /** 고른 그룹의 하네스 상태 파일 판정. */
  harness: HarnessAvailability;
  /** 이번 실행에서 시작 시 자동 삭제가 지운 그룹 수와 Orca 에 남긴 워크트리 수. `groups` 가 0 이면 알림이 없다. */
  looseRemoved: { groups: number; kept: number };
};

export type BannerTracker = {
  /** 지금 보일 배너. 풀린 문제의 닫은 기록을 먼저 지우고, 닫지 않은 첫 후보를 돌려준다. */
  pick(input: BannerInput): Banner | null;
  /**
   * 배너 닫기. 하네스 배너는 `selectedGroupId`(지금 고른 그룹) 기준 키로 기억하고, 그룹이 없으면 무시한다.
   * `kind` 는 렌더러가 보낸 값이라 믿지 않는다: 닫을 수 있는 종류가 아니면 아무것도 기억하지 않는다.
   */
  dismiss(kind: unknown, selectedGroupId: string | null): void;
};

/**
 * 닫을 수 있는 배너 종류. `error` 는 만들지 않는 종류라 뺐다.
 * `BannerKind` 에 종류가 늘면 이 객체가 컴파일 오류를 내므로 닫기 허용 여부를 그때 정한다.
 */
const DISMISSIBLE: Record<Exclude<BannerKind, 'error'>, true> = {
  'orca-off': true,
  'loose-groups-removed': true,
  'harness-missing': true,
  'harness-version': true,
  'model-download': true,
};
const DISMISSIBLE_KINDS: ReadonlySet<string> = new Set(Object.keys(DISMISSIBLE));

export const isDismissibleKind = (kind: unknown): kind is Exclude<BannerKind, 'error'> => typeof kind === 'string' && DISMISSIBLE_KINDS.has(kind);

const HARNESS_KINDS: readonly BannerKind[] = ['harness-missing', 'harness-version'];

const ORCA_OFF: Banner = { kind: 'orca-off', message: 'Orca CLI 응답 없음 · 세션 실행이 막혀 있습니다', actionLabel: '다시 시도' };
const HARNESS_MISSING: Banner = { kind: 'harness-missing', message: '이 그룹에 하네스 상태 파일이 없습니다', actionLabel: null };
const HARNESS_VERSION: Banner = { kind: 'harness-version', message: '하네스 스키마 버전이 앱과 다릅니다', actionLabel: null };

/** 고른 그룹과 무관한 배너(Orca 끊김·자동 삭제 알림)는 종류가 곧 키다. */
const isGlobalKind = (kind: BannerKind): boolean => kind === 'orca-off' || kind === 'loose-groups-removed';

const keyOf = (kind: BannerKind, groupId: string | null): string => (isGlobalKind(kind) ? kind : `${kind}:${groupId ?? ''}`);

/** 자동 삭제 알림 문구(SPEC-bots `상태·오류 처리`). 남긴 워크트리가 없으면 첫 문장만 쓴다. */
function looseRemovedBanner(removed: BannerInput['looseRemoved']): Banner | null {
  if (removed.groups === 0) return null;
  const first = `프로젝트에 속하지 않은 그룹 ${removed.groups}개를 지웠습니다.`;
  const message = removed.kept === 0 ? first : `${first} 워크트리 ${removed.kept}개는 지우지 못해 Orca 에 남겼습니다.`;
  return { kind: 'loose-groups-removed', message, actionLabel: null };
}

function harnessBanner(harness: HarnessAvailability): Banner | null {
  if (harness === 'missing') return HARNESS_MISSING;
  if (harness === 'version-mismatch') return HARNESS_VERSION;
  return null;
}

export function createBannerTracker(): BannerTracker {
  const dismissed = new Set<string>();
  return {
    pick: (input) => {
      const groupId = input.selectedGroupId !== null && input.groupIds.includes(input.selectedGroupId) ? input.selectedGroupId : null;
      const harness = groupId === null ? null : harnessBanner(input.harness);
      if (input.orcaReachable) dismissed.delete(keyOf('orca-off', null));
      if (groupId !== null) for (const kind of HARNESS_KINDS) if (kind !== harness?.kind) dismissed.delete(keyOf(kind, groupId));
      const candidates: Banner[] = [];
      if (!input.orcaReachable) candidates.push(ORCA_OFF);
      const loose = looseRemovedBanner(input.looseRemoved);
      if (loose !== null) candidates.push(loose);
      if (harness !== null) candidates.push(harness);
      return candidates.find((banner) => !dismissed.has(keyOf(banner.kind, groupId))) ?? null;
    },
    dismiss: (kind, selectedGroupId) => {
      if (!isDismissibleKind(kind)) return;
      if (!isGlobalKind(kind) && selectedGroupId === null) return;
      dismissed.add(keyOf(kind, selectedGroupId));
    },
  };
}
