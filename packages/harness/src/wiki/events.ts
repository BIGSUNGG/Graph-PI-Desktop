/**
 * `events.jsonl` append/read 와 순수 fold — KR 상태·판 이력·그룹 현황을 사건 하나에서 얻는다.
 * 설계: `docs/10-architecture/llm-wiki-v2-design.md` §4.4·§2.5·§4.5.4.
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export type EventBy = { sessionId: string; role: string };

export type WriteEvent = {
  type: 'write';
  at: string;
  page: string;
  revision: number;
  prevRevision: number | null;
  by: EventBy;
  reason: string;
  kr?: string | null;
  anchors: string[];
  context?: { groupId: string | null; listItemId: string | null };
};

export type ArchiveEvent = {
  type: 'archive';
  at: string;
  page: string;
  revision: number;
  prevRevision: number | null;
  by: EventBy;
  reason: string;
  context?: { groupId: string | null; listItemId: string | null };
};

export type RequestEvent = {
  type: 'request';
  at: string;
  id: string;
  question: string;
  reason: string;
  scope: string[];
  page: string | null;
  by: EventBy;
  context?: { groupId: string | null; listItemId: string | null };
};

export type ResolveEvent = {
  type: 'resolve';
  at: string;
  id: string;
  page: string | null;
  unknown: string[];
  by: EventBy;
};

export type GroupState = 'created' | 'merged' | 'reflected' | 'deleted';

export type GroupEvent = {
  type: 'group';
  at: string;
  groupId: string;
  name: string;
  state: GroupState;
  by: { actor: 'app' } | EventBy;
  mergeGroupId?: string;
  mergeHubSessionId?: string;
  pages?: string[];
};

export type MigrateEvent = {
  type: 'migrate';
  at: string;
  renamedTo: string;
};

export type WikiEvent =
  | WriteEvent
  | ArchiveEvent
  | RequestEvent
  | ResolveEvent
  | GroupEvent
  | MigrateEvent;

function eventsFile(dir: string): string {
  return join(dir, '.wiki', 'events.jsonl');
}

/** 사건 한 줄을 덧붙인다. 위키 폴더가 없으면 만든다(지연 생성). */
export async function appendEvent(dir: string, event: WikiEvent): Promise<void> {
  await mkdir(join(dir, '.wiki'), { recursive: true });
  await appendFile(eventsFile(dir), `${JSON.stringify(event)}\n`, 'utf8');
}

/** 사건 로그를 순서대로 읽는다. 파일이 없으면 빈 배열, 깨진 줄은 건너뛴다. */
export async function readEvents(dir: string): Promise<WikiEvent[]> {
  let text: string;
  try {
    text = await readFile(eventsFile(dir), 'utf8');
  } catch {
    return [];
  }
  const out: WikiEvent[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const parsed = JSON.parse(line) as WikiEvent;
      if (typeof parsed === 'object' && parsed !== null && typeof parsed.type === 'string') out.push(parsed);
    } catch {
      // 깨진 줄은 버린다.
    }
  }
  return out;
}

export type RequestRecord = {
  id: string;
  status: 'open' | 'resolved';
  requestedBy: string;
  question: string;
  reason: string;
  scope: string[];
  page: string | null;
  at: string;
  resolvedPage: string | null;
  unknown: string[];
};

/** KR 요청을 접어 현재 상태를 만든다. resolve 가 나오면 해결로 바뀐다. */
export function foldRequests(events: WikiEvent[]): RequestRecord[] {
  const out: RequestRecord[] = [];
  const byId = new Map<string, RequestRecord>();
  for (const event of events) {
    if (event.type === 'request') {
      const record: RequestRecord = {
        id: event.id,
        status: 'open',
        requestedBy: event.by.sessionId,
        question: event.question,
        reason: event.reason,
        scope: [...event.scope],
        page: event.page,
        at: event.at,
        resolvedPage: null,
        unknown: [],
      };
      out.push(record);
      byId.set(record.id, record);
    } else if (event.type === 'resolve') {
      const record = byId.get(event.id);
      if (record === undefined || record.status === 'resolved') continue;
      record.status = 'resolved';
      record.resolvedPage = event.page;
      record.unknown = [...event.unknown];
    }
  }
  return out;
}

export type HistoryEntry = {
  rev: number;
  at: string;
  by: string;
  reason: string;
  type: 'write' | 'archive';
};

/** 한 페이지의 판 이력(사건 순서). */
export function pageHistory(events: WikiEvent[], slug: string): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  for (const event of events) {
    if ((event.type === 'write' || event.type === 'archive') && event.page === slug) {
      out.push({
        rev: event.revision,
        at: event.at,
        by: event.by.sessionId,
        reason: event.reason,
        type: event.type,
      });
    }
  }
  return out;
}

export type GroupStatus = {
  groupId: string;
  name: string;
  /** 마지막 사건의 상태. created·merged·reflected·deleted. */
  last: GroupState;
  startedAt: string;
  lastChangeAt: string;
  mergedAt: string | null;
  mergeGroupId: string | null;
  mergeHubSessionId: string | null;
  reflectedAt: string | null;
  deletedAt: string | null;
  reflected: boolean;
  pending: boolean;
  reflectedPages: string[];
};

/** Root `group` 사건을 그룹별로 접는다. 사건 순서가 곧 시간 순이다. */
export function foldGroups(events: WikiEvent[]): GroupStatus[] {
  const byId = new Map<string, GroupStatus>();
  for (const event of events) {
    if (event.type !== 'group') continue;
    let status = byId.get(event.groupId);
    if (status === undefined) {
      status = {
        groupId: event.groupId,
        name: event.name,
        last: event.state,
        startedAt: event.at,
        lastChangeAt: event.at,
        mergedAt: null,
        mergeGroupId: null,
        mergeHubSessionId: null,
        reflectedAt: null,
        deletedAt: null,
        reflected: false,
        pending: false,
        reflectedPages: [],
      };
      byId.set(event.groupId, status);
    }
    status.name = event.name;
    status.last = event.state;
    status.lastChangeAt = event.at;
    if (event.state === 'created') status.startedAt = event.at;
    if (event.state === 'merged') {
      status.mergedAt = event.at;
      status.mergeGroupId = event.mergeGroupId ?? null;
      status.mergeHubSessionId = event.mergeHubSessionId ?? null;
      status.pending = true;
      status.reflected = false;
    }
    if (event.state === 'reflected') {
      status.reflectedAt = event.at;
      status.pending = false;
      status.reflected = true;
      status.reflectedPages = [...(event.pages ?? [])];
    }
    if (event.state === 'deleted') status.deletedAt = event.at;
  }
  return [...byId.values()];
}

/** `merged` 뒤 `reflected` 가 있으면 참. `created`·`deleted` 는 보지 않는다. */
export function isGroupReflected(events: WikiEvent[], groupId: string): boolean {
  const status = foldGroups(events).find((group) => group.groupId === groupId);
  return status?.reflected === true && status.pending === false;
}

/** 반영 대기 그룹을 `merged` 시각 순으로 돌려준다. */
export function pendingGroups(events: WikiEvent[]): GroupStatus[] {
  return foldGroups(events)
    .filter((group) => group.pending)
    .sort((a, b) => (a.mergedAt ?? '').localeCompare(b.mergedAt ?? ''));
}

/** 다음 KR 번호(`KR-<n>`, 3자리 이상)를 만든다. 기존 요청 id 최대값 + 1. */
export function nextRequestId(events: WikiEvent[]): string {
  let max = 0;
  for (const event of events) {
    if (event.type !== 'request') continue;
    const match = /^KR-(\d+)$/.exec(event.id);
    if (match !== null) max = Math.max(max, Number(match[1]));
  }
  return `KR-${String(max + 1).padStart(3, '0')}`;
}
