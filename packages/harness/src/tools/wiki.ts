/** 위키 도구(설계 §1-2): wiki_search·wiki_read·wiki_request·wiki_write·wiki_resolve·wiki_sync. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { callCli, defineTool, fail, failFromCli, requireProjectId, requireRole, schema, stringArray, textResult } from './define-tool.ts';
import type { HarnessToolContext, ToolDefinition } from './define-tool.ts';

export function createWikiSearchTool(ctx: HarnessToolContext): ToolDefinition<{ query: string; limit?: number }> {
  return defineTool<{ query: string; limit?: number }>({
    name: 'wiki_search',
    label: '위키 검색',
    description: '프로젝트 위키 페이지를 검색한다.',
    promptSnippet: 'wiki_search(query, limit?)로 위키를 검색한다.',
    parameters: schema(
      { query: { type: 'string', description: '검색어' }, limit: { type: 'number', description: '최대 결과 수(기본 10)' } },
      ['query'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['bot', 'hub', 'querier', 'reviewer', 'auditor', 'planner', 'architect', 'implementer', 'senior']);
      const query = typeof params.query === 'string' ? params.query.trim() : '';
      if (query === '') fail('usage', 'query 가 필요합니다');
      const argv = ['wiki', 'search', '--project', await requireProjectId(ctx), '--query', query];
      if (typeof params.limit === 'number') argv.push('--limit', String(params.limit));
      const result = await callCli(ctx, argv);
      if (result.code !== 0) failFromCli('wiki_failed', result);
      return textResult(result.stdout.trimEnd());
    },
  });
}

export function createWikiReadTool(ctx: HarnessToolContext): ToolDefinition<{ page: string }> {
  return defineTool<{ page: string }>({
    name: 'wiki_read',
    label: '위키 읽기',
    description: '위키 페이지 하나를 읽는다.',
    promptSnippet: 'wiki_read(page)로 위키 페이지를 읽는다.',
    parameters: schema({ page: { type: 'string', description: '위키 페이지 경로(예: architecture/auth.md)' } }, ['page']),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['bot', 'hub', 'querier', 'reviewer', 'auditor', 'planner', 'architect', 'implementer', 'senior']);
      const page = typeof params.page === 'string' ? params.page.trim() : '';
      if (page === '') fail('usage', 'page 가 필요합니다');
      const result = await callCli(ctx, ['wiki', 'read', '--project', await requireProjectId(ctx), '--page', page]);
      if (result.code !== 0) failFromCli('not_found', result);
      return textResult(result.stdout.trimEnd());
    },
  });
}

type WikiRequestParams = { question: string; reason: string; scope?: string[] };

export function createWikiRequestTool(ctx: HarnessToolContext): ToolDefinition<WikiRequestParams> {
  return defineTool<WikiRequestParams>({
    name: 'wiki_request',
    label: '지식 요청',
    description: '위키에 없는 내용을 지식 관리자에게 요청한다(KR).',
    promptSnippet: 'wiki_request(question, reason, scope?)로 지식 요청을 남긴다.',
    parameters: schema(
      {
        question: { type: 'string', description: '질문' },
        reason: { type: 'string', description: '요청 이유' },
        scope: { type: 'array', items: { type: 'string' }, description: '파일·모듈 범위' },
      },
      ['question', 'reason'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['reviewer', 'planner', 'architect', 'implementer', 'senior']);
      const question = typeof params.question === 'string' ? params.question.trim() : '';
      const reason = typeof params.reason === 'string' ? params.reason.trim() : '';
      if (question === '' || reason === '') fail('usage', 'question 과 reason 이 필요합니다');
      const argv = [
        'wiki',
        'request',
        '--project',
        await requireProjectId(ctx),
        '--writer',
        ctx.sessionId,
        '--question',
        question,
        '--reason',
        reason,
        ...(stringArray(params.scope) ?? []).flatMap((item) => ['--scope', item]),
      ];
      const result = await callCli(ctx, argv);
      if (result.code !== 0) failFromCli('wiki_failed', result);
      const match = /^ok request (\S+)/m.exec(result.stdout);
      return textResult(result.stdout.trim(), match === null ? undefined : { id: match[1] });
    },
  });
}

type WikiWriteParams = {
  page: string;
  title: string;
  module: string;
  body: string;
  level?: number;
  status?: 'verified' | 'draft';
  repo?: string;
  commit?: string;
  source?: string[];
  related?: string[];
};

export function createWikiWriteTool(ctx: HarnessToolContext): ToolDefinition<WikiWriteParams> {
  return defineTool<WikiWriteParams>({
    name: 'wiki_write',
    label: '위키 쓰기',
    description: '위키 페이지를 쓰거나 갱신한다(지식 관리자 전용).',
    promptSnippet: 'wiki_write(page, title, module, body, …)로 위키 페이지를 저장한다.',
    parameters: schema(
      {
        page: { type: 'string', description: '위키 페이지 경로' },
        title: { type: 'string', description: '페이지 제목' },
        module: { type: 'string', description: '모듈 이름' },
        body: { type: 'string', description: '페이지 본문' },
        level: { type: 'number', description: '상세도 1|2|3(기본 2)' },
        status: { type: 'string', enum: ['verified', 'draft'], description: '저장 status(기본 draft)' },
        repo: { type: 'string', description: '설명하는 저장소 경로' },
        commit: { type: 'string', description: '기준 커밋 SHA' },
        source: { type: 'array', items: { type: 'string' }, description: '소스 경로들' },
        related: { type: 'array', items: { type: 'string' }, description: '관련 위키 페이지들' },
      },
      ['page', 'title', 'module', 'body'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['knowledge']);
      const page = typeof params.page === 'string' ? params.page.trim() : '';
      const title = typeof params.title === 'string' ? params.title.trim() : '';
      const module = typeof params.module === 'string' ? params.module.trim() : '';
      const body = typeof params.body === 'string' ? params.body : '';
      if (page === '' || title === '' || module === '') fail('usage', 'page·title·module 이 필요합니다');
      const temp = await mkdtemp(join(tmpdir(), 'gp-wiki-'));
      try {
        const bodyFile = join(temp, 'body.md');
        await writeFile(bodyFile, body, 'utf8');
        const argv = [
          'wiki',
          'write',
          '--project',
          await requireProjectId(ctx),
          '--writer',
          ctx.sessionId,
          '--page',
          page,
          '--title',
          title,
          '--module',
          module,
          '--body-file',
          bodyFile,
        ];
        if (typeof params.level === 'number') argv.push('--level', String(params.level));
        if (params.status === 'verified' || params.status === 'draft') argv.push('--status', params.status);
        if (typeof params.repo === 'string' && params.repo !== '') argv.push('--repo', params.repo);
        if (typeof params.commit === 'string' && params.commit !== '') argv.push('--commit', params.commit);
        argv.push(...(stringArray(params.source) ?? []).flatMap((item) => ['--source', item]));
        argv.push(...(stringArray(params.related) ?? []).flatMap((item) => ['--related', item]));
        const result = await callCli(ctx, argv);
        if (result.code !== 0) failFromCli('guard_denied', result);
        return textResult(result.stdout.trim());
      } finally {
        await rm(temp, { recursive: true, force: true });
      }
    },
  });
}

type WikiResolveParams = { id: string; page: string; unknown?: string[] };

export function createWikiResolveTool(ctx: HarnessToolContext): ToolDefinition<WikiResolveParams> {
  return defineTool<WikiResolveParams>({
    name: 'wiki_resolve',
    label: '지식 요청 해결',
    description: '지식 요청(KR)을 페이지로 해결 처리한다(지식 관리자 전용).',
    promptSnippet: 'wiki_resolve(id, page, unknown?)로 지식 요청을 답한다.',
    parameters: schema(
      {
        id: { type: 'string', description: 'KR id' },
        page: { type: 'string', description: '해결한 위키 페이지 경로' },
        unknown: { type: 'array', items: { type: 'string' }, description: '해결하며 밝힌 모르는 점' },
      },
      ['id', 'page'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['knowledge']);
      const id = typeof params.id === 'string' ? params.id.trim() : '';
      const page = typeof params.page === 'string' ? params.page.trim() : '';
      if (id === '' || page === '') fail('usage', 'id 와 page 가 필요합니다');
      const argv = [
        'wiki',
        'resolve',
        '--project',
        await requireProjectId(ctx),
        '--writer',
        ctx.sessionId,
        '--id',
        id,
        '--page',
        page,
        ...(stringArray(params.unknown) ?? []).flatMap((item) => ['--unknown', item]),
      ];
      const result = await callCli(ctx, argv);
      if (result.code !== 0) failFromCli('guard_denied', result);
      return textResult(result.stdout.trim());
    },
  });
}

export function createWikiSyncTool(ctx: HarnessToolContext): ToolDefinition<Record<string, never>> {
  return defineTool<Record<string, never>>({
    name: 'wiki_sync',
    label: '위키 동기화 점검',
    description: '오래된(stale) 위키 페이지 목록을 확인한다.',
    promptSnippet: 'wiki_sync()로 오래된 위키 페이지를 확인한다.',
    parameters: schema({}),
    async execute() {
      requireRole(ctx, ['hub']);
      const result = await callCli(ctx, ['wiki', 'sync', '--project', await requireProjectId(ctx)]);
      if (result.code !== 0) failFromCli('wiki_failed', result);
      return textResult(result.stdout.trimEnd());
    },
  });
}
