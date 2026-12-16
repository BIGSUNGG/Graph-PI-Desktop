import { basename, isAbsolute, resolve } from 'node:path';
import type { DeletingBranch, Project, ProjectQuerySession, ProjectRepo } from '../../shared/contract/bots.ts';
import { WINDOWS_RESERVED_MESSAGE, isWindowsReservedName } from '../../shared/bots/names.ts';
import { slugify } from '../../shared/slug.ts';
import { projectsFile } from '../paths.ts';
import { brokenShape, brokenWriteMessage, createCommitter, createSerialWriter, loadJsonFile, type LoadedJson } from './json-file.ts';

/** 프로젝트는 앱 로컬 JSON(`<dataDir>/projects.json`)에 저장한다. 계약의 `Project` 와 같은 모양이다. */
export type ProjectRecord = Project;

type StoreFile = { version: 1; projects: ProjectRecord[] };

const EMPTY: StoreFile = { version: 1, projects: [] };

export type ProjectCreateInput = {
  name: string;
  /** 호출자가 `slugify(name)` 으로 정한다. 이름을 바꿔도 바꾸지 않는다. */
  slug: string;
  /** `<작업 폴더 루트>\<slug>`. */
  folder: string;
  repos: ProjectRepo[];
  /** 폴더를 Orca 에 등록한 결과. 등록 뒤에 레코드를 만들기 때문에 만들 때 함께 저장한다(삭제 때 `repo hide` 에 쓴다). */
  folderRepoId?: string | null;
};

/** 이름·저장소·폴더 작업공간 id 만 바꿀 수 있다. `slug`·`folder`·`botSessionId` 는 만든 뒤 고정이다. */
export type ProjectPatch = Partial<Pick<ProjectRecord, 'name' | 'repos' | 'folderRepoId'>>;

export type ProjectStore = {
  /** 파일을 읽을 수 없어 쓰기를 막은 상태면 그 사유, 아니면 null. 손상 파일은 덮어쓰지 않는다(검토 04b H1). */
  loadError(): string | null;
  /**
   * 시작할 때 `projects.json` 이 없었고 그 뒤 한 번도 쓰지 않았으면 true. 목록이 비어 보이는 까닭이 '프로젝트가 없다'가 아니라 '파일이 없다'일 수 있음을 알린다.
   * `loadError` 와 다르다: 파일이 없는 것은 처음 실행일 때 정상이라 쓰기를 막지 않는다.
   */
  missing(): boolean;
  list(): ProjectRecord[];
  get(projectId: string): ProjectRecord | null;
  create(input: ProjectCreateInput): Promise<ProjectRecord>;
  update(projectId: string, patch: ProjectPatch): Promise<void>;
  setBot(projectId: string, bot: { sessionId: string | null; terminalId: string | null }): Promise<void>;
  setKnowledge(projectId: string, knowledge: { sessionId: string | null; terminalId: string | null }): Promise<void>;
  /** 프로젝트 봇이 만든 질의자 기록(질의자세션 2단계). */
  setQuerySession(projectId: string, sessionId: string, value: ProjectQuerySession): Promise<void>;
  forgetQuerySession(projectId: string, sessionId: string): Promise<void>;
  setDeleting(projectId: string, deleting: ProjectRecord['deleting']): Promise<void>;
  remove(projectId: string): Promise<void>;
};

/**
 * 그룹 저장소(`createGroupStore`)와 같은 방식이다: 읽기는 생성 때 동기로 끝내 `list()`·`get()` 을 동기 API 로 두고,
 * 쓰기는 순차 큐 + tmp·rename 으로 부분 쓰기를 막는다. 파일이 없을 때만 빈 목록으로 시작하고, 읽을 수 없는 파일은
 * 복사본을 옆에 남기고 쓰기를 거부한다(`loadError()`).
 */
export function createProjectStore(filePath: string = projectsFile()): ProjectStore {
  const loaded = loadStoreFile(filePath);
  const broken = loaded.kind === 'broken' ? loaded : null;
  let fileMissing = loaded.kind === 'missing';
  const committer = createCommitter<StoreFile>(
    loaded.kind === 'ok' ? normalize(loaded.value) : EMPTY,
    createSerialWriter(filePath),
    () => {
      if (broken !== null) throw new Error(brokenWriteMessage('projects.json', broken));
    },
  );
  const persist = async (next: StoreFile): Promise<void> => {
    await committer.commit(next);
    fileMissing = false;
  };

  const mapOne = (projectId: string, change: (project: ProjectRecord) => ProjectRecord): Promise<void> =>
    persist({ version: 1, projects: committer.get().projects.map((p) => (p.id === projectId ? change(p) : p)) });

  return {
    loadError: () => (broken === null ? null : brokenWriteMessage('projects.json', broken)),
    missing: () => fileMissing,
    list: () => committer.get().projects.slice(),
    get: (projectId) => committer.get().projects.find((p) => p.id === projectId) ?? null,
    async create(input) {
      const cache = committer.get();
      const record: ProjectRecord = {
        id: newProjectId(cache.projects),
        name: input.name,
        slug: input.slug,
        folder: input.folder,
        folderRepoId: input.folderRepoId ?? null,
        repos: input.repos.map((repo) => ({ ...repo })),
        botSessionId: null,
        botTerminalId: null,
        knowledgeSessionId: null,
        knowledgeTerminalId: null,
        querySessions: {},
        deleting: null,
        createdAt: new Date().toISOString(),
      };
      await persist({ version: 1, projects: [...cache.projects, record] });
      return record;
    },
    update: (projectId, patch) => mapOne(projectId, (p) => ({ ...p, ...patch })),
    setBot: (projectId, bot) => mapOne(projectId, (p) => ({ ...p, botSessionId: bot.sessionId, botTerminalId: bot.terminalId })),
    setKnowledge: (projectId, knowledge) =>
      mapOne(projectId, (p) => ({ ...p, knowledgeSessionId: knowledge.sessionId, knowledgeTerminalId: knowledge.terminalId })),
    setQuerySession: (projectId, sessionId, value) =>
      mapOne(projectId, (p) => ({ ...p, querySessions: { ...p.querySessions, [sessionId]: { ...value } } })),
    forgetQuerySession: (projectId, sessionId) =>
      mapOne(projectId, (p) => ({
        ...p,
        querySessions: Object.fromEntries(Object.entries(p.querySessions).filter(([id]) => id !== sessionId)),
      })),
    setDeleting: (projectId, deleting) => mapOne(projectId, (p) => ({ ...p, deleting })),
    remove: (projectId) => persist({ version: 1, projects: committer.get().projects.filter((p) => p.id !== projectId) }),
  };
}

/** `p_<base36>`. 그룹 id(`g_<base36>`)와 같은 방식이되, 같은 밀리초에 둘을 만들어도 겹치지 않게 비어 있는 값까지 올린다. */
function newProjectId(existing: readonly ProjectRecord[]): string {
  let n = Date.now();
  while (existing.some((p) => p.id === `p_${n.toString(36)}`)) n += 1;
  return `p_${n.toString(36)}`;
}

/** 파일을 읽고 모양을 확인한다. 루트가 객체가 아니거나 `projects` 가 배열이 아니면 손상으로 본다. */
function loadStoreFile(filePath: string): LoadedJson {
  const loaded = loadJsonFile(filePath);
  if (loaded.kind !== 'ok') return loaded;
  const projects = (loaded.value as { projects?: unknown } | null)?.projects;
  if (typeof loaded.value !== 'object' || loaded.value === null || !Array.isArray(projects)) {
    return brokenShape(filePath, '프로젝트 목록 형식이 맞지 않습니다');
  }
  return loaded;
}

function normalize(value: unknown): StoreFile {
  if (typeof value !== 'object' || value === null) return EMPTY;
  const projects = (value as { projects?: unknown }).projects;
  if (!Array.isArray(projects)) return EMPTY;
  return { version: 1, projects: projects.filter(isRecord).map(withDefaults) };
}

function isRecord(value: unknown): value is ProjectRecord {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as Record<string, unknown>;
  return typeof p['id'] === 'string' && typeof p['name'] === 'string' && typeof p['slug'] === 'string' && typeof p['folder'] === 'string';
}

/** 손상됐거나 구버전인 레코드의 빠진 필드를 채운다. 알 수 없는 모양의 항목은 버린다. */
function withDefaults(project: ProjectRecord): ProjectRecord {
  const repos: unknown = project.repos;
  const deleting: unknown = project.deleting;
  return {
    id: project.id,
    name: project.name,
    slug: project.slug,
    folder: project.folder,
    folderRepoId: typeof project.folderRepoId === 'string' ? project.folderRepoId : null,
    repos: Array.isArray(repos) ? repos.filter(isRepo).map((r) => ({ path: r.path, orcaRepoId: typeof r.orcaRepoId === 'string' ? r.orcaRepoId : null })) : [],
    botSessionId: typeof project.botSessionId === 'string' ? project.botSessionId : null,
    botTerminalId: typeof project.botTerminalId === 'string' ? project.botTerminalId : null,
    knowledgeSessionId: typeof project.knowledgeSessionId === 'string' ? project.knowledgeSessionId : null,
    knowledgeTerminalId: typeof project.knowledgeTerminalId === 'string' ? project.knowledgeTerminalId : null,
    querySessions: querySessionsOf(project.querySessions),
    deleting: isDeleting(deleting) ? deletingOf(deleting) : null,
    createdAt: typeof project.createdAt === 'string' ? project.createdAt : '',
  };
}

/** 구버전·부분 손상 항목을 계약 모양으로 채운다(이름이 없으면 그 항목은 버린다). */
function querySessionsOf(value: unknown): Record<string, ProjectQuerySession> {
  if (typeof value !== 'object' || value === null) return {};
  const entries = Object.entries(value as Record<string, unknown>).flatMap(([id, entry]) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { name, terminalId } = entry as { name?: unknown; terminalId?: unknown };
    if (typeof name !== 'string') return [];
    return [[id, { name, terminalId: typeof terminalId === 'string' ? terminalId : null }] as const];
  });
  return Object.fromEntries(entries);
}

function isRepo(value: unknown): value is ProjectRepo {
  return typeof value === 'object' && value !== null && typeof (value as { path?: unknown }).path === 'string';
}

function deletingOf(value: { startedAt: string; lastError?: unknown; branches?: unknown }): NonNullable<ProjectRecord['deleting']> {
  const branches = Array.isArray(value.branches) ? value.branches.filter(isDeletingBranch) : [];
  return {
    startedAt: value.startedAt,
    lastError: typeof value.lastError === 'string' ? value.lastError : null,
    ...(branches.length > 0 ? { branches: branches.map((b) => ({ repoPath: b.repoPath, branch: b.branch, force: b.force })) } : {}),
  };
}

function isDeletingBranch(value: unknown): value is DeletingBranch {
  if (typeof value !== 'object' || value === null) return false;
  const b = value as Record<string, unknown>;
  return typeof b['repoPath'] === 'string' && typeof b['branch'] === 'string' && typeof b['force'] === 'boolean';
}

function isDeleting(value: unknown): value is { startedAt: string; lastError?: unknown; branches?: unknown } {
  return typeof value === 'object' && value !== null && typeof (value as { startedAt?: unknown }).startedAt === 'string';
}

// ───────── 경로 비교 ─────────

/** `path.resolve` 로 절대 경로·구분자를 정리하고 끝 구분자를 뗀다. 대소문자는 그대로 둔다(저장 값). */
export function normalizeRepoPath(p: string): string {
  const resolved = resolve(p.trim());
  const root = resolve(resolved, '..') === resolved ? resolved : null; // 드라이브 루트(`C:\`)는 끝 구분자를 뗄 수 없다
  if (root !== null) return resolved;
  return resolved.replace(/[\\/]+$/, '');
}

/** 같은 저장소인지 비교하는 키. Windows 는 대소문자를 구분하지 않아 소문자로 맞춘다. git 이 `C:/…` 로 돌려주는 경로도 같은 키가 된다. */
export function repoPathKey(p: string, platform: NodeJS.Platform = process.platform): string {
  const normalized = normalizeRepoPath(p);
  return platform === 'win32' ? normalized.toLowerCase() : normalized;
}

// ───────── 검증(순수) ─────────

/** 프로젝트 이름은 `/` 를 허용한다(폴더 이름은 슬러그가 정한다). `"`·제어 문자만 막는다. */
const PROJECT_FORBIDDEN_CHARS = /[\p{Cc}"]/u;

export const PROJECT_NAME_EMPTY_MESSAGE = '프로젝트 이름을 입력하세요.';
export const PROJECT_NAME_FORBIDDEN_MESSAGE = '쓸 수 없는 이름입니다. " 줄바꿈은 쓸 수 없습니다.';
export const PROJECT_SLUG_EMPTY_MESSAGE = '폴더로 쓸 수 있는 문자를 포함하세요.';
export const PROJECT_NAME_DUPLICATE_MESSAGE = '이미 있는 프로젝트 이름입니다.';
export const PROJECT_FOLDER_TAKEN_MESSAGE = '같은 이름의 작업 폴더가 이미 있습니다.';
export const REPO_LIST_EMPTY_CREATE_MESSAGE = '저장소를 하나 이상 추가하세요.';
export const REPO_LIST_EMPTY_EDIT_MESSAGE = '저장소를 하나 이상 남기세요.';
export const REPO_PATH_EMPTY_MESSAGE = '저장소 경로를 입력하세요.';
export const REPO_PATH_RELATIVE_MESSAGE = '저장소 경로는 절대 경로로 입력하세요.';
export const REPO_DUPLICATE_MESSAGE = '이미 추가한 저장소입니다.';

/** 다른 프로젝트가 쓰는 작업 폴더 이름(슬러그) + Orca 에 이미 등록된 저장소의 폴더 이름. `selfId` 프로젝트의 슬러그는 뺀다(이름 변경 때 자기 자신과 겹치지 않게). */
export function takenFolderNames(projects: readonly ProjectRecord[], orcaRepoFolderNames: readonly string[], selfId?: string): string[] {
  return [...projects.filter((p) => p.id !== selfId).map((p) => p.slug), ...orcaRepoFolderNames];
}

/**
 * 프로젝트 이름 검사(생성·이름 변경 공통). 오류 문구는 SPEC-bots 상태·오류 표 그대로다.
 * 순서: 빈 값 → `"`·제어 문자 → 슬러그가 빈 값 → Windows 예약 장치 이름(결정 29) → 같은 이름 → 작업 폴더 겹침(대소문자 무시). 같은 이름은 정확히 같은 이름만 센다
 * (대소문자만 다른 이름은 슬러그가 같아 작업 폴더 겹침으로 잡힌다).
 */
export function validateProjectName(
  name: string,
  projects: readonly ProjectRecord[],
  takenFolders: readonly string[],
  selfId?: string,
): string | null {
  if (name.trim() === '') return PROJECT_NAME_EMPTY_MESSAGE;
  if (PROJECT_FORBIDDEN_CHARS.test(name)) return PROJECT_NAME_FORBIDDEN_MESSAGE;
  const slug = slugify(name);
  if (slug === '') return PROJECT_SLUG_EMPTY_MESSAGE;
  if (isWindowsReservedName(name)) return WINDOWS_RESERVED_MESSAGE;
  if (projects.some((p) => p.id !== selfId && p.name === name)) return PROJECT_NAME_DUPLICATE_MESSAGE;
  const low = slug.toLowerCase();
  if (takenFolders.some((folder) => folder.toLowerCase() === low)) return PROJECT_FOLDER_TAKEN_MESSAGE;
  return null;
}

/**
 * 저장소 목록 검사(생성·편집 저장). `mode` 로 빈 목록 문구를 가른다(생성: 추가하세요, 편집: 남기세요).
 * `usedRepoPaths` 는 이 프로젝트의 워크트리마다 그 저장소 경로(워크트리 하나에 항목 하나)다 — 쓰는 저장소가 목록에서 빠졌으면 거부한다.
 */
export function validateRepoList(
  repos: readonly string[],
  usedRepoPaths: readonly string[],
  mode: 'create' | 'edit' = 'create',
): string | null {
  if (repos.length === 0) return mode === 'create' ? REPO_LIST_EMPTY_CREATE_MESSAGE : REPO_LIST_EMPTY_EDIT_MESSAGE;
  const keys = repos.map((r) => repoPathKey(r));
  if (new Set(keys).size !== keys.length) return REPO_DUPLICATE_MESSAGE;
  for (const used of new Set(usedRepoPaths.map((u) => repoPathKey(u)))) {
    if (!keys.includes(used)) {
      const count = usedRepoPaths.filter((u) => repoPathKey(u) === used).length;
      return `워크트리 ${count}개가 사용 중이라 제거할 수 없습니다`;
    }
  }
  return null;
}

/**
 * 절대 경로인가. Windows 는 드라이브 문자(`C:\`·`C:/`)나 UNC(`\\`·`//`)만 절대로 본다 — 드라이브 없는 `/x`·`\x` 는
 * 앱 프로세스의 현재 드라이브 기준으로 풀리므로 상대 경로와 같다(결정 46, 검토 04g F7). 그 밖의 OS 는 `path.isAbsolute`.
 */
function isAbsoluteRepoPath(path: string): boolean {
  return process.platform === 'win32' ? /^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(path) : isAbsolute(path);
}

/**
 * 저장소 하나를 추가할 수 있는지 본다(git 저장소 여부는 부수효과라 호출자가 먼저 `git rev-parse --show-toplevel` 로 확인한다).
 * 빈 경로, 절대 경로가 아닌 경로(상대 경로·`~`, 결정 46 — 상대 경로는 앱 프로세스의 작업 폴더 기준으로 풀려 엉뚱한 폴더를 가리킨다), 이미 추가한 저장소(`currentRepos`), 폴더 이름이 어떤 프로젝트의 작업 폴더(슬러그)와 같은 저장소(저장소의 워크트리가 프로젝트 폴더 안에 생기는 것을 막는다).
 */
export function validateRepoAdd(repoPath: string, projects: readonly ProjectRecord[], currentRepos: readonly string[] = []): string | null {
  if (repoPath.trim() === '') return REPO_PATH_EMPTY_MESSAGE;
  if (!isAbsoluteRepoPath(repoPath.trim())) return REPO_PATH_RELATIVE_MESSAGE;
  const key = repoPathKey(repoPath);
  if (currentRepos.some((r) => repoPathKey(r) === key)) return REPO_DUPLICATE_MESSAGE;
  const folderName = basename(normalizeRepoPath(repoPath)).toLowerCase();
  if (projects.some((p) => p.slug.toLowerCase() === folderName)) return PROJECT_FOLDER_TAKEN_MESSAGE;
  return null;
}
