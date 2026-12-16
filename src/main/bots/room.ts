/**
 * Bots 방 합성(순수). 방은 저장하지 않고 하네스 상태에서 계산한다(결정 14).
 *
 * - 참가자: `Bot`·그룹마다 `<그룹>/허브`·앱이 기록한 살아 있는 세션 `<그룹>/<표시 이름>`·`사용자`(결정 22).
 *   사용자가 직접 띄운 세션은 기록 집합(봇 id·허브 id·`sessionRoles` 키)에 없으므로 후보가 아니다(검토 B2·M2).
 * - 줄: 프로젝트·그룹 상태의 `say` 레코드, 질문, 그리고 `status` 가 `done` 인 `create-group`·`create-session` 의 `--prompt`(검토 H1).
 *   세션 JSONL 은 읽지 않는다. 사용자에게 가는 답은 `say --to 사용자` 기록뿐이다.
 * - 이름 해석: 레코드의 `fromSessionId`·`toSessionId` 원문이 세션 id 이거나 이름이다. 둘 다 받는다. 앱이 쓰는 프로젝트 범위 메시지는 세션 id 로 저장하고
 *   (결정 40) 보일 때 현재 이름으로 푼다. 하네스 CLI 가 쓴 이름(`say --project --to "<이름>"`)과 옛 기록의 이름도 그대로 읽는다.
 * 설계: `docs/10-architecture/projects-and-bots.md` §방 합성.
 */
import {
  SESSION_ROLE_LABELS,
  type BotsRoomView,
  type Project,
  type RoomEntry,
  type RoomParticipant,
  type SessionRole,
} from '../../shared/contract/bots.ts';
import type { AgentCommandRecord, AgentMessageRecord, HarnessSnapshot, QuestionRecord } from '../../shared/contract/harness.ts';
import type { PiSession } from '../../shared/contract/pi.ts';
import { botSessionName, hubName, ROOM_BOT, ROOM_USER, sessionName } from '../../shared/bots/names.ts';
import { countPending, visibleQuestions } from '../state/question-counts.ts';

export type RoomGroup = {
  id: string;
  name: string;
  hubSessionId: string | null;
  sessionNames: Readonly<Record<string, string>>;
  sessionRoles: Readonly<Record<string, SessionRole>>;
};

export type RoomSnapshot = Pick<HarnessSnapshot, 'availability' | 'messages' | 'questions' | 'commands'>;

export type RoomInput = {
  project: Pick<Project, 'id' | 'botSessionId' | 'knowledgeSessionId' | 'querySessions'>;
  /** 이 프로젝트의 그룹만. 다른 프로젝트의 그룹은 넣지 않는다. */
  groups: readonly RoomGroup[];
  /**
   * 이 프로젝트에 속하지 않는 그 밖의 앱이 기록한 그룹(다른 프로젝트). 참가자·줄은 만들지 않고,
   * 옛 데이터에서 그룹이 옮겨졌더라도 보낸 쪽 세션 id 를 이름으로 풀 때만 쓴다(결정 51).
   */
  otherGroups?: readonly RoomGroup[];
  projectSnapshot: RoomSnapshot;
  /** 그룹 id 별 상태. 없는 그룹은 줄이 없는 것으로 본다. */
  groupSnapshots: Readonly<Record<string, RoomSnapshot>>;
  /** 지금 세션 파일이 있는 세션. 앱이 기록한 세션인지는 이 함수가 id 로 거른다. */
  sessions: readonly Pick<PiSession, 'id' | 'title'>[];
};

/** `create-group` 결과: `group=<id> hub=<세션 id> name=<그룹 이름>`(`src/main/harness/create-commands.ts`). 이름은 공백을 담을 수 있어 맨 끝이다. */
const GROUP_RESULT = /^group=(\S+) hub=(\S+) name=([\s\S]*)$/;
/** `create-session` 결과: `session=<id> name=<표시 이름> worktree=<id>`. */
const SESSION_RESULT = /^session=(\S+) name=([\s\S]*) worktree=(\S+)$/;

/** 보낸 쪽 세션을 어느 그룹에서도 찾지 못했을 때 보이는 이름(결정 51). 세션 id 는 사용자에게 보이지 않는다. */
const ROOM_DELETED_SENDER = '삭제된 참가자';

/** 방에서 쓰는 사용자 참가자 id. 세션 id 와 겹치지 않는 고정 값이다. */
export const ROOM_USER_ID = 'user';

/** 허브 세션이 아직 기록되지 않은 그룹의 참가자 id. */
const hubPlaceholderId = (groupId: string): string => `hub:${groupId}`;

/** 봇 세션이 아직 기록되지 않은 프로젝트의 참가자 id. */
const BOT_PLACEHOLDER_ID = 'bot';

/**
 * 참가자의 실제 세션 id. 기록에 받는 쪽으로 저장할 값이다(결정 40: 이름이 바뀌어도 대기 메시지가 전달되도록 id 로 저장하고
 * 보일 때 현재 이름으로 푼다). 사용자와 아직 세션이 없는 자리표시 참가자는 세션 id 가 없으므로 null — 호출부가 이름을 쓴다.
 */
export function recordedSessionId(participant: Pick<RoomParticipant, 'id' | 'kind'>): string | null {
  if (participant.kind === 'user') return null;
  if (participant.kind === 'bot') return participant.id === BOT_PLACEHOLDER_ID ? null : participant.id;
  if (participant.kind === 'hub') return participant.id.startsWith('hub:') ? null : participant.id;
  return participant.id;
}

/** 표시 이름: 저장된 값 → 역할 라벨 → 세션 제목 → id(Q-A20). 저장된 값은 번호가 고정되어 있어 다시 계산하지 않는다(결정 18). */
function displayNameOf(group: RoomGroup, sessionId: string, title: string | null): string {
  const saved = group.sessionNames[sessionId];
  if (saved !== undefined && saved.trim() !== '') return saved;
  const role = group.sessionRoles[sessionId];
  if (role !== undefined) return SESSION_ROLE_LABELS[role];
  return title !== null && title.trim() !== '' ? title : sessionId;
}

type Roster = {
  participants: RoomParticipant[];
  /** 세션 id → 이름. 지워졌거나 아직 파일이 없는 세션도 저장된 표시 이름으로 푼다. */
  nameById: Map<string, string>;
  /** 이 프로젝트 밖 그룹의 세션 id → 이름(결정 51). 보낸 쪽 풀이의 둘째 순서다. */
  otherNameById: Map<string, string>;
  names: string[];
};

/** 그룹의 허브와 기록된 모든 세션(지워졌거나 아직 파일이 없는 것 포함)의 `id → 이름` 을 `into` 에 넣는다. */
function addGroupNames(group: RoomGroup, titles: ReadonlyMap<string, string | null>, into: Map<string, string>): void {
  if (group.hubSessionId !== null) into.set(group.hubSessionId, hubName(group.name));
  // 지워진 세션의 줄도 저장된 이름으로 읽히도록 `sessionNames`·`sessionRoles` 의 모든 키를 이름 표에 넣는다.
  const known = new Set([...Object.keys(group.sessionRoles), ...Object.keys(group.sessionNames)]);
  for (const id of known) {
    if (id === group.hubSessionId) continue;
    into.set(id, sessionName(group.name, displayNameOf(group, id, titles.get(id) ?? null)));
  }
}

export function roomRoster(input: RoomInput): Roster {
  const titles = new Map(input.sessions.map((session) => [session.id, session.title] as const));
  const participants: RoomParticipant[] = [];
  const nameById = new Map<string, string>();
  const botId = input.project.botSessionId;
  participants.push({ id: botId ?? BOT_PLACEHOLDER_ID, name: ROOM_BOT, kind: 'bot', groupId: null });
  if (botId !== null) nameById.set(botId, ROOM_BOT);

  const knowledgeId = input.project.knowledgeSessionId;
  if (knowledgeId !== null) {
    const name = botSessionName(SESSION_ROLE_LABELS.knowledge);
    participants.push({ id: knowledgeId, name, kind: 'knowledge', groupId: null });
    nameById.set(knowledgeId, name);
  }

  // 프로젝트 봇이 만든 질의자(질의자세션 2단계). 그룹이 없어 `groupId: null` 이고, 세션 파일이 있는 것만 후보로 세운다(그룹 규칙과 같다).
  for (const [id, entry] of Object.entries(input.project.querySessions)) {
    if (!titles.has(id)) continue;
    const name = botSessionName(entry.name);
    participants.push({ id, name, kind: 'querier', groupId: null });
    nameById.set(id, name);
  }

  for (const group of input.groups) {
    const hubId = group.hubSessionId ?? hubPlaceholderId(group.id);
    participants.push({ id: hubId, name: hubName(group.name), kind: 'hub', groupId: group.id });
    addGroupNames(group, titles, nameById);
    // 후보는 앱이 기록했고(`sessionRoles` 키) 지금 세션 파일이 있는 세션뿐이다.
    for (const id of Object.keys(group.sessionRoles)) {
      if (!titles.has(id)) continue;
      const role = group.sessionRoles[id];
      participants.push({ id, name: nameById.get(id) ?? id, kind: role === 'querier' ? 'querier' : 'session', groupId: group.id });
    }
  }
  participants.push({ id: ROOM_USER_ID, name: ROOM_USER, kind: 'user', groupId: null });
  const otherNameById = new Map<string, string>();
  for (const group of input.otherGroups ?? []) addGroupNames(group, titles, otherNameById);
  return { participants, nameById, otherNameById, names: [...new Set(participants.map((p) => p.name))] };
}

/**
 * 이름 풀이: 현재 이름표(세션 id) → 저장된 이름(`storedName`, 결정 48) → 다른 그룹의 세션 이름(결정 51) → 이름(예약어는 대소문자 무시) → 원문.
 * 그룹이 지워지거나 옮겨져 id 를 못 풀어도 보낼 때의 이름을 보이므로 사용자에게 id 가 드러나지 않는다.
 * `sender` 는 보낸 쪽(결정 51)이다. 하네스가 보낸 쪽을 세션 id 로만 기록하므로, 끝내 못 풀면 원문 대신 `삭제된 참가자` 를 보인다.
 */
function resolveName(raw: unknown, roster: Roster, storedName?: string, sender = false): string {
  if (typeof raw !== 'string') return '';
  if (raw === ROOM_USER) return ROOM_USER;
  const byId = roster.nameById.get(raw);
  if (byId !== undefined) return byId;
  if (typeof storedName === 'string' && storedName.trim() !== '') return storedName;
  const other = roster.otherNameById.get(raw);
  if (other !== undefined) return other;
  // 프로젝트 범위 `--to` 는 이름이다. 예약어는 대소문자를 구분하지 않는다(결정 27)고 정했으므로 같은 기준으로 맞춘다.
  const lower = raw.toLowerCase();
  return roster.names.find((name) => name.toLowerCase() === lower) ?? (sender ? ROOM_DELETED_SENDER : raw);
}

type Scoped<T> = { scope: string; record: T };

function messageEntries(records: readonly Scoped<AgentMessageRecord>[], roster: Roster): RoomEntry[] {
  const entries: RoomEntry[] = [];
  for (const { scope, record } of records) {
    // 손상·수기 편집 레코드는 줄로 만들지 않는다(스토어는 본문 타입을 검사하지 않는다).
    if (typeof record.body !== 'string') continue;
    entries.push({
      kind: 'message',
      id: `${scope}/${record.id}`,
      at: record.createdAt,
      from: resolveName(record.fromSessionId, roster, undefined, true),
      to: resolveName(record.toSessionId, roster, record.toName),
      body: record.body,
      status: record.status,
      failureReason: record.failureReason,
    });
  }
  return entries;
}

function questionEntries(
  records: readonly Scoped<QuestionRecord>[],
  roster: Roster,
  groupIdOf: (scope: string) => string | null,
): RoomEntry[] {
  return records.map(({ scope, record }) => ({
    kind: 'question' as const,
    id: `${scope}/${record.id}`,
    at: record.createdAt,
    from: resolveName(record.sessionId, roster, undefined, true),
    question: record,
    groupId: groupIdOf(scope),
  }));
}

/** 명령의 첫 지시(`--prompt`)를 방 줄로 만든다. 끝난(`done`) `create-group`·`create-session` 만이고 지시가 비면 줄이 없다. */
function commandEntry(
  scope: string,
  record: AgentCommandRecord,
  groups: readonly RoomGroup[],
  groupOfScope: RoomGroup | null,
): RoomEntry | null {
  if (record.status !== 'done' || record.result === null) return null;
  const prompt = record.args?.prompt;
  if (prompt === undefined || prompt.trim() === '') return null;

  if (record.action === 'create-group') {
    const match = GROUP_RESULT.exec(record.result);
    if (match === null) return null;
    // 이름을 바꿨을 수 있으므로 현재 그룹 이름을 먼저 쓴다.
    const current = groups.find((group) => group.id === match[1]);
    return viaEntry(scope, record, ROOM_BOT, hubName(current?.name ?? (match[3] ?? '')), prompt, 'create-group');
  }
  if (record.action === 'create-session' && groupOfScope !== null) {
    const match = SESSION_RESULT.exec(record.result);
    if (match === null) return null;
    const display = groupOfScope.sessionNames[match[1] ?? ''] ?? match[2] ?? '';
    return viaEntry(
      scope,
      record,
      hubName(groupOfScope.name),
      sessionName(groupOfScope.name, display),
      prompt,
      'create-session',
    );
  }
  return null;
}

function viaEntry(
  scope: string,
  record: AgentCommandRecord,
  from: string,
  to: string,
  body: string,
  via: 'create-group' | 'create-session',
): RoomEntry {
  return {
    kind: 'message',
    id: `cmd:${scope}/${record.id}`,
    at: record.createdAt,
    from,
    to,
    body,
    status: 'delivered',
    failureReason: null,
    via,
  };
}

export function buildRoom(input: RoomInput): BotsRoomView {
  const roster = roomRoster(input);
  const scopes: { scope: string; group: RoomGroup | null; snapshot: RoomSnapshot }[] = [
    { scope: 'project', group: null, snapshot: input.projectSnapshot },
    ...input.groups.map((group) => ({
      scope: group.id,
      group,
      snapshot: input.groupSnapshots[group.id] ?? { availability: 'missing', messages: [], questions: [], commands: [] },
    })),
  ];

  const scoped = <T>(pick: (snapshot: RoomSnapshot) => readonly T[]): Scoped<T>[] =>
    scopes.flatMap(({ scope, snapshot }) => pick(snapshot).map((record) => ({ scope, record })));

  const messages = scoped((snapshot) => snapshot.messages);
  // 그룹 질문은 카드가 그려지는 스냅샷(`availability === 'ok'`)에서만 줄로 만든다 — 방 수와 줄이 어긋나지 않게(D1·D3). 프로젝트 범위는 그대로 둔다(D2).
  const questions: Scoped<QuestionRecord>[] = scopes.flatMap(({ scope, group, snapshot }) =>
    (group === null ? snapshot.questions : visibleQuestions(snapshot)).map((record) => ({ scope, record })),
  );
  const entries: RoomEntry[] = [
    ...messageEntries(messages, roster),
    ...questionEntries(questions, roster, (scope) => (scope === 'project' ? null : scope)),
  ];
  for (const { scope, group, snapshot } of scopes) {
    for (const record of snapshot.commands) {
      const entry = commandEntry(scope, record, input.groups, group);
      if (entry !== null) entries.push(entry);
    }
  }
  // `at` 은 ISO 문자열이라 사전순이 시간순이다. 같은 시각은 합친 순서(프로젝트 → 그룹, 레코드 순서)를 그대로 둔다.
  entries.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  return {
    projectId: input.project.id,
    participants: roster.participants,
    entries,
    pendingQuestions: countPending(questions.map(({ record }) => record)),
  };
}
