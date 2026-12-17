/**
 * 검증 명령 도구(설계 §1-5): verify·request_verify·register_verify.
 * 셸을 쓰지 않고 허용 목록에 있는 명령만 토큰으로 쪼개 execFile 로 실행한다.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { VerifyAllowlistError, addEntry, hasShellMeta, isAllowed } from '../verify/allowlist.ts';
import { callCli, defineTool, fail, requireGroupId, requireProjectId, schema, textResult, truncateOutput } from './define-tool.ts';
import type { HarnessToolContext, ToolDefinition } from './define-tool.ts';

const VERIFY_TIMEOUT_MS = 10 * 60 * 1000;
const VERIFY_OUTPUT_LIMIT_BYTES = 50 * 1024;
const VERIFY_MAX_BUFFER = 64 * 1024 * 1024;

type VerifyRun = { exitCode: number; output: string; timedOut: boolean };

/** 테스트에서 타임아웃을 짧게 확인할 수 있게 timeoutMs 를 인자로 받는다(기본 10분). */
export function runVerifyCommand(cwd: string, tokens: string[], timeoutMs = VERIFY_TIMEOUT_MS): Promise<VerifyRun> {
  return new Promise((resolve) => {
    // shortcut: 토큰을 공백으로만 나눈다(따옴표 미지원). 인용이 필요한 명령은 허용 목록에 넣지 않는다.
    execFile(
      tokens[0] ?? '',
      tokens.slice(1),
      { cwd, timeout: timeoutMs, maxBuffer: VERIFY_MAX_BUFFER, windowsHide: true, shell: false },
      (error, stdout, stderr) => {
        const out = typeof stdout === 'string' ? stdout : String(stdout);
        const err = typeof stderr === 'string' ? stderr : String(stderr);
        if (error === null) {
          resolve({ exitCode: 0, output: `${out}${err}`, timedOut: false });
          return;
        }
        const code = (error as { code?: unknown }).code;
        const timedOut = error.killed === true || code === 'ETIMEDOUT';
        const exitCode = typeof code === 'number' ? code : 1;
        const message = err === '' && out === '' ? error.message : `${out}${err}`;
        resolve({ exitCode, output: message, timedOut });
      },
    );
  });
}

type VerifyParams = { command: string };

export function createVerifyTool(ctx: HarnessToolContext): ToolDefinition<VerifyParams> {
  return defineTool<VerifyParams>({
    name: 'verify',
    label: '검증 명령 실행',
    description:
      '프로젝트 허용 목록에 있는 검증 명령을 세션 작업 경로에서 실행한다(타임아웃 10분, 출력 50KB 절단). 허용되지 않으면 request_verify 로 요청한다.',
    promptSnippet: 'verify(command)로 허용 목록의 검증 명령을 실행한다.',
    parameters: schema({ command: { type: 'string', description: '실행할 검증 명령' } }, ['command']),
    async execute(_toolCallId, params) {
      if (ctx.role !== 'reviewer' && ctx.role !== 'auditor') {
        fail('verify_not_allowed', `역할 ${ctx.role} 에서는 verify 를 쓸 수 없습니다`);
      }
      const command = typeof params.command === 'string' ? params.command.trim() : '';
      if (command === '') fail('usage', 'command 가 필요합니다');
      if (hasShellMeta(command)) {
        fail('verify_not_allowed', '셸 메타 문자(개행·&&·;·|·>·백틱·$() 가 든 명령은 실행할 수 없습니다. 필요하면 request_verify 로 등록을 요청하세요.');
      }
      const projectId = await requireProjectId(ctx);
      if (!(await isAllowed(ctx.dataDir, projectId, command))) {
        fail('verify_not_allowed', `허용되지 않은 검증 명령입니다: ${command}. 필요하면 request_verify 로 등록을 요청하세요.`);
      }
      const tokens = command.split(/\s+/).filter((token) => token !== '');
      const run = await runVerifyCommand(ctx.cwd, tokens);
      if (run.timedOut) fail('verify_timeout', `검증 명령이 10분 안에 끝나지 않았습니다: ${command}`);
      // shortcut: Windows 에서 자식 프로세스 트리까지 죽이지 않는다 — 필요하면 taskkill /T 로 승격한다.
      const output = truncateOutput(run.output.trimEnd(), VERIFY_OUTPUT_LIMIT_BYTES);
      return textResult(`exit ${run.exitCode}\n${output}`, { exitCode: run.exitCode });
    },
  });
}

/** 프로젝트 공용 검증 요청 큐. 봇이 읽어야 하므로 그룹 stateDir 가 아니라 프로젝트 stateDir 에 둔다. */
export function verifyRequestsFile(projectDir: string): string {
  return join(projectDir, 'root', '.graph-pi', 'verify-requests.jsonl');
}

type VerifyRequestRecord = {
  type: 'request' | 'resolved';
  id: string;
  projectId: string;
  groupId: string;
  role: string;
  sessionId: string;
  command: string;
  reason: string;
  requestedAt: string;
  resolvedAt?: string;
};

export async function readVerifyRequests(projectDir: string): Promise<VerifyRequestRecord[]> {
  let raw: string;
  try {
    raw = await readFile(verifyRequestsFile(projectDir), 'utf8');
  } catch {
    return [];
  }
  const records: VerifyRequestRecord[] = [];
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const record = parsed as Partial<VerifyRequestRecord>;
        if (typeof record.id === 'string' && typeof record.command === 'string' && typeof record.projectId === 'string') {
          records.push(record as VerifyRequestRecord);
        }
      }
    } catch {
      // 깨진 줄은 건너뛴다.
    }
  }
  return records;
}

type RequestVerifyParams = { command: string; reason: string };

export function createRequestVerifyTool(ctx: HarnessToolContext): ToolDefinition<RequestVerifyParams> {
  return defineTool<RequestVerifyParams>({
    name: 'request_verify',
    label: '검증 명령 등록 요청',
    description: '허용 목록에 없는 검증 명령의 실행을 봇에게 요청한다.',
    promptSnippet: 'request_verify(command, reason)로 검증 명령 등록을 요청한다.',
    parameters: schema(
      { command: { type: 'string', description: '실행하고 싶은 검증 명령' }, reason: { type: 'string', description: '요청 사유' } },
      ['command', 'reason'],
    ),
    async execute(_toolCallId, params) {
      if (ctx.role !== 'reviewer' && ctx.role !== 'auditor') {
        fail('verify_not_allowed', `역할 ${ctx.role} 에서는 request_verify 를 쓸 수 없습니다`);
      }
      const command = typeof params.command === 'string' ? params.command.trim() : '';
      const reason = typeof params.reason === 'string' ? params.reason.trim() : '';
      if (command === '' || reason === '') fail('usage', 'command 와 reason 이 필요합니다');
      if (hasShellMeta(command)) fail('verify_not_allowed', '셸 메타 문자가 든 명령은 요청할 수 없습니다');
      const projectId = await requireProjectId(ctx);
      const groupId = (await tryGroupId(ctx)) ?? '';
      const id = `vr-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
      const record: VerifyRequestRecord = {
        type: 'request',
        id,
        projectId,
        groupId,
        role: ctx.role,
        sessionId: ctx.sessionId,
        command,
        reason,
        requestedAt: new Date().toISOString(),
      };
      const file = verifyRequestsFile(ctx.projectDir);
      await mkdir(dirname(file), { recursive: true });
      await appendFile(file, `${JSON.stringify(record)}\n`, 'utf8');
      await callCli(ctx, [
        'say',
        '--project',
        projectId,
        '--writer',
        ctx.sessionId,
        '--to',
        'Bot',
        '--text',
        `프로젝트 ${projectId}, 역할 ${ctx.role}가 \`${command}\` 실행을 요청: ${reason}`,
      ]);
      return textResult(
        `requested ${id}\n등록을 요청했습니다. 봇이 허용 목록에 등록하면 verify 로 다시 실행하세요.`,
        { id },
      );
    },
  });
}

async function tryGroupId(ctx: HarnessToolContext): Promise<string | null> {
  try {
    return await requireGroupId(ctx);
  } catch {
    return null;
  }
}

type RegisterVerifyParams = { projectId: string; command: string; kind: 'exact' | 'prefix'; reason: string };

export function createRegisterVerifyTool(ctx: HarnessToolContext): ToolDefinition<RegisterVerifyParams> {
  return defineTool<RegisterVerifyParams>({
    name: 'register_verify',
    label: '검증 명령 등록',
    description:
      '봇이 검증 명령 요청을 판단해 프로젝트 허용 목록에 등록한다. 읽기·테스트·빌드류만 등록하고 삭제·네트워크 쓰기·설치 명령은 거부한다.',
    promptSnippet: 'register_verify(projectId, command, kind, reason)로 검증 명령을 등록한다.',
    parameters: schema(
      {
        projectId: { type: 'string', description: '프로젝트 id' },
        command: { type: 'string', description: '등록할 명령' },
        kind: { type: 'string', enum: ['exact', 'prefix'], description: '정확 일치 또는 접두어' },
        reason: { type: 'string', description: '등록 사유' },
      },
      ['projectId', 'command', 'kind', 'reason'],
    ),
    async execute(_toolCallId, params) {
      if (ctx.role !== 'bot') fail('guard_denied', `역할 ${ctx.role} 에서는 register_verify 를 쓸 수 없습니다`);
      const projectId = typeof params.projectId === 'string' ? params.projectId.trim() : '';
      const command = typeof params.command === 'string' ? params.command.trim() : '';
      const reason = typeof params.reason === 'string' ? params.reason.trim() : '';
      if (projectId === '' || command === '') fail('usage', 'projectId 와 command 가 필요합니다');
      if (params.kind !== 'exact' && params.kind !== 'prefix') fail('verify_meta', 'kind 는 exact 또는 prefix 여야 합니다');
      try {
        await addEntry(ctx.dataDir, projectId, { command, kind: params.kind, addedBy: 'bot', reason });
      } catch (error: unknown) {
        if (error instanceof VerifyAllowlistError) {
          fail(error.code, error.message.replace(/^[^:]+:\s*/, ''));
        }
        throw error;
      }

      const records = await readVerifyRequests(ctx.projectDir);
      const resolvedIds = new Set(records.filter((item) => item.type === 'resolved').map((item) => item.id));
      const pending = records.filter(
        (item) => item.type === 'request' && !resolvedIds.has(item.id) && item.projectId === projectId && item.command === command,
      );
      const file = verifyRequestsFile(ctx.projectDir);
      for (const request of pending) {
        if (request.groupId !== '') {
          await callCli(ctx, [
            'say',
            '--group',
            request.groupId,
            '--writer',
            ctx.sessionId,
            '--session',
            ctx.sessionId,
            '--to',
            request.sessionId,
            '--text',
            `검증 명령 \`${command}\`가 등록되었습니다. 이제 verify 로 다시 실행하세요.`,
          ]);
        }
        const resolution: VerifyRequestRecord = {
          ...request,
          type: 'resolved',
          resolvedAt: new Date().toISOString(),
        };
        await appendFile(file, `${JSON.stringify(resolution)}\n`, 'utf8');
      }
      await callCli(ctx, [
        'say',
        '--project',
        projectId,
        '--writer',
        ctx.sessionId,
        '--to',
        '사용자',
        '--text',
        `검증 명령 \`${command}\`를 등록했습니다. [설정에서 보기]`,
      ]);
      return textResult(`등록됨: ${command} (${params.kind}), 요청 세션 알림 ${pending.length}건`, { notified: pending.length });
    },
  });
}
