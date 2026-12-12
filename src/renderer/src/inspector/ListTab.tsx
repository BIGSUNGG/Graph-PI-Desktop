/**
 * 감독 List 탭. 목업 `listTabHTML`(mock/index.html:1609-1628).
 * 항목 목록 + `settings.listFilter` 필터 칩. 저장 상태는 `queued`/`active` 뿐이고
 * 차단·완료는 계약 주석(`harness.ts` 의 `ListItemState`)과 SPEC-hub-orchestration §10.2 대로 하위 Goal 에서 파생한다.
 */
import type { ReactElement } from 'react';
import type {
  GoalRecord,
  GoalStatus,
  HarnessSnapshot,
  ListDisplayState,
  ListFilter,
  ListItemRecord,
  RouteRecord,
} from '../../../shared/contract/index.ts';
import { ROUTE_PATH_LABELS, ROUTE_TRIGGER_LABELS } from '../../../shared/contract/index.ts';
import * as stylex from '@stylexjs/stylex';
import { clockOf, clipText } from '../board/layout.ts';
import { cx } from '../styles/cx.ts';
import { insp } from '../styles/inspector.stylex.ts';

export type ListTabProps = {
  harness: HarnessSnapshot | null;
  /** 이미 스코프(허브 항목 / 세션 큐)로 걸러낸 항목. */
  items: readonly ListItemRecord[];
  /** 하위 Goal 해석용 그룹 전체 Goal. */
  goals: readonly GoalRecord[];
  isHub: boolean;
  filter: ListFilter;
  onFilterChange: (filter: ListFilter) => void;
};

const FILTERS: readonly { id: ListFilter; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'queued', label: '대기' },
  { id: 'active', label: '진행' },
  { id: 'blocked', label: '차단' },
  { id: 'done', label: '완료' },
];

const DISPLAY_LABELS: Record<ListDisplayState, string> = {
  queued: '대기',
  active: '진행',
  blocked: '차단',
  complete: '완료',
};

const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  active: '진행 중',
  auditing: '감사 중',
  complete: '완료',
  paused: '일시정지',
  aborted: '중단',
};

// 순수 파생 함수는 JSX 모듈 밖에 둔다(렌더러 셀렉터 테스트가 node 에서 로드한다).
import { listDisplayState, validChildGoals } from '../state/list-state.ts';
import { pillClassName, pillDotClassName } from '../styles/pill.stylex.ts';

/** 차단 사유. 계약에 `blockedBy` 필드가 없어 유효 하위 Goal 에서 파생한다. */
function blockedReason(item: ListItemRecord, goals: readonly GoalRecord[]): string | null {
  if (listDisplayState(item, goals) !== 'blocked') return null;
  const children = validChildGoals(item, goals);
  if (children.length === 0) return '배정된 하위 Goal 없음';
  const aborted = children.filter((goal) => goal.status === 'aborted').length;
  return `하위 Goal 중단 ${aborted}개`;
}

function matchesFilter(state: ListDisplayState, filter: ListFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'done') return state === 'complete';
  return state === filter;
}

/** 항목의 현재 경로 = 그 항목 route 레코드 중 seq 가 가장 큰 것(ADR-0017 D3). */
function latestRouteOf(routes: readonly RouteRecord[], itemId: string): RouteRecord | null {
  let latest: RouteRecord | null = null;
  for (const route of routes) {
    if (route.listItemId === itemId && (latest === null || route.seq > latest.seq)) latest = route;
  }
  return latest;
}

function displayPillClass(state: ListDisplayState): string {
  if (state === 'complete') return 'done';
  if (state === 'blocked') return 'failed';
  if (state === 'active') return 'running';
  return 'idle';
}

export function ListTab(props: ListTabProps): ReactElement {
  const harness = props.harness;

  if (harness === null || harness.availability !== 'ok') {
    return (
      <div {...stylex.props(insp.supEmpty)}>
        {harness !== null && harness.availability === 'version-mismatch'
          ? '하네스 스키마 버전이 맞지 않습니다. 패키지를 업데이트한 뒤 앱을 다시 열어 주세요.'
          : 'Pi 하네스 패키지가 없습니다. 패키지를 설치한 뒤 앱을 다시 열어 주세요.'}
        <br />
        List 기능이 비활성입니다.
      </div>
    );
  }

  const shown = props.items
    .filter((item) => matchesFilter(listDisplayState(item, props.goals), props.filter))
    .sort((left, right) => left.queueOrder - right.queueOrder);
  // 차단은 저장 상태가 아니라 하위 Goal 에서 파생한다(§10.2). 헤더에 개수를 먼저 보여준다.
  const blockedCount = props.items.filter(
    (item) => listDisplayState(item, props.goals) === 'blocked',
  ).length;

  const head = (
    <>
      <div {...stylex.props(insp.supHead)}>
        {props.isHub ? '허브 List · 항목' : '세션 List · Goal 큐'}
        <span {...stylex.props(insp.supHeadN)}>
          {props.items.length}개
          {blockedCount === 0 ? '' : ` · 차단 ${String(blockedCount)}`}
        </span>
      </div>
      <div {...stylex.props(insp.filterTabs)} aria-label="List 필터">
        {FILTERS.map((entry) => (
          <button
            key={entry.id}
            {...stylex.props(insp.filterTab, entry.id === props.filter && insp.filterTabActive)}
            type="button"
            aria-pressed={entry.id === props.filter}
            onClick={() => {
              props.onFilterChange(entry.id);
            }}
          >
            {entry.label}
          </button>
        ))}
      </div>
    </>
  );

  if (shown.length === 0) {
    return (
      <>
        {head}
        <div {...stylex.props(insp.supEmpty)}>
          {props.filter === 'all'
            ? '대기 중인 List 항목이 없습니다.'
            : '이 필터에 해당하는 항목이 없습니다.'}
        </div>
      </>
    );
  }

  return (
    <>
      {head}
      {shown.map((item) => {
        const display = listDisplayState(item, props.goals);
        const children = validChildGoals(item, props.goals);
        const reason = blockedReason(item, props.goals);
        const route = latestRouteOf(harness.routes, item.id);
        return (
          <div
            {...stylex.props(insp.card, display === 'blocked' && insp.listBlocked)}
            key={item.id}
            data-list-item={item.id}
            data-display={display}
            data-attention={display === 'blocked' ? 'true' : 'false'}
          >
            <div {...stylex.props(insp.gTop)}>
              <span className={pillClassName(displayPillClass(display))}>
                <span className={pillDotClassName()} />
                {DISPLAY_LABELS[display]}
              </span>
              <span className={cx('g-obj', insp.gObj)}>{item.title}</span>
            </div>
            <div {...stylex.props(insp.gMeta)}>
              #{item.queueOrder} · {item.goalId === null ? '세션 Goal' : '부모 Goal'}
              {item.parentGoalId === null ? '' : ` · 부모 ${item.parentGoalId}`}
              {item.integrationNote === null ? '' : ` · ${item.integrationNote}`}
            </div>
            {route === null ? null : (
              <div className={cx('route-line', insp.gMeta)} data-route-path={route.path}>
                {`경로 ${ROUTE_PATH_LABELS[route.path]} · 시도 ${String(route.attempt)} · ${ROUTE_TRIGGER_LABELS[route.trigger]} · ${route.reason}`}
              </div>
            )}
            <div {...stylex.props(insp.children)}>
              {item.childGoalsFrozen ? (
                <span {...stylex.props(insp.child)}>
                  고정됨 · {item.childGoalsFrozenAt === null ? '시각 미상' : clockOf(item.childGoalsFrozenAt)}
                </span>
              ) : null}
              {reason === null ? null : <span {...stylex.props(insp.child, insp.childBad)}>{reason}</span>}
              {item.supersededGoalIds.length === 0 ? null : (
                <span {...stylex.props(insp.child)}>대체 {item.supersededGoalIds.length}개</span>
              )}
              {children.map((child) => {
                const childTone =
                  child.status === 'complete' ? insp.childOk : child.status === 'aborted' ? insp.childBad : null;
                return (
                  <span key={child.id} {...stylex.props(insp.child, childTone)}>
                    {clipText(child.sessionId, 12)} · {GOAL_STATUS_LABELS[child.status]}
                  </span>
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
}
