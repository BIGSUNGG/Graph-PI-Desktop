/**
 * 앱 전역 상태. main 프로세스와는 `window.api` 로만 통신한다.
 * `window.api` 가 없는 단위 환경에서도 조용히 초기 상태로 렌더되어야 한다.
 */
import {
  createContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactElement,
  type ReactNode,
} from 'react';
import type {
  AppStatus,
  Banner,
  BannerKind,
  GraphPiApi,
  HarnessSnapshot,
  IndexProgress,
  InspectorTab,
  IpcChannel,
  IpcRequest,
  IpcResult,
  ListFilter,
  OrcaSnapshot,
  PiSession,
  PushEvent,
  Selection,
  Settings,
  ViewId,
  WorktreeChangesMap,
} from '../../../shared/contract/index.ts';
import { DEFAULT_SETTINGS } from '../../../shared/contract/app.ts';
import { acceptsHarnessPush } from './harness-push.ts';
import { withDirtyMap } from './dirty-worktrees.ts';
import { projectIdOfGroup } from './project-tree.ts';
import { selectedProjectId } from './projects.ts';
import { groupAfterStatus, groupAtStartup, withAutoSelectedGroup, withoutSelectedGroup } from './selected-group.ts';
import { settingsAfterLoad, viewAtStartup } from './start-view.ts';
import type { BotsRoomView, RoleModels } from '../../../shared/contract/bots.ts';
import { EMPTY_INDEX_PROGRESS } from '../../../shared/contract/history.ts';
import { EMPTY_ORCA_SNAPSHOT } from '../../../shared/contract/orca.ts';

/** 인스펙터 높이 허용 범위. 목업 인스펙터 채팅 리사이즈와 같은 값(mock/index.html:1881). */
export const INSPECTOR_MIN_HEIGHT = 120;
export const INSPECTOR_MAX_HEIGHT = 720;

export type AppState = {
  status: AppStatus | null;
  settings: Settings;
  /** 저장된 설정을 읽어 온 뒤 true. 그 전의 `settings` 는 기본값이라 선택을 판단하는 데 쓰지 않는다. */
  settingsLoaded: boolean;
  /**
   * 시작할 때 상태·설정 읽기가 끝났는지. 읽기에 실패해도 끝으로 본다(기본 설정으로 그린다).
   * 그 전에는 화면 본문과 상단 제목·버튼을 그리지 않는다 — 기본 화면(보드)이 잠깐 보였다가 바뀌는 깜박임을 막는다.
   */
  startupLoaded: boolean;
  orca: OrcaSnapshot;
  /** 선택된 그룹 워크트리의 미커밋 표시(푸시 `worktree-changes`, 후속-미커밋표시). 그룹별 전체 맵이다. */
  worktreeChanges: Record<string, WorktreeChangesMap>;
  sessionsByGroup: Record<string, PiSession[]>;
  /** 프로젝트 폴더에서 도는 봇 질의자. 그룹에 속하지 않아 따로 둔다(질의자세션 2단계). */
  projectSessions: Record<string, PiSession[]>;
  harness: HarnessSnapshot | null;
  selection: Selection;
  banner: Banner | null;
  /** 히스토리 화면이 쓰는 인덱싱 진행률(푸시 `index`). */
  index: IndexProgress;
  /** 프로젝트별 방 변경 횟수(푸시 `bots`). `전체` 방이 이 값이 바뀌면 `bots:room` 을 다시 읽는다. */
  botsRevision: Record<string, number>;
  /** 프로젝트별 `전체` 방(`bots:room`). 프로젝트를 고르거나 `botsRevision` 이 바뀌면 다시 읽는다. */
  rooms: Record<string, BotsRoomView>;
  /**
   * 지금 대화 화면 오른쪽에 `전체` 방을 보이고 있는지(결정 5). 세션을 고르면 false, `전체` 를 고르거나
   * 프로젝트를 만들면 true. 그룹·워크트리 선택은 이 값을 바꾸지 않는다.
   */
  chatRoom: boolean;
};

export type AppActions = {
  select(selection: Selection): void;
  setView(view: ViewId): void;
  setInspectorTab(tab: InspectorTab): void;
  setListFilter(filter: ListFilter): void;
  setInspectorHeight(px: number): void;
  setBackground(on: boolean): void;
  /**
   * 역할별 모델 5칸을 통째로 바꾼다(결정 12). 새로 시작하는 세션부터 적용된다.
   * 다른 설정과 달리 저장 결과를 기다린다: 성공하면 null, 실패하면 사유(대화상자가 열린 채 알린다, 검토 04a M2). 실패하면 화면 상태도 바꾸지 않는다.
   */
  setRoleModels(models: RoleModels): Promise<string | null>;
  /** 지금 보이는 배너(`kind`)만 닫는다. main 이 닫은 배너를 기억하고 다른 문제의 배너는 그대로 보인다. */
  dismissBanner(kind: BannerKind): void;
  refreshOrca(): void;
  loadSessions(groupId: string): void;
  /** 프로젝트 봇 질의자 목록을 읽는다. 그룹 없이 프로젝트 폴더에만 묶여 있다. */
  loadProjectSessions(projectId: string): void;
  loadHarness(groupId: string): void;
  /** 대화 화면 `전체` 가 보는 프로젝트를 고른다. 다음 실행에도 그 프로젝트가 열린다(`Settings.lastProjectId`). */
  selectProject(projectId: string): void;
  /** 대화 화면의 `전체` 를 고른다(결정 5). 프로젝트를 만든 뒤에도 이 화면을 연다(결정 13). */
  openRoom(): void;
};

type Action =
  | { type: 'status'; status: AppStatus }
  | { type: 'settings'; settings: Settings }
  | { type: 'startupLoaded' }
  | { type: 'patchSettings'; patch: Partial<Settings> }
  | { type: 'groupGone' }
  | { type: 'groupFollowed'; groupId: string }
  | { type: 'orca'; snapshot: OrcaSnapshot }
  | { type: 'worktreeChanges'; groupId: string; changes: WorktreeChangesMap }
  | { type: 'sessions'; groupId: string; sessions: PiSession[] }
  | { type: 'projectSessions'; projectId: string; sessions: PiSession[] }
  | { type: 'harness'; groupId: string; snapshot: HarnessSnapshot }
  | { type: 'selection'; selection: Selection }
  | { type: 'banner'; banner: Banner | null }
  | { type: 'index'; progress: IndexProgress }
  | { type: 'bots'; projectId: string }
  | { type: 'room'; projectId: string; room: BotsRoomView }
  | { type: 'roomOpen' };

const INITIAL_STATE: AppState = {
  status: null,
  settings: DEFAULT_SETTINGS,
  settingsLoaded: false,
  startupLoaded: false,
  orca: EMPTY_ORCA_SNAPSHOT,
  worktreeChanges: {},
  sessionsByGroup: {},
  projectSessions: {},
  harness: null,
  selection: { kind: 'none' },
  banner: null,
  index: EMPTY_INDEX_PROGRESS,
  botsRevision: {},
  rooms: {},
  chatRoom: false,
};

function createInitialState(): AppState {
  return INITIAL_STATE;
}

function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'status':
      return { ...state, status: action.status, banner: action.status.banner };
    case 'settings':
      return { ...state, settings: action.settings, settingsLoaded: true };
    case 'startupLoaded':
      return { ...state, startupLoaded: true };
    case 'patchSettings':
      return { ...state, settings: { ...state.settings, ...action.patch } };
    case 'groupGone':
      return withoutSelectedGroup(state);
    case 'groupFollowed':
      return withAutoSelectedGroup(state, action.groupId);
    case 'orca':
      return { ...state, orca: action.snapshot };
    case 'worktreeChanges':
      // main 이 그룹의 전체 맵을 보내므로 그 그룹만 통째로 바꾼다(결정 D5).
      return { ...state, worktreeChanges: withDirtyMap(state.worktreeChanges, action.groupId, action.changes) };
    case 'sessions':
      return {
        ...state,
        sessionsByGroup: { ...state.sessionsByGroup, [action.groupId]: action.sessions },
      };
    case 'projectSessions':
      return {
        ...state,
        projectSessions: { ...state.projectSessions, [action.projectId]: action.sessions },
      };
    case 'harness':
      // 펌프가 모든 그룹을 읽어 푸시하므로 선택된 그룹의 스냅샷만 적용한다(검토 H4).
      return acceptsHarnessPush(state.settings.lastGroupId, action.groupId) ? { ...state, harness: action.snapshot } : state;
    case 'selection':
      // 세션을 고르면 방이 아니라 세션을 본다. 그룹·워크트리 선택은 방/세션 선택을 바꾸지 않는다(결정 5).
      return { ...state, selection: action.selection, chatRoom: action.selection.kind === 'session' ? false : state.chatRoom };
    case 'banner':
      return { ...state, banner: action.banner };
    case 'index':
      return { ...state, index: action.progress };
    case 'bots':
      return { ...state, botsRevision: { ...state.botsRevision, [action.projectId]: (state.botsRevision[action.projectId] ?? 0) + 1 } };
    case 'room':
      return { ...state, rooms: { ...state.rooms, [action.projectId]: action.room } };
    case 'roomOpen':
      return { ...state, chatRoom: true };
    default:
      return state;
  }
}

export const AppStateContext = createContext<AppState | null>(null);
export const AppActionsContext = createContext<AppActions | null>(null);

/** preload 가 노출한 표면. 단위 환경(node)에는 window 자체가 없다. */
function readApi(): GraphPiApi | null {
  if (typeof window === 'undefined') return null;
  // SAFETY: Window.api 는 preload 없이도 undefined 일 수 있다. 선언이 필수 필드라 부재를 타입으로 표현할 수 없다.
  const candidate: unknown = (window as unknown as { api?: GraphPiApi }).api;
  if (typeof candidate !== 'object' || candidate === null) return null;
  return candidate as GraphPiApi;
}

async function tryInvoke<K extends IpcChannel>(
  client: GraphPiApi,
  channel: K,
  request: IpcRequest<K>,
): Promise<IpcResult<K> | null> {
  try {
    return await client.invoke(channel, request);
  } catch {
    // IPC 실패는 화면을 죽이지 않는다. 다음 푸시/폴링이 상태를 덮는다.
    return null;
  }
}

/** Electron 이 IPC 오류 앞에 붙이는 `Error invoking remote method '…': Error: ` 를 떼고 사유만 남긴다. */
function saveFailureReason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const reason = text.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '').trim();
  return reason === '' ? '알 수 없는 오류' : reason;
}

function persistSettings(patch: Partial<Settings>): void {
  const client = readApi();
  if (client === null) return;
  void tryInvoke(client, 'app:settings:set', patch);
}

function pushToAction(event: PushEvent): Action {
  switch (event.type) {
    case 'status':
      return { type: 'status', status: event.status };
    case 'orca':
      return { type: 'orca', snapshot: event.snapshot };
    case 'sessions':
      return { type: 'sessions', groupId: event.groupId, sessions: event.sessions };
    case 'project-sessions':
      return { type: 'projectSessions', projectId: event.projectId, sessions: event.sessions };
    case 'harness':
      return { type: 'harness', groupId: event.groupId, snapshot: event.snapshot };
    case 'index':
      return { type: 'index', progress: event.progress };
    case 'bots':
      return { type: 'bots', projectId: event.projectId };
    case 'worktree-changes':
      return { type: 'worktreeChanges', groupId: event.groupId, changes: event.changes };
  }
}

export function AppProvider(props: { children: ReactNode }): ReactElement {
  const [state, dispatch] = useReducer(reducer, undefined, createInitialState);
  const groupId = state.settings.lastGroupId;
  const projectId = selectedProjectId(state.status?.projects ?? [], state.settings.lastProjectId);
  const roomRevision = projectId === null ? 0 : (state.botsRevision[projectId] ?? 0);
  // 액션은 한 번만 만든다. 그룹을 고를 때 소속 프로젝트를 찾으려면 최신 상태가 필요해 ref 로 읽는다.
  const latest = useRef(state);
  latest.current = state;
  // 적재가 끝나기 전에 사용자가 고른 화면. 적재 결과(읽어 온 설정·시작 규칙)가 방금 고른 화면을 덮지 않게 한다.
  const pickedView = useRef<ViewId | null>(null);

  useEffect(() => {
    const client = readApi();
    // 브리지가 없으면 읽을 것도 없다. 적재 끝으로 두어 본문이 영영 숨는 일이 없게 한다(기본 설정으로 그린다).
    if (client === null) {
      dispatch({ type: 'startupLoaded' });
      return;
    }
    let alive = true;
    const load = async (): Promise<void> => {
      try {
        const [status, settings, snapshot, dirty] = await Promise.all([
          tryInvoke(client, 'app:status', undefined),
          tryInvoke(client, 'app:settings:get', undefined),
          tryInvoke(client, 'orca:snapshot', undefined),
          // 앱을 다시 켜면 main 이 들고 있는 마지막 맵으로 첫 화면을 바로 그린다(결정 D5).
          tryInvoke(client, 'worktree:changes-state', undefined),
        ]);
        if (!alive) return;
        if (status !== null) dispatch({ type: 'status', status });
        const picked = pickedView.current;
        if (settings !== null) dispatch({ type: 'settings', settings: settingsAfterLoad(settings, picked) });
        // 새 데이터 디렉터리에서는 lastGroupId 가 비어 있다. 그룹이 있으면 첫 그룹을 골라야 화면이 빈다. 그룹이 없으면 낡은 id 를 비운다.
        if (status !== null && settings !== null) {
          const start = groupAtStartup(status.groups.map((group) => group.id), settings.lastGroupId);
          if (start !== undefined) {
            dispatch({ type: 'patchSettings', patch: { lastGroupId: start } });
            persistSettings({ lastGroupId: start });
          }
          // 프로젝트도 그룹도 없으면 대화로 시작한다(UX-13). 저장된 화면을 덮고 저장한다 — view 는 "마지막 화면" 이다.
          const view = viewAtStartup(status.projects.length, status.groups.length, settings.view, picked);
          if (view !== undefined) {
            dispatch({ type: 'patchSettings', patch: { view } });
            persistSettings({ view });
          }
        }
        if (snapshot !== null) dispatch({ type: 'orca', snapshot });
        if (dirty !== null && dirty.groupId !== null) dispatch({ type: 'worktreeChanges', groupId: dirty.groupId, changes: dirty.changes });
      } finally {
        // 읽기에 실패해도 본문을 그린다(빈 화면으로 두지 않는다). 위 dispatch 와 같은 동기 블록이라 React 가 한 번에 그린다.
        if (alive) dispatch({ type: 'startupLoaded' });
      }
    };
    void load();
    const unsubscribe = client.subscribe((event: PushEvent) => {
      dispatch(pushToAction(event));
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  // 그룹이 바뀌면 그룹 스코프 데이터를 다시 읽는다.
  useEffect(() => {
    if (groupId === null) return;
    const client = readApi();
    if (client === null) return;
    let alive = true;
    const load = async (): Promise<void> => {
      const [sessions, harness] = await Promise.all([
        tryInvoke(client, 'pi:sessions', { groupId }),
        tryInvoke(client, 'harness:snapshot', { groupId }),
      ]);
      if (!alive) return;
      if (sessions !== null) dispatch({ type: 'sessions', groupId, sessions: sessions.sessions });
      if (harness !== null) dispatch({ type: 'harness', groupId, snapshot: harness });
    };
    void load();
    return () => {
      alive = false;
    };
  }, [groupId]);

  // 프로젝트가 바뀌거나 방이 바뀌었다는 푸시(`bots`)가 오면 그 프로젝트의 방을 다시 읽는다.
  useEffect(() => {
    if (projectId === null) return;
    const client = readApi();
    if (client === null) return;
    let alive = true;
    void (async () => {
      const result = await tryInvoke(client, 'bots:room', { projectId });
      if (alive && result !== null && result.ok) dispatch({ type: 'room', projectId, room: result.room });
    })();
    return () => {
      alive = false;
    };
  }, [projectId, roomRevision]);

  const actions = useMemo<AppActions>(() => {
    return {
      select: (selection) => {
        dispatch({ type: 'selection', selection });
        if (selection.kind === 'group') {
          dispatch({ type: 'patchSettings', patch: { lastGroupId: selection.groupId } });
          persistSettings({ lastGroupId: selection.groupId });
        }
        // 프로젝트의 그룹·워크트리·세션을 고르면 그 프로젝트도 고른 것이다. 그룹을 모르면(owner null) 고른 프로젝트를 그대로 둔다(결정 9).
        const groupId = selection.kind === 'group' ? selection.groupId : latest.current.settings.lastGroupId;
        const owner = projectIdOfGroup(latest.current.status?.groups ?? [], groupId);
        if (owner !== null && owner !== latest.current.settings.lastProjectId) {
          dispatch({ type: 'patchSettings', patch: { lastProjectId: owner } });
          persistSettings({ lastProjectId: owner });
        }
      },
      setView: (view) => {
        pickedView.current = view;
        dispatch({ type: 'patchSettings', patch: { view } });
        persistSettings({ view });
      },
      setInspectorTab: (tab) => {
        dispatch({ type: 'patchSettings', patch: { inspectorTab: tab } });
        persistSettings({ inspectorTab: tab });
      },
      setListFilter: (filter) => {
        dispatch({ type: 'patchSettings', patch: { listFilter: filter } });
        persistSettings({ listFilter: filter });
      },
      setInspectorHeight: (px) => {
        const height = Math.min(INSPECTOR_MAX_HEIGHT, Math.max(INSPECTOR_MIN_HEIGHT, Math.round(px)));
        dispatch({ type: 'patchSettings', patch: { inspectorHeight: height } });
        persistSettings({ inspectorHeight: height });
      },
      setBackground: (on) => {
        dispatch({ type: 'patchSettings', patch: { background: on } });
        persistSettings({ background: on });
      },
      setRoleModels: async (roleModels) => {
        const client = readApi();
        if (client === null) return '앱 API 를 사용할 수 없습니다';
        try {
          const saved = await client.invoke('app:settings:set', { roleModels });
          dispatch({ type: 'patchSettings', patch: { roleModels: saved.roleModels } });
          return null;
        } catch (error) {
          return saveFailureReason(error);
        }
      },
      dismissBanner: (kind) => {
        dispatch({ type: 'banner', banner: null });
        const client = readApi();
        if (client === null) return;
        void (async () => {
          const status = await tryInvoke(client, 'app:banner:dismiss', { kind });
          if (status !== null) dispatch({ type: 'status', status });
        })();
      },
      refreshOrca: () => {
        const client = readApi();
        if (client === null) return;
        void (async () => {
          const [snapshot, status] = await Promise.all([
            tryInvoke(client, 'orca:refresh', undefined),
            tryInvoke(client, 'app:status', undefined),
          ]);
          if (snapshot !== null) dispatch({ type: 'orca', snapshot });
          if (status !== null) dispatch({ type: 'status', status });
        })();
      },
      loadSessions: (target) => {
        const client = readApi();
        if (client === null) return;
        void (async () => {
          const result = await tryInvoke(client, 'pi:sessions', { groupId: target });
          if (result !== null) dispatch({ type: 'sessions', groupId: target, sessions: result.sessions });
        })();
      },
      loadProjectSessions: (target) => {
        const client = readApi();
        if (client === null) return;
        void (async () => {
          const result = await tryInvoke(client, 'pi:project-sessions', { projectId: target });
          if (result !== null) dispatch({ type: 'projectSessions', projectId: target, sessions: result });
        })();
      },
      selectProject: (target) => {
        dispatch({ type: 'patchSettings', patch: { lastProjectId: target } });
        persistSettings({ lastProjectId: target });
      },
      openRoom: () => {
        dispatch({ type: 'roomOpen' });
      },
      loadHarness: (target) => {
        const client = readApi();
        if (client === null) return;
        void (async () => {
          const snapshot = await tryInvoke(client, 'harness:snapshot', { groupId: target });
          if (snapshot !== null) dispatch({ type: 'harness', groupId: target, snapshot });
        })();
      },
    };
  }, []);

  // 선택을 상태의 그룹에 맞춘다: 선택한 그룹이 사라지면(그룹·프로젝트 삭제) 남은 첫 그룹(없으면 비움)으로, 선택이 비었는데 그룹이 생기면(마지막 그룹을
  // 지운 뒤 봇이 새 그룹을 만든 때) 첫 그룹으로 옮기고 저장한다. 옮긴 그룹의 세션·하네스는 위 `[groupId]` 효과가 읽는다.
  const seenGroupIds = useRef<string[] | null>(null);
  const { status, settingsLoaded } = state;
  const selectedGroupId = state.settings.lastGroupId;
  useEffect(() => {
    if (status === null) return;
    const ids = status.groups.map((group) => group.id);
    const next = groupAfterStatus(seenGroupIds.current, ids, selectedGroupId, settingsLoaded);
    seenGroupIds.current = ids;
    if (next === undefined) return;
    if (next !== null) {
      // 사용자가 고른 것이 아니라 상태를 따라가는 것이다: 선택·lastGroupId 만 옮기고 사용자가 보던 프로젝트(lastProjectId)는 그대로 둔다.
      dispatch({ type: 'groupFollowed', groupId: next });
      persistSettings({ lastGroupId: next });
      return;
    }
    dispatch({ type: 'groupGone' });
    persistSettings({ lastGroupId: null });
  }, [status, settingsLoaded, selectedGroupId, actions]);

  return (
    <AppStateContext.Provider value={state}>
      <AppActionsContext.Provider value={actions}>{props.children}</AppActionsContext.Provider>
    </AppStateContext.Provider>
  );
}
