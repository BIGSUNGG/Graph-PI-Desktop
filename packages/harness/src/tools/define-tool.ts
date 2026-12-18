/**
 * 하네스 도구의 구조 타입과 공통 컨텍스트·실행 도우미.
 *
 * `@earendil-works/pi-coding-agent` 를 import 하지 않는다 — W-S2a 는 의존성을 추가하지 않는다.
 * 아래 `ToolDefinition`/`defineTool` 은 RT `dist/core/extensions/types.d.ts:478-540` 의 모양과 구조적으로 호환된다
 * (name·label·description·promptSnippet·parameters·execute, execute 는 `{content:[{type:'text',text}], details?}` 반환,
 * 오류는 throw). W-S3a 런처가 실제 RT 타입과 이 모양을 대조한다.
 * `parameters` 는 TypeBox 가 만드는 평범한 JSON Schema 와 같은 모양이다.
 */
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { runCli } from '../cli.ts';

export type JsonSchemaProperty = {
  type: 'string' | 'number' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: readonly string[];
  items?: JsonSchemaProperty;
  minimum?: number;
  maximum?: number;
};

export type JsonSchema = {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
};

export type ToolTextContent = { type: 'text'; text: string };

export type ToolResult = {
  content: ToolTextContent[];
  details?: unknown;
};

export type ToolDefinition<P = Record<string, unknown>> = {
  name: string;
  label: string;
  description: string;
  promptSnippet?: string;
  parameters: JsonSchema;
  execute(
    toolCallId: string,
    params: P,
    signal?: AbortSignal,
    onUpdate?: unknown,
    ctx?: unknown,
  ): Promise<ToolResult>;
};

/** RT `defineTool` 과 같은 항등 함수 — 타입 추론용이다. */
export function defineTool<P>(tool: ToolDefinition<P>): ToolDefinition<P> {
  return tool;
}

export function schema(
  properties: Record<string, JsonSchemaProperty>,
  required: readonly string[] = [],
): JsonSchema {
  return {
    type: 'object',
    properties,
    ...(required.length === 0 ? {} : { required: [...required] }),
    additionalProperties: false,
  };
}

export function textResult(text: string, details?: unknown): ToolResult {
  return details === undefined ? { content: [{ type: 'text', text }] } : { content: [{ type: 'text', text }], details };
}

/** 도구 오류. 메시지 첫 줄에 `code: …` 가 실린다(설계 §1-2). */
export class HarnessToolError extends Error {
  readonly code: string;
  constructor(code: string, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'HarnessToolError';
    this.code = code;
  }
}

export function fail(code: string, detail: string): never {
  throw new HarnessToolError(code, detail);
}

/** 세션 역할 이름 — `src/main/roles/definitions.ts` 의 `Role` 과 같은 집합(런처가 ctx.role 로 넘긴다). */
export type ToolRole =
  | 'bot'
  | 'hub'
  | 'auditor'
  | 'planner'
  | 'architect'
  | 'implementer'
  | 'senior'
  | 'reviewer'
  | 'knowledge'
  | 'merger'
  | 'querier';

/**
 * 도구 공통 컨텍스트. 런처(W-S3a)가 주입한다 — env 를 읽지 않는다.
 * `cwd` 는 세션 작업 경로(워크트리·그룹 폴더)로, git·verify 도구가 실행 기준으로 쓴다.
 */
export type HarnessToolContext = {
  dataDir: string;
  projectDir: string;
  /** 그룹 세션의 그룹 폴더. 프로젝트 봇 세션은 빈 문자열. */
  groupDir: string;
  /** 그룹은 그룹 폴더, 프로젝트 봇은 `<projectDir>/root`. */
  stateDir: string;
  role: ToolRole;
  sessionId: string;
  cwd: string;
};

export type CliResult = { code: number; stdout: string; stderr: string };

export function requireRole(ctx: HarnessToolContext, allowed: readonly ToolRole[], code = 'guard_denied'): void {
  if (!allowed.includes(ctx.role)) {
    fail(code, `역할 ${ctx.role} 에서는 이 도구를 쓸 수 없습니다`);
  }
}

/** ctx 의 dataDir·cwd·세션 id 로 CLI 로직을 그대로 실행한다. */
export async function callCli(ctx: HarnessToolContext, argv: string[], cwd?: string): Promise<CliResult> {
  return runCli(argv, {
    dataDir: ctx.dataDir,
    cwd: cwd ?? ctx.cwd,
    // 위키 쓰기 권한은 행위자 역할로 판정한다 — 프로세스 환경이 아니라 이 세션의 역할을 넘긴다.
    env: { PI_SESSION_ID: ctx.sessionId, GRAPH_PI_SESSION_ID: ctx.sessionId, GRAPH_PI_ROLE: ctx.role },
  });
}

/** CLI 실패를 도구 오류로 바꾼다. 사용법 오류(exit 2)는 `usage` 로 통일한다. */
export function failFromCli(code: string, result: CliResult): never {
  const detail = result.stderr.trim() || result.stdout.trim() || `CLI 종료 코드 ${result.code}`;
  fail(result.code === 2 ? 'usage' : code, detail);
}

/** `ok <type> <id> seq=N` 출력에서 id 를 꺼낸다. */
export function parseOkId(stdout: string, type: string): string | null {
  const match = new RegExp(`^ok ${type} (\\S+)`, 'm').exec(stdout);
  return match?.[1] ?? null;
}

function samePath(a: string, b: string): boolean {
  const left = resolve(a);
  const right = resolve(b);
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

async function readList(file: string, key: string): Promise<Record<string, unknown>[]> {
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return [];
    const list = (parsed as Record<string, unknown>)[key];
    if (!Array.isArray(list)) return [];
    return list.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null && !Array.isArray(item));
  } catch {
    return [];
  }
}

/** ctx.projectDir 로 `<dataDir>/projects.json` 의 프로젝트 id 를 찾는다. */
export async function resolveProjectId(ctx: HarnessToolContext): Promise<string | null> {
  const projects = await readList(join(ctx.dataDir, 'projects.json'), 'projects');
  for (const project of projects) {
    const id = project['id'];
    const folder = project['folder'];
    if (typeof id === 'string' && typeof folder === 'string' && samePath(folder, ctx.projectDir)) return id;
  }
  return null;
}

export async function requireProjectId(ctx: HarnessToolContext): Promise<string> {
  const id = await resolveProjectId(ctx);
  if (id === null) fail('not_found', `프로젝트를 찾을 수 없습니다: ${ctx.projectDir}`);
  return id;
}

/** ctx.groupDir 로 `<dataDir>/groups.json` 의 그룹 id 를 찾는다. */
export async function resolveGroupId(ctx: HarnessToolContext): Promise<string | null> {
  if (ctx.groupDir === '') return null;
  const groups = await readList(join(ctx.dataDir, 'groups.json'), 'groups');
  for (const group of groups) {
    const id = group['id'];
    const folder = group['hubCwd'];
    if (typeof id === 'string' && typeof folder === 'string' && samePath(folder, ctx.groupDir)) return id;
  }
  return null;
}

export async function requireGroupId(ctx: HarnessToolContext): Promise<string> {
  const id = await resolveGroupId(ctx);
  if (id === null) fail('not_found', `그룹을 찾을 수 없습니다: ${ctx.groupDir}`);
  return id;
}

/** UTF-8 바이트 기준으로 앞·뒤를 보존해 자른다. */
export function truncateOutput(text: string, limitBytes: number): string {
  const buffer = Buffer.from(text, 'utf8');
  if (buffer.length <= limitBytes) return text;
  const headLength = Math.floor(limitBytes * 0.6);
  const tailLength = limitBytes - headLength;
  const omitted = buffer.length - headLength - tailLength;
  const head = buffer.subarray(0, headLength).toString('utf8');
  const tail = buffer.subarray(buffer.length - tailLength).toString('utf8');
  return `${head}\n…[${omitted}바이트 생략]…\n${tail}`;
}

/** 구조화된 도구 결과의 details 를 꺼낼 때 쓴다. */
export function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string');
}
