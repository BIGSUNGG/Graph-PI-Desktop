/**
 * pi 확장 — 역할별 쓰기 범위와 위키 쓰기를 도구 단계에서 막는다(ADR-0016 D4, ADR-0017 D9).
 *
 * 앱은 모든 역할의 실행 인자에 `-e <이 파일>` 을 넣고 셸 앞에 `$env:GRAPH_PI_ROLE` 을 붙인다.
 * 강제는 세 겹이다: pi 실행 인자(`--tools`·`--exclude-tools`) → 이 가드(`tool_call`) → CLI 작성자 검사.
 * bash 문자열 검사는 우회 가능성이 남는다(계획 §8 R2). 정식 차단은 CLI 작성자 검사다.
 *
 * `@earendil-works/pi-coding-agent` 를 import 하지 않는다 — 앱 체크아웃에서 패키지 해석을 만들지 않으려고
 * 필요한 타입만 로컬로 선언한다(계획 §3.6). pi 가 이 파일을 확장으로 로드한다.
 */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** CLI 거부 문구(`WIKI_WRITER_ONLY`)와 다른, 도구 단계용 문구. */
export const WIKI_GUARD_REASON = '위키는 지식 관리자만 씁니다. 읽기는 wiki search, wiki read 를 쓰세요.';

/** 역할 이름(env `GRAPH_PI_ROLE`). 없으면 null — 기존 위키 규칙만 적용한다. */
export type GuardRole = string | null;

/** `wiki write`·`wiki resolve`·`wiki archive`·`wiki reflected`. `wiki read`·`wiki search`·`wiki request` 는 허용한다. */
const WIKI_WRITE_COMMAND = /\bwiki\s+(?:write|resolve|archive|reflected)\b/;

/** Windows 대소문자·역슬래시·중복 구분자를 하나로 맞춘다(계획 §8 R4). */
function normalize(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase();
}

/** 경로 비교용 절대 경로. 상대 경로는 세션이 도는 cwd 기준이다. */
function absolute(value: string): string {
  return normalize(resolve(value)).replace(/\/+$/, '');
}

function under(base: string, path: string): boolean {
  const root = absolute(base);
  const target = absolute(path);
  return target === root || target.startsWith(`${root}/`);
}

/**
 * 위키 폴더 경로 패턴. `<projectDir>/root/wiki` 절대 경로와, 프로젝트 루트 기준 상대 경로
 * (`wiki/...`)를 모두 잡는다.
 */
function wikiPathPattern(projectDir: string): RegExp {
  const base = normalize(projectDir).replace(/\/+$/, '');
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const absolute = `(?:${escaped}/(?:root|group_[^/\\s'"]+)/wiki)`;
  return new RegExp(`(?:${absolute}(?=[/\\s'"]|$)|(?:^|[\\s'"=])(?:(?:root|group_[^/\\s'"]+)/)?wiki/)`);
}

export type GuardPaths = {
  dataDir: string;
  /** 프로젝트 폴더(`GRAPH_PI_PROJECT_DIR`). 없거나 비면 위키 쓰기를 막는다. */
  projectDir: string | null;
  /** 그룹 폴더(`GRAPH_PI_GROUP_DIR`). 없거나 비면 기획자·설계자 산출물 쓰기를 막는다. */
  groupDir: string | null;
};

function field(input: unknown, key: string): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const value = (input as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
}

/** 역할이 이 경로에 쓸 수 없을 때의 설명. `where` 가 null 이면 쓸 수 있는 곳이 없다는 뜻이다. */
export function roleWriteReason(role: string, where: string | null): string {
  return `이 역할은 이 경로에 쓸 수 없습니다: ${role}. 쓸 수 있는 곳: ${where ?? '없음'}`;
}

/** 쓰기·수정 도구가 역할의 폴더 범위를 벗어나는지. 위키 규칙과 별개다. */
function roleWriteBlock(
  role: string,
  toolName: string,
  path: string,
  paths: GuardPaths,
): { block: true; reason: string } | undefined {
  const blocked = (where: string | null): { block: true; reason: string } => ({
    block: true,
    reason: roleWriteReason(role, where),
  });
  if (toolName !== 'write' && toolName !== 'edit') return undefined;
  if (role === 'reviewer' || role === 'auditor' || role === 'querier') return blocked(null);
  if (role === 'planner' || role === 'architect') {
    const groupDir = paths.groupDir?.trim() ?? '';
    if (groupDir === '') return blocked(null);
    const artifacts = join(groupDir, '.graph-pi', 'artifacts');
    const insideArtifacts = under(artifacts, path) && absolute(path).slice(absolute(artifacts).length).includes('/');
    return insideArtifacts ? undefined : blocked(`${artifacts}/<목록 항목 id>`);
  }
  if (role === 'knowledge') {
    const scratch = join(paths.dataDir, 'scratch');
    return under(scratch, path) ? undefined : blocked(scratch);
  }
  return undefined;
}

/** 차단이면 `{ block: true, reason }`, 아니면 `undefined`. 순수 함수라 테스트가 저장소 없이 돈다. */
export function guardDecision(
  toolName: string,
  input: unknown,
  paths: GuardPaths,
  role: GuardRole = null,
): { block: true; reason: string } | undefined {
  const blocked = (): { block: true; reason: string } => ({ block: true, reason: WIKI_GUARD_REASON });
  const projectDir = paths.projectDir?.trim() ?? '';
  const hasProject = projectDir !== '';
  const wikiPath = hasProject ? wikiPathPattern(projectDir) : null;
  if (toolName === 'write' || toolName === 'edit') {
    const path = field(input, 'path');
    if (path === null) return undefined;
    // 프로젝트 폴더를 모르면 위키 밖인지 확인할 수 없다 — 위키 쓰기로 보고 막는다.
    if (wikiPath === null || wikiPath.test(normalize(path))) return blocked();
    return role === null ? undefined : roleWriteBlock(role, toolName, path, paths);
  }
  if (toolName === 'bash') {
    const command = field(input, 'command');
    if (command === null) return undefined;
    if (wikiPath === null) return blocked();
    const normalized = normalize(command);
    // 지식 관리자는 CLI(`wiki write`)로 위키를 쓴다. 위키 폴더를 직접 건드리는 명령은 여전히 막는다.
    if (role === 'knowledge' && !wikiPath.test(normalized)) return undefined;
    return WIKI_WRITE_COMMAND.test(normalized) || wikiPath.test(normalized) ? blocked() : undefined;
  }
  return undefined;
}

type ToolCallEvent = { toolName: string; input: unknown };
type GuardPi = {
  on(event: 'tool_call', handler: (event: ToolCallEvent) => { block: true; reason: string } | undefined): void;
};

/** 실행 환경의 데이터 폴더(하네스 `paths.ts` 와 같은 규칙). `toShellCommand` 가 `$env:GRAPH_PI_DATA_DIR` 로 넣어 준다. */
function dataDir(): string {
  return process.env['GRAPH_PI_DATA_DIR'] ?? join(homedir(), '.graph-pi', 'data');
}

function envDir(name: string): string | null {
  const value = process.env[name];
  return value === undefined || value.trim() === '' ? null : value;
}

export default function wikiWriteGuard(pi: GuardPi): void {
  pi.on('tool_call', (event) =>
    guardDecision(
      event.toolName,
      event.input,
      { dataDir: dataDir(), projectDir: envDir('GRAPH_PI_PROJECT_DIR'), groupDir: envDir('GRAPH_PI_GROUP_DIR') },
      process.env['GRAPH_PI_ROLE'] ?? null,
    ),
  );
}
