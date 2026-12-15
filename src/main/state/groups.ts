import { join } from 'node:path';
import type { Group, PresetKind } from '../../shared/contract/app.ts';
import type { SessionRole } from '../../shared/contract/bots.ts';
import { dataDir } from '../paths.ts';
import { samePath } from '../pi/hub.ts';
import { brokenShape, brokenWriteMessage, createCommitter, createSerialWriter, loadJsonFile, type LoadedJson } from './json-file.ts';

/** 그룹 정의는 앱 로컬 JSON 에만 저장한다(SQLite 는 검색 인덱스 전용, A12). */
export type GroupRecord = Group & {
  createdAt: string;
  /** 이 그룹에 연결된 Orca 워크트리 id(생성 순서). */
  worktreeIds: string[];
  /** 워크트리 id → 워크트리 절대 경로. 세션 cwd 매칭에 쓴다. */
  worktreePaths: Record<string, string>;
  /** 허브 PTY 터미널 id. JSONL 세션과 매칭되기 전까지의 키. */
  hubTerminalId: string | null;
  /** 워크트리 id → pi PTY 터미널 id. 프롬프트 주입에 쓴다. */
  worktreeTerminals: Record<string, string>;
  /** 허브 세션 cwd(그룹 폴더). */
  hubCwd: string;
  /** 허브가 요청한 워크트리 표시 이름(id → 이름). 보드가 Orca 이름 위에 덮어 그린다. */
  worktreeNames: Record<string, string>;
  /** 허브가 요청한 세션 표시 이름(sessionId → 이름). 번호는 만들 때 정해 저장하고 다시 계산하지 않는다(결정 18). */
  sessionNames: Record<string, string>;
  /** 이 그룹이 속한 프로젝트. null 은 프로젝트가 필수가 되기 전의 옛 기록이며 시작 시 자동 삭제가 지운다(ADR-0014). */
  projectId: string | null;
  /** 허브의 `create-session` 으로 만든 세션의 역할(sessionId → 역할). 앱이 기록한 세션 목록의 한 축이다(결정 22). */
  sessionRoles: Record<string, SessionRole>;
  /** sessionId → 그 세션을 띄운 Orca 터미널 핸들. 방에서 보낼 때 쓴다. */
  sessionTerminals: Record<string, string>;
  /** sessionId → 그 세션이 작업한 워크트리 id. 감사 cwd·산출물 경로가 이 매핑을 쓴다. */
  sessionWorktrees: Record<string, string>;
  /** 그룹 폴더(`hubCwd`)를 Orca 폴더 작업공간으로 등록한 결과. 삭제 때 `repo hide` 에 쓴다. */
  hubRepoId: string | null;
  /** Merge 그룹이 병합할 대상 그룹. 다른 프리셋은 null. */
  mergeTarget: { groupId: string } | null;
};

type StoreFile = { version: 1; groups: GroupRecord[] };

const EMPTY: StoreFile = { version: 1, groups: [] };

export type GroupStore = {
  /** 파일을 읽을 수 없어 쓰기를 막은 상태면 그 사유, 아니면 null. 손상 파일은 덮어쓰지 않는다(검토 04b H1). */
  loadError(): string | null;
  list(): GroupRecord[];
  get(groupId: string): GroupRecord | null;
  create(input: {
    name: string;
    note: string;
    hubCwd: string;
    /** 그룹 생성 다이얼로그의 프리셋. 없으면 'manual'(구버전 호출자). */
    preset?: PresetKind;
    /** 프리셋 지시가 들어간 첫 프롬프트. 없으면 빈 문자열. */
    firstPrompt?: string;
    /** 속한 프로젝트. 만들 때 한 번에 정하고 바꾸지 않는다(ADR-0014). */
    projectId?: string | null;
    /** Merge 그룹이 병합할 대상 그룹. */
    mergeTarget?: { groupId: string } | null;
  }): Promise<GroupRecord>;
  remove(groupId: string): Promise<void>;
  linkWorktree(groupId: string, worktreeId: string, path: string): Promise<void>;
  unlinkWorktree(worktreeId: string): Promise<void>;
  setHubTerminal(groupId: string, terminalId: string | null): Promise<void>;
  setHubSession(groupId: string, sessionId: string | null): Promise<void>;
  setWorktreeTerminal(groupId: string, worktreeId: string, terminalId: string): Promise<void>;
  findGroupByWorktree(worktreeId: string): GroupRecord | null;
  setAlias(kind: 'worktree' | 'session', id: string, name: string): Promise<void>;
  /** 허브가 만든 역할 세션을 기록한다. 이 기록이 방 참가자·삭제 대상이 된다(결정 22). */
  setSessionRole(groupId: string, sessionId: string, role: SessionRole): Promise<void>;
  setSessionTerminal(groupId: string, sessionId: string, terminalId: string): Promise<void>;
  /**
   * 닫힌 터미널 핸들의 기록을 그룹에서 지운다 — 세션·워크트리 기록의 그 값과 같은 허브 터미널.
   * 닫힘은 전송 시점에만 판정한다(닫힌 핸들이 다음 전송·재개에 또 쓰이지 않게).
   */
  forgetTerminal(groupId: string, terminalId: string): Promise<void>;
  /** 그 세션이 만든 워크트리 id. 한 세션은 한 워크트리만 쓴다. */
  setSessionWorktree(groupId: string, sessionId: string, worktreeId: string): Promise<void>;
  /** 한 그룹의 세션 표시 이름만 쓴다. `setAlias('session', …)` 는 모든 그룹에 쓰므로 번호 이름에는 쓰지 않는다(결정 18). */
  setSessionName(groupId: string, sessionId: string, name: string): Promise<void>;
  /** 역할 세션 기록(역할·이름·터미널·워크트리)을 지운다. 세션 파일은 남는다(`remove-query`). */
  forgetSession(groupId: string, sessionId: string): Promise<void>;
  setHubRepo(groupId: string, repoId: string | null): Promise<void>;
  /** 그룹 편집(결정 24). 이름·메모만 바꾼다. 그룹 폴더(`hubCwd`)·허브 세션은 그대로다. */
  update(groupId: string, patch: { name: string; note: string }): Promise<void>;
};

export function createGroupStore(filePath: string = join(dataDir(), 'groups.json')): GroupStore {
  // list()/get() 는 동기 API 다(IPC 상태 응답). 그래서 첫 읽기는 생성 시점에 동기로 끝낸다.
  // 비동기로 미루면 앱을 새로 켤 때 그룹이 하나도 없어 보인다.
  // 파일이 없을 때만 처음으로 본다. 읽을 수 없는 파일은 빈 목록처럼 덮어쓰지 않고 쓰기를 막는다(검토 04b H1).
  const loaded = loadStoreFile(filePath);
  const broken = loaded.kind === 'broken' ? loaded : null;
  const committer = createCommitter<StoreFile>(
    loaded.kind === 'ok' ? normalize(loaded.value) : EMPTY,
    createSerialWriter(filePath),
    () => {
      if (broken !== null) throw new Error(brokenWriteMessage('groups.json', broken));
    },
  );

  /** 항상 가장 최근에 정한 상태를 동기로 읽는다 — 동시에 부른 변경이 서로의 결과를 덮어쓰지 않는다(검토 04b L3). */
  const read = (): StoreFile => committer.get();
  const persist = (next: StoreFile): Promise<void> => committer.commit(next);

  /** 한 그룹만 바꾼다. 없는 id 면 아무것도 쓰지 않는다. */
  const mapGroup = async (groupId: string, change: (group: GroupRecord) => GroupRecord): Promise<void> => {
    const file = read();
    if (!file.groups.some((g) => g.id === groupId)) return;
    await persist({ version: 1, groups: file.groups.map((g) => (g.id === groupId ? change(g) : g)) });
  };

  return {
    loadError: () => (broken === null ? null : brokenWriteMessage('groups.json', broken)),
    list(): GroupRecord[] {
      return read().groups.slice();
    },
    get(groupId) {
      return read().groups.find((g) => g.id === groupId) ?? null;
    },
    async create(input) {
      const file = read();
      const record: GroupRecord = {
        id: `g_${Date.now().toString(36)}`,
        name: input.name,
        note: input.note,
        hubSessionId: null,
        preset: input.preset ?? 'manual',
        firstPrompt: input.firstPrompt ?? '',
        createdAt: new Date().toISOString(),
        worktreeIds: [],
        worktreePaths: {},
        worktreeNames: {},
        sessionNames: {},
        hubTerminalId: null,
        worktreeTerminals: {},
        hubCwd: input.hubCwd,
        projectId: input.projectId ?? null,
        sessionRoles: {},
        sessionTerminals: {},
        sessionWorktrees: {},
        hubRepoId: null,
        mergeTarget: input.mergeTarget ?? null,
      };
      await persist({ version: 1, groups: [...file.groups, record] });
      return record;
    },
    async remove(groupId) {
      const file = read();
      await persist({ version: 1, groups: file.groups.filter((g) => g.id !== groupId) });
    },
    async linkWorktree(groupId, worktreeId, path) {
      const file = read();
      await persist({
        version: 1,
        groups: file.groups.map((g) =>
          g.id === groupId
            ? {
                ...g,
                worktreeIds: g.worktreeIds.includes(worktreeId) ? g.worktreeIds : [...g.worktreeIds, worktreeId],
                worktreePaths: { ...g.worktreePaths, [worktreeId]: path },
              }
            : g,
        ),
      });
    },
    async unlinkWorktree(worktreeId) {
      const file = read();
      await persist({
        version: 1,
        groups: file.groups.map((g) => {
          if (!g.worktreeIds.includes(worktreeId)) return g;
          const paths = { ...g.worktreePaths };
          delete paths[worktreeId];
          return { ...g, worktreeIds: g.worktreeIds.filter((id) => id !== worktreeId), worktreePaths: paths };
        }),
      });
    },
    async setHubTerminal(groupId, terminalId) {
      const file = read();
      await persist({
        version: 1,
        groups: file.groups.map((g) => (g.id === groupId ? { ...g, hubTerminalId: terminalId } : g)),
      });
    },
    async setHubSession(groupId, sessionId) {
      const file = read();
      await persist({
        version: 1,
        groups: file.groups.map((g) => (g.id === groupId ? { ...g, hubSessionId: sessionId } : g)),
      });
    },
    async setAlias(kind, id, name) {
      const file = read();
      await persist({
        version: 1,
        groups: file.groups.map((g) => {
          // 이름 변경은 그룹 소속을 모르는 id 로도 올 수 있어, 그룹을 몰라도 첫 그룹에 붙이지 않고 넘긴다.
          if (kind === 'worktree') {
            return g.worktreeIds.includes(id) ? { ...g, worktreeNames: { ...g.worktreeNames, [id]: name } } : g;
          }
          return { ...g, sessionNames: { ...g.sessionNames, [id]: name } };
        }),
      });
    },
    async setSessionRole(groupId, sessionId, role) {
      await mapGroup(groupId, (g) => ({ ...g, sessionRoles: { ...g.sessionRoles, [sessionId]: role } }));
    },
    async setSessionTerminal(groupId, sessionId, terminalId) {
      await mapGroup(groupId, (g) => ({ ...g, sessionTerminals: { ...g.sessionTerminals, [sessionId]: terminalId } }));
    },
    async forgetTerminal(groupId, terminalId) {
      await mapGroup(groupId, (g) => ({
        ...g,
        sessionTerminals: withoutValue(g.sessionTerminals, terminalId),
        worktreeTerminals: withoutValue(g.worktreeTerminals, terminalId),
        hubTerminalId: g.hubTerminalId === terminalId ? null : g.hubTerminalId,
      }));
    },
    async setSessionWorktree(groupId, sessionId, worktreeId) {
      await mapGroup(groupId, (g) => ({ ...g, sessionWorktrees: { ...g.sessionWorktrees, [sessionId]: worktreeId } }));
    },
    async setSessionName(groupId, sessionId, name) {
      await mapGroup(groupId, (g) => ({ ...g, sessionNames: { ...g.sessionNames, [sessionId]: name } }));
    },
    async forgetSession(groupId, sessionId) {
      await mapGroup(groupId, (g) => {
        const sessionRoles = { ...g.sessionRoles };
        const sessionNames = { ...g.sessionNames };
        const sessionTerminals = { ...g.sessionTerminals };
        const sessionWorktrees = { ...g.sessionWorktrees };
        delete sessionRoles[sessionId];
        delete sessionNames[sessionId];
        delete sessionTerminals[sessionId];
        delete sessionWorktrees[sessionId];
        return { ...g, sessionRoles, sessionNames, sessionTerminals, sessionWorktrees };
      });
    },
    async setHubRepo(groupId, repoId) {
      await mapGroup(groupId, (g) => ({ ...g, hubRepoId: repoId }));
    },
    async update(groupId, patch) {
      await mapGroup(groupId, (g) => ({ ...g, name: patch.name, note: patch.note }));
    },
    findGroupByWorktree(worktreeId) {
      return read().groups.find((g) => g.worktreeIds.includes(worktreeId)) ?? null;
    },
    async setWorktreeTerminal(groupId, worktreeId, terminalId) {
      const file = read();
      await persist({
        version: 1,
        groups: file.groups.map((g) =>
          g.id === groupId ? { ...g, worktreeTerminals: { ...g.worktreeTerminals, [worktreeId]: terminalId } } : g,
        ),
      });
    },
  };
}

/**
 * 세션이 쓰는 PTY 터미널을 그룹 기록에서 찾는다. 세션의 `worktreeId` 는 워크트리 id 가 아니라 cwd 경로다(`PiSession.worktreeId`).
 * 순서: 역할 세션 기록(`sessionTerminals`) → 허브 폴더면 허브 터미널 → 그룹 워크트리 중 같은 경로의 워크트리 터미널.
 * 허브·워크트리 기록은 다른 세션의 기록(`sessionTerminals` 값)에 있는 터미널을 쓰지 않는다 — 다른 세션의 터미널로 글을 보내지 않는다.
 * 경로 비교는 `samePath` 라 빈 경로는 어느 것과도 같지 않다(빈 `hubCwd` 가 허브로 오인되지 않는다).
 */
export function sessionTerminalOf(group: GroupRecord, session: { id: string; worktreeId: string | null }): string | null {
  const recorded = group.sessionTerminals[session.id];
  if (recorded !== undefined) return recorded;
  // 허브·워크트리 기록은 세션을 구분하지 않으므로, 다른 세션이 이미 가진 터미널은 그 세션 것이다.
  const shared = (terminalId: string | null): string | null =>
    terminalId === null || Object.values(group.sessionTerminals).includes(terminalId) ? null : terminalId;
  const cwd = session.worktreeId ?? '';
  if (samePath(cwd, group.hubCwd)) return shared(group.hubTerminalId);
  const worktreeId = group.worktreeIds.find((id) => samePath(group.worktreePaths[id] ?? '', cwd));
  return worktreeId === undefined ? null : shared(group.worktreeTerminals[worktreeId] ?? null);
}

/** 한 기록에서 그 터미널 값을 가진 항목을 빼고 새 객체로 돌려준다(원본은 두고 비교를 유지한다). */
function withoutValue(record: Record<string, string>, terminalId: string): Record<string, string> {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== terminalId));
}

/** 파일을 읽고 모양을 확인한다. 루트가 객체가 아니거나 `groups` 가 배열이 아니면 손상으로 본다. */
function loadStoreFile(filePath: string): LoadedJson {
  const loaded = loadJsonFile(filePath);
  if (loaded.kind !== 'ok') return loaded;
  const groups = (loaded.value as { groups?: unknown } | null)?.groups;
  if (typeof loaded.value !== 'object' || loaded.value === null || !Array.isArray(groups)) {
    return brokenShape(filePath, '그룹 목록 형식이 맞지 않습니다');
  }
  return loaded;
}

function normalize(value: unknown): StoreFile {
  if (typeof value !== 'object' || value === null) return EMPTY;
  const groups = (value as { groups?: unknown }).groups;
  if (!Array.isArray(groups)) return EMPTY;
  return { version: 1, groups: groups.filter(isGroupRecord).map(withDefaults) };
}

/** 구버전 레코드에 없는 필드를 채운다(필드 추가 시 마이그레이션 지점). */
function withDefaults(group: GroupRecord): GroupRecord {
  return {
    ...group,
    worktreeIds: Array.isArray(group.worktreeIds) ? group.worktreeIds : [],
    worktreePaths: group.worktreePaths ?? {},
    worktreeTerminals: group.worktreeTerminals ?? {},
    hubTerminalId: group.hubTerminalId ?? null,
    hubSessionId: group.hubSessionId ?? null,
    hubCwd: group.hubCwd ?? '',
    preset: group.preset ?? 'manual',
    firstPrompt: group.firstPrompt ?? '',
    worktreeNames: group.worktreeNames ?? {},
    sessionNames: group.sessionNames ?? {},
    projectId: typeof group.projectId === 'string' ? group.projectId : null,
    sessionRoles: roleMap(group.sessionRoles),
    sessionTerminals: stringMap(group.sessionTerminals),
    sessionWorktrees: stringMap(group.sessionWorktrees),
    hubRepoId: typeof group.hubRepoId === 'string' ? group.hubRepoId : null,
    mergeTarget:
      typeof group.mergeTarget === 'object' && group.mergeTarget !== null && typeof (group.mergeTarget as { groupId?: unknown }).groupId === 'string'
        ? { groupId: (group.mergeTarget as { groupId: string }).groupId }
        : null,
  };
}

/** 알 수 없는 역할 값은 버린다(손상·구버전 방어). */
function roleMap(value: unknown): Record<string, SessionRole> {
  const out: Record<string, SessionRole> = {};
  if (typeof value !== 'object' || value === null) return out;
  for (const [id, role] of Object.entries(value)) {
    if (role === 'planner' || role === 'architect' || role === 'implementer' || role === 'senior' || role === 'reviewer' || role === 'knowledge' || role === 'merger' || role === 'querier') out[id] = role;
  }
  return out;
}

function stringMap(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof value !== 'object' || value === null) return out;
  for (const [id, text] of Object.entries(value)) {
    if (typeof text === 'string') out[id] = text;
  }
  return out;
}

function isGroupRecord(value: unknown): value is GroupRecord {
  if (typeof value !== 'object' || value === null) return false;
  const g = value as Record<string, unknown>;
  return typeof g['id'] === 'string' && typeof g['name'] === 'string';
}
