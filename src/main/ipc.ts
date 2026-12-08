import { app, BrowserWindow, ipcMain } from 'electron';
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  AnswerQuestionRequest,
  AppStatus,
  BotsRoomRequest,
  BotsSendRequest,
  CreateWorktreeRequest,
  DeleteGroupRequest,
  GroupDeletePreviewRequest,
  HarnessAvailability,
  HarnessSnapshot,
  HistorySearchResult,
  IndexProgress,
  MutationResult,
  PresetKind,
  PushEvent,
  RefCandidate,
  RemoveWorktreeRequest,
  Settings,
  StartSessionRequest,
  StartSessionResult,
  WorktreeChangesRequest,
  WorktreeChangesResult,
} from '../shared/contract/index.ts';
import { EVT_CHANNEL, type IpcChannel, type IpcRequest, type IpcResult } from '../shared/contract/index.ts';
import type { HistoryListQuery, HistorySearchQuery } from '../shared/contract/history.ts';
import type { HarnessRecord, QuestionRecord } from '../shared/contract/harness.ts';
import type { PiSession } from '../shared/contract/pi.ts';
import type { OrcaLaunchReceipt, OrcaSnapshot } from '../shared/contract/orca.ts';
import { tokenizeRefs } from '../shared/refs/tokenize.ts';
import { orcaJson } from './orca/cli.ts';
import { runPendingAudits } from './harness/audit-run.ts';
import { hubInitialPrompt } from './preset.ts';

/** 허브를 새로 띄울 때 쓰는 모델. 프롬프트는 그룹의 프리셋·첫 요청으로 만든다(preset.ts). */
const HUB_MODEL = 'opencode-go/deepseek-v4.1-flash';
/** group.preset 이 비어 있는 구버전 레코드의 기본 프리셋. */
const HUB_FALLBACK_PRESET: PresetKind = 'manual';
import { groupStateFile, projectStateFile } from './paths.ts';
import { orcaBin } from './orca/cli.ts';
import { planHub, samePath } from './pi/hub.ts';
import { hubWorktreeRemover, ownedWorktreeName, runCommands, worktreeChangesFor } from './harness/commands.ts';
import type { LooseGroupCleanup } from './projects/loose-cleanup.ts';
import { removeGroupWorktree } from './projects/worktree-remove.ts';
import { worktreeChanges } from './git/worktree-changes.ts';
import { nextSeq, settled } from './harness/message-records.ts';
import { ROOM_USER } from '../shared/bots/names.ts';
import { answerResumeFailedMessage } from './bots/messages.ts';
import type { RoleResumer } from './bots/resume.ts';
import { createBotsService } from './bots/service.ts';
import { botsServiceDeps } from './bots/wire.ts';
import type { CreateCommandDeps } from './harness/create-commands.ts';
import { resumePrompt, resumeSession } from './harness/resume.ts';
import { deliveryInputFor, deliveryText, planDelivery } from './pi/messages.ts';
import { listPiModels } from './pi/models.ts';
import { buildCandidates } from './refs/candidates.ts';
import { createRef, refTarget } from './refs/create.ts';
import { resolveTokens, promptWithRefs } from './refs/resolve.ts';
import { sessionTerminalOf, type GroupRecord, type GroupStore } from './state/groups.ts';
import type { ProjectStore } from './state/projects.ts';
import { createBannerTracker } from './state/banner.ts';
import { createHarnessWatch } from './state/harness-watch.ts';
import { createQuestionCounts } from './state/question-counts.ts';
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
import type { OrcaService } from './orca/index.ts';
import type { IndexService } from './db/index.ts';
import type { SettingsStore } from './state/store.ts';

/**
 * 하네스 CLI 경로. 앱과 같은 체크아웃에 있으므로 app.getAppPath() 기준 상대 경로를 쓴다.
 * 허브 지시문과 메시지 답장 명령이 같은 경로를 알려야 한다 — 두 곳에 적지 않는다.
 */
export const harnessCliPath = (): string => join(app.getAppPath(), 'packages/harness/src/cli.ts');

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
  /** 시작 시 자동 삭제(프로젝트에 속하지 않은 그룹). 창을 열기 전에 즉시 삭제를 끝낸 것을 받고, 미룬 삭제는 Orca 가 처음 연결되면 여기서 돌린다. */
  looseCleanup: LooseGroupCleanup;
  /** 앱이 기록한 봇·허브·역할 세션을 같은 세션 id 로 다시 띄운다(단위 16, Q-A6). */
  resumer: RoleResumer;
  settings: SettingsStore;
  orca: OrcaService;
  pi: PiService;
  index: IndexService;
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

export function registerIpc(deps: IpcDeps): { dispose: () => void } {
  const { groups, projects, projectService, projectHub, projectDelete, groupEditor, looseCleanup, resumer, createCommands, settings, orca, pi, index, harness } = deps;
  const sessions = new Map<string, SessionRef>();
  /** 배너 판정과 닫은 배너 기억(UX-02). 앱을 다시 켜면 비워진다. */
  const banners = createBannerTracker();
  /** 마지막으로 만든 상태의 하네스 판정. 고른 그룹의 판정이 달라지면 상태를 다시 민다(상태 파일이 생기거나 사라질 때). */
  const harnessWatch = createHarnessWatch();
  /** git 명령은 짧게 끊는다 — 감사 시작이 멈추면 pump 전체가 밀린다. */
  const execFileGit = (args: readonly string[], cwd: string): Promise<{ stdout: string }> =>
    new Promise((resolve, reject) => {
      execFile('git', [...args], { cwd, timeout: 15_000 }, (error, stdout) => {
        if (error === null) resolve({ stdout });
        else reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  const unsubscribers: Array<() => void> = [];
  /** 마지막으로 화면에 알린 Orca 연결 상태. 같은 상태가 폴링마다 다시 밀리지 않게 한다. */
  let pushedOrcaState: AppStatus['orca'] | null = null;

  const push = (event: PushEvent): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(EVT_CHANNEL, event);
    }
  };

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

  /** 프로젝트 그룹은 허브를 기록된 세션 id 로만 판정한다. 프로젝트 폴더에서 사용자가 직접 띄운 세션을 허브로 잡지 않는다(결정 32). */
  const hubByIdOnlyFor = (groupId: string): boolean => groups.get(groupId)?.projectId != null;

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

  /**
   * 재개로 뜬 PTY 를 그룹 파일에 기억한다. 기억하지 않으면 다음 메시지가 같은 세션을 또 재개해
   * 세션이 중복되므로 성공한 재개는 반드시 여기로 남긴다.
   */
  const rememberTerminal = async (groupId: string, cwd: string, terminalId: string): Promise<void> => {
    const group = groups.get(groupId);
    if (group === null) return;
    if (samePath(cwd, group.hubCwd)) {
      await groups.setHubTerminal(groupId, terminalId);
      return;
    }
    const worktreeId = group.worktreeIds.find((id) => samePath(group.worktreePaths[id] ?? '', cwd));
    if (worktreeId === undefined) return;
    await groups.setWorktreeTerminal(groupId, worktreeId, terminalId);
  };

  /** Bots 방(프로젝트 단위 대화)의 합성·전송·전달. 프로젝트 범위 메시지의 유일한 전달자다. */
  const botsService = createBotsService(
    botsServiceDeps({
      projects,
      groups,
      orca,
      resumer,
      harness,
      groupSessions: async (groupId, fresh) =>
        (
          await pi.sessions(groupId, rootsOf(groupId), groups.get(groupId)?.hubSessionId ?? null, excludedFor(groupId), {
            hubByIdOnly: hubByIdOnlyFor(groupId),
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
   * 판정(어디로 보낼지)은 `planDelivery` 가 하고 여기서는 실행과 상태 전이 기록만 한다.
   */
  const deliverMessages = async (groupId: string): Promise<void> => {
    if (isPaused(groupId) || delivering.has(groupId)) return;
    delivering.add(groupId);
    try {
      const snapshot = await harness.readSnapshot(groupId);
      const pending = snapshot.messages.filter((message) => message.status === 'pending');
      if (pending.length === 0) return;

      const live = await pi.sessions(groupId, rootsOf(groupId), groups.get(groupId)?.hubSessionId ?? null, excludedFor(groupId), {
        hubByIdOnly: hubByIdOnlyFor(groupId),
      });
      // 같은 배치에서 같은 세션을 두 번 재개하면 Pi 프로세스가 중복된다 — 재개한 세션은 실행 중으로 본다.
      let known = live.sessions;
      let seq = nextSeq(snapshot);
      // 전달문(AX-09)의 답장 명령에 쓸 CLI 경로·허브 id 는 배치 안에서 같다.
      const hubSessionId = groups.get(groupId)?.hubSessionId ?? null;
      const projectId = groups.get(groupId)?.projectId ?? null;
      const cliPath = harnessCliPath();

      for (const message of pending) {
        const at = new Date().toISOString();
        // 손상·수기 편집 레코드 하나가 배치를 멈추지 않게 한다: 스토어는 body 타입을 검사하지 않으므로
        // (store.ts isRecord) body 가 문자열이 아니면 그 메시지만 실패로 정리하고 다음 메시지를 계속 처리한다.
        if (typeof message.body !== 'string') {
          await harness.append(groupId, settled(message, seq++, '메시지 본문(body)이 문자열이 아닙니다', false, at));
          continue;
        }

        // 프로젝트 그룹에서 사용자에게 가는 말은 방에 보이는 것이 곧 전달이다(결정 14). 보낼 터미널이 없다.
        if (projectId !== null && message.toSessionId === ROOM_USER) {
          await harness.append(groupId, settled(message, seq++, null, false, at));
          continue;
        }

        const recipient = known.find((session) => session.id === message.toSessionId) ?? null;
        const plan = planDelivery({
          message,
          sessions: known,
          terminalId: recipient === null ? null : terminalIdFor(groupId, recipient),
          now: Date.now(),
        });

        // 재개도 전달도 불가능하면 메시지는 그대로 두고 실패 사유만 덧붙인다(수용기준 25).
        if (plan.action === 'fail') {
          await harness.append(groupId, settled(message, seq++, plan.reason, false, at));
          continue;
        }

        // 받는 세션은 본문만으로는 보낸 세션·답장 방법을 모른다 — 실시간 전달·자동 재개가 같은 문장을 쓴다.
        const text = deliveryText(
          deliveryInputFor({ message, groupId, cliPath, sessions: known, hubSessionId }),
        );

        if (plan.action === 'deliver') {
          const sent = await orca.sendPrompt(plan.terminalId, text);
          let failure: string | null = null;
          if (!sent.ok) failure = sent.error;
          await harness.append(groupId, settled(message, seq++, failure, false, at));
          continue;
        }

        // 프로젝트 그룹의 세션은 앱이 기록한 id 로만 재개한다(결정 35). 기록에 없으면 `받는 세션이 없습니다` 로 실패한다.
        if (projectId !== null) {
          const resumed = await resumer.resume({ projectId, sessionId: message.toSessionId, cwd: plan.cwd, prompt: text });
          if (resumed.ok) known = known.map((entry) => (entry.id === message.toSessionId ? { ...entry, state: 'running' } : entry));
          await harness.append(groupId, settled(message, seq++, resumed.ok ? null : resumed.error, true, at));
          continue;
        }

        const launched = await orca.launchPi({ cwd: plan.cwd, prompt: text, model: plan.model });
        if (!launched.ok) {
          await harness.append(groupId, settled(message, seq++, launched.error, true, at));
          continue;
        }
        if (launched.result.terminalId !== null) {
          await rememberTerminal(groupId, plan.cwd, launched.result.terminalId);
          known = known.map((entry) =>
            entry.id === message.toSessionId ? { ...entry, state: 'running' } : entry,
          );
        }
        await harness.append(groupId, settled(message, seq++, null, true, at));
      }

      // 전달·실패가 두 채팅에 바로 보여야 하므로 전이가 끝난 스냅샷을 민다.
      await pushHarness(groupId);
      if (projectId !== null) push({ type: 'bots', projectId });
    } finally {
      delivering.delete(groupId);
    }
  };

  const availability = async (groupId: string | null): Promise<HarnessAvailability> => {
    if (groupId === null) return 'missing';
    const snapshot = await harness.readSnapshot(groupId);
    return snapshot.availability;
  };

  const orcaState = (snapshot: OrcaSnapshot): AppStatus['orca'] => {
    if (snapshot.reachable) return 'ok';
    return snapshot.stale ? 'unknown' : 'offline';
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

  /** 프로젝트 범위 요청(봇의 create-group)을 실행한다. 삭제 중인 프로젝트·Orca 연결 없음은 건너뛰지 않고 실패 기록으로 남긴다(H6). */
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
    const worktrees = orca.get().worktrees;
    const terminalForSession = (sessionId: string): string | null => {
      const session = sessions.get(sessionId) ?? null;
      if (session === null) return null;
      const worktreeId = Object.keys(group.worktreePaths).find(
        (id) => group.worktreePaths[id] !== undefined && session.worktreeId === group.worktreePaths[id],
      );
      if (worktreeId !== undefined) return group.worktreeTerminals[worktreeId] ?? null;
      return session.worktreeId === group.hubCwd ? group.hubTerminalId : null;
    };
    const executed = await runCommands(
      pending,
      {
        worktreeName: ownedWorktreeName(group.worktreeIds, worktrees),
        terminalForSession,
      },
      {
        removeWorktree: hubWorktreeRemover(orca, groups),
        closeTerminal: (terminalId) => orcaJson(['terminal', 'close', '--terminal', terminalId]),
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
    // Orca 는 읽기가 끝난 뒤에 본다. 먼저 읽어 두면 그 사이에 끊긴 연결을 옛 값으로 되돌려 미는 상태가 나올 수 있다.
    const snapshot = orca.get();
    return {
      orca: orcaState(snapshot),
      groups: liveGroups().map((group) => ({
        id: group.id,
        name: group.name,
        note: group.note,
        projectId: group.projectId,
        worktreeNames: group.worktreeNames,
        sessionNames: group.sessionNames,
        worktreeIds: group.worktreeIds,
        parentRepo: group.parentRepo,
        hubCwd: group.hubCwd,
        hubRepoId: group.hubRepoId,
      })),
      projects: projects.list(),
      harness: harnessState,
      pendingQuestions: questionCounts.snapshot(liveGroups(), projects.list()),
      orcaBin: orcaBin(),
      banner: banners.pick({
        orcaReachable: snapshot.reachable,
        selectedGroupId,
        groupIds: liveGroups().map((group) => group.id),
        harness: harnessState,
        looseRemoved: looseCleanup.summary(),
      }),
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
    const countChanged = questionCounts.setGroup(groupId, snapshot.questions, ticket);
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
    buildCandidates({ snapshot: orca.get(), groupRoots: rootsOf(groupId), head: '' });

  /** 그룹별 허브 재생성 시도 시각. planHub 의 재시도 간격에 쓴다. */
  const hubAttempts = new Map<string, string>();

  /**
   * 허브 세션에 넘길 초기 프롬프트(SPEC H3). 프리셋 지시 + 첫 요청을 시스템 지시로 합친다.
   * 하네스 CLI 는 앱과 같은 체크아웃에 있으므로 app.getAppPath() 기준 상대 경로를 쓴다.
   */
  const hubPromptFor = (group: GroupRecord): string =>
    hubInitialPrompt({
      groupId: group.id,
      groupName: group.name,
      groupCwd: group.hubCwd,
      cliPath: harnessCliPath(),
      preset: group.preset ?? HUB_FALLBACK_PRESET,
      firstPrompt: group.firstPrompt ?? '',
    });

  /** 수용기준 15: 허브 세션이 사라지면 그룹 폴더에서 새 허브를 띄우거나 기존 세션을 채택한다. */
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
      // 결정 35: 프로젝트 그룹의 허브는 기록된 세션 id 로만 판정한다(그룹 폴더의 다른 세션을 채택하지 않는다).
      adoptByCwd: group.projectId === null,
    });
    if (plan.action === 'adopt') {
      await groups.setHubSession(groupId, plan.sessionId);
      push({ type: 'status', status: await statusOf() });
      return;
    }
    if (plan.action !== 'launch') return;
    hubAttempts.set(groupId, new Date().toISOString());
    // 결정 43: 프로젝트 그룹의 허브는 기록된 세션 id 로 다시 시작한다(세션 파일이 있으면 이어서, 없으면 같은 id 로 새로). 옛 방식 허브는 띄우지 않는다.
    if (group.projectId !== null) {
      await projectHub.relaunch(groupId);
      return;
    }
    const receipt = await orca.launchPi({ cwd: group.hubCwd, prompt: hubPromptFor(group), model: HUB_MODEL });
    if (!receipt.ok || receipt.result.terminalId === null) return;
    await groups.setHubTerminal(groupId, receipt.result.terminalId);
    await groups.setHubSession(groupId, null);
  };

  // 같은 세션 목록을 3초마다 다시 보내지 않는다. 렌더러는 그룹을 고를 때 `pi:sessions` 로 직접 읽으므로 변경분만 보내도 된다(검토 04b M1).
  const sessionsChanged = createChangeGate();
  const rememberSessions = async (groupId: string, ensure = true, reuseScan = false): Promise<void> => {
    const result = await pi.sessions(
      groupId,
      rootsOf(groupId),
      groups.get(groupId)?.hubSessionId ?? null,
      excludedFor(groupId),
      { reuseScan, hubByIdOnly: hubByIdOnlyFor(groupId) },
    );
    for (const session of result.sessions) {
      sessions.set(session.id, { groupId, worktreeId: session.worktreeId });
    }
    if (sessionsChanged(groupId, result)) push({ type: 'sessions', groupId, ...result });
    if (ensure && !isPaused(groupId)) await ensureHub(groupId, result.sessions);
    // 세션 목록이 갱신되면 대기 메시지를 바로 전달한다(수용기준 24). 실패는 상태 레코드로 남는다.
    void deliverMessages(groupId).catch(() => undefined);
    void deliverCommands(groupId).catch((error: unknown) => { console.error('[deliverCommands]', error); });
  };

  const recordLaunch = async (
    groupId: string,
    request: StartSessionRequest,
    receipt: OrcaLaunchReceipt,
    path: string,
  ): Promise<void> => {
    if (receipt.terminalId === null) return;
    if (request.worktreeId === null) await groups.setHubTerminal(groupId, receipt.terminalId);
    else await groups.setWorktreeTerminal(groupId, request.worktreeId, receipt.terminalId);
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
    const started = await runPendingAudits(
      groupId,
      await harness.readSnapshot(groupId),
      { repoPath: group.hubCwd, model: HUB_MODEL },
      {
        headCommit: async (repoPath) => {
          try {
            const { stdout } = await execFileGit(['rev-parse', 'HEAD'], repoPath);
            const commit = stdout.trim();
            return commit === '' ? null : commit;
          } catch {
            return null;
          }
        },
        // 감사 세션 id 는 세션 파일이 생긴 뒤 채워진다. 여기서는 세션을 띄우는 것까지만 책임진다.
        launch: async ({ cwd, prompt, model }) => {
          const result = await orca.launchPi({ cwd, prompt, model });
          if (!result.ok) return { ok: false, error: result.error };
          return { ok: true, sessionId: null };
        },
        append: async (target, record) => { await harness.append(target, record); },
        now: () => new Date().toISOString(),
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
    const current = await mtimeOf(groupStateFile(groupId));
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
    const files = [projectStateFile(projectId), ...groups.list().filter((group) => group.projectId === projectId).map((group) => groupStateFile(group.id))];
    const signature = (await Promise.all(files.map((file) => mtimeOf(file)))).join('|');
    if (seenRoom.get(projectId) === signature) return;
    // 읽기가 던지면 서명을 남기지 않아 다음 주기에 다시 시도한다.
    await refreshProjectQuestions(projectId);
    seenRoom.set(projectId, signature);
    push({ type: 'bots', projectId });
  };
  // 그룹이 여럿이면 한 주기가 3초를 넘을 수 있어 겹치지 않게 한다. 그룹 하나의 실패가 나머지를 막지 않는다.
  let syncing = false;
  let looseDeferredRan = false;
  const sync = setInterval((): void => {
    if (syncing) return;
    syncing = true;
    void (async (): Promise<void> => {
      // Orca 가 처음 연결되면 미룬 자동 삭제를 한 번 돌린다. 지운 그룹은 아래 목록에서 빠진다.
      if (!looseDeferredRan && orca.get().reachable) {
        looseDeferredRan = true;
        if (looseCleanup.hasDeferred()) {
          await looseCleanup.run({ orcaReady: true }).catch((error: unknown) => { console.error('[looseCleanup]', error); });
          push({ type: 'status', status: await statusOf() });
        }
      }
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
        await deliverProjectCommands(project.id).catch((error: unknown) => { console.error('[deliverProjectCommands]', error); });
        await botsService.deliver(project.id).catch((error: unknown) => { console.error('[deliverProjectMessages]', error); });
        await syncRoom(project.id).catch(() => undefined);
      }
    })().finally(() => { syncing = false; });
  }, 3_000);
  sync.unref();

  handle('app:status', () => statusOf());
  handle('app:settings:get', () => settings.get());
  handle('app:settings:set', async (patch: Partial<Settings>) => {
    const next = settings.set(patch);
    push({ type: 'status', status: await statusOf() });
    return next;
  });
  // 렌더러가 보낸 값은 믿지 않는다: 요청이 없거나 `kind` 가 닫을 수 없는 종류면 `dismiss` 가 아무것도 기억하지 않는다.
  handle('app:banner:dismiss', async (request?: { kind?: unknown }) => {
    banners.dismiss(request?.kind, settings.get().lastGroupId);
    return statusOf();
  });

  // ── Orca ──────────────────────────────────────────────────────
  handle('orca:snapshot', () => orca.get());
  handle('orca:refresh', async () => orca.refresh());

  // ── Pi 세션 ───────────────────────────────────────────────────
  handle('pi:sessions', async ({ groupId }) => {
    await rememberSessions(groupId);
    return pi.sessions(groupId, rootsOf(groupId), groups.get(groupId)?.hubSessionId ?? null, excludedFor(groupId), {
      hubByIdOnly: hubByIdOnlyFor(groupId),
    });
  });

  handle('pi:messages', async ({ sessionId, limit }) => {
    const result = await pi.messages(sessionId);
    return { messages: limit > 0 ? result.messages.slice(-limit) : result.messages, warnings: result.warnings };
  });

  handle('pi:send', async ({ sessionId, text }): Promise<MutationResult> => {
    const ref = sessions.get(sessionId);
    if (ref === undefined) return fail('세션을 찾을 수 없습니다');
    const validation = resolveTokens(tokenizeRefs(text), await candidates(ref.groupId));
    if (!validation.ok) return fail('미해석 참조가 있어 보낼 수 없습니다');
    const terminalId = terminalIdFor(ref.groupId, { id: sessionId, worktreeId: ref.worktreeId });
    if (terminalId === null) return fail('터미널을 찾을 수 없습니다');
    // 참조가 해석됐으면 본문 뒤에 레포·브랜치·워크트리·경로 블록을 붙여 보낸다(acceptance 30행).
    const sent = await orca.sendPrompt(terminalId, promptWithRefs(text, validation.resolutions, orca.get()));
    return sent.ok ? { ok: true, error: null } : fail(sent.error);
  });

  handle('pi:start', async (request): Promise<StartSessionResult> => {
    const group = groups.get(request.groupId);
    if (group === null) return { ok: false, sessionId: null, error: '그룹을 찾을 수 없습니다' };
    const path = request.worktreeId === null ? group.hubCwd : (group.worktreePaths[request.worktreeId] ?? '');
    if (path === '') return { ok: false, sessionId: null, error: '워크트리를 찾을 수 없습니다' };
    const launch = await orca.launchPi({ cwd: path, prompt: request.prompt ?? request.title, model: request.model });
    if (!launch.ok) return { ok: false, sessionId: null, error: launch.error };
    await recordLaunch(request.groupId, request, launch.result, path);
    return { ok: true, sessionId: null, error: null };
  });

  // ── 하네스(Goal/List/Loop/Audit/TODO/질문/메시지) ──────────────
  handle('harness:snapshot', async ({ groupId }) => {
    const ticket = questionCounts.beginGroup(groupId);
    const snapshot = await harness.readSnapshot(groupId);
    await pushStatusIf(questionCounts.setGroup(groupId, snapshot.questions, ticket));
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
      const failure = await resumeProjectAsker(answered.scope.projectId, answered.question);
      await refreshProjectQuestions(answered.scope.projectId);
      push({ type: 'bots', projectId: answered.scope.projectId });
      return answerResult(failure);
    }
    const failure = await resumeAfterAnswer(answered.scope.groupId, answered.question);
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

  // ── 검색 인덱스 ───────────────────────────────────────────────
  handle('history:list', (query: HistoryListQuery) => index.list(query));
  handle('history:search', async (query: HistorySearchQuery): Promise<HistorySearchResult> => index.search(query));
  /** 모델 선택지 — `pi --list-models`. 앱 설정·새 세션·워크트리 추가 대화상자가 같이 쓴다(UX-15). */
  handle('models:pi', () => listPiModels());

  // ── 프로젝트 ──────────────────────────────────────────────────
  // 결과가 실패여도 상태는 바뀌었을 수 있다(예: 봇 시작 실패는 프로젝트가 만들어진 뒤다). 항상 상태를 다시 보낸다.
  const pushStatus = async (): Promise<void> => {
    push({ type: 'status', status: await statusOf() });
  };
  handle('project:create', async (request) => {
    const result = await projectService.create(request);
    await pushStatus();
    return result;
  });
  handle('project:update', async (request) => {
    const result = await projectService.update(request);
    await pushStatus();
    return result;
  });
  handle('project:restart-bot', async ({ projectId }) => {
    const result = await projectService.restartBot(projectId);
    await pushStatus();
    return result;
  });
  handle('project:check-repo', (request) => projectService.checkRepo(request));
  handle('project:repo-usage', ({ projectId }) => projectService.repoUsage(projectId));
  handle('project:delete-preview', ({ projectId }) => previewProjectDelete(projectDelete, projectId));
  handle('project:delete', async (request) => {
    const result = await deleteProject(projectDelete, request);
    await pushStatus();
    return result;
  });
  handle('group:move', async (request) => {
    const result = await groupEditor.move(request);
    await pushStatus();
    return result;
  });
  handle('group:update', async (request) => {
    const result = await groupEditor.update(request);
    await pushStatus();
    return result;
  });

  handle('history:index', (): IndexProgress => index.progress());

  // ── 참조 ──────────────────────────────────────────────────────
  handle('refs:candidates', async ({ groupId, head }) =>
    buildCandidates({ snapshot: orca.get(), groupRoots: rootsOf(groupId), head }),
  );
  handle('refs:resolve', async ({ groupId, tokens }) => resolveTokens(tokens, await candidates(groupId)));
  handle('refs:create', async ({ groupId, kind, handle: refHandle }) => {
    const group = groups.get(groupId);
    const target = refTarget(orca.get(), group?.worktreeIds ?? [], group?.parentRepo ?? '');
    const created = await createRef(orca, { kind, handle: refHandle, repo: target.repo, base: target.base });
    // 만든 워크트리를 그룹에 붙여야 후보·해석에 잡혀 실제로 전송할 수 있다(SPEC 587).
    if (created.candidate !== null && created.worktreeId !== null && group !== null) {
      await groups.linkWorktree(groupId, created.worktreeId, created.candidate.detail);
      // 방금 만든 워크트리가 스냅샷에 들어와야 후보·해석에 잡힌다.
      await orca.refresh();
      push({ type: 'orca', snapshot: orca.get() });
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
          (await pi.sessions(id, rootsOf(id), groups.get(id)?.hubSessionId ?? null, excludedFor(id), { hubByIdOnly: hubByIdOnlyFor(id) })).sessions,
      },
      groupId,
    ),
  );
  handle('group:delete', async ({ groupId }: DeleteGroupRequest): Promise<MutationResult> => {
    const result = await groupEditor.remove(groupId);
    push({ type: 'status', status: await statusOf() });
    return result;
  });

  handle('worktree:create', async (request: CreateWorktreeRequest): Promise<MutationResult> => {
    const created = await orca.createWorktree({
      repo: request.repo,
      name: request.name,
      branch: request.branch,
      base: request.base,
      parentWorktreeId: request.parentWorktreeId,
    });
    if (!created.ok) return fail(created.error);
    if (created.result === null) return fail('워크트리 생성 결과를 해석하지 못했습니다');
    await groups.linkWorktree(request.groupId, created.result.id, created.result.path);
    push({ type: 'orca', snapshot: orca.get() });
    return { ok: true, error: null };
  });

  handle('worktree:remove', async (request: RemoveWorktreeRequest): Promise<MutationResult> => {
    const result = await removeGroupWorktree({ groups, orca }, request);
    if (result.ok) push({ type: 'orca', snapshot: orca.get() });
    return result;
  });

  handle('worktree:changes', (request: WorktreeChangesRequest): Promise<WorktreeChangesResult> =>
    // 소속 규칙·경로 출처(요청이 아니라 Orca 행)는 worktreeChangesFor 가 지키고 단위 테스트가 고정한다.
    worktreeChangesFor({
      groupId: request.groupId,
      worktreeId: request.worktreeId,
      groups: groups.list(),
      worktrees: orca.get().worktrees,
      read: worktreeChanges,
    }),
  );

  // ── 구독 ──────────────────────────────────────────────────────
  unsubscribers.push(
    () => clearInterval(sync),
    orca.onChange((snapshot: OrcaSnapshot) => {
      push({ type: 'orca', snapshot });
      // 배너와 Orca 알약은 상태(`status`)에서 그린다. 연결 상태가 바뀔 때만 상태를 다시 밀어 실행 중에도 따라가게 한다.
      const next = orcaState(snapshot);
      if (next === pushedOrcaState) return;
      pushedOrcaState = next;
      void pushStatusIf(true).catch((error: unknown) => {
        console.error('[orca status push]', error);
      });
    }),
    index.onChange((progress: IndexProgress) => push({ type: 'index', progress })),
  );

  async function answerQuestion(
    request: AnswerQuestionRequest,
  ): Promise<{ scope: { kind: 'group'; groupId: string } | { kind: 'project'; projectId: string }; question: QuestionRecord } | null> {
    if (request.projectId !== undefined) {
      const snapshot = await harness.readProjectSnapshot(request.projectId);
      const question = snapshot.questions.find((item) => item.id === request.questionId);
      if (question === undefined) return null;
      const answered: QuestionRecord = {
        ...question,
        seq: Math.max(...snapshot.questions.map((item) => item.seq), 0) + 1,
        status: 'answered',
        answer: request.answer,
        answeredAt: new Date().toISOString(),
      };
      await harness.appendProject(request.projectId, answered);
      return { scope: { kind: 'project', projectId: request.projectId }, question: answered };
    }
    for (const group of groups.list()) {
      const snapshot = await harness.readSnapshot(group.id);
      const question = snapshot.questions.find((item) => item.id === request.questionId);
      if (question === undefined) continue;
      const answered: QuestionRecord = {
        ...question,
        seq: Math.max(...snapshot.questions.map((item) => item.seq), 0) + 1,
        status: 'answered',
        answer: request.answer,
        answeredAt: new Date().toISOString(),
      };
      await harness.append(group.id, answered);
      return { scope: { kind: 'group', groupId: group.id }, question: answered };
    }
    return null;
  }

  /** 프로젝트 범위 질문(봇의 `ask`)에 답한 뒤 질문한 세션을 이어서 움직인다. 실패하면 사유를 돌려준다. */
  async function resumeProjectAsker(projectId: string, question: QuestionRecord): Promise<string | null> {
    if (question.sessionId === null) return null;
    return botsService.tell(projectId, question.sessionId, resumePrompt(question));
  }

  /**
   * 답이 기록되면 질문한 세션을 다시 움직인다(SPEC-hub §26). 살아 있는 터미널이 있으면 그리로
   * 이어서 진행하라는 한 줄을 보내고, 아니면 같은 cwd 로 세션을 재개한다.
   */
  async function resumeAfterAnswer(groupId: string, question: QuestionRecord): Promise<string | null> {
    if (question.sessionId === null) return null;
    // 세션이 `show` 로 질문을 다시 찾지 않아도 되게, 기록된 답을 그대로 문장에 담는다(AX-08).
    const prompt = resumePrompt(question);
    // 프로젝트 그룹의 세션은 앱이 기록한 id 로만 움직인다(결정 35). 사용자가 직접 띄운 세션을 같은 폴더 기준으로 집지 않는다.
    const projectId = groups.get(groupId)?.projectId ?? null;
    if (projectId !== null) {
      return botsService.tell(projectId, question.sessionId, prompt);
    }
    const live = await pi.sessions(groupId, rootsOf(groupId), null, excludedFor(groupId), { hubByIdOnly: hubByIdOnlyFor(groupId) });
    const session = live.sessions.find((entry) => entry.id === question.sessionId) ?? null;
    const terminalId = session === null ? null : terminalIdFor(groupId, session);
    if (session !== null && terminalId !== null) {
      // 앱과 실측 스크립트가 같은 문구·경로를 쓰도록 헬퍼로 모았다(수용기준 26).
      await resumeSession(orca, { session, terminalId, prompt });
      return null;
    }

    const cwd = session?.worktreeId ?? '';
    if (cwd === '') return null;
    const launched = await orca.launchPi({ cwd, prompt, model: session?.model ?? null });
    if (launched.ok && launched.result.terminalId !== null) {
      await rememberTerminal(groupId, cwd, launched.result.terminalId);
    }
    return null;
  }

  return {
    dispose(): void {
      for (const off of unsubscribers) off();
      for (const channel of ipcChannels) ipcMain.removeHandler(channel);
    },
  };
}

function fail(error: string): MutationResult {
  return { ok: false, error };
}

/** 답은 이미 기록됐다. 이어 가지 못한 사유는 입력창에 그대로 알린다(검토 M-2). */
function answerResult(failure: string | null): MutationResult {
  return failure === null ? { ok: true, error: null } : fail(answerResumeFailedMessage(failure));
}

const ipcChannels = [
  'app:status',
  'app:settings:get',
  'app:settings:set',
  'app:banner:dismiss',
  'orca:snapshot',
  'orca:refresh',
  'pi:sessions',
  'pi:messages',
  'pi:send',
  'pi:start',
  'harness:snapshot',
  'harness:answer',
  'history:list',
  'history:search',
  'history:index',
  'refs:candidates',
  'refs:resolve',
  'refs:create',
  'group:delete',
  'group:delete-preview',
  'worktree:create',
  'worktree:remove',
  'worktree:changes',
  'models:pi',
  'bots:room',
  'bots:send',
  'project:create',
  'project:update',
  'project:restart-bot',
  'project:check-repo',
  'project:repo-usage',
  'project:delete-preview',
  'project:delete',
  'group:move',
  'group:update',
] as const;
