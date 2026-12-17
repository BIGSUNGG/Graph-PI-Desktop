/**
 * git 도구(설계 §1-3). shell 을 쓰지 않고 `git` 을 execFile 로 실행한다.
 * 허브는 merge·merge_abort·status·log·diff, 질의자는 log·diff 만 쓴다(그 외 역할은 `git_scope`).
 */
import { execFile } from 'node:child_process';
import { defineTool, fail, schema, textResult, truncateOutput } from './define-tool.ts';
import type { HarnessToolContext, ToolDefinition } from './define-tool.ts';

const OUTPUT_LIMIT_BYTES = 20 * 1024;
const GIT_TIMEOUT_MS = 60_000;
const REF_PATTERN = /^[\w./@^~-]+$/;

type GitResult = { code: number; stdout: string; stderr: string };

function runGit(ctx: HarnessToolContext, args: string[]): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      { cwd: ctx.cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        const out = typeof stdout === 'string' ? stdout : String(stdout);
        const err = typeof stderr === 'string' ? stderr : String(stderr);
        if (error === null) {
          resolve({ code: 0, stdout: out, stderr: err });
          return;
        }
        const code = (error as { code?: unknown }).code;
        if (typeof code === 'number') {
          resolve({ code, stdout: out, stderr: err });
          return;
        }
        resolve({ code: 1, stdout: out, stderr: `${err}${err === '' ? '' : '\n'}${error.message}` });
      },
    );
  });
}

function requireGitScope(ctx: HarnessToolContext, allowQuerier: boolean): void {
  if (ctx.role === 'hub') return;
  if (ctx.role === 'querier' && allowQuerier) return;
  fail('git_scope', `역할 ${ctx.role} 에서는 이 git 도구를 쓸 수 없습니다`);
}

function assertRef(ref: string | null): string | null {
  if (ref === null) return null;
  if (ref.startsWith('-') || !REF_PATTERN.test(ref)) fail('git_scope', `허용되지 않는 ref 입니다: ${ref}`);
  return ref;
}

function failed(result: GitResult): never {
  fail('git_failed', `git 종료 코드 ${result.code}\n${[result.stdout.trim(), result.stderr.trim()].filter((part) => part !== '').join('\n')}`);
}

function resultText(result: GitResult): string {
  const joined = [result.stdout, result.stderr].filter((part) => part !== '').join('\n');
  return truncateOutput(joined.trimEnd(), OUTPUT_LIMIT_BYTES);
}

export function createGitMergeTool(ctx: HarnessToolContext): ToolDefinition<{ ref: string }> {
  return defineTool<{ ref: string }>({
    name: 'git_merge',
    label: 'git merge',
    description: '현재 작업 경로에서 ref 를 merge --no-edit 한다. 충돌이면 CONFLICT 안내를 돌려준다.',
    promptSnippet: 'git_merge(ref)로 브랜치를 병합하고, 충돌이면 git_merge_abort 로 중단한다.',
    parameters: schema({ ref: { type: 'string', description: '병합할 ref' } }, ['ref']),
    async execute(_toolCallId, params) {
      requireGitScope(ctx, false);
      const ref = assertRef(typeof params.ref === 'string' && params.ref.trim() !== '' ? params.ref.trim() : null);
      if (ref === null) fail('usage', 'ref 가 필요합니다');
      const result = await runGit(ctx, ['merge', '--no-edit', ref]);
      if (result.code === 0) return textResult(resultText(result));
      const combined = `${result.stdout}\n${result.stderr}`;
      if (result.code === 1 && /CONFLICT|Automatic merge failed/i.test(combined)) {
        const body = resultText(result);
        return textResult(`${body}\nCONFLICT: 병합 충돌이 있습니다. 충돌을 해결하거나 git_merge_abort 로 중단하세요.`);
      }
      failed(result);
    },
  });
}

export function createGitMergeAbortTool(ctx: HarnessToolContext): ToolDefinition<Record<string, never>> {
  return defineTool<Record<string, never>>({
    name: 'git_merge_abort',
    label: 'git merge 중단',
    description: '진행 중인 merge 를 중단한다(git merge --abort).',
    promptSnippet: 'git_merge_abort()로 충돌한 병합을 중단한다.',
    parameters: schema({}),
    async execute() {
      requireGitScope(ctx, false);
      const result = await runGit(ctx, ['merge', '--abort']);
      if (result.code !== 0) failed(result);
      return textResult(resultText(result) || 'ok merge abort');
    },
  });
}

export function createGitStatusTool(ctx: HarnessToolContext): ToolDefinition<Record<string, never>> {
  return defineTool<Record<string, never>>({
    name: 'git_status',
    label: 'git status',
    description: '워크트리 상태를 짧게 본다(git status --porcelain=v1 -b).',
    promptSnippet: 'git_status()로 워크트리 상태를 확인한다.',
    parameters: schema({}),
    async execute() {
      requireGitScope(ctx, false);
      const result = await runGit(ctx, ['status', '--porcelain=v1', '-b']);
      if (result.code !== 0) failed(result);
      return textResult(resultText(result));
    },
  });
}

export function createGitLogTool(ctx: HarnessToolContext): ToolDefinition<{ limit?: number; path?: string }> {
  return defineTool<{ limit?: number; path?: string }>({
    name: 'git_log',
    label: 'git log',
    description: '최근 커밋을 한 줄씩 본다(limit 기본 20, 최대 50).',
    promptSnippet: 'git_log(limit?, path?)로 최근 커밋을 확인한다.',
    parameters: schema({
      limit: { type: 'number', description: '최대 개수(1~50, 기본 20)' },
      path: { type: 'string', description: '경로 제한' },
    }),
    async execute(_toolCallId, params) {
      requireGitScope(ctx, true);
      let limit = 20;
      if (typeof params.limit === 'number') {
        if (!Number.isFinite(params.limit) || params.limit < 1) fail('usage', 'limit 은 1~50 이어야 합니다');
        limit = Math.min(50, Math.floor(params.limit));
      }
      const argv = ['log', '-n', String(limit), '--oneline'];
      if (typeof params.path === 'string' && params.path.trim() !== '') argv.push('--', params.path.trim());
      const result = await runGit(ctx, argv);
      if (result.code !== 0) failed(result);
      return textResult(resultText(result));
    },
  });
}

export function createGitDiffTool(ctx: HarnessToolContext): ToolDefinition<{ ref?: string; path?: string }> {
  return defineTool<{ ref?: string; path?: string }>({
    name: 'git_diff',
    label: 'git diff',
    description: '변경 내용을 본다. ref 를 주면 그 ref 와 비교하고, path 를 주면 그 경로만 본다.',
    promptSnippet: 'git_diff(ref?, path?)로 변경 내용을 확인한다.',
    parameters: schema({
      ref: { type: 'string', description: '비교할 ref(생략 시 작업 트리 변경)' },
      path: { type: 'string', description: '경로 제한' },
    }),
    async execute(_toolCallId, params) {
      requireGitScope(ctx, true);
      const ref = assertRef(typeof params.ref === 'string' && params.ref.trim() !== '' ? params.ref.trim() : null);
      const argv = ['diff'];
      if (ref !== null) argv.push(ref);
      if (typeof params.path === 'string' && params.path.trim() !== '') argv.push('--', params.path.trim());
      const result = await runGit(ctx, argv);
      if (result.code !== 0) failed(result);
      return textResult(resultText(result));
    },
  });
}
