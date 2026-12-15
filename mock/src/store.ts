// 목업 상태와 동작. 데이터는 data.ts 의 M 을 직접 고친 뒤 emit() 으로 화면을 다시 그린다.
// 상태는 새로고침하면 초기값으로 돌아간다. 화면 선택만 localStorage 에 남긴다(앱의 저장 화면과 같다).
import { useSyncExternalStore } from 'react';
import { initialData } from './data';
import type { Data, Session, Group, Worktree, Project, Question } from './types';

export const M: Data = initialData();

export type View = 'board' | 'chat' | 'orchestration' | 'history' | 'wiki-v2';
export type InspTab = 'detail' | 'goal' | 'list' | 'loop' | 'audit';
export type Sel = { kind: 'hub' | 'session' | 'wt'; id: string };
export type ChatSel = { kind: 'room' | 'session'; id: string };
export type Dialog =
  | { kind: 'project-create' }
  | { kind: 'project-edit'; id: string }
  | { kind: 'project-delete'; id: string }
  | { kind: 'group-edit'; id: string }
  | { kind: 'group-delete'; id: string }
  | { kind: 'worktree' }
  | { kind: 'worktree-delete'; id: string }
  | { kind: 'session' }
  | { kind: 'settings' }
  | { kind: 'send-ended'; key: string }
  | { kind: 'hub-recreate' };

const VIEWS: View[] = ['board', 'chat', 'orchestration', 'history', 'wiki-v2'];
const savedView = localStorage.getItem('mock.view');

export const ui = {
  view: (VIEWS as string[]).includes(savedView ?? '') ? (savedView as View) : ('board' as View),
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
};

// 저장된 화면: bots 는 대화로 읽는다(SPEC-bots 결정 58). 알 수 없는 값은 보드.
if (savedView === 'bots') ui.view = 'chat';

// 테스트 훅: 해시로 Orca 연결 끊김, 모델 목록 실패를 흉내 낸다.
export const orcaDown = () => location.hash.indexOf('orca-down') >= 0;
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
