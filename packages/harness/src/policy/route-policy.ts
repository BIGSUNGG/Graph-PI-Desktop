/**
 * 경로·역할·재시도 정책(ADR-0017 D1·D3·D5·D7). 경로 표와 재시도 상한은 이 파일에만 둔다.
 * CLI(`route`)·감사 정산·세션 생성 검사·테스트가 모두 이 함수를 쓴다.
 */
import type { SessionRole } from '../../../../src/shared/contract/bots.ts';
import type {
  AuditRecord,
  FailureCause,
  GoalRecord,
  HarnessSnapshot,
  RoutePath,
  RouteRecord,
  RouteRisk,
  RouteTrigger,
} from '../../../../src/shared/contract/harness.ts';

/** 한 경로에서 같은 항목을 시도하는 상한. 4번째 구현 시도는 시니어 구현자다(D5). */
export const MAX_PATH_ATTEMPTS = 4;

/** 같은 경로의 4번째 구현 시도부터 시니어 구현자를 쓴다. */
export const SENIOR_FROM_ATTEMPT = 4;

/** 항목 하나에 남기는 경로 판정 수 상한. 넘으면 차단이다(D7). */
export const MAX_ROUTE_ATTEMPTS = 8;

/** 경로별 역할 표(D3). 시니어는 구현 시도가 4회째일 때 구현자를 대신한다. */
const PATH_ROLES: Record<RoutePath, readonly SessionRole[]> = {
  simple: ['implementer'],
  normal: ['architect', 'implementer', 'reviewer'],
  complex: ['planner', 'architect', 'implementer', 'reviewer'],
};

/** 경로의 역할 목록. `knowledge` 는 wiki 원인 재시도에만 더한다(D7). */
export function rolesForPath(path: RoutePath, pathAttempt: number): SessionRole[] {
  const roles = PATH_ROLES[path].map((role) =>
    role === 'implementer' && pathAttempt >= SENIOR_FROM_ATTEMPT ? 'senior' : role,
  );
  return roles;
}

/** 감사 세션 모델 슬롯(D8). 복잡한 경로만 감사자 슬롯을 쓴다. */
export function auditSlotFor(path: RoutePath): 'auditor' | 'reviewer' {
  return path === 'complex' ? 'auditor' : 'reviewer';
}

/** 위험이 있는데 경로가 `complex` 가 아니면 사용법 오류다(종료 2). 없으면 `null`. */
export function riskyPathError(path: RoutePath, risks: readonly RouteRisk[]): string | null {
  if (risks.length === 0 || path === 'complex') return null;
  return `위험(${risks.join(', ')})이 있는 항목은 complex 경로여야 합니다`;
}

/** 항목의 현재 경로 — 같은 항목 레코드 중 `seq` 가 가장 큰 것. */
export function latestRouteFor(
  snapshot: Pick<HarnessSnapshot, 'routes'>,
  listItemId: string,
): RouteRecord | null {
  let latest: RouteRecord | null = null;
  for (const route of snapshot.routes) {
    if (route.listItemId !== listItemId) continue;
    if (latest === null || route.seq >= latest.seq) latest = route;
  }
  return latest;
}

/** Goal 이 속한 항목의 현재 경로. 항목 연결이 없는 Goal 은 `null`. */
export function routeOfGoal(
  snapshot: Pick<HarnessSnapshot, 'routes'>,
  goal: Pick<GoalRecord, 'parentListItemId'>,
): RouteRecord | null {
  return goal.parentListItemId === null ? null : latestRouteFor(snapshot, goal.parentListItemId);
}

/** CLI `route` 가 기록할 판정. 이전 판정이 있으면 attempt 를 이어 센다. */
export function initialRoute(input: {
  path: RoutePath;
  risks: readonly RouteRisk[];
  previous: RouteRecord | null;
  reason: string;
}): RouteDraft {
  return {
    path: input.path,
    risks: [...input.risks],
    roles: rolesForPath(input.path, 1),
    attempt: (input.previous?.attempt ?? 0) + 1,
    pathAttempt: 1,
    trigger: 'initial',
    cause: null,
    previousRouteId: input.previous?.id ?? null,
    failedAuditId: null,
    reason: input.reason,
  };
}

/** 정산이 만들 경로 레코드의 봉투 없는 값. 저장은 호출부가 한다. */
export type RouteDraft = {
  path: RoutePath;
  risks: RouteRisk[];
  roles: SessionRole[];
  attempt: number;
  pathAttempt: number;
  trigger: RouteTrigger;
  cause: FailureCause | null;
  previousRouteId: string | null;
  failedAuditId: string | null;
  reason: string;
};

const CAUSE_LABEL: Record<FailureCause, string> = {
  impl: '구현',
  design: '설계',
  requirement: '요구사항',
  wiki: '위키',
  env: '환경',
};

function draft(
  previous: RouteRecord | null,
  audit: AuditRecord,
  cause: FailureCause,
  path: RoutePath,
  pathAttempt: number,
  trigger: RouteTrigger,
  roles: SessionRole[],
  reason: string,
): RouteDraft {
  return {
    path,
    risks: previous?.risks ?? [],
    roles,
    attempt: (previous?.attempt ?? 0) + 1,
    pathAttempt,
    trigger,
    cause,
    previousRouteId: previous?.id ?? null,
    failedAuditId: audit.id,
    reason,
  };
}

function blocked(
  previous: RouteRecord | null,
  audit: AuditRecord,
  cause: FailureCause,
  reason: string,
): RouteDraft {
  const path = previous?.path ?? 'simple';
  return draft(previous, audit, cause, path, (previous?.pathAttempt ?? 0) + 1, 'blocked', [], reason);
}

function promoted(path: RoutePath): RoutePath {
  return path === 'simple' ? 'normal' : 'complex';
}

/**
 * 거부된 감사의 다음 경로(D7). 승인·불가능·오류와 아직 끝나지 않은 감사는 `null`.
 * 원인이 없으면 `impl` 로 본다 — `audit finish --cause` 는 거부에서만 의미가 있다.
 */
export function nextRoute(previous: RouteRecord | null, audit: AuditRecord): RouteDraft | null {
  if (audit.state !== 'finished' || audit.verdict !== 'rejected') return null;

  const cause = audit.cause ?? 'impl';
  const path = previous?.path ?? 'simple';
  const pathAttempt = previous?.pathAttempt ?? 0;
  const label = CAUSE_LABEL[cause];
  const total = (previous?.attempt ?? 0) + 1;

  const finish = (route: RouteDraft): RouteDraft =>
    route.attempt > MAX_ROUTE_ATTEMPTS || route.pathAttempt > MAX_PATH_ATTEMPTS
      ? blocked(
          previous,
          audit,
          cause,
          `감사 거부(${label}) — 전체 ${MAX_ROUTE_ATTEMPTS}회를 넘겨 차단합니다`,
        )
      : route;

  if (cause === 'env') {
    return blocked(previous, audit, cause, `감사 거부(${label}) — 환경 문제라 같은 경로를 차단합니다`);
  }

  if (cause === 'requirement') {
    return finish(
      draft(previous, audit, cause, 'complex', 1, 'promote', rolesForPath('complex', 1), `감사 거부(${label}) — complex 경로로 올립니다`),
    );
  }

  if (cause === 'design' && path === 'simple') {
    return finish(
      draft(previous, audit, cause, 'normal', 1, 'promote', rolesForPath('normal', 1), `감사 거부(${label}) — normal 경로로 올립니다`),
    );
  }

  if (cause === 'wiki') {
    const attempt = pathAttempt + 1;
    return finish(
      draft(
        previous,
        audit,
        cause,
        path,
        attempt,
        'knowledge',
        [...rolesForPath(path, attempt), 'knowledge'],
        `감사 거부(${label}) — 지식 관리자를 더해 같은 경로에서 다시 시도합니다`,
      ),
    );
  }

  // impl, 그리고 normal·complex 에서의 design: 같은 경로 재시도 → 상한이면 다음 경로로 승격.
  if (pathAttempt >= MAX_PATH_ATTEMPTS) {
    if (path === 'complex' || total > MAX_ROUTE_ATTEMPTS) {
      return blocked(previous, audit, cause, `감사 거부(${label}) — 시도 상한을 넘겨 차단합니다`);
    }
    const next = promoted(path);
    return finish(
      draft(previous, audit, cause, next, 1, 'promote', rolesForPath(next, 1), `감사 거부(${label}) — ${next} 경로로 올립니다`),
    );
  }

  const attempt = pathAttempt + 1;
  const senior = attempt >= SENIOR_FROM_ATTEMPT;
  return finish(
    draft(
      previous,
      audit,
      cause,
      path,
      attempt,
      'retry',
      rolesForPath(path, attempt),
      senior
        ? `감사 거부(${label}) — 같은 경로에서 시니어 구현자와 다시 시도합니다 (시도 ${String(attempt)})`
        : `감사 거부(${label}) — 같은 경로에서 다시 시도합니다 (시도 ${String(attempt)})`,
    ),
  );
}
