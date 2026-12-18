import { app, BrowserWindow, Notification, dialog, ipcMain, shell } from 'electron';
import type { Event as ElectronEvent, WebContents } from 'electron';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { harnessCliPath, registerIpc, wikiGuardPath } from './ipc.ts';
import { createRoleResumer } from './bots/resume.ts';
import { launchRoleSession, type LaunchRequest } from './pi/launch.ts';
import { createAutoResumer, type ResumeOutcome } from './session/auto-resume.ts';
import { runningStoreFor, type RunningSessionRecord } from './session/running-store.ts';
import { createTrayService, type TrayService } from './tray/tray-service.ts';
import { decideClose, rememberedCloseAction, trayQuitWarning } from './window/close-policy.ts';
import { createProjectHub } from './projects/hub.ts';
import { createProjectService } from './projects/service.ts';
import { createKnowledgeManager } from './projects/knowledge.ts';
import { projectDeleteDeps } from './projects/delete-wire.ts';
import { createGroupEditor } from './projects/group-edit.ts';
import { createLooseGroupCleanup } from './projects/loose-cleanup.ts';
import { removeWorktreeForCleanup } from './projects/worktree-remove.ts';
import { projectServiceDeps, removeFolderOnDisk } from './projects/wire.ts';
import { createWorktreeService } from './worktree-service.ts';
import { createTerminalManager } from './terminal/manager.ts';
import { createPiService } from './pi/index.ts';
import { listPiModels } from './pi/models.ts';
import { createGroupStore } from './state/groups.ts';
import { createProjectStore } from './state/projects.ts';
import { createSettingsStore } from './state/store.ts';
import { createTerminalLayoutStore } from './state/terminal-layout.ts';
import { appendGroupRecord, appendProjectRecord, readGroupSnapshot, readProjectSnapshot } from './harness/bridge.ts';
import { createCommandDeps } from './harness/create-wire.ts';
import { applyFirstRunResetOnce } from './first-run-reset.ts';
import { appSettingsFile, dataDir, modelsDir, wikiDir } from './paths.ts';
import { createModelWire } from './wiki/model-wire.ts';
import { appendGroupEvent } from '../../packages/harness/src/wiki/store.ts';
import { OVERLAY_ZOOM_CHANNEL, TITLEBAR, overlayHeight } from '../shared/window-chrome.ts';
import type { HarnessRecord } from '../shared/contract/harness.ts';
import {
  EVT_CHANNEL,
  type CloseChoiceRequest,
  type MutationResult,
  type PushEvent,
} from '../shared/contract/index.ts';

const isDev = !app.isPackaged;
let quitting = false;
let showMainWindow: (() => void) | null = null;

/** 모든 창에 푸시 이벤트를 보낸다(ipc.ts 의 push 와 같은 채널). */
function broadcast(event: PushEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(EVT_CHANNEL, event);
  }
}

// 이 앱은 텍스트·SVG 중심이라 GPU 가속 이득이 작고, Windows 에서 반복 실행 시 GPU 컨텍스트
// 고갈로 렌더러가 죽는다(E2E 전체 실행에서 `Page crashed`). 기본은 소프트웨어 렌더링.
if (process.env['GRAPH_PI_ENABLE_GPU'] !== '1') app.disableHardwareAcceleration();

// e2e·스크립트가 앱을 띄울 때 창이 사용자의 (전체화면) 창을 가리거나 포커스를 빼앗지 않게 화면 밖(오프스크린)에서만 그린다.
// 그냥 숨긴 창은 requestAnimationFrame 이 초당 몇 번으로 떨어져 애니메이션·클릭 안정 판정이 멈춘다(실측 4회/초, 오프스크린 61회/초).
const headless = process.env['GRAPH_PI_HEADLESS'] === '1';

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1240,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: false,
    // 창 최소화·최대화·닫기 버튼은 OS 가 titleBarOverlay 로 그린다(UX-01). 예전 `frame: false` 는 버튼을 없앴다.
    // 색·높이는 Astryx 다크 테마의 surface/text 토큰과 layout.stylex.ts 의 타이틀바 높이에서 온다 — 한곳에서 온다.
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...TITLEBAR },
    backgroundColor: '#0b0d12',
    title: 'graph-pi',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: headless,
      backgroundThrottling: !headless,
    },
  });

  win.once('ready-to-show', () => {
    if (!headless) win.show();
  });
  // 렌더러가 죽으면 조용히 빈 화면이 된다. 원인을 로그로 남긴다.
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('[graph-pi] render-process-gone', details.reason, details.exitCode);
  });
  // 외부 링크는 앱 안에서 열지 않는다.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (isDev && devUrl !== undefined) void win.loadURL(devUrl);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));

  return win;
}

/**
 * 확대율 보고를 받아 OS 창 버튼 오버레이 높이를 `.titlebar` 띠에 맞춘다.
 * renderer 가 보낸 값은 신뢰하지 않는다: 유한수·0.25~5 만 받고 그 밖은 무시한다.
 * macOS 는 titleBarOverlay 색/높이를 받지 않고 신호등을 직접 그리므로 부르지 않는다.
 */
function applyTitleBarOverlayZoom(contents: WebContents, factor: unknown): void {
  if (process.platform === 'darwin') return;
  if (typeof factor !== 'number') return;
  const height = overlayHeight(factor);
  if (height === null) return;
  const win = BrowserWindow.fromWebContents(contents);
  if (win === null || win.isDestroyed()) return;
  win.setTitleBarOverlay({ ...TITLEBAR, height });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow?.();
  });
  void app.whenReady().then(async () => {
  // preload 가 알려 준 페이지 확대율로 오버레이 높이를 다시 맞춘다. `.titlebar` 는 확대를 따라 커지는데
  // 오버레이 높이는 DIP 고정이라, 확대 100% 가 아니면 OS 버튼이 타이틀바 아래 본문을 덮었다(UX-01).
  // 창이 다시 만들어져도 리스너는 하나만 두도록 여기서 한 번만 등록하고 sender 로 창을 찾는다.
  ipcMain.on(OVERLAY_ZOOM_CHANNEL, (event, factor: unknown) => {
    applyTitleBarOverlayZoom(event.sender, factor);
  });

  await applyFirstRunResetOnce(dataDir()).catch((error: unknown) => { console.error('[first-run-reset]', error); });
  const settings = createSettingsStore(appSettingsFile());
  const groups = createGroupStore();
  const projects = createProjectStore();
  // 읽을 수 없는 저장 파일은 덮어쓰지 않고 쓰기를 막는다(검토 04b H1). 사유를 로그에 남긴다.
  for (const reason of [groups.loadError(), projects.loadError()]) if (reason !== null) console.error(reason);
  const worktrees = createWorktreeService({
    repoPaths: () => projects.list().flatMap((project) => project.repos.map((repo) => repo.path)),
    intervalMs: 3_000,
  });
  const terminals = createTerminalManager();
  const pi = createPiService();

  let notifyModelStatus = (): void => {};
  const modelWire = createModelWire({ modelsDir: modelsDir(), onChange: () => notifyModelStatus() });
  const knowledge = createKnowledgeManager({
    projects,
    groups,
    launch: (req) =>
      launchRoleSession({ dataDir: dataDir(), roleModels: settings.get().roleModels, guardExtension: wikiGuardPath(), createTerminal: async (terminal) => terminals.create(terminal) }, req),
    closeTerminal: async (terminalId) => await terminals.close(terminalId),
    sessionFileExists: (sessionId) => pi.files().some((file) => file.sessionId === sessionId),
    cliPath: harnessCliPath,
    newSessionId: () => randomUUID(),
    ensureModel: () => modelWire.ensureModel(),
  });
  const serviceDeps = projectServiceDeps({ projects, groups, settings, worktrees, terminals, files: () => pi.files(), cliPath: harnessCliPath, guardExtension: wikiGuardPath(), knowledge, ensureModel: () => modelWire.ensureModel() });
  const projectService = createProjectService(serviceDeps);
  const projectHub = createProjectHub({
    ...serviceDeps,
    projects,
    groups,
    worktrees: () => worktrees.get().worktrees,
    repoPathOf: (repoId) => repoId,
  });
  const groupFolderOfId = (groupId: string): string | null => groups.get(groupId)?.hubCwd ?? null;
  const projectFolderOfId = (projectId: string): string | null => projects.get(projectId)?.folder ?? null;
  const harness = {
    readSnapshot: (groupId: string) => readGroupSnapshot(groupFolderOfId(groupId), groupId),
    readProjectSnapshot: (projectId: string) => readProjectSnapshot(projectFolderOfId(projectId), projectId),
    appendProject: async (projectId: string, record: HarnessRecord): Promise<void> => {
      const result = await appendProjectRecord(projectFolderOfId(projectId), record);
      if (!result.ok) throw new Error(result.error ?? '프로젝트 상태를 기록하지 못했습니다');
    },
    append: async (groupId: string, record: HarnessRecord): Promise<void> => {
      const result = await appendGroupRecord(groupFolderOfId(groupId), record);
      if (!result.ok) throw new Error(result.error ?? '그룹 상태를 기록하지 못했습니다');
    },
  };
  const projectDelete = projectDeleteDeps({ projects, groups, worktrees, terminals, files: () => pi.files(), harness });
  const groupEditor = createGroupEditor({
    groups,
    projects,
    closeTerminal: async (terminalId) => await terminals.close(terminalId),
    removeFolder: removeFolderOnDisk,
    appendGroupEvent: async (projectId, event) => {
      const project = projects.get(projectId);
      if (project === null) throw new Error(`프로젝트를 찾을 수 없습니다: ${projectId}`);
      await appendGroupEvent(wikiDir(project.folder), event);
    },
  });
  // 프로젝트에 속하지 않은 그룹을 지운다(SPEC-bots `시작 시 자동 삭제`). 창을 열기 전에 끝내야 첫 실행 판단이 '삭제 후' 기준이 된다.
  const looseCleanup = createLooseGroupCleanup({
    groups,
    projects,
    keptProjectIds: {
      list: () => settings.get().keptProjectIds,
      add: (ids) => { settings.set({ keptProjectIds: [...new Set([...settings.get().keptProjectIds, ...ids])] }); },
      remove: (ids) => { settings.set({ keptProjectIds: settings.get().keptProjectIds.filter((id) => !ids.includes(id)) }); },
    },
    removeWorktree: (groupId, worktreeId) => removeWorktreeForCleanup({ groups, worktrees }, groupId, worktreeId),
    removeGroup: (groupId) => groupEditor.remove(groupId),
    log: (message) => console.warn(message),
  });
  const createCommands = createCommandDeps({
    projects,
    groups,
    settings,
    worktrees,
    terminals,
    cliPath: harnessCliPath,
    readSnapshot: readGroupSnapshot,
    guardExtension: wikiGuardPath(),
    ensureModel: () => modelWire.ensureModel(),
    knowledge,
    removeGroupRecord: (groupId) => groupEditor.remove(groupId),
  });
  // 창을 열고 펌프를 돌리기 전에 끝낸다. 실패는 앱 시작을 막지 않고 로그만 남긴다(남은 그룹은 숨고 다음 시작에 다시 시도한다).
  // 정리는 워크트리 스냅샷으로 삭제 대상을 찾는다. 비어 있으면 워크트리를 없는 것으로 보고 남겨 두므로 먼저 읽는다.
  await worktrees.refresh().catch((error: unknown) => { console.error('[looseCleanup] worktree refresh', error); });
  await looseCleanup.run().catch((error: unknown) => { console.error('[looseCleanup]', error); });
  const launchWith = (req: LaunchRequest) =>
    launchRoleSession({ dataDir: dataDir(), roleModels: settings.get().roleModels, guardExtension: wikiGuardPath(), createTerminal: async (terminal) => terminals.create(terminal) }, req);
  const resumer = createRoleResumer({
    projects,
    groups,
    launch: launchWith,
    sendPrompt: (terminalId, text) => terminals.sendPrompt(terminalId, text),
  });

  // 앱이 꺼질 때 실행 중이던 세션을 시작 직후 하나씩 다시 이어한다(결정 100).
  const running = runningStoreFor(dataDir());
  const resumeDirect = async (record: RunningSessionRecord, prompt: string): Promise<ResumeOutcome> => {
    const result = await launchWith({
      role: record.role,
      modelSlot: record.modelSlot ?? undefined,
      cwd: record.cwd,
      scope: record.scope,
      title: record.title,
      sessionId: record.sessionId,
      resume: { prompt },
      model: record.model ?? null,
      thinking: record.thinking ?? null,
    });
    return { ok: result.ok, error: result.ok ? null : result.error };
  };
  const autoResume = createAutoResumer({
    records: running.list(),
    projectIdOf: (record) => projects.list().find((project) => project.folder === record.scope.projectDir)?.id ?? null,
    resumeRole: async (input) => {
      const result = await resumer.resume(input);
      return { ok: result.ok, error: result.ok ? null : result.error };
    },
    resumeDirect,
    onReport: (report) => broadcast({ type: 'resume-progress', report }),
  });

  const layout = createTerminalLayoutStore();

  // 창·트레이(결정 100). 창 닫기는 설정에 따라 묻기·숨기기·종료 중 하나로 흐른다.
  let mainWindow: BrowserWindow | null = null;
  let tray: TrayService | null = null;
  const runningCount = (): number =>
    new Set(terminals.list().filter((terminal) => terminal.state === 'running' && terminal.sessionId !== null).map((terminal) => terminal.sessionId)).size;
  const hideToTray = (win: BrowserWindow): void => {
    win.hide();
    if (!settings.get().trayNoticeShown) {
      settings.set({ trayNoticeShown: true });
      if (!headless && Notification.isSupported()) {
        new Notification({ title: 'Graph PI', body: '트레이에서 계속 실행 중' }).show();
      }
    }
  };
  const showWindow = (): void => {
    if (mainWindow === null || mainWindow.isDestroyed()) {
      openWindow();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  };
  const onWindowClose = (win: BrowserWindow, event: ElectronEvent): void => {
    if (quitting) return;
    const decision = decideClose(settings.get().closeAction);
    if (decision === 'quit') return;
    event.preventDefault();
    if (decision === 'hide') {
      hideToTray(win);
      return;
    }
    broadcast({ type: 'app-close-ask' });
  };
  const openWindow = (): BrowserWindow => {
    if (mainWindow !== null && !mainWindow.isDestroyed()) return mainWindow;
    const win = createWindow();
    mainWindow = win;
    win.on('close', (event) => onWindowClose(win, event));
    win.on('closed', () => {
      if (mainWindow === win) mainWindow = null;
    });
    return win;
  };
  const quitFromTray = async (): Promise<void> => {
    const warning = trayQuitWarning(runningCount());
    if (warning !== null) {
      const options = {
        type: 'warning' as const,
        title: warning.title,
        message: warning.title,
        detail: warning.detail,
        buttons: ['취소', '종료'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      };
      const { response } =
        mainWindow !== null && !mainWindow.isDestroyed()
          ? await dialog.showMessageBox(mainWindow, options)
          : await dialog.showMessageBox(options);
      if (response !== 1) return;
    }
    quitting = true;
    app.quit();
  };
  const closeChoice = async (request: CloseChoiceRequest): Promise<MutationResult> => {
    const remembered = rememberedCloseAction(request);
    if (remembered !== null) settings.set({ closeAction: remembered });
    if (request.action === 'tray') {
      if (mainWindow !== null && !mainWindow.isDestroyed()) hideToTray(mainWindow);
      return { ok: true, error: null };
    }
    if (request.action === 'quit') {
      quitting = true;
      app.quit();
      return { ok: true, error: null };
    }
    return { ok: false, error: '알 수 없는 창 닫기 동작입니다' };
  };
  tray = headless ? null : createTrayService({ onShow: showWindow, onQuit: () => { void quitFromTray(); } });
  showMainWindow = showWindow;

  // 세션이 정상 종료하면 이어할 기록에서 뺀다.
  const offTerminalExit = terminals.onExit((terminalId) => {
    if (quitting) return;
    const info = terminals.get(terminalId);
    if (info !== null && info !== undefined && info.sessionId !== null) running.remove(info.sessionId);
  });
  const trayTimer = setInterval(() => tray?.updateCount(runningCount()), 500);
  trayTimer.unref?.();

  const ipc = registerIpc({ groups, projects, projectService, projectHub, projectDelete, groupEditor, looseCleanup, resumer, autoResume, closeChoice, createCommands, settings, worktrees, terminals, layout, pi, harness, modelWire });
  notifyModelStatus = () => { void ipc.pushStatus(); };

  worktrees.start();
  pi.start();
  openWindow();
  // 모델 목록(`pi --list-models`, 첫 실행 약 21초)을 미리 읽어 두면 대화상자를 열 때 `읽는 중` 을 거의 보지 않는다. 시작을 막지 않고, 성공만 캐시된다(UX-15).
  void listPiModels();
  void autoResume.start();

  app.on('activate', () => {
    showWindow();
  });
  app.on('before-quit', () => {
    quitting = true;
    offTerminalExit();
    clearInterval(trayTimer);
    tray?.dispose();
    tray = null;
    ipc.dispose();
    worktrees.stop();
    terminals.dispose();
    pi.stop();
  });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
