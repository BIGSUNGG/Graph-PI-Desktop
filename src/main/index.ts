import { app, BrowserWindow, ipcMain, shell } from 'electron';
import type { WebContents } from 'electron';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { harnessCliPath, registerIpc, wikiGuardPath } from './ipc.ts';
import { createRoleResumer } from './bots/resume.ts';
import { launchRoleSession } from './pi/launch.ts';
import { createProjectHub } from './projects/hub.ts';
import { createProjectService } from './projects/service.ts';
import { createKnowledgeManager } from './projects/knowledge.ts';
import { projectDeleteDeps } from './projects/delete-wire.ts';
import { createGroupEditor } from './projects/group-edit.ts';
import { createLooseGroupCleanup } from './projects/loose-cleanup.ts';
import { removeWorktreeForCleanup } from './projects/worktree-remove.ts';
import { projectServiceDeps, removeFolderOnDisk, repoPathOfRepoId } from './projects/wire.ts';
import { createOrcaService } from './orca/index.ts';
import { createPiService } from './pi/index.ts';
import { listPiModels } from './pi/models.ts';
import { createGroupStore } from './state/groups.ts';
import { createProjectStore } from './state/projects.ts';
import { createSettingsStore } from './state/store.ts';
import { appendGroupRecord, appendProjectRecord, readGroupSnapshot, readProjectSnapshot } from './harness/bridge.ts';
import { createCommandDeps } from './harness/create-wire.ts';
import { applyLayoutV2Once } from './layout-v2.ts';
import { appSettingsFile, dataDir, modelsDir, wikiDir } from './paths.ts';
import { createModelWire } from './wiki/model-wire.ts';
import { appendGroupEvent } from '../../packages/harness/src/wiki/store.ts';
import { OVERLAY_ZOOM_CHANNEL, TITLEBAR, overlayHeight } from '../shared/window-chrome.ts';
import type { HarnessRecord } from '../shared/contract/harness.ts';

const isDev = !app.isPackaged;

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

void app.whenReady().then(async () => {
  // preload 가 알려 준 페이지 확대율로 오버레이 높이를 다시 맞춘다. `.titlebar` 는 확대를 따라 커지는데
  // 오버레이 높이는 DIP 고정이라, 확대 100% 가 아니면 OS 버튼이 타이틀바 아래 본문을 덮었다(UX-01).
  // 창이 다시 만들어져도 리스너는 하나만 두도록 여기서 한 번만 등록하고 sender 로 창을 찾는다.
  ipcMain.on(OVERLAY_ZOOM_CHANNEL, (event, factor: unknown) => {
    applyTitleBarOverlayZoom(event.sender, factor);
  });

  await applyLayoutV2Once(dataDir()).catch((error: unknown) => { console.error('[layout-v2]', error); });
  const settings = createSettingsStore(appSettingsFile());
  const groups = createGroupStore();
  const projects = createProjectStore();
  // 읽을 수 없는 저장 파일은 덮어쓰지 않고 쓰기를 막는다(검토 04b H1). 사유를 로그에 남긴다.
  for (const reason of [groups.loadError(), projects.loadError()]) if (reason !== null) console.error(reason);
  const orca = createOrcaService({ intervalMs: 3_000 });
  const pi = createPiService();

  let notifyModelStatus = (): void => {};
  const modelWire = createModelWire({ modelsDir: modelsDir(), onChange: () => notifyModelStatus() });
  const knowledge = createKnowledgeManager({
    projects,
    groups,
    launch: (req) =>
      launchRoleSession({ dataDir: dataDir(), roleModels: settings.get().roleModels, guardExtension: wikiGuardPath(), createTerminal: (terminal) => orca.createTerminal(terminal) }, req),
    closeTerminal: (terminalId) => orca.closeTerminal(terminalId),
    sessionFileExists: (sessionId) => pi.files().some((file) => file.sessionId === sessionId),
    cliPath: harnessCliPath,
    newSessionId: () => randomUUID(),
    ensureModel: () => modelWire.ensureModel(),
  });
  const serviceDeps = projectServiceDeps({ projects, groups, settings, orca, files: () => pi.files(), cliPath: harnessCliPath, guardExtension: wikiGuardPath(), knowledge, ensureModel: () => modelWire.ensureModel() });
  const projectService = createProjectService(serviceDeps);
  const projectHub = createProjectHub({
    ...serviceDeps,
    projects,
    groups,
    worktrees: () => orca.get().worktrees,
    repoPathOf: (repoId) => repoPathOfRepoId(orca.get(), repoId),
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
  const projectDelete = projectDeleteDeps({ projects, groups, orca, files: () => pi.files(), harness });
  const groupEditor = createGroupEditor({
    groups,
    projects,
    closeTerminal: (terminalId) => orca.closeTerminal(terminalId),
    hideRepo: (repoId) => orca.hideRepo(repoId),
    removeFolder: removeFolderOnDisk,
    appendGroupEvent: async (projectId, event) => {
      const project = projects.get(projectId);
      if (project === null) throw new Error(`프로젝트를 찾을 수 없습니다: ${projectId}`);
      await appendGroupEvent(wikiDir(project.folder), event);
    },
  });
  // 프로젝트에 속하지 않은 그룹을 지운다(SPEC-bots `시작 시 자동 삭제`). 창을 열기 전에 Orca 가 필요 없는 그룹을 끝내야 첫 실행 판단이 '삭제 후' 기준이 된다.
  // Orca 가 필요한 그룹은 미루고, ipc 의 동기화 루프가 Orca 가 처음 연결될 때 한 번 더 돌린다.
  const looseCleanup = createLooseGroupCleanup({
    groups,
    projects,
    keptProjectIds: {
      list: () => settings.get().keptProjectIds,
      add: (ids) => { settings.set({ keptProjectIds: [...new Set([...settings.get().keptProjectIds, ...ids])] }); },
      remove: (ids) => { settings.set({ keptProjectIds: settings.get().keptProjectIds.filter((id) => !ids.includes(id)) }); },
    },
    removeWorktree: (groupId, worktreeId) => removeWorktreeForCleanup({ groups, orca }, groupId, worktreeId),
    removeGroup: (groupId) => groupEditor.remove(groupId),
    log: (message) => console.warn(message),
  });
  const createCommands = createCommandDeps({
    projects,
    groups,
    settings,
    orca,
    cliPath: harnessCliPath,
    readSnapshot: readGroupSnapshot,
    guardExtension: wikiGuardPath(),
    ensureModel: () => modelWire.ensureModel(),
    knowledge,
    removeGroupRecord: (groupId) => groupEditor.remove(groupId),
  });
  // 창을 열고 펌프를 돌리기 전에 끝낸다. 실패는 앱 시작을 막지 않고 로그만 남긴다(남은 그룹은 숨고 다음 시작에 다시 시도한다).
  await looseCleanup.run({ orcaReady: false }).catch((error: unknown) => { console.error('[looseCleanup]', error); });
  const resumer = createRoleResumer({
    projects,
    groups,
    launch: (req) =>
      launchRoleSession({ dataDir: dataDir(), roleModels: settings.get().roleModels, guardExtension: wikiGuardPath(), createTerminal: (terminal) => orca.createTerminal(terminal) }, req),
    sendPrompt: (terminalId, text) => orca.sendPrompt(terminalId, text),
  });
  const ipc = registerIpc({ groups, projects, projectService, projectHub, projectDelete, groupEditor, looseCleanup, resumer, createCommands, settings, orca, pi, harness, modelWire });
  notifyModelStatus = () => { void ipc.pushStatus(); };

  orca.start();
  pi.start();
  createWindow();
  // 모델 목록(`pi --list-models`, 첫 실행 약 21초)을 미리 읽어 두면 대화상자를 열 때 `읽는 중` 을 거의 보지 않는다. 시작을 막지 않고, 성공만 캐시된다(UX-15).
  void listPiModels();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  app.on('before-quit', () => {
    ipc.dispose();
    orca.stop();
    pi.stop();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
