/**
 * 봇·허브·역할·사용자 세션을 pi 런처로 띄우고 내장 터미널에 연결한다.
 * 시작과 재개가 모두 이 경로를 지나야 격리·역할 도구·모델 설정을 잃지 않는다.
 * 설계: `docs/10-architecture/projects-and-bots.md`, `docs/20-decisions` (ADR-0012, 런처 개편).
 */
import { randomUUID } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RoleModels, RoleSlot, ThinkingLevel } from '../../shared/contract/bots.ts';
import type { RunResult } from '../run-result.ts';
import { rootDir } from '../paths.ts';
import { listInstalledResources } from '../roles/installed.ts';
import { loadRoleResources, resolveRoleResources } from '../roles/resources.ts';
import type { Role } from '../roles/definitions.ts';
import { findSessionFile, parseHeader, readFirstLine, resumeModeOf, type ResumeMode } from './session-file.ts';
import { runningStoreFor } from '../session/running-store.ts';

export type LaunchRole = RoleSlot | 'user-direct';

/** Node.js 가 PATH 에 없을 때 터미널 오류 상태로 보여 주는 문구. */
export const NODE_MISSING_MESSAGE =
  '세션을 시작하지 못했습니다 — Node.js를 찾을 수 없습니다. Node.js를 설치한 뒤 앱을 다시 시작하세요.';

export class LauncherUnavailableError extends Error {
  constructor(message: string = NODE_MISSING_MESSAGE) {
    super(message);
    this.name = 'LauncherUnavailableError';
  }
}

/** 쉘은 항상 `powershell.exe` 로 명시한다(Windows 에 있고 `cmd` 분기를 만들 곳이 없다). */
export const LAUNCH_SHELL = 'powershell.exe';

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// PowerShell 이 작은따옴표로 보는 다섯 문자. 같은 문자를 두 번 쓰면 문자 그대로가 된다.
const SINGLE_QUOTE_LIKE = /['\u2018\u2019\u201a\u201b]/g;
const CONTROL = /[\u0000-\u001f\u007f]/;

function assertSafeArg(arg: string, label: string): void {
  if (arg === '') throw new Error(`${label}가 비어 있습니다`);
  if (arg.includes('"')) throw new Error(`${label}에 "를 쓸 수 없습니다`);
  if (CONTROL.test(arg)) throw new Error(`${label}에 줄바꿈·제어 문자를 쓸 수 없습니다`);
}

function quote(value: string, label: string): string {
  assertSafeArg(value, label);
  return `'${value.replace(SINGLE_QUOTE_LIKE, (char) => `${char}${char}`)}'`;
}

/** 현재 파일이 놓인 디렉터리. CJS 번들과 ESM 소스 실행 모두에서 스택 프레임 경로를 읽는다. */
function moduleDir(): string {
  const stack = new Error().stack ?? '';
  for (const line of stack.split('\n').slice(1)) {
    const open = line.indexOf('(');
    const close = line.lastIndexOf(')');
    let candidate = '';
    if (open >= 0 && close > open) {
      candidate = line.slice(open + 1, close);
    } else {
      const at = line.indexOf('at ');
      if (at < 0) continue;
      candidate = line.slice(at + 3).trim();
    }
    const stripped = candidate.replace(/:\d+:\d+$/, '');
    if (stripped === '' || stripped.startsWith('node:') || stripped.startsWith('internal/')) continue;
    try {
      const raw = stripped.startsWith('file:') ? fileURLToPath(stripped) : stripped;
      return dirname(raw);
    } catch {
      // 다음 프레임을 본다.
    }
  }
  return process.cwd();
}

/** 런처 진입 파일 경로. 소스 실행과 빌드 출력(`out/main`) 양쪽을 찾는다. */
export function launcherEntryPath(): string {
  // shortcut: 패키지 산출물 경로 탐색 없음, 패키징을 도입하면 런처·런타임 패키지를 asar 밖에 두고 unpacked 후보를 추가한다
  // E2E 는 가짜 런처로 교체할 수 있다.
  const override = process.env['GP_LAUNCHER_ENTRY'];
  if (override !== undefined && override.trim() !== '') return override;
  const here = moduleDir();
  const candidates = [
    join(here, '../../../packages/launcher/src/main.mjs'),
    join(here, '../../packages/launcher/src/main.mjs'),
    join(process.cwd(), 'packages/launcher/src/main.mjs'),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0] ?? '';
}

/** PATH 에서 시스템 `node` 를 찾는다. 없으면 `LauncherUnavailableError`. */
export function resolveNodeExecutable(): string {
  const pathValue = process.env['PATH'] ?? process.env['Path'] ?? '';
  const pathExt = (process.env['PATHEXT'] ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean);
  const names = process.platform === 'win32' ? ['node.exe', 'node'] : ['node'];
  for (const rawDir of pathValue.split(delimiter)) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, '$1');
    if (dir === '') continue;
    const candidates = process.platform === 'win32'
      ? names.flatMap((name) => [name, ...pathExt.map((ext) => name.toLowerCase().endsWith(ext.toLowerCase()) ? null : `${name}${ext.toLowerCase()}`).filter((value): value is string => value !== null)])
      : names;
    for (const name of candidates) {
      const file = join(dir, name);
      try {
        if (statSync(file).isFile()) return file;
      } catch {
        // 다음 후보를 본다.
      }
    }
  }
  throw new LauncherUnavailableError();
}

export type LaunchEnv = { dataDir: string; projectDir: string; groupDir: string | null };
export type LaunchScope = { projectDir: string; groupDir: string | null; stateDir: string };

/** 프로젝트 봇·질의 세션: 상태·시작 파일은 `<projectFolder>/root/.graph-pi` 아래에 둔다. */
export function projectScope(projectFolder: string): LaunchScope {
  return { projectDir: projectFolder, groupDir: null, stateDir: rootDir(projectFolder) };
}

/** 그룹 허브·역할 세션: 상태·시작 파일은 그룹 폴더 아래에 둔다. */
export function groupScope(projectFolder: string, groupFolder: string): LaunchScope {
  return { projectDir: projectFolder, groupDir: groupFolder, stateDir: groupFolder };
}

export type LaunchPromptSource = string | ((sessionId: string) => string);

export type LaunchRequest = {
  role: LaunchRole;
  /** 모델·사고 수준을 읽을 슬롯. 생략하면 `role` 과 같은 슬롯을 쓴다. */
  modelSlot?: RoleSlot;
  cwd: string;
  /** 프로젝트 폴더, 그룹 폴더(없으면 null), 시작 파일을 둘 폴더. */
  scope: LaunchScope;
  /** 탭 제목. 런처 설정에는 넣지 않는다. */
  title: string;
  /** `null` 이면 새로 정한다. 재개는 반드시 기존 id 를 준다. */
  sessionId: string | null;
  /** 시스템 프롬프트. 재개에서 생략하면 이전 파일을 다시 쓴다. */
  systemPrompt?: LaunchPromptSource | null;
  /** 첫 프롬프트(새 시작). */
  firstPrompt?: LaunchPromptSource | null;
  /** 있으면 같은 `--session-id` 로 다시 시작하고 세션 마지막 메시지 역할로 이어하기를 고른다. */
  resume?: { prompt: string };
  /** user-direct 세션이 명시적으로 고른 모델. 역할 세션은 roleModels 를 쓴다. */
  model?: string | null;
  thinking?: ThinkingLevel | null;
};

export type LaunchDeps = {
  dataDir: string;
  roleModels: RoleModels;
  /** 과거 호출 호환 필드. 역할 세션 가드는 런처가 고정으로 넣는다. */
  guardExtension: string | null;
  createTerminal(req: { cwd: string; title: string; command: string; shell: string; sessionId: string }): Promise<RunResult<{ terminalId: string }>>;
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

/** `buildLauncherCommand` 가 필요한 시작 정보. */
export type BuildLauncherRequest = {
  dataDir: string;
  scope: LaunchScope;
  sessionId: string;
};

/** 시스템 node 로 런처를 실행하는 PowerShell 한 줄 명령. */
export function buildLauncherCommand(req: BuildLauncherRequest): string {
  const config = join(launchDirOf(req.scope.stateDir, req.sessionId), 'launch.json');
  const node = resolveNodeExecutable();
  const entry = launcherEntryPath();
  // PowerShell 은 따옴표로 시작하는 명령을 문자열로 보고 실행하지 않는다. 호출 연산자(&)가 필요하다.
  return ['&', node, entry, '--config', config].map((arg) => (arg === '&' ? arg : quote(arg, '실행 인자'))).join(' ');
}

/** 세션 파일 헤더의 cwd. 시작 파일이 없을 때만 쓴다. */
async function sessionCwdOf(sessionFile: string): Promise<string | null> {
  const line = await readFirstLine(sessionFile);
  const header = line === null ? null : parseHeader(line);
  return header?.cwd ?? null;
}

type LauncherConfig = {
  role: LaunchRole;
  cwd: string;
  agentDir: string;
  sessionId: string;
  sessionFile?: string;
  systemPromptPath?: string;
  firstPromptPath?: string;
  model?: string;
  thinking?: ThinkingLevel;
  resume?: { mode: ResumeMode; message: string };
  ctx: { dataDir: string; projectDir: string; groupDir: string; stateDir: string };
  resources: { skills: string[]; extensions: string[]; mcp: string[] };
  userDirect?: boolean;
};

async function writeLauncherConfig(dir: string, config: LauncherConfig): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'launch.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}

function baseConfig(
  dataDir: string,
  cwd: string,
  sessionId: string,
  ctx: { projectDir: string; groupDir: string | null; stateDir: string },
): Pick<LauncherConfig, 'agentDir' | 'ctx' | 'resources'> & Pick<LauncherConfig, 'sessionId' | 'cwd'> {
  return {
    sessionId,
    cwd,
    agentDir: join(dataDir, 'pi', 'agent'),
    ctx: {
      dataDir,
      projectDir: ctx.projectDir,
      groupDir: ctx.groupDir ?? '',
      stateDir: ctx.stateDir,
    },
    resources: { skills: [], extensions: [], mcp: [] },
  };
}

/**
 * 사용자 세션을 런처로 수동 재개하는 명령. 세션 파일의 마지막 메시지 역할로 `continue`·`custom-message` 를 고른다.
 * 폴더 규칙(`launchDirOf`)과 설정 파일 이름은 역할 세션 재개와 같다.
 */
export async function userResumeCommand(
  env: LaunchEnv & { stateDir: string },
  sessionId: string,
  sessionFile: string,
  prompt: string,
): Promise<string> {
  if (!SESSION_ID.test(sessionId)) throw new Error(`세션 id 형식이 맞지 않습니다: ${sessionId}`);
  const dir = launchDirOf(env.stateDir, sessionId);
  const cwd = (await sessionCwdOf(sessionFile)) ?? (env.projectDir !== '' ? env.projectDir : env.groupDir ?? env.stateDir);
  const config: LauncherConfig = {
    ...baseConfig(env.dataDir, cwd, sessionId, env),
    role: 'user-direct',
    userDirect: true,
    sessionFile,
    resume: { mode: await resumeModeOf(sessionFile), message: prompt },
  };
  await writeLauncherConfig(dir, config);
  return buildLauncherCommand({ dataDir: env.dataDir, scope: env, sessionId });
}

export async function launchRoleSession(
  deps: LaunchDeps,
  req: LaunchRequest,
): Promise<RunResult<{ sessionId: string; terminalId: string }>> {
  try {
    if (req.resume !== undefined && req.sessionId === null) return { ok: false, error: '재개에는 세션 id 가 필요합니다' };
    const sessionId = req.sessionId ?? randomUUID();
    if (!SESSION_ID.test(sessionId)) return { ok: false, error: `세션 id 형식이 맞지 않습니다: ${sessionId}` };
    const isUserDirect = req.role === 'user-direct';
    let resources: LauncherConfig['resources'] = { skills: [], extensions: [], mcp: [] };
    if (!isUserDirect) {
      const role = req.role as Role;
      const userAllow = await loadRoleResources(deps.dataDir);
      const installed = await listInstalledResources(join(deps.dataDir, 'pi', 'agent'));
      const resolved = resolveRoleResources(role, userAllow[role], installed);
      if (resolved.missingFixed.length > 0) {
        return { ok: false, error: `역할 고정 리소스를 찾지 못했습니다: ${resolved.missingFixed.join(', ')}` };
      }
      resources = {
        skills: [...resolved.effective.skills],
        extensions: [...resolved.effective.extensions],
        mcp: [...resolved.effective.mcp],
      };
    }
    const dir = launchDirOf(req.scope.stateDir, sessionId);
    await mkdir(dir, { recursive: true });

    const system = sourceText(req.systemPrompt, sessionId);
    const systemFile = join(dir, 'system.md');
    let systemPromptPath: string | undefined;
    if (system !== null) {
      await writeFile(systemFile, system, 'utf8');
      systemPromptPath = systemFile;
    } else if (req.resume !== undefined && (await exists(systemFile))) {
      // 재개도 시스템 프롬프트 파일을 다시 넘긴다.
      systemPromptPath = systemFile;
    }

    let firstPromptPath: string | undefined;
    let sessionFile: string | undefined;
    let resume: LauncherConfig['resume'];
    if (req.resume !== undefined) {
      const sessionsDirs = [process.env['PI_SESSIONS_DIR']?.trim(), join(deps.dataDir, 'pi', 'sessions')];
      let found: string | null = null;
      for (const dir of sessionsDirs) {
        if (dir === undefined || dir === '') continue;
        found = await findSessionFile(sessionId, dir);
        if (found !== null) break;
      }
      if (found === null) return { ok: false, error: `재개할 세션 파일을 찾지 못했습니다: ${sessionId}` };
      sessionFile = found;
      resume = { mode: await resumeModeOf(found), message: req.resume.prompt };
    } else {
      const first = sourceText(req.firstPrompt, sessionId);
      if (first !== null) {
        firstPromptPath = join(dir, 'first.md');
        await writeFile(firstPromptPath, first, 'utf8');
      }
    }

    const slot: RoleSlot = isUserDirect ? 'implementer' : req.modelSlot ?? (req.role as RoleSlot);
    const setting = isUserDirect ? null : deps.roleModels[slot];
    const model = isUserDirect ? req.model ?? null : setting?.model ?? null;
    const thinking = isUserDirect ? req.thinking ?? null : setting?.thinking ?? null;
    const config: LauncherConfig = {
      ...baseConfig(deps.dataDir, req.cwd, sessionId, req.scope),
      role: req.role,
      resources,
      ...(systemPromptPath === undefined ? {} : { systemPromptPath }),
      ...(firstPromptPath === undefined ? {} : { firstPromptPath }),
      ...(sessionFile === undefined ? {} : { sessionFile }),
      ...(model !== null && model.trim() !== '' ? { model } : {}),
      ...(thinking !== null ? { thinking } : {}),
      ...(resume === undefined ? {} : { resume }),
      ...(isUserDirect ? { userDirect: true } : {}),
    };
    await writeLauncherConfig(dir, config);
    const command = buildLauncherCommand({ dataDir: deps.dataDir, scope: req.scope, sessionId });
    const created = await deps.createTerminal({ cwd: req.cwd, title: req.title, command, shell: LAUNCH_SHELL, sessionId });
    if (!created.ok) return created;
    // 앱이 꺼질 때 아직 실행 중이던 세션을 시작 직후 다시 이어하기 위해 기록한다(결정 100).
    try {
      runningStoreFor(deps.dataDir).add({
        sessionId,
        role: req.role,
        modelSlot: isUserDirect ? null : slot,
        title: req.title,
        cwd: req.cwd,
        scope: req.scope,
        startedAt: new Date().toISOString(),
        ...(isUserDirect && req.model != null ? { model: req.model } : {}),
        ...(isUserDirect && req.thinking != null ? { thinking: req.thinking } : {}),
      });
    } catch (error) {
      console.error('[running-store] add', error);
    }
    return { ok: true, result: { sessionId, terminalId: created.result.terminalId } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
