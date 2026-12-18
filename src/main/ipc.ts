import { randomUUID } from 'node:crypto';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type {
  AnswerQuestionRequest,
  AppStatus,
  BotsRoomRequest,
  BotsSendRequest,
  CreateWorktreeRequest,
  CloseChoiceRequest,
  CreateWorktreeResult,
  DeleteGroupRequest,
  GroupDeletePreviewRequest,
  HarnessAvailability,
  HarnessSnapshot,
  MutationResult,
  PushEvent,
  RefCandidate,
  RemoveWorktreeRequest,
  ResumeReport,
  SendMode,
  SendResult,
  Settings,
  Project,
  StartSessionRequest,
  StartSessionResult,
  WorktreeChangesRequest,
  WorktreeChangesResult,
  WorktreeChangesStateResult,
} from '../shared/contract/index.ts';
import { EVT_CHANNEL, type IpcChannel, type IpcRequest, type IpcResult } from '../shared/contract/index.ts';
import type { HarnessRecord, QuestionRecord } from '../shared/contract/harness.ts';
import type { PiSession } from '../shared/contract/pi.ts';
import type { WorktreeSnapshot } from '../shared/contract/worktrees.ts';
import type { DockLayout } from '../shared/contract/terminal-layout.ts';
import {
  ROLE_RESOURCES_CHANNELS,
  VERIFY_CHANNELS,
  type RoleResourceList,
  type RoleResourcesSaveResult,
  type RoleResourcesSnapshot,
  type VerifyAddResult,
  type VerifyListResult,
  type VerifyRemoveResult,
} from '../shared/contract/harness.ts';
import { addEntry, listEntries, removeEntry, VerifyAllowlistError } from '../../packages/harness/src/verify/allowlist.ts';
import { ROLE_SLOTS, type RoleSlot } from '../shared/contract/bots.ts';
import { ROLE_DEFINITIONS } from './roles/definitions.ts';
import { scanInstalledResources } from './roles/installed.ts';
import { loadRoleResources, saveRoleResources } from './roles/resources.ts';
import type { AuthEventPayload, AuthLoginResult, AuthProvidersResult } from '../shared/contract/auth.ts';
import { createFileAuthService } from './auth/auth-service.ts';
import { ownedWorktrees } from '../shared/owned-worktrees.ts';
import { tokenizeRefs } from '../shared/refs/tokenize.ts';
import { runPendingAudits } from './harness/audit-run.ts';
import { runVerify } from './harness/verify.ts';
import { groupScope, launchRoleSession, userResumeCommand, LAUNCH_SHELL } from './pi/launch.ts';

/** 감사 세션을 띄울 때 쓰는 모델. */
import { stateFile, rootDir, dataDir, defaultProjectFolder, wikiDir } from './paths.ts';
import { groupWikiDir } from '../../packages/harness/src/paths.ts';
import { hasActiveWikiPages, isReflected } from '../../packages/harness/src/wiki/store.ts';
import { planHub } from './pi/hub.ts';
import { claimLaunchedSessions, isLaunchExpired, type UserLaunch } from './pi/claim.ts';
import { hubWorktreeRemover, ownedWorktreeName, runCommands, worktreeChangesFor } from './harness/commands.ts';
import type { LooseGroupCleanup } from './projects/loose-cleanup.ts';
import { removeGroupWorktree } from './projects/worktree-remove.ts';
import { worktreeChanges } from './git/worktree-changes.ts';
import { createDirtyPoller, dirtyPollIntervalMs, type DirtyTarget } from './git/dirty-poller.ts';
import { answerResumeFailedMessage } from './bots/messages.ts';
import type { RoleResumer } from './bots/resume.ts';
import { createBotsService } from './bots/service.ts';
import { botsServiceDeps } from './bots/wire.ts';
import { botSessionName } from '../shared/bots/names.ts';
import type { CreateCommandDeps } from './harness/create-commands.ts';
import { resumePrompt } from './harness/resume.ts';
import { answeredQuestion, pendingSiblings } from './harness/question-records.ts';
import { deliverBatch } from './pi/deliver.ts';
import { listPiModels } from './pi/models.ts';
import { buildCandidates } from './refs/candidates.ts';
import { createRef, refTarget } from './refs/create.ts';
import { resolveTokens, promptWithRefs } from './refs/resolve.ts';
import { sessionTerminalOf, type GroupRecord, type GroupStore } from './state/groups.ts';
import type { ProjectStore } from './state/projects.ts';
import { createBannerTracker } from './state/banner.ts';
import type { ModelWire } from './wiki/model-wire.ts';
import { createHarnessWatch } from './state/harness-watch.ts';
import { createQuestionCounts, visibleQuestions } from './state/question-counts.ts';
import { deleteProject, previewProjectDelete } from './projects/delete.ts';
import type { DeleteProjectDeps } from './projects/delete.ts';
import type { GroupEditor } from './projects/group-edit.ts';
import { previewGroupDelete } from './projects/group-delete-preview.ts';
import type { ProjectHub } from './projects/hub.ts';
import type { ProjectService } from './projects/service.ts';
import {
  createChangeGate,
  createExclusiveRunner,
  excludedSessionIds,
  isGroupPaused,
  pumpGroupIds,
  shouldEnsureHub,
} from './state/pump-targets.ts';
import type { PiService } from './pi/index.ts';
import type { WorktreeService } from './worktree-service.ts';
import type { TerminalManager, TerminalInfo } from './terminal/manager.ts';
import { isNotWritableError, isStaleHandleError } from './terminal/manager.ts';
import type { TerminalLayoutStore } from './state/terminal-layout.ts';
import type { SettingsStore } from './state/store.ts';

/**
 * 하네스 CLI 경로. 앱과 같은 체크아웃에 있으므로 app.getAppPath() 기준 상대 경로를 쓴다.
 * 허브 지시문과 메시지 답장 명령이 같은 경로를 알려야 한다 — 두 곳에 적지 않는다.
 */
export const harnessCliPath = (): string => join(app.getAppPath(), 'packages/harness/src/cli.ts');

/**
 * 위키 쓰기 가드 확장 경로. 지식 관리자가 아닌 역할의 pi 실행 인자에 `-e` 로 들어간다(ADR-0016 D4).
 * `harnessCliPath` 와 같은 이유로 app.getAppPath() 기준 상대 경로를 쓴다.
 */
export const wikiGuardPath = (): string => join(app.getAppPath(), 'packages/harness/src/wiki/guard.ts');

export type IpcDeps = {
  groups: GroupStore;
  projects: ProjectStore;
  /** 프로젝트 만들기·편집·봇 시작(단위 13). */
  projectService: ProjectService;
  /** 프로젝트 그룹 허브 재시작(결정 43). */
  projectHub: ProjectHub;
  /** 프로젝트 삭제(단위 14). 실제 조회·집행 의존성은 projects/delete-wire.ts. */
  projectDelete: DeleteProjectDeps;
  /** 그룹 이동·편집(단위 14). */
  groupEditor: GroupEditor;
  /** 시작 시 자동 삭제(프로젝트에 속하지 않은 그룹). */
  looseCleanup: LooseGroupCleanup;
  /** 앱이 기록한 봇·허브·역할 세션을 같은 세션 id 로 다시 띄운다(단위 16, Q-A6). */
  resumer: RoleResumer;
  /** 앱 재시작 직후 자동 이어하기 상태·재시도(결정 100). */
  autoResume: { report(): ResumeReport; retry(sessionId: string): Promise<MutationResult> };
  /** 창 닫기 대화상자가 고른 동작(트레이로 숨기기·종료). */
  closeChoice(request: CloseChoiceRequest): Promise<MutationResult>;
  settings: SettingsStore;
  worktrees: WorktreeService;
  terminals: TerminalManager;
  layout: TerminalLayoutStore;
  pi: PiService;
  /** 임베딩 모델 다운로드 배너·시작. */
  modelWire: ModelWire;
  /** 프로젝트 범위 create-group·create-session 실행과 프로젝트 소속 검사(단위 15). */
  createCommands: CreateCommandDeps;
  harness: {
    readSnapshot(groupId: string): Promise<HarnessSnapshot>;
    /** 프로젝트 범위 상태(봇의 create-group 요청 등). */
    readProjectSnapshot(projectId: string): Promise<HarnessSnapshot>;
    appendProject(projectId: string, record: HarnessRecord): Promise<void>;
    /** 전이 레코드(질문 응답·에이전트 메시지)를 같은 상태 파일에 append 한다. 같은 id 는 마지막이 이긴다. */
    append(groupId: string, record: HarnessRecord): Promise<void>;
  };
};

type SessionRef = { groupId: string; worktreeId: string | null };

export function registerIpc(deps: IpcDeps): { dispose: () => void; pushStatus: () => Promise<void> } {
  const { groups, projects, projectService, projectHub, projectDelete, groupEditor, looseCleanup, resumer, autoResume, closeChoice, createCommands, settings, worktrees, terminals, layout, pi, harness, modelWire } = deps;
  const sessions = new Map<string, SessionRef>();
  /** 앱이 띄운 사용자 세션 실행 중 아직 세션과 짝짓지 못한 것. 앱을 다시 켜면 비워진다. */
  let userLaunches: UserLaunch[] = [];
  /** 배너 판정과 닫은 배너 기억(UX-02). 앱을 다시 켜면 비워진다. */
  const banners = createBannerTracker();
  /** 마지막으로 만든 상태의 하네스 판정. 고른 그룹의 판정이 달라지면 상태를 다시 민다(상태 파일이 생기거나 사라질 때). */
  const harnessWatch = createHarnessWatch();
  /** git 명령은 짧게 끊는다 — 감사 시작이 멈추면 pump 전체가 밀린다. */
  /** 로그인 서비스. 앱 프로세스에서 ModelRuntime 을 하나 만들고 런처와 같은 auth.json 을 공유한다(설계 §3-2). */
  let authFailure: string | null = null;
  const authReady = createFileAuthService({
    authPath: join(dataDir(), 'pi', 'auth.json'),
    modelsPath: join(dataDir(), 'pi', 'models.json'),
    openExternal: (url) => shell.openExternal(url),
  }).then(
    (service) => service,
    (error: unknown) => {
      authFailure = error instanceof Error ? error.message : String(error);
      console.error('[auth]', error);
      return null;
    },
  );
  const execFileGit = (args: readonly string[], cwd: string): Promise<{ stdout: string }> =>
    new Promise((resolve, reject) => {
      execFile('git', [...args], { cwd, timeout: 15_000, windowsHide: true }, (error, stdout) => {
        if (error === null) resolve({ stdout });
        else reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  const unsubscribers: Array<() => void> = [];

  const push = (event: PushEvent): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(EVT_CHANNEL, event);
    }
  };

  // ── 미커밋 표시 폴링(후속-미커밋표시, 결정 D1~D5) ─────────────────
  /** 지금 화면에 보이는 그룹의 워크트리. 그룹이 없으면 null 이라 git 을 부르지 않는다(결정 D2). */
  const dirtyTarget = (): DirtyTarget | null => {
    const groupId = settings.get().lastGroupId;
    if (groupId === null) return null;
    const group = groups.get(groupId);
    if (group === null) return null;
    const rows = ownedWorktrees(worktrees.get().worktrees, group);
    return { groupId, worktrees: new Map(rows.map((row) => [row.id, row.path])) };
  };

  /** 앱이 끝날 때 돌던 미커밋 조회 git 을 끝낸다. 남은 git 이 워크트리 폴더를 붙잡아 지우지 못하게 하지 않도록. */
  const dirtyAbort = new AbortController();
  const dirtyPoller = createDirtyPoller({
    target: dirtyTarget,
    read: (path) => worktreeChanges(path, undefined, dirtyAbort.signal),
    push: (sent) => {
      if (!dirtyAbort.signal.aborted) push({ type: 'worktree-changes', groupId: sent.groupId, changes: sent.changes });
    },
  });
  const dirtyTimer = setInterval(() => {
    void dirtyPoller.tick();
  }, dirtyPollIntervalMs(process.env.GP_DIRTY_POLL_MS));
  dirtyTimer.unref();
  // 첫 화면과 그룹 전환은 기다리지 않고 바로 훑는다. 폴링 중이면 끝난 직후 한 번 더 훑는다.
  void dirtyPoller.tick();

  /** 자동 삭제 대상으로 남은 그룹(미룬 그룹 포함)은 숨긴다: 사이드바·첫 실행 판단·질문 수·펌프가 보는 그룹은 이 목록이다. */
  const liveGroups = (): GroupRecord[] => {
    const pending = new Set(looseCleanup.pendingIds());
    return pending.size === 0 ? groups.list() : groups.list().filter((group) => !pending.has(group.id));
  };

  /** 삭제 중인 프로젝트의 그룹은 전달·실행·허브 재생성이 건너뛴다(검토 H6). */
  const isPaused = (groupId: string): boolean => {
    const group = groups.get(groupId);
    return group !== null && isGroupPaused(group, projects.list());
  };

  /** 그룹 계보에서 뺄 세션: 프로젝트의 봇 세션은 모든 그룹 폴더의 상위에서 돌아 허브로 오인된다(검토 B2). */
  const excludedFor = (groupId: string): string[] => {
    const group = groups.get(groupId);
    return group === null ? [] : excludedSessionIds(group, projects.list());
  };

  const rootsOf = (groupId: string): string[] => {
    const group = groups.get(groupId);
    if (group === null) return [];
    const worktrees = group.worktreeIds
      .map((id) => group.worktreePaths[id] ?? '')
      .filter((path) => path !== '');
    // 허브 세션은 그룹 폴더에서 돈다. 이 경로를 빼면 보드에 허브 카드가 아예 뜨지 않는다.
    return group.hubCwd === '' ? worktrees : [...worktrees, group.hubCwd];
  };

  /** 세션이 쓰는 PTY 터미널을 찾는다(역할 세션 기록 → 허브 → 워크트리, `sessionTerminalOf`). 세션의 `worktreeId` 는 cwd 경로다. */
  const terminalIdFor = (groupId: string, session: { id: string; worktreeId: string | null }): string | null => {
    const group = groups.get(groupId);
    return group === null ? null : sessionTerminalOf(group, session);
  };

  /** 그룹 기록의 역할을 세션에 붙인다(표시용). 프로젝트 봇처럼 그룹이 아닌 범위에서는 `null` 이다. */
  const withRoles = <T extends PiSession>(groupId: string, list: T[]): T[] => {
    const roles = groups.get(groupId)?.sessionRoles ?? {};
    for (const session of list) session.role = roles[session.id] ?? null;
    return list;
  };

  /** 프로젝트 봇이 만든 질의자 기록(질의자세션 2단계). 세션 id 로 프로젝트를 찾는다. */
  const projectQueryOf = (sessionId: string): { project: Project; name: string; terminalId: string | null } | null => {
    for (const project of projects.list()) {
      const entry = project.querySessions[sessionId];
      if (entry !== undefined) return { project, name: entry.name, terminalId: entry.terminalId };
    }
    return null;
  };

  /** 프로젝트 폴더 스캔에서 앱이 기록한 질의자만 골라 그룹 없는 세션 모양으로 만든다. */
  const projectQuerierSessions = (project: Project, list: readonly PiSession[]): PiSession[] =>
    list.flatMap((session) => {
      const entry = project.querySessions[session.id];
      // 이름은 `querySessions` 가 정본이다 — 세션 파일 제목이 아니라 `Bot/<이름>` 이 사이드바·대화·인스펙터에 보인다.
      if (entry === undefined) return [];
      return [{ ...session, title: botSessionName(entry.name), groupId: '', projectId: project.id, role: 'querier' as const, isHub: false }];
    });

  /** Bots 방(프로젝트 단위 대화)의 합성·전송·전달. 프로젝트 범위 메시지의 유일한 전달자다. */
  const botsService = createBotsService(
    botsServiceDeps({
      projects,
      groups,
      terminals,
      resumer,
      harness,
      groupSessions: async (groupId, fresh) =>
        (
          await pi.sessions(groupId, rootsOf(groupId), groups.get(groupId)?.hubSessionId ?? null, excludedFor(groupId), {
            reuseScan: !fresh,
          })
        ).sessions,
      projectSessions: async (projectId, fresh) => {
        const project = projects.get(projectId);
        if (project === null) return [];
        return (await pi.sessions(projectId, [project.folder], project.botSessionId, [], { reuseScan: !fresh })).sessions;
      },
      terminalIdFor,
      cliPath: harnessCliPath,
    }),
  );

  /** 그룹별 전달 진행 표시. 스냅샷 조회와 세션 갱신이 겹치면 같은 메시지를 두 번 보내게 된다. */
  const delivering = new Set<string>();

  /**
   * 대기 중인 에이전트 메시지를 받는 세션에 전달한다(수용기준 24·25).
   * 판정(어디로 보낼지)과 순서는 `deliverBatch`(`planDelivery`·`settled`)가 하고 여기서는 읽기·push·재진입 방지만 한다.
   */
  const deliverMessages = async (groupId: string): Promise<void> => {
    if (isPaused(groupId) || delivering.has(groupId)) return;
    // 모든 그룹은 프로젝트에 속한다(ADR-0014). 프로젝트가 없는 기록(자동 삭제 전의 옛 그룹)에는 보내지 않는다.
    const projectId = groups.get(groupId)?.projectId ?? null;
    if (projectId === null) return;
    delivering.add(groupId);
    try {
      const snapshot = await harness.readSnapshot(groupId);
      const pending = snapshot.messages.filter((message) => message.status === 'pending');
      if (pending.length === 0) return;

      const live = await pi.sessions(groupId, rootsOf(groupId), groups.get(groupId)?.hubSessionId ?? null, excludedFor(groupId));
      // 전달 순서는 시나리오(scripts/scenario-roles.mjs)와 같은 `deliverBatch` 가 정한다. 여기서는 터미널·재개·기록만 잇는다.
      await deliverBatch({
        groupId,
        hubSessionId: groups.get(groupId)?.hubSessionId ?? null,
        cliPath: harnessCliPath(),
        snapshot,
        pending,
        sessions: live.sessions,
        terminalIdFor: (session) => terminalIdFor(groupId, session),
        sendPrompt: (terminalId, text) => terminals.sendPrompt(terminalId, text),
        resume: (resumeInput) => resumer.resume({ projectId, ...resumeInput }),
        append: async (record) => {
          await harness.append(groupId, record);
        },
      });

      // 전달·실패가 두 채팅에 바로 보여야 하므로 전이가 끝난 스냅샷을 민다.
      await pushHarness(groupId);
      push({ type: 'bots', projectId });
    } finally {
      delivering.delete(groupId);
    }
  };

  const availability = async (groupId: string | null): Promise<HarnessAvailability> => {
    if (groupId === null) return 'missing';
    const snapshot = await harness.readSnapshot(groupId);
    return snapshot.availability;
  };

  /**
   * 수용기준 18: 허브가 남긴 command 레코드를 실행한다.
   * 확인 대화상자가 없으므로 판정(planCommand)이 거부 사유를 남기고, 실행 실패도 기록으로 남긴다.
   */
  // 펌프와 스냅샷 핸들러가 동시에 돌 수 있다. 같은 요청을 두 번 실행하지 않도록 그룹별로 잠근다.
  const runningCommands = new Set<string>();
  const deliverCommands = async (groupId: string): Promise<void> => {
    if (isPaused(groupId) || runningCommands.has(groupId)) return;
    runningCommands.add(groupId);
    try {
      await executePendingCommands(groupId);
    } finally {
      runningCommands.delete(groupId);
    }
  };

  /** 프로젝트 범위 요청(봇의 create-group)을 실행한다. 삭제 중인 프로젝트는 건너뛰지 않고 실패 기록으로 남긴다(H6). */
  const runningProjectCommands = new Set<string>();
  const deliverProjectCommands = async (projectId: string): Promise<void> => {
    if (runningProjectCommands.has(projectId)) return;
    runningProjectCommands.add(projectId);
    try {
      const snapshot = await harness.readProjectSnapshot(projectId);
      const pending = snapshot.commands.filter((record) => record.status === 'pending');
      if (pending.length === 0) return;
      const unsupported = (action: string): string => `프로젝트 범위에서는 create-group 만 쓸 수 있습니다: ${action}`;
      const executed = await runCommands(
        pending,
        { worktreeName: () => null, terminalForSession: () => null },
        {
          removeWorktree: async (id) => ({ ok: false, error: unsupported(id) }),
          closeTerminal: async (id) => ({ ok: false, error: unsupported(id) }),
          renameWorktree: async () => undefined,
          renameSession: async () => undefined,
          append: (record) => harness.appendProject(projectId, record),
          create: createCommands,
        },
      );
      if (executed > 0) push({ type: 'status', status: await statusOf() });
    } finally {
      runningProjectCommands.delete(projectId);
    }
  };

  const executePendingCommands = async (groupId: string): Promise<void> => {
    const snapshot = await harness.readSnapshot(groupId);
    const pending = snapshot.commands.filter((record) => record.status === 'pending');
    if (pending.length === 0) return;
    const group = groups.get(groupId);
    if (group === null) return;
    const rows = worktrees.get().worktrees;
    const terminalForSession = (sessionId: string): string | null => {
      const session = sessions.get(sessionId) ?? null;
      if (session === null) return null;
      // 세션 기록 → 허브 → 워크트리 순(`sessionTerminalOf`). 같은 워크트리의 세션끼리도 섞이지 않는다.
      return terminalIdFor(groupId, { id: sessionId, worktreeId: session.worktreeId });
    };
    const executed = await runCommands(
      pending,
      {
        worktreeName: ownedWorktreeName(group.worktreeIds, rows),
        terminalForSession,
      },
      {
        removeWorktree: hubWorktreeRemover(worktrees, groups),
        closeTerminal: async (terminalId) => await terminals.close(terminalId),
        renameWorktree: (worktreeId, name) => groups.setAlias('worktree', worktreeId, name),
        renameSession: (sessionId, name) => groups.setAlias('session', sessionId, name),
        append: async (record) => {
          await harness.append(groupId, record);
        },
        create: createCommands,
      },
    );
    if (executed > 0) {
      await pushHarness(groupId);
      // 이름 변경은 그룹 파일 별칭이라, 상태를 다시 밀지 않으면 렌더러가 옛 이름을 계속 그린다.
      push({ type: 'status', status: await statusOf() });
    }
  };

  const statusOf = async (): Promise<AppStatus> => {
    const selectedGroupId = settings.get().lastGroupId;
    const harnessState = await availability(selectedGroupId);
    harnessWatch.record(selectedGroupId, harnessState);
    const service = await authReady;
    return {
      groups: liveGroups().map((group) => ({
        id: group.id,
        name: group.name,
        note: group.note,
        projectId: group.projectId,
        worktreeNames: group.worktreeNames,
        sessionNames: group.sessionNames,
        worktreeIds: group.worktreeIds,
        hubCwd: group.hubCwd,
      })),
      projects: projects.list(),
      harness: harnessState,
      pendingQuestions: questionCounts.snapshot(liveGroups(), projects.list()),
      banner:
        banners.pick({
          selectedGroupId,
          groupIds: liveGroups().map((group) => group.id),
          harness: harnessState,
          looseRemoved: looseCleanup.summary(),
          loginRequired: service !== null && !service.hasAnyLoggedIn(),
        }) ?? modelWire.banner(),
    };
  };

  /** 질문 대기 수(AI-04). 모든 그룹·프로젝트 상태 파일의 `pending` 질문을 센다 — 렌더러가 그룹마다 스냅샷을 읽지 않는다. */
  const questionCounts = createQuestionCounts();
  /** 바뀐 수를 화면에 알린다. 상태가 같으면 다시 밀지 않는다. */
  const pushStatusIf = async (changed: boolean): Promise<void> => {
    if (changed) push({ type: 'status', status: await statusOf() });
  };
  /** 그룹 스냅샷을 밀고, 질문 대기 수나 고른 그룹의 하네스 판정이 바뀌었으면 상태도 한 번 민다. 그룹 스냅샷을 미는 모든 곳이 이것을 쓴다. */
  const pushHarness = async (groupId: string): Promise<void> => {
    const ticket = questionCounts.beginGroup(groupId);
    const snapshot = await harness.readSnapshot(groupId);
    push({ type: 'harness', groupId, snapshot });
    const countChanged = questionCounts.setGroup(groupId, visibleQuestions(snapshot), ticket);
    const harnessChanged = harnessWatch.changed(settings.get().lastGroupId, groupId, snapshot.availability);
    await pushStatusIf(countChanged || harnessChanged);
  };
  /** 프로젝트 상태 파일(봇의 질문)의 수를 다시 읽는다. 읽기가 던지면 호출부가 알 수 있게 그대로 던진다. */
  const refreshProjectQuestions = async (projectId: string): Promise<void> => {
    const ticket = questionCounts.beginProject(projectId);
    const snapshot = await harness.readProjectSnapshot(projectId);
    await pushStatusIf(questionCounts.setProject(projectId, snapshot.questions, ticket));
  };

  const handle = <K extends IpcChannel>(
    channel: K,
    fn: (request: IpcRequest<K>) => Promise<IpcResult<K>> | IpcResult<K>,
  ): void => {
    ipcMain.handle(channel, async (_event, request: IpcRequest<K>) => fn(request));
  };

  const candidates = async (groupId: string): Promise<RefCandidate[]> =>
    buildCandidates({ snapshot: worktrees.get(), groupRoots: rootsOf(groupId), head: '' });

  /** 그룹별 허브 재생성 시도 시각. planHub 의 재시도 간격에 쓴다. */
  const hubAttempts = new Map<string, string>();

  /** 수용기준 15: 허브 세션이 사라지면 기록된 세션 id 로 허브를 다시 시작한다(결정 35·43). */
  const ensureHub = async (groupId: string, active: PiSession[]): Promise<void> => {
    const group = groups.get(groupId);
    if (group === null) return;
    const plan = planHub({
      hubCwd: group.hubCwd,
      hubSessionId: group.hubSessionId,
      hubTerminalId: group.hubTerminalId,
      sessions: active,
      now: Date.now(),
      lastAttemptAt: hubAttempts.get(groupId) ?? null,
    });
    if (plan.action !== 'launch') return;
    hubAttempts.set(groupId, new Date().toISOString());
    // 결정 43: 허브는 기록된 세션 id 로 다시 시작한다(세션 파일이 있으면 이어서, 없으면 같은 id 로 새로).
    await projectHub.relaunch(groupId);
  };

  // 같은 세션 목록을 3초마다 다시 보내지 않는다. 렌더러는 그룹을 고를 때 `pi:sessions` 로 직접 읽으므로 변경분만 보내도 된다(검토 04b M1).
  const sessionsChanged = createChangeGate();
  const projectSessionsChanged = createChangeGate();
  /**
   * 앱이 띄운 실행과 그 결과 세션을 짝지어 세션별 터미널로 기록한다(UX-11 후속).
   * 짝지은 실행과 창이 지난 실행을 먼저 목록에서 빼야 3초 동기화와 `pi:sessions` 가 겹쳐도 같은 실행이 두 번 짝지어지지 않는다.
   * shortcut: 실행 목록이 메모리에만 있다 — 실행 직후 앱을 끄면 그 세션은 워크트리 터미널로 대체된다.
   */
  const claimLaunches = async (groupId: string, list: readonly PiSession[]): Promise<void> => {
    const launches = userLaunches.filter((item) => item.groupId === groupId);
    if (launches.length === 0) return;
    const bound = groups.get(groupId)?.sessionTerminals ?? {};
    const claims = claimLaunchedSessions(launches, list, (sessionId) => bound[sessionId] !== undefined);
    const claimed = new Set(claims.map((claim) => claim.launch));
    const nowMs = Date.now();
    userLaunches = userLaunches.filter((item) => !claimed.has(item) && !isLaunchExpired(item, nowMs));
    for (const claim of claims) {
      await groups.setSessionTerminal(groupId, claim.sessionId, claim.launch.terminalId);
    }
  };

  const rememberSessions = async (groupId: string, ensure = true, reuseScan = false): Promise<void> => {
    const result = await pi.sessions(
      groupId,
      rootsOf(groupId),
      groups.get(groupId)?.hubSessionId ?? null,
      excludedFor(groupId),
      { reuseScan },
    );
    withRoles(groupId, result.sessions);
    for (const session of result.sessions) {
      sessions.set(session.id, { groupId, worktreeId: session.worktreeId });
    }
    await claimLaunches(groupId, result.sessions);
    if (sessionsChanged(groupId, result)) push({ type: 'sessions', groupId, ...result });
    if (ensure && !isPaused(groupId)) await ensureHub(groupId, result.sessions);
    // 세션 목록이 갱신되면 대기 메시지를 바로 전달한다(수용기준 24). 실패는 상태 레코드로 남는다.
    void deliverMessages(groupId).catch(() => undefined);
    void deliverCommands(groupId).catch((error: unknown) => { console.error('[deliverCommands]', error); });
  };

  const recordLaunch = async (
    groupId: string,
    request: StartSessionRequest,
    receipt: { terminalId: string; launchedAt: string; agent: string },
    path: string,
    requestedAt: string,
  ): Promise<void> => {
    if (request.worktreeId === null) await groups.setHubTerminal(groupId, receipt.terminalId);
    else await groups.setWorktreeTerminal(groupId, request.worktreeId, receipt.terminalId);
    // 사용자 세션(워크트리)만 짝짓기 대상이다. 허브 폴더 실행은 `hubTerminalId` 가 이미 대표한다.
    if (request.worktreeId !== null) {
      userLaunches.push({ groupId, cwd: path, requestedAt, terminalId: receipt.terminalId });
    }
    pi.noteLaunch({
      cwd: path,
      at: receipt.launchedAt,
      terminalId: receipt.terminalId,
      title: request.title,
      groupId,
      model: request.model ?? receipt.agent,
    });
    await rememberSessions(groupId);
  };

  const recordFailedLaunch = async (
    request: StartSessionRequest,
    path: string,
    requestedAt: string,
    error: string,
    sessionId: string,
  ): Promise<{ error: string; sessionId: string | null }> => {
    const created = terminals.createError({ cwd: path, title: request.title, error, sessionId });
    if (!created.ok) return { error, sessionId: null };
    const terminalId = created.result.terminalId;
    pi.noteLaunch({
      cwd: path,
      at: requestedAt,
      terminalId,
      title: request.title,
      groupId: request.groupId,
      model: request.model,
      state: 'failed',
    });
    await rememberSessions(request.groupId);
    return { error, sessionId: `pending:${terminalId}` };
  };

  /** 경로에서 pi 를 띄우고 터미널·세션 기록을 남긴다. 실패하면 오류 터미널을 세션 탭에 연결한다. */
  const launchAndRecord = async (
    request: StartSessionRequest,
    path: string,
  ): Promise<{ error: string; sessionId: string | null } | null> => {
    // 세션 파일의 시작 시각과 비교할 기준. 실행을 요청하기 직전에 잡는다.
    const requestedAt = new Date().toISOString();
    const group = groups.get(request.groupId);
    if (group === null) return { error: '그룹을 찾을 수 없습니다', sessionId: null };
    const project = group.projectId === null ? null : projects.get(group.projectId);
    const sessionId = randomUUID();
    try {
      const result = await launchRoleSession(
        { dataDir: dataDir(), roleModels: settings.get().roleModels, guardExtension: wikiGuardPath(), createTerminal: async (terminal) => terminals.create(terminal) },
        {
          role: 'user-direct',
          cwd: path,
          scope: groupScope(project?.folder ?? group.hubCwd, group.hubCwd),
          title: request.title,
          sessionId,
          firstPrompt: request.prompt ?? request.title,
          model: request.model ?? null,
        },
      );
      if (!result.ok) return await recordFailedLaunch(request, path, requestedAt, result.error, sessionId);
      await recordLaunch(
        request.groupId,
        request,
        { terminalId: result.result.terminalId, launchedAt: requestedAt, agent: request.model ?? '' },
        path,
        requestedAt,
      );
      return null;
    } catch (error) {
      return await recordFailedLaunch(
        request,
        path,
        requestedAt,
        error instanceof Error ? error.message : String(error),
        sessionId,
      );
    }
  };

  // ── 앱 ────────────────────────────────────────────────────────
  /**
   * 허브는 렌더러와 무관하게 CLI 로 요청을 남긴다. 화면이 스냅샷을 다시 읽지 않는 동안에도
   * 요청(18)과 메시지(24)가 처리되도록 주기적으로 한 번씩 돌린다.
   */
  /**
   * 감사 세션은 앱이 띄운다(SPEC-hub-orchestration 10.4, 수용기준 46-53). 허브가 Goal 을 `auditing` 으로
   * 바꾸면 커밋을 고정하고 감사 프롬프트로 세션을 시작해 `audit` 기록(state='running')을 남긴다.
   * 판정은 감사 세션이 CLI 로 기록하고, 시작 실패는 Goal 을 paused(audit_error)로 남겨 다음 주기에 재시도한다.
   */
  // 감사 세션 시작이 3초 주기보다 오래 걸리면 다음 주기가 같은 감사를 또 시작한다 — 그룹별로 겹치지 않게 한다(검토 04b M2).
  const runExclusive = createExclusiveRunner();
  const deliverAudits = (groupId: string): Promise<void> => runExclusive(groupId, () => deliverAuditsOnce(groupId)).then(() => undefined);
  const deliverAuditsOnce = async (groupId: string): Promise<void> => {
    const group = groups.get(groupId);
    if (group === null || group.hubCwd === '' || isPaused(groupId)) return;
    const roleModels = settings.get().roleModels;
    const started = await runPendingAudits(
      groupId,
      await harness.readSnapshot(groupId),
      { group, roleModels, cliPath: harnessCliPath() },
      {
        headCommit: async (cwd) => {
          try {
            const { stdout } = await execFileGit(['rev-parse', 'HEAD'], cwd);
            const commit = stdout.trim();
            return commit === '' ? null : commit;
          } catch {
            return null;
          }
        },
        worktreeState: async (cwd) => {
          try {
            const { stdout } = await execFileGit(['status', '--porcelain', '--untracked-files=all'], cwd);
            return stdout;
          } catch {
            return null;
          }
        },
        verify: (cwd, cmd) => runVerify(cwd, cmd),
        // 세션 파일이 생긴 뒤 감사 세션 id 를 채우려고 여기서 id 를 먼저 만든다.
        launch: async ({ cwd, slot, systemPrompt, firstPrompt, title }) => {
          const sessionId = randomUUID();
          const project = group.projectId === null ? null : projects.get(group.projectId);
          const result = await launchRoleSession(
            { dataDir: dataDir(), roleModels, guardExtension: wikiGuardPath(), createTerminal: async (terminal) => terminals.create(terminal) },
            {
              role: 'auditor',
              modelSlot: slot,
              cwd,
              scope: groupScope(project?.folder ?? '', group.hubCwd),
              title,
              sessionId,
              systemPrompt: systemPrompt(sessionId),
              ...(firstPrompt === undefined ? {} : { firstPrompt }),
            },
          );
          if (!result.ok) return { ok: false, error: result.error };
          return { ok: true, sessionId };
        },
        append: async (target, record) => { await harness.append(target, record); },
        now: () => new Date().toISOString(),
        newId: () => randomUUID(),
      },
    );
    if (started.length === 0) return;
    await pushHarness(groupId);
  };

  // 선택된 그룹 하나가 아니라 모든 그룹을 돌본다 — 봇이 만든 그룹은 선택되지 않아도 전달·실행되어야 한다(검토 C5).
  // 삭제 중인 프로젝트의 그룹은 pumpGroupIds 가 거른다.
  const pump = setInterval((): void => {
    for (const groupId of pumpGroupIds(liveGroups(), projects.list())) {
      void deliverCommands(groupId).catch((error: unknown) => { console.error('[deliverCommands]', error); });
      void deliverMessages(groupId).catch(() => undefined);
      void deliverAudits(groupId).catch((error: unknown) => { console.error('[deliverAudits]', error); });
    }
  }, 3_000);
  pump.unref();

  /** 파일이 없거나 읽을 수 없으면 -1(변경 없음과 구분하기 위해 0 은 실제 mtime 으로 쓴다). */
  const mtimeOf = async (file: string): Promise<number> => {
    try {
      return (await stat(file)).mtimeMs;
    } catch {
      return -1;
    }
  };

  /**
   * 상태 파일과 세션 파일은 앱 밖(허브 CLI·pi 프로세스)에서 자란다. 화면이 스냅샷을 다시 읽지
   * 않는 동안에도 질문 카드(수용기준 22·23)와 실행 중 세션 노드(5)가 따라오도록 주기적으로 비교한다.
   */
  const seenState = new Map<string, number>();
  const syncGroup = async (groupId: string, ensure: boolean, reuseScan: boolean): Promise<void> => {
    const groupForSync = groups.get(groupId);
    const current = groupForSync === null || groupForSync.hubCwd === '' ? -1 : await mtimeOf(stateFile(groupForSync.hubCwd));
    const previous = seenState.get(groupId) ?? Number.NaN;
    if (current !== previous) {
      seenState.set(groupId, current);
      // 렌더러는 선택된 그룹의 푸시만 적용한다(검토 H4) — 다른 그룹의 푸시는 무시되므로 그룹 id 를 싣는다.
      if (current >= 0) await pushHarness(groupId);
      // 상태 파일이 사라지면(앱 밖에서 지운 때) 질문도 없다. 옛 수가 머리에 남지 않게 0 으로 되돌리고, 하네스 판정도 `missing` 으로 따라간다.
      else {
        const countChanged = questionCounts.setGroup(groupId, []);
        const harnessChanged = harnessWatch.changed(settings.get().lastGroupId, groupId, 'missing');
        await pushStatusIf(countChanged || harnessChanged);
      }
    }
    await rememberSessions(groupId, ensure, reuseScan);
  };
  /**
   * 프로젝트 방은 프로젝트 상태와 그 그룹들의 상태에서 합성된다. 이 파일들 가운데 하나라도 바뀌면 화면에 방을 다시 읽으라고 알린다.
   * 상태 파일은 앱 밖(봇·허브 CLI)에서 자란다.
   */
  const seenRoom = new Map<string, string>();
  const syncRoom = async (projectId: string): Promise<void> => {
    const project = projects.get(projectId);
    const files = [
      ...(project === null ? [] : [stateFile(rootDir(project.folder))]),
      ...groups
        .list()
        .filter((group) => group.projectId === projectId && group.hubCwd !== '')
        .map((group) => stateFile(group.hubCwd)),
    ];
    const signature = (await Promise.all(files.map((file) => mtimeOf(file)))).join('|');
    if (seenRoom.get(projectId) === signature) return;
    // 읽기가 던지면 서명을 남기지 않아 다음 주기에 다시 시도한다.
    await refreshProjectQuestions(projectId);
    seenRoom.set(projectId, signature);
    push({ type: 'bots', projectId });
  };
  // 그룹이 여럿이면 한 주기가 3초를 넘을 수 있어 겹치지 않게 한다. 그룹 하나의 실패가 나머지를 막지 않는다.
  let syncing = false;
  const sync = setInterval((): void => {
    if (syncing) return;
    syncing = true;
    void (async (): Promise<void> => {
      const live = liveGroups();
      const targets = new Set(pumpGroupIds(live, projects.list()));
      // 세션 폴더 스캔은 한 주기에 한 번만 한다 — 첫 그룹이 스캔하고 나머지는 그 결과를 쓴다(검토 04b M1).
      let scanned = false;
      for (const group of live) {
        if (!targets.has(group.id)) continue;
        await syncGroup(group.id, shouldEnsureHub(group, projects.list()), scanned).catch(() => undefined);
        scanned = true;
      }
      // 프로젝트 봇은 그룹과 별개로 돌본다(앱이 꺼졌다 켜져도 봇이 있어야 한다). 삭제 중인 프로젝트는 ensureBot 이 건너뛴다.
      for (const project of projects.list()) {
        if (project.deleting !== null) continue;
        const found = await pi.sessions(project.id, [project.folder], project.botSessionId, [], { reuseScan: scanned }).catch(() => null);
        scanned = true;
        if (found !== null) await projectService.ensureBot(project.id, found.sessions).catch(() => undefined);
        if (found !== null) {
          const queriers = projectQuerierSessions(project, found.sessions);
          if (projectSessionsChanged(project.id, queriers)) push({ type: 'project-sessions', projectId: project.id, sessions: queriers });
        }
        await deliverProjectCommands(project.id).catch((error: unknown) => { console.error('[deliverProjectCommands]', error); });
        await botsService.deliver(project.id).catch((error: unknown) => { console.error('[deliverProjectMessages]', error); });
        await syncRoom(project.id).catch(() => undefined);
      }
    })().finally(() => { syncing = false; });
  }, 3_000);
  sync.unref();

  const pendingTerminalData = new Map<string, { data: string; seq: number; timer: ReturnType<typeof setTimeout> }>();
  const flushTerminalData = (terminalId: string): void => {
    const pending = pendingTerminalData.get(terminalId);
    if (pending === undefined) return;
    pendingTerminalData.delete(terminalId);
    push({ type: 'terminal-data', terminalId, data: pending.data, seq: pending.seq });
  };

  handle('app:status', () => statusOf());
  handle('resume:state', () => autoResume.report());
  handle('resume:retry', (request) => autoResume.retry(request.sessionId));
  handle('app:close-choice', (request) => closeChoice(request));
  handle('app:settings:get', () => settings.get());
  handle('app:settings:set', async (patch: Partial<Settings>) => {
    const before = settings.get().lastGroupId;
    const next = settings.set(patch);
    push({ type: 'status', status: await statusOf() });
    if (next.lastGroupId !== before) void dirtyPoller.tick({ urgent: true });
    return next;
  });
  ipcMain.handle(ROLE_RESOURCES_CHANNELS.get, async (): Promise<RoleResourcesSnapshot> => {
    const agentDir = join(dataDir(), 'pi', 'agent');
    const installedResult = await scanInstalledResources(agentDir);
    const fixed = {} as Record<RoleSlot, RoleResourceList>;
    for (const role of ROLE_SLOTS) {
      const resources = ROLE_DEFINITIONS[role].fixedResources;
      fixed[role] = {
        skills: [...resources.skills],
        extensions: [...resources.extensions],
        mcp: [...resources.mcp],
      };
    }
    return {
      roles: await loadRoleResources(dataDir()),
      installed: installedResult.names,
      fixed,
      warnings: installedResult.mcp.errors,
    };
  });
  ipcMain.handle(ROLE_RESOURCES_CHANNELS.set, async (_event, request: unknown): Promise<RoleResourcesSaveResult> => {
    try {
      if (typeof request !== 'object' || request === null || Array.isArray(request)) {
        return { ok: false, error: '역할 리소스 요청은 객체여야 합니다' };
      }
      const roles = await saveRoleResources(dataDir(), (request as { roles?: unknown }).roles);
      return { ok: true, roles };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
  // ── 프로젝트별 검증 명령 허용 목록(W-S3d) ─────────────────────────
  const verifyRequest = (request: unknown):
    | { ok: true; projectId: string; body: Record<string, unknown> }
    | { ok: false; error: string } => {
    if (typeof request !== 'object' || request === null || Array.isArray(request)) {
      return { ok: false, error: '요청이 올바르지 않습니다' };
    }
    const body = request as Record<string, unknown>;
    if (typeof body.projectId !== 'string' || body.projectId.trim() === '') {
      return { ok: false, error: '프로젝트 id 가 필요합니다' };
    }
    const projectId = body.projectId.trim();
    if (projects.get(projectId) === null) return { ok: false, error: '프로젝트를 찾을 수 없습니다' };
    return { ok: true, projectId, body };
  };
  const verifyErrorMessage = (error: unknown): string => {
    if (error instanceof VerifyAllowlistError) return error.message.replace(/^[^:]+:\s*/, '');
    return error instanceof Error ? error.message : String(error);
  };
  ipcMain.handle(VERIFY_CHANNELS.list, async (_event, request: unknown): Promise<VerifyListResult> => {
    const parsed = verifyRequest(request);
    if (!parsed.ok) return parsed;
    try {
      return { ok: true, entries: await listEntries(dataDir(), parsed.projectId) };
    } catch (error) {
      return { ok: false, error: verifyErrorMessage(error) };
    }
  });
  ipcMain.handle(VERIFY_CHANNELS.add, async (_event, request: unknown): Promise<VerifyAddResult> => {
    const parsed = verifyRequest(request);
    if (!parsed.ok) return parsed;
    const { command, kind } = parsed.body;
    if (typeof command !== 'string') return { ok: false, error: '명령이 비어 있습니다' };
    if (kind !== 'exact' && kind !== 'prefix') return { ok: false, error: '일치 방식은 정확히 일치 또는 접두어여야 합니다' };
    try {
      await addEntry(dataDir(), parsed.projectId, { command, kind, addedBy: 'user', reason: '사용자 직접 추가' });
      return { ok: true, entries: await listEntries(dataDir(), parsed.projectId) };
    } catch (error) {
      return { ok: false, error: verifyErrorMessage(error) };
    }
  });
  ipcMain.handle(VERIFY_CHANNELS.remove, async (_event, request: unknown): Promise<VerifyRemoveResult> => {
    const parsed = verifyRequest(request);
    if (!parsed.ok) return parsed;
    const { command } = parsed.body;
    if (typeof command !== 'string' || command === '') return { ok: false, error: '명령이 비어 있습니다' };
    try {
      await removeEntry(dataDir(), parsed.projectId, command);
      return { ok: true, entries: await listEntries(dataDir(), parsed.projectId) };
    } catch (error) {
      return { ok: false, error: verifyErrorMessage(error) };
    }
  });
  // 렌더러가 보낸 값은 믿지 않는다: 요청이 없거나 `kind` 가 닫을 수 없는 종류면 `dismiss` 가 아무것도 기억하지 않는다.
  handle('app:banner:dismiss', async (request?: { kind?: unknown }) => {
    if (request?.kind === 'model-download') modelWire.dismiss();
    else banners.dismiss(request?.kind, settings.get().lastGroupId);
    return statusOf();
  });

  // ── 로그인(제공자 자격 증명) ──────────────────────────────────
  const authUnavailable = (): { ok: false; error: string } => ({ ok: false, error: authFailure ?? '로그인 서비스를 시작하지 못했습니다.' });
  const sentAuthEvent = (providerId: string) => (event: AuthEventPayload): void => {
    push({ type: 'auth-event', providerId, event });
  };
  const pushStatusAfterAuth = async (): Promise<void> => {
    push({ type: 'status', status: await statusOf() });
  };

  handle('auth:providers', async (): Promise<AuthProvidersResult> => {
    const service = await authReady;
    if (service === null) return authUnavailable();
    return { ok: true, providers: service.listProviders() };
  });
  handle('auth:search-providers', async (request): Promise<AuthProvidersResult> => {
    const service = await authReady;
    if (service === null) return authUnavailable();
    const query = typeof request?.query === 'string' ? request.query : '';
    return { ok: true, providers: service.searchProviders(query) };
  });
  handle('auth:login-api-key', async (request): Promise<AuthLoginResult> => {
    const service = await authReady;
    if (service === null) return authUnavailable();
    if (typeof request?.providerId !== 'string' || typeof request?.key !== 'string') return { ok: false, error: '잘못된 요청입니다.' };
    const result = await service.loginApiKey(request.providerId, request.key);
    if (result.ok) await pushStatusAfterAuth();
    return result;
  });
  handle('auth:login-oauth', async (request): Promise<AuthLoginResult> => {
    const service = await authReady;
    if (service === null) return authUnavailable();
    if (typeof request?.providerId !== 'string') return { ok: false, error: '잘못된 요청입니다.' };
    const providerId = request.providerId;
    const result = await service.loginOAuth(providerId, sentAuthEvent(providerId));
    if (result.ok) await pushStatusAfterAuth();
    return result;
  });
  handle('auth:prompt-reply', async (request) => {
    const service = await authReady;
    if (service === null) return authUnavailable();
    if (typeof request?.promptId !== 'string' || typeof request?.value !== 'string') return { ok: false, error: '잘못된 요청입니다.' };
    return service.reply(request.promptId, request.value);
  });
  handle('auth:cancel', async (request) => {
    const service = await authReady;
    if (service === null) return { ok: false };
    return service.cancel(typeof request?.providerId === 'string' ? request.providerId : '');
  });
  handle('auth:logout', async (request): Promise<AuthLoginResult> => {
    const service = await authReady;
    if (service === null) return authUnavailable();
    if (typeof request?.providerId !== 'string') return { ok: false, error: '잘못된 요청입니다.' };
    const result = await service.logout(request.providerId);
    if (result.ok) await pushStatusAfterAuth();
    return result;
  });

  // ── 워크트리·터미널·배치 ─────────────────────────────────────
  handle('worktrees:snapshot', () => worktrees.get());
  handle('worktrees:refresh', async () => worktrees.refresh());
  const recordedTerminal = (sessionId: string): { known: boolean; terminalId: string | null } => {
    if (sessionId.startsWith('pending:')) {
      const terminalId = sessionId.slice('pending:'.length);
      return terminals.get(terminalId) === null ? { known: false, terminalId: null } : { known: true, terminalId };
    }
    const active = terminals.bySession(sessionId);
    if (active !== null) return { known: true, terminalId: active.id };
    for (const group of groups.list()) {
      if (group.hubSessionId === sessionId) return { known: true, terminalId: group.hubTerminalId };
      if (group.sessionRoles[sessionId] !== undefined || group.sessionNames[sessionId] !== undefined) {
        return { known: true, terminalId: group.sessionTerminals[sessionId] ?? null };
      }
      const worktreeId = group.sessionWorktrees[sessionId];
      if (worktreeId !== undefined) return { known: true, terminalId: group.worktreeTerminals[worktreeId] ?? group.sessionTerminals[sessionId] ?? null };
      if (group.sessionTerminals[sessionId] !== undefined) return { known: true, terminalId: group.sessionTerminals[sessionId] ?? null };
    }
    for (const project of projects.list()) {
      const query = project.querySessions[sessionId];
      if (query !== undefined) return { known: true, terminalId: query.terminalId };
      if (project.botSessionId === sessionId) return { known: true, terminalId: project.botTerminalId };
    }
    return { known: false, terminalId: null };
  };
  handle('terminal:attach', async ({ sessionId, cols, rows }) => {
    const found = recordedTerminal(sessionId);
    if (found.terminalId === null) {
      return found.known
        ? { ok: false, reason: 'no-terminal' as const, error: '세션 터미널이 없습니다' }
        : { ok: false, reason: 'unknown-session' as const, error: '세션을 찾을 수 없습니다' };
    }
    const info: TerminalInfo | null = terminals.get(found.terminalId);
    if (info === null) return { ok: false, reason: 'no-terminal' as const, error: '세션 터미널이 없습니다' };
    if (info.state === 'running') terminals.resize(info.id, cols, rows);
    const attached = await terminals.attach(info.id);
    if (!attached.ok) return { ok: false, reason: 'no-terminal' as const, error: attached.error };
    return {
      ok: true,
      terminalId: info.id,
      state: attached.result.state,
      snapshot: attached.result.snapshot,
      seq: attached.result.seq,
      ...(attached.result.error === undefined ? {} : { error: attached.result.error }),
    };
  });
  handle('terminal:input', ({ terminalId, data }) => {
    const written = terminals.write(terminalId, data);
    return written.ok ? { ok: true } : { ok: false, error: written.error };
  });
  handle('terminal:resize', ({ terminalId, cols, rows }) => {
    const resized = terminals.resize(terminalId, cols, rows);
    return { ok: resized.ok };
  });
  handle('layout:get', (): DockLayout => layout.get());
  handle('layout:set', async (request: DockLayout) => {
    await layout.set(request);
  });

  // ── Pi 세션 ───────────────────────────────────────────────────
  handle('pi:sessions', async ({ groupId }) => {
    await rememberSessions(groupId);
    const result = await pi.sessions(groupId, rootsOf(groupId), groups.get(groupId)?.hubSessionId ?? null, excludedFor(groupId));
    return { ...result, sessions: withRoles(groupId, result.sessions) };
  });

  handle('pi:project-sessions', async ({ projectId }): Promise<PiSession[]> => {
    const project = projects.get(projectId);
    if (project === null) return [];
    const found = await pi.sessions(projectId, [project.folder], project.botSessionId, []);
    return projectQuerierSessions(project, found.sessions);
  });

  handle('pi:messages', async ({ sessionId, limit }) => {
    const result = await pi.messages(sessionId);
    return { messages: limit > 0 ? result.messages.slice(-limit) : result.messages, warnings: result.warnings };
  });

  /**
   * 세션별 직렬: 같은 세션의 `pi:send` 가 겹치면 "전송 뒤 터미널 기록 재확인"이 뜻이 없다. 다른 세션은 서로 막지 않는다.
   * 근거: docs/10-architecture/projects-and-bots.md §대화 화면 전송(`pi:send`).
   */
  const sendTails = new Map<string, Promise<unknown>>();
  const serialSend = <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const previous = sendTails.get(key) ?? Promise.resolve();
    const next = previous.then(task, task);
    sendTails.set(key, next.catch(() => undefined));
    return next;
  };

  /** 세션 목록을 다시 읽어 그 세션의 지금 상태·파일·cwd 를 얻는다(새 스캔). 그룹에 없으면 null. */
  const sessionInfoOf = async (groupId: string, sessionId: string): Promise<PiSession | null> => {
    const result = await pi.sessions(groupId, rootsOf(groupId), groups.get(groupId)?.hubSessionId ?? null, excludedFor(groupId));
    return result.sessions.find((session) => session.id === sessionId) ?? null;
  };

  /** RoleResumer 가 아는 세션(프로젝트 봇·허브·역할)인가 — 이 세션의 재개는 그쪽이 맡는다. */
  const resumeKnownBy = (groupId: string, sessionId: string): boolean => {
    const group = groups.get(groupId);
    if (group === null) return false;
    const project = group.projectId === null ? null : projects.get(group.projectId);
    if (project === null) return false;
    return project.botSessionId === sessionId || group.hubSessionId === sessionId || group.sessionRoles[sessionId] !== undefined;
  };

  /**
   * 기록된 터미널의 화면 판정. 닫힌 핸들이면 그 기록을 지우고 `gone` 이다 — 닫힘은 전송 시점에만 판정한다(D1·D2).
   * 읽기 실패는 핸들을 모른다는 오류만 닫힘으로 본다(타임아웃 같은 실패는 예전처럼 `아님`).
   * 지우는 일은 직렬 구간(이 함수의 호출부)에서만 한다. 기록이 그룹이면 `groups.forgetTerminal`, 프로젝트 질의자면
   * `projects.setQuerySession(terminalId: null)` 이다 — 그래서 지우는 함수를 받는다(질의자세션 2단계).
   */
  const screenAt = async (forget: (terminalId: string) => Promise<void>, terminalId: string): Promise<'pi' | 'other' | 'gone'> => {
    const info = terminals.get(terminalId);
    if (info === null || info.state === 'exited' || info.state === 'error') {
      await forget(terminalId);
      return 'gone';
    }
    return 'pi';
  };

  /**
   * 전송 실패가 닫힌 터미널 때문인가. 핸들을 모른다는 오류는 그대로 확정이고, 쓰기 불가(`terminal_not_writable`)는
   * read 가 종료(`exited`)를 확인할 때만 닫힘이다 — 다른 실패(타임아웃 등)는 닫힘으로 보지 않는다(D1).
   */
  const sendGone = async (forget: (terminalId: string) => Promise<void>, terminalId: string, error: string): Promise<boolean> => {
    if (isStaleHandleError(error)) {
      await forget(terminalId);
      return true;
    }
    return isNotWritableError(error) && (await screenAt(forget, terminalId)) === 'gone';
  };

  /** 그룹 세션의 터미널 기록을 지운다. */
  const forgetGroupTerminal = (groupId: string) => (terminalId: string): Promise<void> =>
    groups.forgetTerminal(groupId, terminalId).catch(() => undefined);

  const closedTerminal = '터미널이 닫혀 보내지 못했습니다';

  /**
   * `pi:send` 한 번. `send` 는 실행 중이 아니면 터미널 화면을 보고 판정하고, `deliver`·`resume` 은 사용자가 고른 방식이다.
   * 직렬 구간 안에서만 부른다(터미널 기록을 여기서 다시 읽는다). 근거: docs/10-architecture/projects-and-bots.md §대화 화면 전송(`pi:send`).
   * `beforeSend` 는 줄을 서기 전의 기록된 터미널이다 — 기다리는 사이 앞선 호출이 재개했는지 가릴 기준.
   * 닫힌 핸들은 찾는 즉시 기록에서 지우고 이 호출에서는 다시 쓰지 않는다(낡은 핸들이 다음 전송·재개로 이어지지 않게).
   */
  const deliverSend = async (
    groupId: string,
    sessionId: string,
    worktreeId: string | null,
    prompt: string,
    mode: SendMode,
    beforeSend: string | null,
  ): Promise<SendResult> => {
    let recorded = terminalIdFor(groupId, { id: sessionId, worktreeId });
    const forget = forgetGroupTerminal(groupId);

    /** 그 터미널로 보낸다. 닫힌 터미널이면 기록을 지우고 `null`(보내지 못함)을 돌려준다. */
    const deliver = async (terminalId: string): Promise<SendResult | null> => {
      const sent = await terminals.sendPrompt(terminalId, prompt);
      if (sent.ok) return { ok: true, error: null };
      if (!(await sendGone(forget, terminalId, sent.error))) return fail(sent.error);
      recorded = null;
      return null;
    };

    if (mode === 'deliver') {
      if (recorded === null) return fail('터미널을 찾을 수 없습니다');
      return (await deliver(recorded)) ?? fail(closedTerminal);
    }
    // `재개` 를 기다리는 사이 앞선 호출이 이미 재개했다(기록된 터미널이 바뀌었다).
    // 그 터미널은 방금 띄운 pi 라 화면 판정 없이 그리로 보낸다 — 같은 세션 파일에 pi 가 둘 뜨지 않는다.
    if (mode === 'resume' && recorded !== null && recorded !== beforeSend) {
      return (await deliver(recorded)) ?? fail(closedTerminal);
    }
    const info = await sessionInfoOf(groupId, sessionId);
    const canResume = resumeKnownBy(groupId, sessionId) || (info?.filePath ?? null) !== null;
    if (mode === 'send' && info?.state === 'running') {
      // 실행 중인 pi 는 화면을 믿지 않고 지금처럼 기록된 터미널로 보낸다(실행 중 판정은 stateOf 창).
      if (recorded === null) return fail('터미널을 찾을 수 없습니다');
      const sent = await deliver(recorded);
      if (sent !== null) return sent;
      // 기록이 낡았다(닫힌 터미널) — 보낼 곳이 없으니 새 터미널로 재개를 묻는다(그대로 보내기 선택지 없음).
      return { ok: false, error: null, needsResume: { canDeliver: false, canResume } };
    }
    const screen = recorded === null ? 'gone' : await screenAt(forget, recorded);
    if (screen === 'gone') recorded = null;
    if (screen === 'pi' && recorded !== null) return (await deliver(recorded)) ?? fail(closedTerminal);
    // 끝난 세션의 터미널은 셸이다 — 글을 보내면 명령으로 실행된다. 보내지 않고 사용자에게 묻는다.
    // 닫힌 터미널은 기록에서 지웠으므로 `그대로 보내기` 선택지도 주지 않는다(canDeliver:false).
    if (mode === 'send') return { ok: false, error: null, needsResume: { canDeliver: recorded !== null, canResume } };
    return resumeSend(groupId, sessionId, info, prompt, canResume);
  };

  /** 사용자가 고른 `재개하고 보내기`: 역할 세션은 RoleResumer 가, 사용자 세션은 새 터미널이 pi 를 이어 간다. */
  const resumeSend = async (
    groupId: string,
    sessionId: string,
    info: PiSession | null,
    prompt: string,
    canResume: boolean,
  ): Promise<SendResult> => {
    if (!canResume) return fail('이 세션은 앱에서 재개할 수 없습니다');
    if (resumeKnownBy(groupId, sessionId)) {
      const group = groups.get(groupId);
      const resumed = await resumer.resume({ projectId: group?.projectId ?? '', sessionId, cwd: info?.worktreeId ?? null, prompt });
      return resumed.ok ? { ok: true, error: null, resumed: true } : fail(resumed.error);
    }
    const filePath = info?.filePath ?? null;
    if (filePath === null) return fail('이 세션은 앱에서 재개할 수 없습니다');
    const group = groups.get(groupId);
    const project = group === null || group.projectId === null ? null : projects.get(group.projectId);
    const cwd = info?.worktreeId ?? group?.hubCwd ?? (project === null ? dataDir() : rootDir(project.folder));
    const stateDir = group !== null ? group.hubCwd : project === null ? cwd : rootDir(project.folder);
    const command = await userResumeCommand(
      { dataDir: dataDir(), projectDir: project?.folder ?? '', groupDir: group?.hubCwd ?? null, stateDir },
      sessionId,
      filePath,
      prompt,
    );
    const created = terminals.create({ cwd, title: info?.title ?? sessionId, command, shell: LAUNCH_SHELL, sessionId });
    if (!created.ok) return fail(created.error);
    try {
      await groups.setSessionTerminal(groupId, sessionId, created.result.terminalId);
    } catch (error) {
      return fail(error instanceof Error ? error.message : '세션 터미널을 기록하지 못했습니다');
    }
    // 기록까지 끝난 뒤에만 재개로 본다(다음 전송이 새 터미널로 간다).
    return { ok: true, error: null, resumed: true };
  };

  /**
   * 그룹 밖 질의자에게 보내기(질의자세션 2단계). 판정 순서는 `deliverSend` 와 같다 — 실행 중이면 기록된 터미널로,
   * 아니면 화면을 읽어 pi 면 그대로 보내고 셸·닫힘이면 재개를 묻는다. 기록·지움은 `querySessions` 가 정본이고,
   * 지금 기록은 직렬 구간 안에서 다시 읽는다(기다리는 사이 재개가 터미널을 바꿔 놓았을 수 있다).
   * `beforeSend` 는 줄을 서기 전의 기록된 터미널이다 — 앞선 호출이 재개했는지 가릴 기준(같은 세션에 pi 가 둘 뜨지 않게).
   */
  const sendToProjectQuery = async (
    projectId: string,
    sessionId: string,
    prompt: string,
    mode: SendMode,
    beforeSend: string | null,
  ): Promise<SendResult> => {
    const entryNow = () => projects.get(projectId)?.querySessions[sessionId] ?? null;
    const recorded = (): string | null => entryNow()?.terminalId ?? null;
    // 닫힌 터미널 기록을 지운다 — 이름은 `querySessions` 가 정본이라 그대로 둔다.
    const forget = async (): Promise<void> => {
      const name = entryNow()?.name;
      if (name === undefined) return;
      await projects.setQuerySession(projectId, sessionId, { name, terminalId: null }).catch(() => undefined);
    };
    if (entryNow() === null) return fail('세션을 찾을 수 없습니다');

    /** 그 터미널로 보낸다. 닫힌 터미널이면 기록을 지우고 `null`(보내지 못함)을 돌려준다. */
    const deliver = async (terminalId: string): Promise<SendResult | null> => {
      const sent = await terminals.sendPrompt(terminalId, prompt);
      if (sent.ok) return { ok: true, error: null };
      if (!(await sendGone(forget, terminalId, sent.error))) return fail(sent.error);
      return null;
    };

    if (mode === 'deliver') {
      const terminal = recorded();
      if (terminal === null) return fail('터미널을 찾을 수 없습니다');
      return (await deliver(terminal)) ?? fail(closedTerminal);
    }
    // `재개` 를 기다리는 사이 앞선 호출이 재개했으면 그 터미널로 보낸다(재개를 또 하지 않는다).
    const terminal = recorded();
    if (mode === 'resume' && terminal !== null && terminal !== beforeSend) {
      return (await deliver(terminal)) ?? fail(closedTerminal);
    }
    const project = projects.get(projectId);
    if (project === null) return fail('프로젝트를 찾을 수 없습니다');
    // 실행 중 판정은 프로젝트 폴더 스캔에서 읽는다(실행 중 판정은 stateOf 창).
    const found = await pi.sessions(project.id, [project.folder], project.botSessionId, [], { reuseScan: true }).catch(() => null);
    const running = found?.sessions.some((session) => session.id === sessionId && session.state === 'running') ?? false;
    if (running) {
      const now = recorded();
      if (now === null) return fail('터미널을 찾을 수 없습니다');
      const sent = await deliver(now);
      if (sent !== null) return sent;
      // 기록이 낡았다(닫힌 터미널) — 보낼 곳이 없으니 새 터미널로 재개를 묻는다(그대로 보내기 선택지 없음).
      return { ok: false, error: null, needsResume: { canDeliver: false, canResume: true } };
    }
    const screen = terminal === null ? 'gone' : await screenAt(forget, terminal);
    // 닫힌 터미널은 `screenAt` 이 `querySessions` 에서 지웠다.
    const afterScreen = recorded();
    if (screen === 'pi' && afterScreen !== null) return (await deliver(afterScreen)) ?? fail(closedTerminal);
    // 끝난 세션의 터미널은 셸이다 — 글을 보내면 명령으로 실행된다. 보내지 않고 사용자에게 묻는다.
    // 닫힌 터미널은 기록에서 지웠으므로 `그대로 보내기` 선택지도 주지 않는다(canDeliver:false).
    if (mode === 'send') return { ok: false, error: null, needsResume: { canDeliver: afterScreen !== null, canResume: true } };
    const resumed = await resumer.resume({ projectId: project.id, sessionId, cwd: null, prompt });
    return resumed.ok ? { ok: true, error: null, resumed: true } : fail(resumed.error);
  };

  handle('pi:send', async ({ sessionId, text, mode }): Promise<SendResult> => {
    const ref = sessions.get(sessionId);
    if (ref === undefined) {
      const owner = projectQueryOf(sessionId);
      if (owner === null) return fail('세션을 찾을 수 없습니다');
      // 그룹 밖 질의자는 @ 참조 후보가 그룹 루트에 묶여 있지 않다. 프로젝트 저장소·워크트리만 후보로 준다.
      const validation = resolveTokens(tokenizeRefs(text), await buildCandidates({ snapshot: worktrees.get(), groupRoots: [], head: '' }));
      if (!validation.ok) return fail('미해석 참조가 있어 보낼 수 없습니다');
      const granted = promptWithRefs(text, validation.resolutions, worktrees.get());
      const beforeSend = owner.terminalId;
      return serialSend(sessionId, () => sendToProjectQuery(owner.project.id, sessionId, granted, mode ?? 'send', beforeSend));
    }
    const validation = resolveTokens(tokenizeRefs(text), await candidates(ref.groupId));
    if (!validation.ok) return fail('미해석 참조가 있어 보낼 수 없습니다');
    // 참조가 해석됐으면 본문 뒤에 레포·브랜치·워크트리·경로 블록을 붙인다(acceptance 30행).
    const prompt = promptWithRefs(text, validation.resolutions, worktrees.get());
    // 터미널 기록은 같은 세션의 앞 전송이 끝난 뒤에 다시 읽는다(세션별 직렬).
    // 줄을 서기 전의 기록은 지금 잡아 둔다 — 기다리는 사이 앞 호출이 재개하면 이 호출은 재개하지 않는다.
    const beforeSend = terminalIdFor(ref.groupId, { id: sessionId, worktreeId: ref.worktreeId });
    return serialSend(sessionId, () =>
      deliverSend(ref.groupId, sessionId, ref.worktreeId, prompt, mode ?? 'send', beforeSend),
    );
  });

  handle('pi:start', async (request): Promise<StartSessionResult> => {
    const group = groups.get(request.groupId);
    if (group === null) return { ok: false, sessionId: null, error: '그룹을 찾을 수 없습니다' };
    const path = request.worktreeId === null ? group.hubCwd : (group.worktreePaths[request.worktreeId] ?? '');
    if (path === '') return { ok: false, sessionId: null, error: '워크트리를 찾을 수 없습니다' };
    const failure = await launchAndRecord(request, path);
    if (failure !== null) return { ok: false, sessionId: failure.sessionId, error: failure.error };
    return { ok: true, sessionId: null, error: null };
  });

  // ── 하네스(Goal/List/Loop/Audit/TODO/질문/메시지) ──────────────
  handle('harness:snapshot', async ({ groupId }) => {
    const ticket = questionCounts.beginGroup(groupId);
    const snapshot = await harness.readSnapshot(groupId);
    await pushStatusIf(questionCounts.setGroup(groupId, visibleQuestions(snapshot), ticket));
    // 화면이 스냅샷을 받은 뒤 대기 메시지를 전달한다(수용기준 24). 응답을 막지 않으려고 기다리지 않는다.
    void deliverMessages(groupId).catch(() => undefined);
    void deliverCommands(groupId).catch((error: unknown) => { console.error('[deliverCommands]', error); });
    return snapshot;
  });
  handle('harness:answer', async (request: AnswerQuestionRequest): Promise<MutationResult> => {
    const answered = await answerQuestion(request);
    if (answered === null) return fail('질문을 찾을 수 없습니다');
    // 답변은 기록만 하고 끝나지 않는다 — 질문한 세션이 이어서 진행해야 한다(SPEC-hub §26).
    if (answered.scope.kind === 'project') {
      const failure = await resumeProjectAsker(answered.scope.projectId, answered.question, answered.remaining);
      await refreshProjectQuestions(answered.scope.projectId);
      push({ type: 'bots', projectId: answered.scope.projectId });
      return answerResult(failure);
    }
    const failure = await resumeAfterAnswer(answered.scope.groupId, answered.question, answered.remaining);
    await pushHarness(answered.scope.groupId);
    const owner = groups.get(answered.scope.groupId)?.projectId ?? null;
    if (owner !== null) push({ type: 'bots', projectId: owner });
    // 프로젝트 그룹의 허브·세션을 이어 가지 못한 사유도 방 답변과 같이 알린다(검토 M-2).
    return answerResult(failure);
  });

  // ── Bots 방 ───────────────────────────────────────────────────
  handle('bots:room', ({ projectId }: BotsRoomRequest) => botsService.room(projectId));
  handle('bots:send', async (request: BotsSendRequest): Promise<MutationResult> => {
    const result = await botsService.send(request);
    // 실패해도 줄은 남았을 수 있다(전달 실패 표시). 항상 방을 다시 읽게 한다.
    push({ type: 'bots', projectId: request.projectId });
    return result;
  });

  // ── 모델 ──────────────────────────────────────────────────────
  /** 모델 선택지 — `pi --list-models`. 앱 설정·새 세션·워크트리 추가 대화상자가 같이 쓴다(UX-15). */
  handle('models:pi', () => listPiModels());

  // ── 프로젝트 ──────────────────────────────────────────────────
  // 결과가 실패여도 상태는 바뀌었을 수 있다(예: 봇 시작 실패는 프로젝트가 만들어진 뒤다). 항상 상태를 다시 보낸다.
  const pushStatus = async (): Promise<void> => {
    push({ type: 'status', status: await statusOf() });
  };
  handle('project:create', async (request) => {
    const result = await projectService.create(request, (progress) => push({ type: 'project-progress', progress }));
    await pushStatus();
    return result;
  });
  handle('project:update', async (request) => {
    const result = await projectService.update(request, (progress) => push({ type: 'project-progress', progress }));
    await pushStatus();
    return result;
  });
  handle('project:cancel', (request) => projectService.cancel(request.jobId));
  handle('project:default-folder', (request) => ({ path: defaultProjectFolder(request.name) }));
  handle('project:check-folder', (request) => projectService.checkFolder(request));
  handle('dialog:pick-folder', async (request) => {
    try {
      const stubbed = nextE2ePickFolder();
      if (stubbed !== undefined) return { ok: true, path: stubbed };
      const options = {
        properties: ['openDirectory' as const],
        ...(request.defaultPath === undefined || request.defaultPath === '' ? {} : { defaultPath: request.defaultPath }),
      };
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const result = win === undefined ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(win, options);
      return { ok: true, path: result.canceled || result.filePaths.length === 0 ? null : (result.filePaths[0] ?? null) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
  handle('project:restart-bot', async ({ projectId }) => {
    const result = await projectService.restartBot(projectId);
    await pushStatus();
    return result;
  });
  handle('project:check-repo', (request) => projectService.checkRepo(request));
  handle('project:check-repo-dest', (request) => projectService.checkRepoDest(request));
  handle('project:repo-usage', ({ projectId }) => projectService.repoUsage(projectId));
  handle('project:delete-preview', ({ projectId }) => previewProjectDelete(projectDelete, projectId));
  handle('project:delete', async (request) => {
    const result = await deleteProject(projectDelete, request);
    await pushStatus();
    return result;
  });
  handle('group:update', async (request) => {
    const result = await groupEditor.update(request);
    await pushStatus();
    return result;
  });


  // ── 참조 ──────────────────────────────────────────────────────
  handle('refs:candidates', async ({ groupId, head }) =>
    buildCandidates({ snapshot: worktrees.get(), groupRoots: rootsOf(groupId), head }),
  );
  handle('refs:resolve', async ({ groupId, tokens }) => resolveTokens(tokens, await candidates(groupId)));
  handle('refs:create', async ({ groupId, kind, handle: refHandle }) => {
    const group = groups.get(groupId);
    const target = refTarget(worktrees.get(), group?.worktreeIds ?? []);
    const created = await createRef(worktrees, { kind, handle: refHandle, repo: target.repo, base: target.base, groupFolder: group?.hubCwd ?? '' });
    // 만든 워크트리를 그룹에 붙여야 후보·해석에 잡혀 실제로 전송할 수 있다(SPEC 587).
    if (created.candidate !== null && created.worktreeId !== null && group !== null) {
      await groups.linkWorktree(groupId, created.worktreeId, created.candidate.detail);
      // 방금 만든 워크트리가 스냅샷에 들어와야 후보·해석에 잡힌다.
      const snapshot = await worktrees.refresh();
      push({ type: 'worktrees', snapshot });
      push({ type: 'status', status: await statusOf() });
    }
    return created;
  });

  // ── 그룹·워크트리 ─────────────────────────────────────────────
  // 그룹 삭제 확인을 열 때 실행 중 세션 수를 읽는다. 사용자 상태는 바꾸지 않는다: `rememberSessions`(세션 맵 기록·`sessions` 푸시·`ensureHub`·메시지 전달)를 거치지 않는다(UX-10).
  // 세션 폴더 스캔 캐시(`pi.sessions` 안)는 갱신될 수 있다.
  // 지금 디스크를 다시 스캔한다(`reuseScan` 없음): 3초 전 스캔을 재사용하면 그 뒤에 시작한 세션을 놓치고, 여는 순간 한 번이라 비용(약 150ms)이 문제 되지 않는다.
  handle('group:delete-preview', ({ groupId }: GroupDeletePreviewRequest) =>
    previewGroupDelete(
      {
        hasGroup: (id) => groups.get(id) !== null,
        readSessions: async (id) =>
          (await pi.sessions(id, rootsOf(id), groups.get(id)?.hubSessionId ?? null, excludedFor(id))).sessions,
        isUnreflectedWiki: async (id) => {
          const group = groups.get(id);
          if (group === null || group.projectId === null) return false;
          const project = projects.get(group.projectId);
          if (project === null) return false;
          if (!(await hasActiveWikiPages(groupWikiDir(group.hubCwd)))) return false;
          return !(await isReflected(wikiDir(project.folder), id));
        },
      },
      groupId,
    ),
  );
  handle('group:delete', async ({ groupId }: DeleteGroupRequest): Promise<MutationResult> => {
    const result = await groupEditor.remove(groupId);
    push({ type: 'status', status: await statusOf() });
    return result;
  });

  handle('worktree:create', async (request: CreateWorktreeRequest): Promise<CreateWorktreeResult> => {
    const group = groups.get(request.groupId);
    const created = await worktrees.createWorktree({
      repoPath: request.repo,
      name: request.name,
      branch: request.branch,
      base: request.base,
      groupFolder: group?.hubCwd ?? '',
      repoFolderName: basename(request.repo.replace(/[\\/]+$/, '')),
    });
    if (!created.ok) return { ok: false, error: created.error, worktreeId: null, piError: null };
    await groups.linkWorktree(request.groupId, created.result.id, created.result.path);
    // 새 워크트리 행은 렌더러의 워크트리 스냅샷(행 데이터)과 상태의 그룹 요약(`status.groups[].worktreeIds`, 어느 그룹 것인지)에
    // 둘 다 있어야 보인다. 3초 폴링을 기다리지 않도록 지금 다시 읽어 둘 다 민다(그래서 만든 직후 선택 표시도 보인다).
    const snapshot = await worktrees.refresh();
    push({ type: 'worktrees', snapshot });
    push({ type: 'status', status: await statusOf() });
    // 첫 프롬프트가 없으면 만들기만 한다(모델 칸도 쓰이지 않는다).
    const prompt = (request.prompt ?? '').trim();
    if (prompt === '') return { ok: true, error: null, worktreeId: created.result.id, piError: null };
    const path = created.result.path;
    if (path === '') return { ok: true, error: null, worktreeId: created.result.id, piError: '워크트리를 찾을 수 없습니다' };
    // 세션 제목은 워크트리 이름이고, 모델은 모델 칸의 값(null 이면 pi 기본값)이다.
    const launch = await launchAndRecord(
      { groupId: request.groupId, worktreeId: created.result.id, title: request.name, model: request.model, prompt },
      path,
    );
    return { ok: true, error: null, worktreeId: created.result.id, piError: launch?.error ?? null };
  });

  handle('worktree:remove', async (request: RemoveWorktreeRequest): Promise<MutationResult> => {
    const result = await removeGroupWorktree({ groups, worktrees }, request);
    if (result.ok) push({ type: 'worktrees', snapshot: worktrees.get() });
    return result;
  });

  handle('worktree:changes', (request: WorktreeChangesRequest): Promise<WorktreeChangesResult> =>
    // 소속 규칙·경로 출처(요청이 아니라 워크트리 행)는 worktreeChangesFor 가 지키고 단위 테스트가 고정한다.
    worktreeChangesFor({
      groupId: request.groupId,
      worktreeId: request.worktreeId,
      groups: groups.list(),
      worktrees: worktrees.get().worktrees,
      read: worktreeChanges,
    }),
  );
  /** 앱을 다시 켠 렌더러가 첫 화면을 그릴 때 쓴다(결정 D5). 아직 훑지 않았으면 빈 맵이다. */
  handle('worktree:changes-state', (): WorktreeChangesStateResult => {
    const groupId = settings.get().lastGroupId;
    return { groupId, changes: dirtyPoller.latest(groupId) ?? {} };
  });

  // ── 구독 ──────────────────────────────────────────────────────
  unsubscribers.push(
    () => clearInterval(dirtyTimer),
    () => dirtyAbort.abort(),
    () => clearInterval(sync),
    worktrees.onChange((snapshot: WorktreeSnapshot) => {
      push({ type: 'worktrees', snapshot });
    }),
    terminals.onData((terminalId, data, seq) => {
      const pending = pendingTerminalData.get(terminalId);
      if (pending === undefined) {
        const entry = { data, seq, timer: setTimeout(() => flushTerminalData(terminalId), 16) };
        pendingTerminalData.set(terminalId, entry);
      } else {
        pending.data += data;
        pending.seq = seq;
      }
    }),
    terminals.onExit((terminalId, exitCode) => {
      push({ type: 'terminal-exit', terminalId, exitCode });
    }),
  );

  async function answerQuestion(
    request: AnswerQuestionRequest,
  ): Promise<{
    scope: { kind: 'group'; groupId: string } | { kind: 'project'; projectId: string };
    question: QuestionRecord;
    remaining: number;
  } | null> {
    if (request.projectId !== undefined) {
      const snapshot = await harness.readProjectSnapshot(request.projectId);
      const question = snapshot.questions.find((item) => item.id === request.questionId);
      if (question === undefined) return null;
      // 남은 대기 질문 수는 이미 읽은 기록 전 스냅샷에서 센다(추가 읽기 없음, AX-11).
      const remaining = pendingSiblings(snapshot.questions, question);
      const answered = answeredQuestion(question, snapshot.questions, request.answer, new Date().toISOString());
      await harness.appendProject(request.projectId, answered);
      return { scope: { kind: 'project', projectId: request.projectId }, question: answered, remaining };
    }
    for (const group of groups.list()) {
      const snapshot = await harness.readSnapshot(group.id);
      const question = snapshot.questions.find((item) => item.id === request.questionId);
      if (question === undefined) continue;
      const remaining = pendingSiblings(snapshot.questions, question);
      const answered = answeredQuestion(question, snapshot.questions, request.answer, new Date().toISOString());
      await harness.append(group.id, answered);
      return { scope: { kind: 'group', groupId: group.id }, question: answered, remaining };
    }
    return null;
  }

  /**
   * 프로젝트 범위 질문(봇의 `ask`)에 답한 뒤 질문한 세션을 이어서 움직인다. 실패하면 사유를 돌려준다.
   * `remaining` 은 같은 세션에 남은 대기 질문 수다 — 남았는데도 보내야 하므로 수만 문장에 싣는다.
   */
  async function resumeProjectAsker(projectId: string, question: QuestionRecord, remaining: number): Promise<string | null> {
    if (question.sessionId === null) return null;
    return botsService.tell(projectId, question.sessionId, resumePrompt(question, remaining));
  }

  /**
   * 답이 기록되면 질문한 세션을 다시 움직인다(SPEC-hub §26). 프로젝트의 세션 재개 경로(`botsService.tell`)가
   * 살아 있는 터미널로 보내거나 기록된 세션 id 로 재개한다.
   */
  async function resumeAfterAnswer(groupId: string, question: QuestionRecord, remaining: number): Promise<string | null> {
    if (question.sessionId === null) return null;
    // 세션이 `show` 로 질문을 다시 찾지 않아도 되게, 기록된 답을 그대로 문장에 담는다(AX-08).
    // 남은 질문 수를 빼면 다 답한 줄 알고 진행한다(AX-11).
    const prompt = resumePrompt(question, remaining);
    // 세션은 앱이 기록한 id 로만 움직인다(결정 35). 사용자가 직접 띄운 세션을 같은 폴더 기준으로 집지 않는다.
    const projectId = groups.get(groupId)?.projectId ?? null;
    if (projectId === null) return null;
    return botsService.tell(projectId, question.sessionId, prompt);
  }

  return {
    dispose(): void {
      for (const off of unsubscribers) off();
      for (const channel of ipcChannels) ipcMain.removeHandler(channel);
      // 앱을 끝내기 전에 자격 증명 쓰기를 마저 정리한다(SP-4). 동기 dispose 라 기다리지 못하고 최선껏 부른다.
      void authReady.then((service) => service?.settle()).catch((error: unknown) => console.error('[auth] settle', error));
    },
    pushStatus,
  };
}

function fail(error: string): MutationResult {
  return { ok: false, error };
}

/**
 * E2E 에서 OS 폴더 창 대신 돌려줄 경로. `GRAPH_PI_E2E_PICK_FOLDER` 는 매번 같은 경로,
 * `GRAPH_PI_E2E_PICK_FOLDERS`(JSON 배열)는 호출마다 하나씩 꺼내 쓴다. 둘 다 없으면 `undefined`.
 */
function nextE2ePickFolder(): string | null | undefined {
  const single = process.env.GRAPH_PI_E2E_PICK_FOLDER;
  if (single !== undefined && single !== '') return single;
  const list = process.env.GRAPH_PI_E2E_PICK_FOLDERS;
  if (list === undefined || list === '') return undefined;
  try {
    const parsed: unknown = JSON.parse(list);
    if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
    const next: unknown = parsed[0];
    process.env.GRAPH_PI_E2E_PICK_FOLDERS = JSON.stringify(parsed.slice(1));
    return typeof next === 'string' ? next : null;
  } catch {
    return undefined;
  }
}

/** 답은 이미 기록됐다. 이어 가지 못한 사유는 입력창에 그대로 알린다(검토 M-2). */
function answerResult(failure: string | null): MutationResult {
  return failure === null ? { ok: true, error: null } : fail(answerResumeFailedMessage(failure));
}

const ipcChannels = [
  'app:status',
  'resume:state',
  'resume:retry',
  'app:close-choice',
  'app:settings:get',
  'app:settings:set',
  ROLE_RESOURCES_CHANNELS.get,
  ROLE_RESOURCES_CHANNELS.set,
  VERIFY_CHANNELS.list,
  VERIFY_CHANNELS.add,
  VERIFY_CHANNELS.remove,
  'app:banner:dismiss',
  'auth:providers',
  'auth:search-providers',
  'auth:login-api-key',
  'auth:login-oauth',
  'auth:prompt-reply',
  'auth:cancel',
  'auth:logout',
  'worktrees:snapshot',
  'worktrees:refresh',
  'terminal:attach',
  'terminal:input',
  'terminal:resize',
  'layout:get',
  'layout:set',
  'pi:sessions',
  'pi:project-sessions',
  'pi:messages',
  'pi:send',
  'pi:start',
  'harness:snapshot',
  'harness:answer',
  'refs:candidates',
  'refs:resolve',
  'refs:create',
  'group:delete',
  'group:delete-preview',
  'worktree:create',
  'worktree:remove',
  'worktree:changes',
  'worktree:changes-state',
  'models:pi',
  'bots:room',
  'bots:send',
  'project:create',
  'project:update',
  'project:cancel',
  'project:default-folder',
  'project:check-folder',
  'dialog:pick-folder',
  'project:restart-bot',
  'project:check-repo',
  'project:check-repo-dest',
  'project:repo-usage',
  'project:delete-preview',
  'project:delete',
  'group:update',
] as const;
