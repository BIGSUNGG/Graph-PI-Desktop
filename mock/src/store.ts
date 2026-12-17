// 목업 상태와 동작. 데이터는 data.ts 의 M 을 직접 고친 뒤 emit() 으로 화면을 다시 그린다.
// 상태는 새로고침하면 초기값으로 돌아간다. 시작 화면은 저장값과 상관없이 항상 대화다(M1).
import { useSyncExternalStore } from 'react';
import { initialData } from './data';
import type { Data, Session, Group, Worktree, Project, Question } from './types';
import {
  EMPTY_DOCK_LAYOUT, openSession, activateTab, closeTab, closeOtherTabs, splitTab, moveTab, setRatio,
  pruneSessions, allTabs, findTab,
} from './layout-tree';
import type { DockLayout, DropEdge } from './layout-tree';

export const M: Data = initialData();

export type View = 'board' | 'chat' | 'orchestration' | 'history' | 'wiki-v2' | 'copy' | 'ask-role' | 's2s3';
export type InspTab = 'detail' | 'goal' | 'list' | 'loop' | 'audit';
export type Sel = { kind: 'hub' | 'session' | 'wt'; id: string };
export type ChatSel = { kind: 'room' | 'session'; id: string };
export type SettingsTab = 'models' | 'login' | 'resources';
export type CloseAction = 'ask' | 'tray' | 'quit';
export type Dialog =
  | { kind: 'project-create' }
  | { kind: 'project-edit'; id: string }
  | { kind: 'project-delete'; id: string }
  | { kind: 'group-edit'; id: string }
  | { kind: 'group-delete'; id: string }
  | { kind: 'worktree' }
  | { kind: 'worktree-delete'; id: string }
  | { kind: 'session' }
  | { kind: 'settings'; tab?: SettingsTab }
  | { kind: 'close' }
  | { kind: 'send-ended'; key: string }
  | { kind: 'hub-recreate' };

export const ui = {
  view: 'chat' as View,
  projectId: 'p-nimbus',
  groupId: 'g-onboard',
  sel: { kind: 'hub', id: 's-hub-onboard' } as Sel,
  insp: 'detail' as InspTab,
  chat: { kind: 'room', id: 'p-nimbus' } as ChatSel,
  drafts: {} as Record<string, string>,
  status: {} as Record<string, string>,
  answered: {} as Record<string, boolean>,
  histOpen: {} as Record<string, boolean>,
  histQuery: '',
  run: 'run-1',
  worker: 'w2' as string | null,
  bg: false,
  refIndex: 0,
  refOpen: null as { key: string; query: string } | null,
  dialog: null as Dialog | null,
  autoDismissed: sessionStorage.getItem('mock.autoDismiss') === '1',
  // 목업 상태 점검용
  placement: 'B' as 'A' | 'B',
  dockPos: 'right' as 'right' | 'bottom',
  dock: EMPTY_DOCK_LAYOUT as DockLayout,
  restoring: false,
  launchFail: false,
  noLogin: false,
  closeAction: 'ask' as CloseAction,
};

// 테스트 훅: 해시로 모델 목록 실패를 흉내 낸다.
export const modelsFail = () => location.hash.indexOf('models-fail') >= 0;

let version = 0;
const listeners = new Set<() => void>();
export function emit() {
  version++;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function useStore() {
  return useSyncExternalStore(subscribe, () => version);
}

// ---------- 조회 ----------
export const find = <T extends { id: string }>(arr: T[], id: string) => arr.find((x) => x.id === id);
export const sess = (id: string) => find(M.sessions, id) as Session;
export const grp = (id: string) => find(M.groups, id) as Group;
export const wtOf = (id: string) => find(M.worktrees, id) as Worktree;
export const projOf = (id: string) => find(M.projects, id) as Project;
export const groupsOf = (pid: string) => M.groups.filter((g) => g.projectId === pid);
export const wtsOf = (gid: string) => M.worktrees.filter((w) => w.groupId === gid);
export const sessOfGroup = (gid: string) => M.sessions.filter((s) => s.groupId === gid);
export const hubOf = (gid: string) => sess(grp(gid).hub);
export const roomQs = () => M.questions.filter((q) => q.scope === 'room');
export const groupQsOf = (sid: string) => M.questions.filter((q) => q.sessionId === sid);
export const pendingQ = (sid: string) => groupQsOf(sid).filter((q) => !ui.answered[q.id]).length;
export const now = () => '10:00';
export const STATUS_LABEL: Record<string, string> = { running: '실행 중', waiting: '질문 대기', idle: '대기', done: '완료', failed: '실패' };
export const isEnded = (s: Session) => (s.status === 'done' || s.status === 'failed' || s.status === 'idle') && s.terminal === 'exited';

// 워크트리 안의 세션 계보: 같은 워크트리 안에서만 부모→자식을 잇는다. 부모가 같은 워크트리에 없으면 최상위로 올린다.
export function lineage(wtId: string, gid: string) {
  const list = M.sessions.filter((s) => s.groupId === gid && s.worktreeId === wtId);
  return walkTree(list);
}
// 워크트리가 없는 세션(허브 제외): 질의자 등
export const nonWt = (gid: string) => M.sessions.filter((s) => s.groupId === gid && !s.worktreeId && s.role !== '허브');
// 그룹 세션 전체의 계보 순서(채팅 목록용)
export function groupTree(gid: string) {
  return walkTree(sessOfGroup(gid));
}
function walkTree(list: Session[]) {
  const ids = new Set(list.map((s) => s.id));
  const out: { s: Session; depth: number }[] = [];
  const walk = (s: Session, depth: number) => {
    out.push({ s, depth });
    list.filter((c) => c.parentId === s.id).forEach((c) => walk(c, depth + 1));
  };
  list.filter((s) => !s.parentId || !ids.has(s.parentId)).forEach((r) => walk(r, 0));
  return out;
}

export function refCandidates() {
  const p = projOf(ui.projectId);
  const out: { label: string; kind: string }[] = [{ label: 'Bot', kind: '봇' }];
  groupsOf(p.id).forEach((g) => {
    out.push({ label: g.name + '/허브', kind: '허브' });
    sessOfGroup(g.id).filter((s) => !s.external && s.role !== '허브' && s.worktreeId)
      .forEach((s) => out.push({ label: g.name + '/' + s.title, kind: s.role }));
  });
  return out;
}

// ---------- 동작 ----------
export function setView(v: View) {
  ui.view = v;
  localStorage.setItem('mock.view', v);
  emit();
}
// 그룹을 고르면 그 그룹의 허브가 선택된다.
export function selectGroup(gid: string) {
  const g = grp(gid);
  ui.groupId = gid;
  ui.projectId = g.projectId;
  ui.sel = { kind: 'hub', id: g.hub };
  emit();
}
export function selectSession(id: string, toChat: boolean) {
  const s = sess(id);
  if (!s) return;
  if (s.groupId) {
    ui.groupId = s.groupId;
    ui.projectId = grp(s.groupId).projectId;
  }
  ui.sel = { kind: 'session', id };
  if (toChat) ui.chat = { kind: 'session', id };
  emit();
}
export function answerQ(q: Question, opt: string) {
  ui.answered[q.id] = true;
  if (q.sessionId) {
    (M.messages[q.sessionId] = M.messages[q.sessionId] || []).push({ t: now(), who: 'user', text: opt });
  } else {
    const pid = projOf(ui.projectId).id;
    (M.room[pid] = M.room[pid] || []).push({ t: now(), from: '사용자', to: q.from, text: opt });
  }
  emit();
}

// 입력창 초안은 대상 키(sess:<id>, room:<프로젝트>)별로 남는다.
export function setDraft(key: string, value: string) {
  ui.drafts[key] = value;
  emit();
}
export function sendFrom(key: string) {
  const text = (ui.drafts[key] || '').trim();
  if (!text) return;
  if (key.startsWith('room:')) {
    const pid = key.slice(5);
    const mm = /@([^\s@]+)/.exec(text);
    const to = mm ? mm[1] : 'Bot';
    (M.room[pid] = M.room[pid] || []).push({ t: now(), from: '사용자', to, text: text.replace(/@[^\s@]+\s?/, '').trim() || text });
    ui.drafts[key] = '';
    ui.status[key] = '보냄';
    ui.refOpen = null;
    emit();
    return;
  }
  const id = key.slice(5);
  const s = sess(id);
  if (isEnded(s)) {
    ui.dialog = { kind: 'send-ended', key };
    emit();
    return;
  }
  (M.messages[id] = M.messages[id] || []).push({ t: now(), who: 'user', text });
  ui.drafts[key] = '';
  ui.status[key] = '전달됨 · 터미널 입력 대기';
  emit();
}
// 종료된 세션에 보낼 때: 재개하고 보내거나, 터미널에 그대로 보낸다.
export function sendEnded(key: string, resume: boolean) {
  const id = key.slice(5);
  const s = sess(id);
  if (resume) {
    s.status = 'running';
    s.terminal = 'live';
  }
  (M.messages[id] = M.messages[id] || []).push({ t: now(), who: 'user', text: (ui.drafts[key] || '').trim() });
  ui.drafts[key] = '';
  if (resume) ui.status[key] = '재개함 · 새 터미널에서 이어 갑니다';
  ui.dialog = null;
  emit();
}

// @ 후보 메뉴: 입력과 커서 위치로 열고 닫는다.
export function updateRefMenu(key: string, value: string, caret: number) {
  const m = /@([^\s@]*)$/.exec(value.slice(0, caret));
  const list = m ? refCandidates().filter((c) => c.label.includes(m[1])) : [];
  ui.refOpen = m && list.length ? { key, query: m[1] } : null;
  ui.refIndex = 0;
  emit();
}
export function refList() {
  if (!ui.refOpen) return [];
  const q = ui.refOpen.query;
  return refCandidates().filter((c) => c.label.includes(q));
}
export function pickRef(key: string, value: string, caret: number, ref: string) {
  const before = value.slice(0, caret).replace(/@[^\s@]*$/, '@' + ref + ' ');
  ui.drafts[key] = before + value.slice(caret);
  ui.refOpen = null;
  emit();
  return before.length;
}

export function resumeSession(id: string) {
  const s = sess(id);
  s.status = 'running';
  s.terminal = 'live';
  ensureTermStream(id);
  emit();
}
export function stopSession(id: string) {
  sess(id).status = 'idle';
  emit();
}
export function hubRecreate() {
  const hub = hubOf(ui.groupId);
  hub.status = 'running';
  hub.lastTool = 'create-session';
  hub.last = now();
  ui.dialog = null;
  emit();
}

export function openDialog(d: Dialog) {
  ui.dialog = d;
  emit();
}
export function closeDialog() {
  ui.dialog = null;
  emit();
}

// ---------- 터미널 도크 (M2~M4) ----------
// 세션 하나를 연다. 이미 탭이 있으면 그 탭을 활성화한다(한 세션 최대 한 탭).
export function dockOpen(sessionId: string) {
  if (!find(M.sessions, sessionId)) return;
  ui.dock = openSession(ui.dock, sessionId);
  ensureTermStream(sessionId);
  if (ui.view !== 'chat') ui.view = 'chat';
  emit();
}
export function dockActivate(leafId: string, sessionId: string | null) {
  ui.dock = activateTab(ui.dock, leafId, sessionId);
  emit();
}
export function dockClose(leafId: string, sessionId: string) {
  ui.dock = closeTab(ui.dock, leafId, sessionId);
  emit();
}
export function dockCloseOthers(leafId: string, sessionId: string) {
  ui.dock = closeOtherTabs(ui.dock, leafId, sessionId);
  emit();
}
export function dockSplit(leafId: string, sessionId: string, dir: 'row' | 'col') {
  ui.dock = splitTab(ui.dock, leafId, sessionId, dir);
  emit();
}
export function dockMoveTab(fromLeafId: string, sessionId: string, toLeafId: string, edge: DropEdge) {
  ui.dock = moveTab(ui.dock, fromLeafId, sessionId, toLeafId, edge);
  emit();
}
export function dockSetRatio(splitId: string, ratio: number) {
  ui.dock = setRatio(ui.dock, splitId, ratio);
  emit();
}
export function dockFocus(leafId: string) {
  if (ui.dock.focusedLeaf === leafId) return;
  ui.dock = { ...ui.dock, focusedLeaf: leafId };
  emit();
}
export function dockPrune() {
  const next = pruneSessions(ui.dock, (id) => !!find(M.sessions, id));
  if (next !== ui.dock) ui.dock = next;
}
export function setPlacement(p: 'A' | 'B') {
  ui.placement = p;
  emit();
}
export function setDockPos(p: 'right' | 'bottom') {
  ui.dockPos = p;
  emit();
}
export function toggleLaunchFail() {
  ui.launchFail = !ui.launchFail;
  emit();
}
export function toggleNoLogin() {
  ui.noLogin = !ui.noLogin;
  emit();
}
export function setCloseAction(a: CloseAction) {
  ui.closeAction = a;
  emit();
}

// 닫힌 탭의 세션도 대화 창에서는 계속 진행한다(M2 ③). 터미널을 처음 열 때 스트림을 시작한다.
const STREAM_LINES = [
  '남은 작업을 이어서 진행하고 있습니다.',
  '테스트를 다시 실행해 확인합니다.',
  '변경 사항을 정리하고 있습니다.',
  '작업을 마무리했습니다.',
];
const streams: Record<string, { timer: number; n: number }> = {};
export function ensureTermStream(id: string) {
  const s = find(M.sessions, id);
  if (!s || s.terminal !== 'live' || s.status !== 'running' || streams[id]) return;
  const st = { timer: 0, n: 0 };
  st.timer = window.setInterval(() => {
    const cur = find(M.sessions, id);
    if (ui.restoring) return;
    if (!cur || cur.terminal !== 'live' || cur.status !== 'running') {
      window.clearInterval(st.timer);
      delete streams[id];
      return;
    }
    st.n++;
    (M.messages[id] = M.messages[id] || []).push({
      t: now(), who: 'assistant', think: '',
      tools: st.n === 2 ? [{ name: 'bash', arg: 'pnpm test', result: 'ok' }] : undefined,
      text: STREAM_LINES[Math.min(st.n - 1, STREAM_LINES.length - 1)], tm: now(),
    });
    emit();
    if (st.n >= STREAM_LINES.length) { window.clearInterval(st.timer); delete streams[id]; }
  }, 4000);
  streams[id] = st;
}

// 삭제된 세션 시연용: 사이드바에 보이지 않는 임시 세션을 만들어 탭을 연다.
export const DEMO_DELETED_ID = 's-demo-deleted';
export function addDeletedDemoTab() {
  if (!find(M.sessions, DEMO_DELETED_ID)) {
    M.sessions.push({
      id: DEMO_DELETED_ID, groupId: null, worktreeId: null, title: '삭제될 세션', role: '임시', status: 'running',
      model: 'pi 기본값', started: '09:59', last: '10:00', tokens: '0k', lastTool: '', parentId: null, audit: false,
      external: false, querier: false, questions: 0, slots: [], terminal: 'live',
    });
    M.messages[DEMO_DELETED_ID] = [
      { t: '10:00', who: 'assistant', think: '', text: '앱이 꺼지는 동안 삭제될 세션입니다.', tm: '10:00' },
    ];
  }
  ui.dock = openSession(ui.dock, DEMO_DELETED_ID);
  if (ui.view !== 'chat') ui.view = 'chat';
  emit();
}

// 앱 재시작 시뮬레이션: 잠깐 복원 중을 보인 뒤, 삭제된 세션 탭을 조용히 없애고 나머지 탭·분할은 그대로 둔다.
export function simulateRestart() {
  if (ui.restoring) return;
  ui.restoring = true;
  emit();
  window.setTimeout(() => {
    M.sessions = M.sessions.filter((s) => s.id !== DEMO_DELETED_ID);
    delete M.messages[DEMO_DELETED_ID];
    ui.dock = pruneSessions(ui.dock, (id) => !!find(M.sessions, id));
    ui.restoring = false;
    emit();
  }, 900);
}

// 현재 도크에 열려 있는지(탭 중복 방지 UI 용).
export const isDockOpen = (sessionId: string) => !!findTab(ui.dock.root, sessionId);
export const dockTabs = () => allTabs(ui.dock.root).map((t) => t.sessionId);
