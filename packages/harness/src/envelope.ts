/**
 * 모든 레코드가 공유하는 봉투 생성. 계약 타입은 `src/shared/contract/harness.ts` 것을 그대로 쓴다.
 */
import type {
  GroupEnvelope,
  HarnessEnvelope,
  HarnessRecord,
  HarnessRecordType,
  ProjectEnvelope,
} from '../../../src/shared/contract/harness.ts';
import { HARNESS_SCHEMA_VERSION } from '../../../src/shared/contract/harness.ts';

type EnvelopeBase = {
  id: string;
  seq: number;
  writer: string;
  /** 생략하면 기록 시각으로 채운다. */
  at?: string;
};

/** 그룹 범위 봉투 입력. 그룹 범위 기록(Goal·List·Loop·Audit·Todo)의 빌더는 항상 이것을 받는다. */
export type EnvelopeInput = EnvelopeBase & { groupId: string; projectId?: undefined };

/** 프로젝트 범위 봉투 입력(ADR-0013). 프로젝트 범위 기록에는 `groupId` 를 남기지 않는다. */
export type ProjectEnvelopeInput = EnvelopeBase & { projectId: string; groupId?: undefined };

/** append-only 파일에서 다음 순서를 고른다(max+1, 비었으면 1). */
export function nextSeq(records: HarnessRecord[]): number {
  let max = 0;
  for (const record of records) {
    if (record.seq > max) max = record.seq;
  }
  return max + 1;
}

/**
 * 타입이 막는 "둘 다·둘 다 없음"을 런타임에도 거부한다(JSON·타입 우회 경로로 들어온 입력). 프로젝트 범위 기록에
 * 빈 문자열 `groupId` 를 남기지 않는다 — 그룹 id 를 키로 쓰는 소비자가 빈 값을 그룹으로 오해하지 않게 한다(검토 L5).
 */
function scopeOf(input: { groupId?: string | undefined; projectId?: string | undefined }): {
  groupId?: string;
  projectId?: string;
} {
  const hasGroup = input.groupId !== undefined;
  const hasProject = input.projectId !== undefined;
  if (hasGroup === hasProject) throw new Error('봉투에는 groupId 와 projectId 중 정확히 하나가 필요합니다');
  if (input.groupId !== undefined) {
    if (input.groupId === '') throw new Error('groupId 는 비어 있을 수 없습니다');
    return { groupId: input.groupId };
  }
  if (input.projectId !== undefined && input.projectId !== '') return { projectId: input.projectId };
  throw new Error('projectId 는 비어 있을 수 없습니다');
}

export function makeEnvelope<T extends HarnessRecordType>(
  input: EnvelopeInput & { type: T },
): GroupEnvelope & { type: T };
export function makeEnvelope<T extends HarnessRecordType>(
  input: ProjectEnvelopeInput & { type: T },
): ProjectEnvelope & { type: T };
export function makeEnvelope<T extends HarnessRecordType>(
  input: (EnvelopeInput | ProjectEnvelopeInput) & { type: T },
): HarnessEnvelope & { type: T };
export function makeEnvelope<T extends HarnessRecordType>(
  input: (EnvelopeInput | ProjectEnvelopeInput) & { type: T },
): HarnessEnvelope & { type: T } {
  return {
    type: input.type,
    id: input.id,
    ...scopeOf(input),
    seq: input.seq,
    at: input.at ?? new Date().toISOString(),
    schemaVersion: HARNESS_SCHEMA_VERSION,
    writer: input.writer,
  };
}
