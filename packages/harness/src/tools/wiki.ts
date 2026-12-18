/**
 * 위키 도구(위키 v2, 12개 CLI 하위 명령과 1:1): wiki_search·wiki_read·wiki_template·wiki_write·wiki_archive·wiki_history·
 * wiki_request·wiki_requests·wiki_resolve·wiki_lint·wiki_status·wiki_reflected.
 * 도구는 CLI 로직(`runCli`)을 그대로 쓴다. 그룹 세션은 `group` 을 생략하면 자기 그룹의 Group 위키 범위로 부르고,
 * 프로젝트 봇 세션은 Root 위키 범위로 부른다.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  callCli,
  defineTool,
  fail,
  failFromCli,
  requireProjectId,
  requireRole,
  resolveGroupId,
  schema,
  stringArray,
  textResult,
} from './define-tool.ts';
import type { HarnessToolContext, JsonSchemaProperty, ToolDefinition, ToolRole } from './define-tool.ts';

const READERS: readonly ToolRole[] = ['bot', 'hub', 'querier', 'reviewer', 'auditor', 'planner', 'architect', 'implementer', 'senior', 'merger', 'knowledge'];
const REQUESTERS: readonly ToolRole[] = ['bot', 'reviewer', 'planner', 'architect', 'implementer', 'senior', 'merger'];
const KNOWLEDGE_ONLY: readonly ToolRole[] = ['knowledge'];

const GROUP_PROP: JsonSchemaProperty = {
  type: 'string',
  description: '그룹 id. 그룹 세션은 생략하면 자기 그룹, 프로젝트 세션은 생략하면 Root 위키',
};

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** `group` 인자를 정한다: 명시 값 > 그룹 세션의 자기 그룹 > 없음(Root). */
async function groupOf(ctx: HarnessToolContext, explicit: unknown): Promise<string | null> {
  const given = str(explicit);
  if (given !== '') return given;
  return await resolveGroupId(ctx);
}

/** `wiki <sub> --project <id> [--group <id>] ...rest` 를 만든다. */
async function wikiArgv(ctx: HarnessToolContext, sub: string, group: unknown, rest: string[], withWriter = false): Promise<string[]> {
  const argv = ['wiki', sub, '--project', await requireProjectId(ctx)];
  const groupId = await groupOf(ctx, group);
  if (groupId !== null) argv.push('--group', groupId);
  if (withWriter) argv.push('--writer', ctx.sessionId);
  return [...argv, ...rest];
}

async function runWiki(ctx: HarnessToolContext, argv: string[], code = 'wiki_failed'): Promise<ReturnType<typeof textResult>> {
  const result = await callCli(ctx, argv);
  if (result.code !== 0) failFromCli(code, result);
  return textResult(result.stdout.trimEnd());
}

type SearchParams = { query: string; group?: string; kind?: string; limit?: number; all?: boolean };

export function createWikiSearchTool(ctx: HarnessToolContext): ToolDefinition<SearchParams> {
  return defineTool<SearchParams>({
    name: 'wiki_search',
    label: '위키 검색',
    description: '위키 페이지를 검색한다. 그룹 세션은 Group 위키와 Root 위키를 함께 찾는다.',
    promptSnippet: 'wiki_search(query, group?, kind?, limit?, all?)로 위키를 검색한다.',
    parameters: schema(
      {
        query: { type: 'string', description: '검색어(질문 문장도 된다)' },
        group: GROUP_PROP,
        kind: { type: 'string', description: '페이지 종류로 좁힌다' },
        limit: { type: 'number', description: '최대 결과 수(기본 10)' },
        all: { type: 'boolean', description: '보관된 페이지까지 포함' },
      },
      ['query'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, READERS);
      const query = str(params.query);
      if (query === '') fail('usage', 'query 가 필요합니다');
      const rest = ['--query', query];
      if (str(params.kind) !== '') rest.push('--kind', str(params.kind));
      if (typeof params.limit === 'number') rest.push('--limit', String(params.limit));
      if (params.all === true) rest.push('--all');
      return await runWiki(ctx, await wikiArgv(ctx, 'search', params.group, rest));
    },
  });
}

type ReadParams = { page: string; group?: string };

export function createWikiReadTool(ctx: HarnessToolContext): ToolDefinition<ReadParams> {
  return defineTool<ReadParams>({
    name: 'wiki_read',
    label: '위키 읽기',
    description: '위키 페이지 하나를 읽는다. 쓰기 전에 읽어 revision 을 확인한다.',
    promptSnippet: 'wiki_read(page, group?)로 위키 페이지를 읽는다.',
    parameters: schema({ page: { type: 'string', description: '페이지 slug' }, group: GROUP_PROP }, ['page']),
    async execute(_toolCallId, params) {
      requireRole(ctx, READERS);
      const page = str(params.page);
      if (page === '') fail('usage', 'page 가 필요합니다');
      return await runWiki(ctx, await wikiArgv(ctx, 'read', params.group, ['--page', page]), 'not_found');
    },
  });
}

export function createWikiTemplateTool(ctx: HarnessToolContext): ToolDefinition<{ kind: string }> {
  return defineTool<{ kind: string }>({
    name: 'wiki_template',
    label: '위키 템플릿',
    description: '페이지 종류별 절 제목 템플릿을 보여 준다.',
    promptSnippet: 'wiki_template(kind)로 페이지 템플릿을 본다.',
    parameters: schema({ kind: { type: 'string', description: '페이지 종류' } }, ['kind']),
    async execute(_toolCallId, params) {
      requireRole(ctx, KNOWLEDGE_ONLY);
      const kind = str(params.kind);
      if (kind === '') fail('usage', 'kind 가 필요합니다');
      return await runWiki(ctx, ['wiki', 'template', '--project', await requireProjectId(ctx), '--kind', kind]);
    },
  });
}

type WriteParams = {
  page: string;
  baseRevision: number;
  title: string;
  kind: string;
  summary: string;
  body: string;
  reason: string;
  group?: string;
  status?: 'draft' | 'verified';
  anchors?: string[];
  supersedes?: string[];
  amends?: string[];
  kr?: string;
};

export function createWikiWriteTool(ctx: HarnessToolContext): ToolDefinition<WriteParams> {
  return defineTool<WriteParams>({
    name: 'wiki_write',
    label: '위키 쓰기',
    description: '위키 페이지를 쓰거나 고친다(지식 관리자 전용). baseRevision 이 현재 판과 다르면 conflict 로 거절된다.',
    promptSnippet: 'wiki_write(page, baseRevision, title, kind, summary, body, reason, …)로 페이지를 저장한다.',
    parameters: schema(
      {
        page: { type: 'string', description: '페이지 slug' },
        baseRevision: { type: 'number', description: '읽은 판의 revision(새 페이지는 0)' },
        title: { type: 'string', description: '제목' },
        kind: { type: 'string', description: '페이지 종류' },
        summary: { type: 'string', description: '한 문장 요약(20~200자)' },
        body: { type: 'string', description: '본문(Markdown)' },
        reason: { type: 'string', description: '쓰는 이유' },
        group: GROUP_PROP,
        status: { type: 'string', enum: ['draft', 'verified'], description: '확인한 것만 verified' },
        anchors: { type: 'array', items: { type: 'string' }, description: '<repoKey>@<branch>:<path> 형식의 코드 근거' },
        supersedes: { type: 'array', items: { type: 'string' }, description: '대체하는 옛 페이지 slug' },
        amends: { type: 'array', items: { type: 'string' }, description: '고치는 Root 페이지 slug' },
        kr: { type: 'string', description: '이 쓰기가 답하는 KR id' },
      },
      ['page', 'baseRevision', 'title', 'kind', 'summary', 'body', 'reason'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, KNOWLEDGE_ONLY);
      const page = str(params.page);
      const title = str(params.title);
      const kind = str(params.kind);
      const summary = str(params.summary);
      const reason = str(params.reason);
      const body = typeof params.body === 'string' ? params.body : '';
      if (page === '' || title === '' || kind === '' || summary === '' || reason === '' || typeof params.baseRevision !== 'number') {
        fail('usage', 'page·baseRevision·title·kind·summary·body·reason 이 필요합니다');
      }
      const temp = await mkdtemp(join(tmpdir(), 'gp-wiki-'));
      try {
        const bodyFile = join(temp, 'body.md');
        await writeFile(bodyFile, body, 'utf8');
        const rest = [
          '--page', page,
          '--base-revision', String(params.baseRevision),
          '--title', title,
          '--kind', kind,
          '--summary', summary,
          '--body-file', bodyFile,
          '--reason', reason,
        ];
        if (params.status === 'draft' || params.status === 'verified') rest.push('--status', params.status);
        for (const anchor of stringArray(params.anchors) ?? []) rest.push('--anchor', anchor);
        for (const slug of stringArray(params.supersedes) ?? []) rest.push('--supersedes', slug);
        for (const slug of stringArray(params.amends) ?? []) rest.push('--amends', slug);
        if (str(params.kr) !== '') rest.push('--kr', str(params.kr));
        return await runWiki(ctx, await wikiArgv(ctx, 'write', params.group, rest, true), 'guard_denied');
      } finally {
        await rm(temp, { recursive: true, force: true });
      }
    },
  });
}

type ArchiveParams = { page: string; baseRevision: number; reason: string; group?: string };

export function createWikiArchiveTool(ctx: HarnessToolContext): ToolDefinition<ArchiveParams> {
  return defineTool<ArchiveParams>({
    name: 'wiki_archive',
    label: '위키 보관',
    description: '더는 맞지 않는 위키 페이지를 보관한다(지식 관리자 전용).',
    promptSnippet: 'wiki_archive(page, baseRevision, reason, group?)로 페이지를 보관한다.',
    parameters: schema(
      {
        page: { type: 'string', description: '페이지 slug' },
        baseRevision: { type: 'number', description: '읽은 판의 revision' },
        reason: { type: 'string', description: '보관 이유' },
        group: GROUP_PROP,
      },
      ['page', 'baseRevision', 'reason'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, KNOWLEDGE_ONLY);
      const page = str(params.page);
      const reason = str(params.reason);
      if (page === '' || reason === '' || typeof params.baseRevision !== 'number') fail('usage', 'page·baseRevision·reason 이 필요합니다');
      const rest = ['--page', page, '--base-revision', String(params.baseRevision), '--reason', reason];
      return await runWiki(ctx, await wikiArgv(ctx, 'archive', params.group, rest, true), 'guard_denied');
    },
  });
}

export function createWikiHistoryTool(ctx: HarnessToolContext): ToolDefinition<ReadParams> {
  return defineTool<ReadParams>({
    name: 'wiki_history',
    label: '위키 이력',
    description: '위키 페이지의 변경 이력을 본다.',
    promptSnippet: 'wiki_history(page, group?)로 페이지 이력을 본다.',
    parameters: schema({ page: { type: 'string', description: '페이지 slug' }, group: GROUP_PROP }, ['page']),
    async execute(_toolCallId, params) {
      requireRole(ctx, READERS);
      const page = str(params.page);
      if (page === '') fail('usage', 'page 가 필요합니다');
      return await runWiki(ctx, await wikiArgv(ctx, 'history', params.group, ['--page', page]), 'not_found');
    },
  });
}

type RequestParams = { question: string; reason: string; scope?: string[]; page?: string; group?: string };

export function createWikiRequestTool(ctx: HarnessToolContext): ToolDefinition<RequestParams> {
  return defineTool<RequestParams>({
    name: 'wiki_request',
    label: '지식 요청',
    description: '위키에 없는 내용을 지식 관리자에게 요청한다(KR).',
    promptSnippet: 'wiki_request(question, reason, scope?, page?, group?)로 지식 요청을 남긴다.',
    parameters: schema(
      {
        question: { type: 'string', description: '질문' },
        reason: { type: 'string', description: '요청 이유' },
        scope: { type: 'array', items: { type: 'string' }, description: '파일·모듈 범위' },
        page: { type: 'string', description: '관련 페이지 slug' },
        group: GROUP_PROP,
      },
      ['question', 'reason'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, REQUESTERS);
      const question = str(params.question);
      const reason = str(params.reason);
      if (question === '' || reason === '') fail('usage', 'question 과 reason 이 필요합니다');
      const rest = ['--question', question, '--reason', reason];
      for (const item of stringArray(params.scope) ?? []) rest.push('--scope', item);
      if (str(params.page) !== '') rest.push('--page', str(params.page));
      const result = await callCli(ctx, await wikiArgv(ctx, 'request', params.group, rest, true));
      if (result.code !== 0) failFromCli('wiki_failed', result);
      const match = /^ok request (\S+)/m.exec(result.stdout);
      return textResult(result.stdout.trim(), match === null ? undefined : { id: match[1] });
    },
  });
}

type RequestsParams = { status?: 'open' | 'resolved'; id?: string; group?: string };

export function createWikiRequestsTool(ctx: HarnessToolContext): ToolDefinition<RequestsParams> {
  return defineTool<RequestsParams>({
    name: 'wiki_requests',
    label: '지식 요청 목록',
    description: '지식 요청(KR) 목록을 본다.',
    promptSnippet: 'wiki_requests(status?, id?, group?)로 KR 을 본다.',
    parameters: schema({
      status: { type: 'string', enum: ['open', 'resolved'], description: '상태로 좁힌다' },
      id: { type: 'string', description: 'KR id 하나만 본다' },
      group: GROUP_PROP,
    }),
    async execute(_toolCallId, params) {
      requireRole(ctx, KNOWLEDGE_ONLY);
      const rest: string[] = [];
      if (params.status === 'open' || params.status === 'resolved') rest.push('--status', params.status);
      if (str(params.id) !== '') rest.push('--id', str(params.id));
      return await runWiki(ctx, await wikiArgv(ctx, 'requests', params.group, rest));
    },
  });
}

type ResolveParams = { id: string; page?: string; unknown?: string[]; group?: string };

export function createWikiResolveTool(ctx: HarnessToolContext): ToolDefinition<ResolveParams> {
  return defineTool<ResolveParams>({
    name: 'wiki_resolve',
    label: '지식 요청 해결',
    description: '지식 요청(KR)을 답한 페이지로 해결하거나, 확인하지 못한 점을 unknown 으로 남기며 닫는다(지식 관리자 전용).',
    promptSnippet: 'wiki_resolve(id, page? | unknown?, group?)로 지식 요청을 닫는다.',
    parameters: schema(
      {
        id: { type: 'string', description: 'KR id' },
        page: { type: 'string', description: '답한 위키 페이지 slug' },
        unknown: { type: 'array', items: { type: 'string' }, description: '확인하지 못한 점' },
        group: GROUP_PROP,
      },
      ['id'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, KNOWLEDGE_ONLY);
      const id = str(params.id);
      const page = str(params.page);
      const unknown = stringArray(params.unknown) ?? [];
      if (id === '') fail('usage', 'id 가 필요합니다');
      if (page === '' && unknown.length === 0) fail('usage', 'page 또는 unknown 이 필요합니다');
      const rest = ['--id', id];
      if (page !== '') rest.push('--page', page);
      for (const item of unknown) rest.push('--unknown', item);
      return await runWiki(ctx, await wikiArgv(ctx, 'resolve', params.group, rest, true), 'guard_denied');
    },
  });
}

type LintParams = { page?: string; fileRequests?: boolean; group?: string };

export function createWikiLintTool(ctx: HarnessToolContext): ToolDefinition<LintParams> {
  return defineTool<LintParams>({
    name: 'wiki_lint',
    label: '위키 점검',
    description: '위키 규칙 위반과 오래된 근거를 점검한다. fileRequests 를 켜면 바뀐 파일에 대한 KR 을 만든다.',
    promptSnippet: 'wiki_lint(page?, fileRequests?, group?)로 위키를 점검한다.',
    parameters: schema({
      page: { type: 'string', description: '페이지 하나만 점검' },
      fileRequests: { type: 'boolean', description: '바뀐 파일의 KR 을 만든다(Merge 허브·지식 관리자)' },
      group: GROUP_PROP,
    }),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['hub', 'knowledge', 'merger']);
      const rest: string[] = [];
      if (str(params.page) !== '') rest.push('--page', str(params.page));
      if (params.fileRequests === true) rest.push('--file-requests');
      return await runWiki(ctx, await wikiArgv(ctx, 'lint', params.group, rest, params.fileRequests === true));
    },
  });
}

export function createWikiStatusTool(ctx: HarnessToolContext): ToolDefinition<{ pending?: boolean }> {
  return defineTool<{ pending?: boolean }>({
    name: 'wiki_status',
    label: '위키 상태',
    description: 'Root 위키 상태와 Root 반영 대기 그룹을 본다.',
    promptSnippet: 'wiki_status(pending?)로 Root 위키 상태·반영 대기를 본다.',
    parameters: schema({ pending: { type: 'boolean', description: 'Root 반영 대기 그룹만 본다' } }),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['knowledge', 'bot']);
      const argv = ['wiki', 'status', '--project', await requireProjectId(ctx)];
      if (params.pending === true) argv.push('--pending');
      return await runWiki(ctx, argv);
    },
  });
}

type ReflectedParams = { group: string; pages: string[] };

export function createWikiReflectedTool(ctx: HarnessToolContext): ToolDefinition<ReflectedParams> {
  return defineTool<ReflectedParams>({
    name: 'wiki_reflected',
    label: 'Root 반영 완료',
    description: '그룹 지식을 Root 에 반영했음을 기록한다(Root 지식 관리자 전용).',
    promptSnippet: 'wiki_reflected(group, pages)로 Root 반영을 마친다.',
    parameters: schema(
      {
        group: { type: 'string', description: '반영한 그룹 id' },
        pages: { type: 'array', items: { type: 'string' }, description: '반영하며 쓴 Root 페이지 slug' },
      },
      ['group', 'pages'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, KNOWLEDGE_ONLY);
      const group = str(params.group);
      const pages = stringArray(params.pages) ?? [];
      if (group === '' || pages.length === 0) fail('usage', 'group 과 pages 가 필요합니다');
      const argv = ['wiki', 'reflected', '--project', await requireProjectId(ctx), '--writer', ctx.sessionId, '--group', group];
      for (const page of pages) argv.push('--pages', page);
      return await runWiki(ctx, argv, 'guard_denied');
    },
  });
}
