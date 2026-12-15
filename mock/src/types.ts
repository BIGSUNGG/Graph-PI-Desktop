// 목업 데이터 모델. data.ts 의 값과 1:1 로 맞춘다.
export type Status = 'running' | 'waiting' | 'idle' | 'done' | 'failed';

export interface Project {
  id: string;
  name: string;
  folder: string;
  repos: string[];
  bot: string;
  selected: boolean;
}

export interface Group {
  id: string;
  projectId: string;
  name: string;
  hub: string;
  folder: string;
  note: string;
}

export interface Worktree {
  id: string;
  groupId: string;
  repo: string;
  branch: string;
  root: boolean;
  dirty: boolean;
  base: string;
}

export interface Merge {
  from: string;
  to: string;
  label: string;
}

export interface Session {
  id: string;
  groupId: string | null;
  worktreeId: string | null;
  title: string;
  role: string;
  status: Status;
  model: string;
  started: string;
  last: string;
  tokens: string;
  lastTool: string;
  parentId: string | null;
  audit: boolean;
  external: boolean;
  querier: boolean;
  questions: number;
  slots: string[];
  terminal: 'live' | 'exited' | null;
}

export interface Tool {
  name: string;
  arg: string;
  result: string;
}

export interface Message {
  t: string;
  who: 'user' | 'assistant';
  text: string;
  think?: string;
  tools?: Tool[];
  tm?: string;
}

export interface RoomLine {
  t: string;
  from: string;
  to: string;
  text: string;
  question?: boolean;
  qid?: string;
}

export interface Question {
  id: string;
  scope: 'room' | 'group';
  sessionId: string | null;
  from: string;
  text: string;
  options: string[];
}

export interface Task {
  id: string;
  title: string;
  status: 'done' | 'running' | 'pending';
  deps: string[];
}

export interface Worker {
  id: string;
  taskId: string;
  state: string;
  terminal: string;
  attention: boolean;
  output: string;
}

export interface Run {
  id: string;
  groupId: string;
  title: string;
  status: string;
  tasks: Task[];
  workers: Worker[];
}

export interface HistoryItem {
  id: string;
  groupId: string;
  sessionId: string | null;
  title: string;
  date: string;
  recent: boolean;
  body: string;
}

export interface Data {
  nowLabel: string;
  projects: Project[];
  groups: Group[];
  worktrees: Worktree[];
  merges: Merge[];
  sessions: Session[];
  messages: Record<string, Message[]>;
  room: Record<string, RoomLine[]>;
  questions: Question[];
  runs: Run[];
  history: HistoryItem[];
  roles: string[];
  models: string[];
  thinking: string[];
  roleModels: Record<string, [string, string]>;
  orcaRepos: { name: string; hidden?: boolean }[];
  autoDeleteNotice: { count: number; names: string[] };
  deletePreview: { groups: number; worktrees: number; dirty: string[]; unmerged: string[] };
}
