/**
 * 봇·허브·역할 세션의 pi 실행 인자와 PowerShell 한 줄 명령을 조립하고 `orca terminal create` 로 띄운다.
 * 시작과 모든 재개가 이 한 곳을 지나야 `--exclude-tools`·역할 모델·`--session-id` 를 잃지 않는다(검토 H3).
 * 설계: `docs/10-architecture/projects-and-bots.md` §봇·허브 실행 인자 조립 위치, ADR-0012.
 * 인용 규칙 근거: 같은 문서의 실측 — 쉘 인용 재확인(powershell.exe 5.1 은 빈 인자와 `"` 를 떨어뜨린다, `'` 말고 `‘’‚‛` 도 작은따옴표다).
 */
import { randomUUID } from 'node:crypto';
import { access, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { THINKING_LEVELS, type RoleModels, type RoleSlot, type ThinkingLevel } from '../../shared/contract/bots.ts';
import type { OrcaRunResult } from '../orca/cli.ts';
import { AUDIT_TOOLS } from '../harness/audit-session.ts';
import { rootDir } from '../paths.ts';

export type LaunchRole = RoleSlot;

/**
 * 역할별 pi 도구 인자(D9). 인자로 막을 수 있는 것은 인자로 막고, 경로 단위 허용은 가드가 맡는다.
 * 순서는 기존 봇·허브 인자와 같게 둔다(재개·수리 경로가 같은 조립을 쓴다).
 */
const ROLE_ARGS: Record<LaunchRole, readonly string[]> = {
  bot: ['--exclude-tools', 'read,edit,write', '--no-extensions', '--no-mcp'],
  hub: ['--exclude-tools', 'read,edit,write', '--no-extensions', '--no-mcp'],
  planner: ['--no-mcp'],
  architect: ['--no-mcp'],
  implementer: [],
  senior: [],
  reviewer: ['--exclude-tools', 'edit,write', '--no-mcp'],
  // 질의자는 리뷰어와 같은 읽기 전용 인자를 쓴다. bash 로 파일을 바꾸는 것은 지시문으로만 막는다(한계).
  querier: ['--exclude-tools', 'edit,write', '--no-mcp'],
  knowledge: ['--exclude-tools', 'edit', '--no-mcp'],
  merger: ['--no-mcp'],
  auditor: ['--tools', AUDIT_TOOLS.join(','), '--no-extensions', '--no-mcp'],
};

/** 쉘은 항상 `powershell.exe` 로 명시한다(Windows 에 있고 `cmd` 분기를 만들 곳이 없다, 검토 L5). */
export const LAUNCH_SHELL = 'powershell.exe';
// shortcut: `pi` 는 PowerShell 에서 npm 이 만든 pi.ps1 로 풀린다. 실행 정책이 Restricted 인 PC 는 막혀 지원하지 않는다(알려진 제한, 3단계 후보). pi.cmd 는 통과하지만 cmd.exe 가 `%`·`^`·`&` 를 다시 해석해 인용 보장이 깨질 수 있어 쓰지 않는다(결정 26).
const PI_COMMAND = 'pi';

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// PowerShell 이 작은따옴표로 보는 다섯 문자. 같은 문자를 두 번 쓰면 문자 그대로가 된다.
const SINGLE_QUOTE_LIKE = /['\u2018\u2019\u201a\u201b]/g;
const CONTROL = /[\u0000-\u001f\u007f]/;

export type PiLaunchInput = {
  role: LaunchRole;
  /** 앱이 정해 `--session-id` 로 준다. 세션 파일 헤더 id 가 된다(실측 7.C 2번). */
  sessionId: string;
  model: string | null;
  thinking: ThinkingLevel | null;
  systemPromptFile: string | null;
  /** 재개면 `resume-<n>.md`. */
  firstPromptFile: string | null;
  /** 위키 쓰기 가드 확장 경로. 지식 관리자가 아닌 역할에만 `-e` 로 넣는다(ADR-0016 D4). */
  guardExtension: string | null;
};

function assertSafeArg(arg: string, label: string): void {
  if (arg === '') throw new Error(`${label}가 비어 있습니다`);
  if (arg.includes('"')) throw new Error(`${label}에 "를 쓸 수 없습니다`);
  if (CONTROL.test(arg)) throw new Error(`${label}에 줄바꿈·제어 문자를 쓸 수 없습니다`);
}

/** 빈 인자와 `"` 가 든 인자는 만들지 않는다(powershell.exe 5.1 이 떨어뜨린다). 이름은 명령줄에 넣지 않는다(`--name` 없음). */
export function buildPiArgs(input: PiLaunchInput): string[] {
  if (!SESSION_ID.test(input.sessionId)) throw new Error(`세션 id 형식이 맞지 않습니다: ${input.sessionId}`);
  const args: string[] = [...ROLE_ARGS[input.role]];
  // `--no-extensions` 는 자동 발견 확장만 끄고 명시 `-e` 는 그대로 연다(pi docs/cli.md). 가드는 모든 역할에 넣는다.
  if (input.guardExtension !== null) {
    assertSafeArg(input.guardExtension, '가드 확장 경로');
    args.push('-e', input.guardExtension);
  }
  if (input.model !== null && input.model.trim() !== '') {
    assertSafeArg(input.model, '모델 id');
    args.push('--model', input.model);
  }
  if (input.thinking !== null) {
    // 모델 id 의 `:수준` 접미사 대신 --thinking 을 쓴다(id 에 `:` 가 들어갈 수 있다).
    if (!THINKING_LEVELS.includes(input.thinking)) throw new Error(`사고 수준이 맞지 않습니다: ${String(input.thinking)}`);
    args.push('--thinking', input.thinking);
  }
  args.push('--session-id', input.sessionId);
  if (input.systemPromptFile !== null) {
    assertSafeArg(input.systemPromptFile, '시스템 프롬프트 파일 경로');
    args.push('--append-system-prompt', input.systemPromptFile);
  }
  if (input.firstPromptFile !== null) {
    assertSafeArg(input.firstPromptFile, '첫 프롬프트 파일 경로');
    args.push(`@${input.firstPromptFile}`);
  }
  return args;
}

function quote(value: string, label: string): string {
  assertSafeArg(value, label);
  return `'${value.replace(SINGLE_QUOTE_LIKE, (char) => `${char}${char}`)}'`;
}

/**
 * PowerShell 한 줄 명령. `GRAPH_PI_DATA_DIR` 와 `GRAPH_PI_PROJECT_DIR` 를 항상 붙이고, 그룹 세션이면
 * `GRAPH_PI_GROUP_DIR` 도 붙인다. 역할이 있으면 `GRAPH_PI_ROLE` 을 넣어 가드가 역할별 쓰기 범위를 판정한다.
 * 모든 값은 작은따옴표 리터럴로 감싼다.
 */
export type LaunchEnv = { dataDir: string; projectDir: string; groupDir: string | null; sessionId: string };
export type LaunchScope = { projectDir: string; groupDir: string | null; stateDir: string };

/** 프로젝트 봇·질의 세션: 상태·시작 파일은 `<projectFolder>/root/.graph-pi` 아래에 둔다. */
export function projectScope(projectFolder: string): LaunchScope {
  return { projectDir: projectFolder, groupDir: null, stateDir: rootDir(projectFolder) };
}

/** 그룹 허브·역할 세션: 상태·시작 파일은 그룹 폴더 아래에 둔다. */
export function groupScope(projectFolder: string, groupFolder: string): LaunchScope {
  return { projectDir: projectFolder, groupDir: groupFolder, stateDir: groupFolder };
}

export function toShellCommand(args: readonly string[], env: LaunchEnv, role?: LaunchRole): string {
  const vars = [
    `$env:GRAPH_PI_DATA_DIR=${quote(env.dataDir, '데이터 폴더 경로')}`,
    `$env:GRAPH_PI_PROJECT_DIR=${quote(env.projectDir, '프로젝트 폴더 경로')}`,
    `$env:GRAPH_PI_SESSION_ID=${quote(env.sessionId, '세션 id')}`,
  ];
  if (env.groupDir !== null) vars.push(`$env:GRAPH_PI_GROUP_DIR=${quote(env.groupDir, '그룹 폴더 경로')}`);
  if (role !== undefined) vars.push(`$env:GRAPH_PI_ROLE=${quote(role, '역할')}`);
  return `${vars.join('; ')}; ${[PI_COMMAND, ...args.map((arg) => quote(arg, '인자'))].join(' ')}`;
}

export type LaunchPromptSource = string | ((sessionId: string) => string);

export type LaunchRequest = {
  role: LaunchRole;
  /** 모델·사고 수준을 읽을 슬롯. 생략하면 `role` 과 같은 슬롯을 쓴다(감사는 역할 대신 auditor/reviewer 슬롯). */
  modelSlot?: RoleSlot;
  cwd: string;
  /** 프로젝트 폴더(GRAPH_PI_PROJECT_DIR), 그룹 폴더(없으면 null), 시작 파일을 둘 폴더(프로젝트는 root, 그룹은 그룹 폴더). */
  scope: LaunchScope;
  /** 탭 제목(`--title`, argv 로 따로 간다). 명령줄에 들어가지 않는다. */
  title: string;
  /** `null` 이면 새로 정한다. 재개는 반드시 기존 id 를 준다. */
  sessionId: string | null;
  /** 시스템 프롬프트. 지시문이 자기 세션 id 를 담아야 하므로 id 를 받는 함수도 된다. 재개에서 생략하면 이전 파일을 다시 넘긴다. */
  systemPrompt?: LaunchPromptSource | null;
  /** 첫 프롬프트(새 시작). 생략하면 `@파일` 인자를 만들지 않는다. */
  firstPrompt?: LaunchPromptSource | null;
  /** 있으면 같은 `--session-id` 로 다시 시작하고 `@first.md` 대신 이어 보낼 프롬프트 파일을 준다. */
  resume?: { prompt: string };
};

export type LaunchDeps = {
  dataDir: string;
  roleModels: RoleModels;
  /** 위키 쓰기 가드 확장 경로. null 이면 넣지 않는다(테스트·가드 없는 실행). */
  guardExtension: string | null;
  createTerminal(req: { cwd: string; title: string; command: string; shell: string }): Promise<OrcaRunResult<{ terminalId: string }>>;
};

export function launchDirOf(dir: string, sessionId: string): string {
  return join(dir, '.graph-pi', 'launch', sessionId);
}

function sourceText(source: LaunchPromptSource | null | undefined, sessionId: string): string | null {
  if (source === null || source === undefined) return null;
  return typeof source === 'function' ? source(sessionId) : source;
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * `resume-<n>.md` 를 가장 큰 기존 번호 다음부터 `wx`(없을 때만 생성)로 쓴다. 같은 세션 재개가 겹쳐 두 호출이 같은 번호를 골라도
 * 나중 호출은 `EEXIST` 로 다음 번호를 써서 앞 프롬프트를 덮지 않는다(검토 04a M1).
 */
async function writeResumeFile(dir: string, prompt: string): Promise<string> {
  let max = 0;
  try {
    for (const name of await readdir(dir)) {
      const match = /^resume-(\d+)\.md$/.exec(name);
      if (match !== null) max = Math.max(max, Number(match[1]));
    }
  } catch {
    // 폴더가 아직 없으면 1번부터다.
  }
  for (let n = max + 1; ; n += 1) {
    const file = join(dir, `resume-${n}.md`);
    try {
      await writeFile(file, prompt, { encoding: 'utf8', flag: 'wx' });
      return file;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

/**
 * 사용자 세션이 끝난 뒤 이어 가는 명령: `pi --session '<세션 파일>' @<resume-n.md>`.
 * 폴더 규칙(`launchDirOf`)과 resume 파일 쓰기(`writeResumeFile`)는 역할 세션 재개와 같다(docs/10-architecture/projects-and-bots.md §대화 화면 전송(`pi:send`)).
 */
export async function userResumeCommand(
  env: LaunchEnv & { stateDir: string },
  sessionId: string,
  sessionFile: string,
  prompt: string,
): Promise<string> {
  const dir = launchDirOf(env.stateDir, sessionId);
  await mkdir(dir, { recursive: true });
  const resumeFile = await writeResumeFile(dir, prompt);
  return toShellCommand(['--session', sessionFile, `@${resumeFile}`], { ...env, sessionId });
}

export async function launchRoleSession(
  deps: LaunchDeps,
  req: LaunchRequest,
): Promise<OrcaRunResult<{ sessionId: string; terminalId: string }>> {
  try {
    if (req.resume !== undefined && req.sessionId === null) return { ok: false, error: '재개에는 세션 id 가 필요합니다' };
    const sessionId = req.sessionId ?? randomUUID();
    if (!SESSION_ID.test(sessionId)) return { ok: false, error: `세션 id 형식이 맞지 않습니다: ${sessionId}` };
    const dir = launchDirOf(req.scope.stateDir, sessionId);
    await mkdir(dir, { recursive: true });

    const system = sourceText(req.systemPrompt, sessionId);
    const systemFile = join(dir, 'system.md');
    let systemPromptFile: string | null = null;
    if (system !== null) {
      await writeFile(systemFile, system, 'utf8');
      systemPromptFile = systemFile;
    } else if (req.resume !== undefined && (await exists(systemFile))) {
      // 설계: 재개도 시스템 프롬프트 파일을 다시 넘긴다(정상 모델로의 재개 동작은 [미실측]).
      systemPromptFile = systemFile;
    }

    let firstPromptFile: string | null = null;
    if (req.resume !== undefined) {
      firstPromptFile = await writeResumeFile(dir, req.resume.prompt);
    } else {
      const first = sourceText(req.firstPrompt, sessionId);
      if (first !== null) {
        firstPromptFile = join(dir, 'first.md');
        await writeFile(firstPromptFile, first, 'utf8');
      }
    }

    const setting = deps.roleModels[req.modelSlot ?? req.role];
    const args = buildPiArgs({
      role: req.role,
      sessionId,
      model: setting.model,
      thinking: setting.thinking,
      systemPromptFile,
      firstPromptFile,
      guardExtension: deps.guardExtension,
    });
    const command = toShellCommand(args, { dataDir: deps.dataDir, projectDir: req.scope.projectDir, groupDir: req.scope.groupDir, sessionId }, req.role);
    const created = await deps.createTerminal({ cwd: req.cwd, title: req.title, command, shell: LAUNCH_SHELL });
    if (!created.ok) return created;
    return { ok: true, result: { sessionId, terminalId: created.result.terminalId } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
