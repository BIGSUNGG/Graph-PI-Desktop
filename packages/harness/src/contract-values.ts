/**
 * 계약 유니언 값의 허용 목록 헬퍼와 레코드 `status` 값 목록.
 * cli.ts(검증)와 cli-help.ts(도움말)가 같은 목록을 쓰려고 둔다 — cli.ts 가 cli-help.ts 를 가져오므로 목록을 cli.ts 에 두면 순환이 된다.
 */
import type {
  AgentCommandStatus,
  AgentMessageStatus,
  GoalStatus,
  HarnessRecord,
  HarnessRecordType,
  LoopStatus,
  QuestionStatus,
  TodoStatus,
} from '../../../src/shared/contract/harness.ts';

/**
 * 계약 유니언에서 허용 목록에 없는 값 — 목록이 계약을 다 담았으면 never 다.
 * `as const satisfies readonly X[]` 는 "목록의 값이 계약에 있다"만 증명하므로, 반대 방향(계약 ⊆ 목록)을 이 타입으로 증명한다.
 */
type MissingContractValues<Union extends string, List extends readonly Union[]> =
  Exclude<Union, List[number]> extends never
    ? unknown
    : { readonly missingContractValues: Exclude<Union, List[number]> };

/**
 * 허용 목록을 계약 유니언에 묶는다. 계약에 값이 늘었는데 목록에 없으면 인자 타입이
 * `List & { missingContractValues: … }` 가 되어 이 호출이 컴파일 오류가 난다 — 목록 수정을 강제한다.
 */
export function contractValues<Union extends string>() {
  return <List extends readonly Union[]>(list: List & MissingContractValues<Union, List>): List => list;
}

export const GOAL_STATUSES = contractValues<GoalStatus>()(['active', 'auditing', 'complete', 'paused', 'aborted'] as const);
export const LOOP_STATUSES = contractValues<LoopStatus>()([
  'idle',
  'running',
  'waiting',
  'paused',
  'done',
  'stopped',
] as const);
export const TODO_STATUSES = contractValues<TodoStatus>()(['todo', 'doing', 'done'] as const);
export const QUESTION_STATUSES = contractValues<QuestionStatus>()(['pending', 'answered', 'canceled'] as const);
export const MESSAGE_STATUSES = contractValues<AgentMessageStatus>()(['pending', 'delivered', 'failed'] as const);
export const COMMAND_STATUSES = contractValues<AgentCommandStatus>()(['pending', 'done', 'failed'] as const);

/**
 * `status` 필드를 가진 레코드 종류 — 계약의 레코드 유니언에서 뽑는다.
 * list_item·audit 는 `status` 가 아니라 `state` 를 가지므로 빠진다(`show --status` 에 걸리는 레코드가 없다).
 */
export type StatusRecordType = Extract<HarnessRecord, { status: string }>['type'];

/**
 * `show --type` 별 `--status` 허용 값. 키가 `StatusRecordType` 이라 레코드 종류가 `status` 를 얻거나 잃으면 여기서 컴파일 오류가 난다.
 * 키 순서가 도움말에 나오는 순서다.
 */
export const STATUS_VALUES: Record<StatusRecordType, readonly string[]> = {
  goal: GOAL_STATUSES,
  loop: LOOP_STATUSES,
  todo: TODO_STATUSES,
  question: QUESTION_STATUSES,
  message: MESSAGE_STATUSES,
  command: COMMAND_STATUSES,
};

/** `--type` 없이 `--status` 만 줄 때 허용하는 값 — 모든 종류의 상태 값 합집합. */
export const ANY_STATUS_VALUES: readonly string[] = [...new Set(Object.values(STATUS_VALUES).flat())];

/** 레코드 종류의 `--status` 허용 값 — `status` 가 없는 종류(list_item·audit)는 빈 목록이다. */
export function statusValuesOf(type: HarnessRecordType): readonly string[] {
  const byType: Partial<Record<HarnessRecordType, readonly string[]>> = STATUS_VALUES;
  return byType[type] ?? [];
}
