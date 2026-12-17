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
  DockLayout,
  DropEdge,
  GraphPiApi,
  HarnessSnapshot,
  InspectorTab,
  IpcChannel,
  IpcRequest,
  IpcResult,
  ListFilter,
  PiSession,
  PushEvent,
  Selection,
  Settings,
  ViewId,
  WorktreeChangesMap,
  WorktreeSnapshot,
} from '../../../shared/contract/index.ts';
import { DEFAULT_SETTINGS } from '../../../shared/contract/app.ts';
import { acceptsHarnessPush } from './harness-push.ts';
import { withDirtyMap } from './dirty-worktrees.ts';
import { projectIdOfGroup } from './project-tree.ts';
import { selectedProjectId } from './projects.ts';
import { groupAfterStatus, groupAtStartup, withAutoSelectedGroup, withoutSelectedGroup } from './selected-group.ts';
import { settingsAfterLoad, viewAtStartup } from './start-view.ts';
import type { BotsRoomView, RoleModels } from '../../../shared/contract/bots.ts';
import { EMPTY_DOCK_LAYOUT, EMPTY_WORKTREE_SNAPSHOT } from '../../../shared/contract/index.ts';
import {
  activateTab,
  closeOtherTabs,
  closeTab,
  moveTab,
  openSession,
  pruneSessions,
  setRatio,
  splitTab,
} from '../terminal/layout-tree.ts';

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
  worktrees: WorktreeSnapshot;
  /** 오른쪽 터미널 도크 분할 트리. 탭이 없으면 root 가 null 이다. */
  dock: DockLayout;
  /** layout:get 결과를 한 번 받았는지. 그 전에는 저장하지 않는다. */
  dockLoaded: boolean;
  /** 선택된 그룹 워크트리의 미커밋 표시(푸시 `worktree-changes`, 후속-미커밋표시). 그룹별 전체 맵이다. */
  worktreeChanges: Record<string, WorktreeChangesMap>;
  sessionsByGroup: Record<string, PiSession[]>;
  /** 프로젝트 폴더에서 도는 봇 질의자. 그룹에 속하지 않아 따로 둔다(질의자세션 2단계). */
  projectSessions: Record<string, PiSession[]>;
  harness: HarnessSnapshot | null;
  selection: Selection;
  banner: Banner | null;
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
  /** 창 닫기 동작을 `매번 묻기`로 되돌린다(결정 100). 성공하면 null, 실패하면 사유. */
  resetCloseAction(): Promise<string | null>;
  /** 지금 보이는 배너(`kind`)만 닫는다. main 이 닫은 배너를 기억하고 다른 문제의 배너는 그대로 보인다. */
  dismissBanner(kind: BannerKind): void;
  /** 대화 화면으로 옮기고 세션 터미널 탭을 연다(같은 세션이 이미 있으면 그 탭을 활성화한다). */
  viewTerminal(sessionId: string): void;
  /** 지금 대화 화면의 포커스 leaf 에 터미널 탭을 연다. */
  openTerminalTab(sessionId: string): void;
  closeTerminalTab(leafId: string, sessionId: string): void;
  closeOtherTerminalTabs(leafId: string, sessionId: string): void;
  activateTerminalTab(leafId: string, sessionId: string): void;
  splitTerminalTab(leafId: string, sessionId: string, dir: 'row' | 'col'): void;
  moveTerminalTab(fromLeafId: string, sessionId: string, toLeafId: string, edge: DropEdge): void;
  focusTerminalLeaf(leafId: string): void;
  setTerminalRatio(splitId: string, ratio: number): void;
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
  | { type: 'worktrees'; snapshot: WorktreeSnapshot }
  | { type: 'dockLoaded'; layout: DockLayout }
  | { type: 'dockOpen'; sessionId: string }
  | { type: 'dockClose'; leafId: string; sessionId: string }
  | { type: 'dockCloseOthers'; leafId: string; sessionId: string }
  | { type: 'dockActivate'; leafId: string; sessionId: string }
  | { type: 'dockSplit'; leafId: string; sessionId: string; dir: 'row' | 'col' }
  | { type: 'dockMove'; fromLeafId: string; sessionId: string; toLeafId: string; edge: DropEdge }
  | { type: 'dockFocus'; leafId: string }
  | { type: 'dockRatio'; splitId: string; ratio: number }
  | { type: 'dockPrune'; sessionIds: string[] }
  | { type: 'worktreeChanges'; groupId: string; changes: WorktreeChangesMap }
  | { type: 'sessions'; groupId: string; sessions: PiSession[] }
  | { type: 'projectSessions'; projectId: string; sessions: PiSession[] }
  | { type: 'harness'; groupId: string; snapshot: HarnessSnapshot }
  | { type: 'selection'; selection: Selection }
  | { type: 'banner'; banner: Banner | null }
  | { type: 'bots'; projectId: string }
  | { type: 'room'; projectId: string; room: BotsRoomView }
  | { type: 'roomOpen' };

const INITIAL_STATE: AppState = {
  status: null,
  settings: DEFAULT_SETTINGS,
  settingsLoaded: false,
  startupLoaded: false,
  worktrees: EMPTY_WORKTREE_SNAPSHOT,
  dock: EMPTY_DOCK_LAYOUT,
  dockLoaded: false,
  worktreeChanges: {},
  sessionsByGroup: {},
  projectSessions: {},
  harness: null,
  selection: { kind: 'none' },
  banner: null,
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
    case 'worktrees':
      return { ...state, worktrees: action.snapshot };
    case 'dockLoaded':
      return { ...state, dock: action.layout, dockLoaded: true };
    case 'dockOpen':
      return { ...state, dock: openSession(state.dock, action.sessionId) };
    case 'dockClose':
      return { ...state, dock: closeTab(state.dock, action.leafId, action.sessionId) };
    case 'dockCloseOthers':
      return { ...state, dock: closeOtherTabs(state.dock, action.leafId, action.sessionId) };
    case 'dockActivate':
      return { ...state, dock: activateTab(state.dock, action.leafId, action.sessionId) };
    case 'dockSplit':
      return { ...state, dock: splitTab(state.dock, action.leafId, action.sessionId, action.dir) };
    case 'dockMove':
      return { ...state, dock: moveTab(state.dock, action.fromLeafId, action.sessionId, action.toLeafId, action.edge) };
    case 'dockFocus':
      return { ...state, dock: { ...state.dock, focusedLeaf: action.leafId } };
    case 'dockRatio':
      return { ...state, dock: setRatio(state.dock, action.splitId, action.ratio) };
    case 'dockPrune': {
      const gone = new Set(action.sessionIds);
      return { ...state, dock: pruneSessions(state.dock, (sessionId) => !gone.has(sessionId)) };
    }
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

function pushToAction(event: PushEvent): Action | null {
  // 프로젝트 진행·터미널 입출력·이어하기 진행·창 닫기 요청은 화면 컴포넌트가 직접 다룬다(전역 상태와 무관).
  if (
    event.type === 'project-progress' ||
    event.type === 'terminal-data' ||
    event.type === 'terminal-exit' ||
    event.type === 'resume-progress' ||
    event.type === 'app-close-ask'
  ) {
    return null;
  }
  switch (event.type) {
    case 'status':
      return { type: 'status', status: event.status };
    case 'worktrees':
      return { type: 'worktrees', snapshot: event.snapshot };
    case 'sessions':
      return { type: 'sessions', groupId: event.groupId, sessions: event.sessions };
    case 'project-sessions':
      return { type: 'projectSessions', projectId: event.projectId, sessions: event.sessions };
    case 'harness':
      return { type: 'harness', groupId: event.groupId, snapshot: event.snapshot };
    case 'bots':
      return { type: 'bots', projectId: event.projectId };
    case 'worktree-changes':
      return { type: 'worktreeChanges', groupId: event.groupId, changes: event.changes };
    case 'auth-event':
      // 로그인 진행 이벤트는 설정 > 로그인 탭이 직접 구독해 다룬다.
      return null;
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

  // 지연 저장이 같은 값(방금 복원한 레이아웃)을 다시 보내지 않게 마지막 저장 값을 기억한다.
  const savedDock = useRef<string | null>(null);
  // 목록에서 사라진 세션만 골라 탭을 정리한다. 아직 읽지 않은 그룹의 탭은 건드리지 않는다.
  const knownSessionIds = useRef<Set<string>>(new Set());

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
        const [status, settings, dirty, snapshot, restoredDock] = await Promise.all([
          tryInvoke(client, 'app:status', undefined),
          tryInvoke(client, 'app:settings:get', undefined),
          // 앱을 다시 켜면 main 이 들고 있는 마지막 맵으로 첫 화면을 바로 그린다(결정 D5).
          tryInvoke(client, 'worktree:changes-state', undefined),
          tryInvoke(client, 'worktrees:snapshot', undefined),
          tryInvoke(client, 'layout:get', undefined),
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
        if (snapshot !== null) dispatch({ type: 'worktrees', snapshot });
        const layout = restoredDock ?? EMPTY_DOCK_LAYOUT;
        savedDock.current = JSON.stringify(layout);
        dispatch({ type: 'dockLoaded', layout });
        if (dirty !== null && dirty.groupId !== null) dispatch({ type: 'worktreeChanges', groupId: dirty.groupId, changes: dirty.changes });
      } finally {
        // 읽기에 실패해도 본문을 그린다(빈 화면으로 두지 않는다). 위 dispatch 와 같은 동기 블록이라 React 가 한 번에 그린다.
        if (alive) dispatch({ type: 'startupLoaded' });
      }
    };
    void load();
    const unsubscribe = client.subscribe((event: PushEvent) => {
      const action = pushToAction(event);
      if (action !== null) dispatch(action);
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  // 도크 트리는 바뀐 뒤 300ms 조용히 저장한다. 복원 전에는 쓰지 않는다.
  useEffect(() => {
    if (!state.dockLoaded) return;
    const serialized = JSON.stringify(state.dock);
    if (savedDock.current === serialized) return;
    const client = readApi();
    if (client === null) return;
    const timer = setTimeout(() => {
      savedDock.current = serialized;
      void tryInvoke(client, 'layout:set', state.dock);
    }, 300);
    return () => clearTimeout(timer);
  }, [state.dock, state.dockLoaded]);

  // 그룹·프로젝트 목록이 갱신되면 이번에 사라진 세션의 탭만 지운다(삭제된 세션 정리).
  useEffect(() => {
    const current = new Set<string>();
    for (const list of Object.values(state.sessionsByGroup)) {
      for (const session of list) current.add(session.id);
    }
    for (const list of Object.values(state.projectSessions)) {
      for (const session of list) current.add(session.id);
    }
    const gone = [...knownSessionIds.current].filter((sessionId) => !current.has(sessionId));
    knownSessionIds.current = current;
    if (gone.length > 0) dispatch({ type: 'dockPrune', sessionIds: gone });
  }, [state.projectSessions, state.sessionsByGroup]);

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
      resetCloseAction: async () => {
        const client = readApi();
        if (client === null) return '앱 API 를 사용할 수 없습니다';
        try {
          const saved = await client.invoke('app:settings:set', { closeAction: 'ask' });
          dispatch({ type: 'patchSettings', patch: { closeAction: saved.closeAction } });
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
      viewTerminal: (sessionId) => {
        pickedView.current = 'chat';
        dispatch({ type: 'patchSettings', patch: { view: 'chat' } });
        persistSettings({ view: 'chat' });
        dispatch({ type: 'dockOpen', sessionId });
      },
      openTerminalTab: (sessionId) => {
        dispatch({ type: 'dockOpen', sessionId });
      },
      closeTerminalTab: (leafId, sessionId) => {
        dispatch({ type: 'dockClose', leafId, sessionId });
      },
      closeOtherTerminalTabs: (leafId, sessionId) => {
        dispatch({ type: 'dockCloseOthers', leafId, sessionId });
      },
      activateTerminalTab: (leafId, sessionId) => {
        dispatch({ type: 'dockActivate', leafId, sessionId });
      },
      splitTerminalTab: (leafId, sessionId, dir) => {
        dispatch({ type: 'dockSplit', leafId, sessionId, dir });
      },
      moveTerminalTab: (fromLeafId, sessionId, toLeafId, edge) => {
        dispatch({ type: 'dockMove', fromLeafId, sessionId, toLeafId, edge });
      },
      focusTerminalLeaf: (leafId) => {
        dispatch({ type: 'dockFocus', leafId });
      },
      setTerminalRatio: (splitId, ratio) => {
        dispatch({ type: 'dockRatio', splitId, ratio });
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
