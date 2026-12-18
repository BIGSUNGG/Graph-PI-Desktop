/**
 * 상태 기록 도구(route·list·loop·todo·audit)와 command 도구(create_group·create_query·remove_query·
 * create_session·remove_worktree), loop_measure. 설계 §1-2.
 * command 도구는 CLI 가 남긴 요청을 앱이 처리할 때까지 내부에서 폴링한다(T5).
 */
import type { AgentCommandRecord } from '../../../../src/shared/contract/harness.ts';
import { callCli, defineTool, fail, failFromCli, parseOkId, requireGroupId, requireProjectId, requireRole, schema, stringArray, textResult } from './define-tool.ts';
import type { HarnessToolContext, ToolDefinition } from './define-tool.ts';

const COMMAND_TIMEOUT_MS = 120_000;
const POLL_MS = 250;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

const optStr = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const optNum = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const pushOpt = (argv: string[], flag: string, value: string | null): void => {
  if (value !== null) argv.push(flag, value);
};
const pushNum = (argv: string[], flag: string, value: number | null): void => {
  if (value !== null) argv.push(flag, String(value));
};

function groupBase(ctx: HarnessToolContext, groupId: string): string[] {
  return ['--group', groupId, '--writer', ctx.sessionId, '--session', ctx.sessionId];
}

// ── route ────────────────────────────────────────────────────────────────
type RouteParams = { item: string; path: 'simple' | 'normal' | 'complex'; reason: string; risk?: string[]; kr?: string };

export function createRouteTool(ctx: HarnessToolContext): ToolDefinition<RouteParams> {
  return defineTool<RouteParams>({
    name: 'route',
    label: '경로 판정',
    description: 'List 항목의 경로(simple|normal|complex)를 위험 태그와 사유와 함께 기록한다.',
    promptSnippet: 'route(item, path, reason, risk?, kr?)로 작업 경로를 판정한다.',
    parameters: schema(
      {
        item: { type: 'string', description: 'List 항목 id' },
        path: { type: 'string', enum: ['simple', 'normal', 'complex'], description: '판정 경로' },
        reason: { type: 'string', description: '판정 사유' },
        risk: { type: 'array', items: { type: 'string' }, description: '위험 태그들' },
        kr: { type: 'string', description: '참고한 지식 요청 id' },
      },
      ['item', 'path', 'reason'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['hub']);
      const item = optStr(params.item);
      const reason = optStr(params.reason);
      if (item === null || reason === null || (params.path !== 'simple' && params.path !== 'normal' && params.path !== 'complex')) {
        fail('usage', 'item·path·reason 이 필요합니다');
      }
      const argv = ['route', ...groupBase(ctx, await requireGroupId(ctx)), '--item', item, '--path', params.path, '--reason', reason];
      argv.push(...(stringArray(params.risk) ?? []).flatMap((risk) => ['--risk', risk]));
      pushOpt(argv, '--kr', optStr(params.kr));
      const result = await callCli(ctx, argv);
      if (result.code !== 0) failFromCli('route_failed', result);
      return textResult(result.stdout.trim());
    },
  });
}

// ── list ────────────────────────────────────────────────────────────────
type ListParams = {
  action?: 'create' | 'freeze';
  title?: string;
  state?: 'queued' | 'active';
  goalId?: string;
  parentGoalId?: string;
  order?: number;
  childGoalIds?: string[];
  note?: string;
  goalIds?: string[];
};

export function createListTool(ctx: HarnessToolContext): ToolDefinition<ListParams> {
  return defineTool<ListParams>({
    name: 'list',
    label: 'List 항목',
    description: 'List 항목을 만들거나(action=create) 하위 Goal 집합을 고정한다(action=freeze).',
    promptSnippet: 'list(action, title, …)로 List 항목을 만들거나 freeze 한다.',
    parameters: schema({
      action: { type: 'string', enum: ['create', 'freeze'], description: 'create(기본) | freeze' },
      title: { type: 'string', description: '항목 제목(create 필수)' },
      state: { type: 'string', enum: ['queued', 'active'], description: '초기 상태' },
      goalId: { type: 'string', description: '이 항목의 Goal id' },
      parentGoalId: { type: 'string', description: '상위 Goal id' },
      order: { type: 'number', description: '큐 순서' },
      childGoalIds: { type: 'array', items: { type: 'string' }, description: '하위 Goal id 들' },
      note: { type: 'string', description: '통합 메모' },
      goalIds: { type: 'array', items: { type: 'string' }, description: 'freeze 에서 고정할 Goal id 들' },
    }),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['hub']);
      const groupId = await requireGroupId(ctx);
      const action = params.action ?? 'create';
      const argv = action === 'freeze' ? ['list', 'freeze', ...groupBase(ctx, groupId)] : ['list', ...groupBase(ctx, groupId)];
      if (action === 'create') {
        const title = optStr(params.title);
        if (title === null) fail('usage', 'list create 에는 title 이 필요합니다');
        argv.push('--title', title);
        pushOpt(argv, '--state', optStr(params.state));
        pushOpt(argv, '--goal', optStr(params.goalId));
        pushOpt(argv, '--parent-goal', optStr(params.parentGoalId));
        pushNum(argv, '--order', optNum(params.order));
        argv.push(...(stringArray(params.childGoalIds) ?? []).flatMap((goal) => ['--child-goal', goal]));
        pushOpt(argv, '--note', optStr(params.note));
      } else {
        argv.push(...(stringArray(params.goalIds) ?? []).flatMap((goal) => ['--goal-id', goal]));
      }
      const result = await callCli(ctx, argv);
      if (result.code !== 0) failFromCli('list_failed', result);
      return textResult(result.stdout.trim());
    },
  });
}

// ── loop ────────────────────────────────────────────────────────────────
type LoopParams = {
  action?: 'create' | 'measure';
  goalId?: string;
  target?: string;
  measure?: string;
  direction?: 'min' | 'max';
  value?: number;
  iteration?: number;
  max?: number;
  timeLimit?: number;
  tokenLimit?: number;
  tokensUsed?: number;
  status?: string;
  loopId?: string;
  exitCode?: number;
  stderr?: string;
};

export function createLoopTool(ctx: HarnessToolContext): ToolDefinition<LoopParams> {
  return defineTool<LoopParams>({
    name: 'loop',
    label: 'Loop',
    description: 'Loop 을 시작하거나(action=create) 측정값을 기록한다(action=measure).',
    promptSnippet: 'loop(action, …)로 Loop 을 만들고 측정한다.',
    parameters: schema({
      action: { type: 'string', enum: ['create', 'measure'], description: 'create(기본) | measure' },
      goalId: { type: 'string', description: 'Loop 이 향하는 Goal id(create 필수)' },
      target: { type: 'string', description: '목표 설명(create 필수)' },
      measure: { type: 'string', description: '측정 명령(create 필수)' },
      direction: { type: 'string', enum: ['min', 'max'], description: '개선 방향' },
      value: { type: 'number', description: '측정값' },
      iteration: { type: 'number', description: '반복 회차' },
      max: { type: 'number', description: '최대 반복' },
      timeLimit: { type: 'number', description: '시간 상한(초)' },
      tokenLimit: { type: 'number', description: '토큰 상한' },
      tokensUsed: { type: 'number', description: '사용 토큰' },
      status: { type: 'string', description: 'Loop 상태' },
      loopId: { type: 'string', description: '대상 Loop id(measure)' },
      exitCode: { type: 'number', description: '측정 명령 종료 코드' },
      stderr: { type: 'string', description: '측정 명령 stderr 요약' },
    }),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['hub']);
      const groupId = await requireGroupId(ctx);
      const action = params.action ?? 'create';
      let argv: string[];
      if (action === 'create') {
        const goalId = optStr(params.goalId);
        const target = optStr(params.target);
        const measure = optStr(params.measure);
        if (goalId === null || target === null || measure === null) fail('usage', 'loop create 에는 goalId·target·measure 가 필요합니다');
        argv = ['loop', ...groupBase(ctx, groupId), '--goal', goalId, '--target', target, '--measure', measure];
        pushOpt(argv, '--direction', optStr(params.direction));
        pushNum(argv, '--value', optNum(params.value));
        pushNum(argv, '--iteration', optNum(params.iteration));
        pushNum(argv, '--max', optNum(params.max));
        pushNum(argv, '--time-limit', optNum(params.timeLimit));
        pushNum(argv, '--token-limit', optNum(params.tokenLimit));
        pushNum(argv, '--tokens-used', optNum(params.tokensUsed));
        pushOpt(argv, '--status', optStr(params.status));
      } else {
        const value = optNum(params.value);
        if (value === null) fail('usage', 'loop measure 에는 value 가 필요합니다');
        argv = ['loop', 'measure', ...groupBase(ctx, groupId), '--value', String(value)];
        pushOpt(argv, '--loop', optStr(params.loopId));
        pushOpt(argv, '--goal', optStr(params.goalId));
        pushNum(argv, '--exit-code', optNum(params.exitCode));
        pushOpt(argv, '--stderr', optStr(params.stderr));
        pushNum(argv, '--iteration', optNum(params.iteration));
        pushNum(argv, '--tokens-used', optNum(params.tokensUsed));
      }
      const result = await callCli(ctx, argv);
      if (result.code !== 0) failFromCli('loop_failed', result);
      return textResult(result.stdout.trim());
    },
  });
}

type LoopMeasureParams = { value: number; loopId?: string; goalId?: string; exitCode?: number; stderr?: string; iteration?: number; tokensUsed?: number };

export function createLoopMeasureTool(ctx: HarnessToolContext): ToolDefinition<LoopMeasureParams> {
  return defineTool<LoopMeasureParams>({
    name: 'loop_measure',
    label: 'Loop 측정 기록',
    description: 'Loop 측정값과 종료 코드를 기록한다. loopId 를 생략하면 goalId 의 최신 Loop 을 쓴다.',
    promptSnippet: 'loop_measure(value, loopId?, goalId?, exitCode?, stderr?)로 측정값을 기록한다.',
    parameters: schema(
      {
        value: { type: 'number', description: '측정값' },
        loopId: { type: 'string', description: '대상 Loop id' },
        goalId: { type: 'string', description: 'Goal id(최신 Loop 사용)' },
        exitCode: { type: 'number', description: '측정 명령 종료 코드' },
        stderr: { type: 'string', description: '측정 명령 stderr 요약' },
        iteration: { type: 'number', description: '반복 회차' },
        tokensUsed: { type: 'number', description: '사용 토큰' },
      },
      ['value'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['implementer', 'senior']);
      const value = optNum(params.value);
      if (value === null) fail('usage', 'value 가 필요합니다');
      const argv = ['loop', 'measure', ...groupBase(ctx, await requireGroupId(ctx)), '--value', String(value)];
      pushOpt(argv, '--loop', optStr(params.loopId));
      pushOpt(argv, '--goal', optStr(params.goalId));
      pushNum(argv, '--exit-code', optNum(params.exitCode));
      pushOpt(argv, '--stderr', optStr(params.stderr));
      pushNum(argv, '--iteration', optNum(params.iteration));
      pushNum(argv, '--tokens-used', optNum(params.tokensUsed));
      const result = await callCli(ctx, argv);
      if (result.code !== 0) failFromCli('loop_failed', result);
      return textResult(result.stdout.trim());
    },
  });
}

// ── todo ────────────────────────────────────────────────────────────────
type TodoParams = { text: string; todoId?: string; status?: 'todo' | 'doing' | 'done'; scope?: 'session' | 'group' };

export function createTodoTool(ctx: HarnessToolContext): ToolDefinition<TodoParams> {
  return defineTool<TodoParams>({
    name: 'todo',
    label: 'TODO',
    description: 'TODO 를 만들거나 상태를 갱신한다.',
    promptSnippet: 'todo(text, todoId?, status?, scope?)로 TODO 를 기록한다.',
    parameters: schema(
      {
        text: { type: 'string', description: '할 일 내용' },
        todoId: { type: 'string', description: '기존 TODO id(상태 갱신)' },
        status: { type: 'string', enum: ['todo', 'doing', 'done'], description: '상태' },
        scope: { type: 'string', enum: ['session', 'group'], description: '범위' },
      },
      ['text'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['hub']);
      const text = optStr(params.text);
      if (text === null) fail('usage', 'text 가 필요합니다');
      const argv = ['todo', ...groupBase(ctx, await requireGroupId(ctx)), '--text', text];
      pushOpt(argv, '--id', optStr(params.todoId));
      pushOpt(argv, '--status', optStr(params.status));
      pushOpt(argv, '--scope', optStr(params.scope));
      const result = await callCli(ctx, argv);
      if (result.code !== 0) failFromCli('todo_failed', result);
      return textResult(result.stdout.trim());
    },
  });
}

// ── audit ───────────────────────────────────────────────────────────────
type AuditParams = {
  action: 'start' | 'finish' | 'skip' | 'record';
  goalId: string;
  verdict?: string;
  gate?: string[];
  summary?: string;
  reason?: string;
  by?: string;
  scope?: string;
  auditSessionId?: string;
  revision?: number;
  commit?: string;
  cwd?: string;
  report?: string;
  cause?: string;
  model?: string;
};

export function createAuditTool(ctx: HarnessToolContext): ToolDefinition<AuditParams> {
  return defineTool<AuditParams>({
    name: 'audit',
    label: '감사',
    description: '감사를 시작(start)·판정으로 끝내기(finish)·생략(skip)·허브 판정 기록(record)을 한다.',
    promptSnippet: 'audit(action, goalId, …)로 감사를 기록한다.',
    parameters: schema(
      {
        action: { type: 'string', enum: ['start', 'finish', 'skip', 'record'], description: '수행할 동작' },
        goalId: { type: 'string', description: '감사 대상 Goal id' },
        verdict: { type: 'string', enum: ['approved', 'rejected', 'impossible', 'error'], description: '판정(finish)' },
        gate: { type: 'array', items: { type: 'string' }, description: '게이트들(finish)' },
        summary: { type: 'string', description: '판정 근거 요약(finish 필수)' },
        reason: { type: 'string', description: '생략 사유(skip 필수)' },
        by: { type: 'string', description: '생략 결정 주체(skip)' },
        scope: { type: 'string', enum: ['session', 'parent', 'group'], description: '감사 범위' },
        auditSessionId: { type: 'string', description: '감사 세션 id' },
        revision: { type: 'number', description: '감사 대상 revision' },
        commit: { type: 'string', description: '고정할 커밋 해시' },
        cwd: { type: 'string', description: '워크트리 상태 비교 경로(기본 현재 세션 작업 경로)' },
        report: { type: 'string', description: '상세 보고' },
        cause: { type: 'string', enum: ['impl', 'design', 'requirement', 'wiki', 'env'], description: '거부 원인(finish)' },
        model: { type: 'string', description: '감사 모델' },
      },
      ['action', 'goalId'],
    ),
    async execute(_toolCallId, params) {
      if (params.action === 'record') requireRole(ctx, ['hub']);
      else requireRole(ctx, ['auditor']);
      if (
        params.action !== 'start' &&
        params.action !== 'finish' &&
        params.action !== 'skip' &&
        params.action !== 'record'
      ) {
        fail('usage', `action 은 start|finish|skip|record 여야 합니다: ${String(params.action)}`);
      }
      const goalId = optStr(params.goalId);
      if (goalId === null) fail('usage', 'goalId 가 필요합니다');
      if (params.action === 'record') {
        const verdict = optStr(params.verdict);
        const gates = stringArray(params.gate) ?? [];
        if (verdict === null && gates.length === 0) {
          fail('usage', 'audit record 에는 verdict 또는 gate 가 필요합니다');
        }
        const argv = ['audit', ...groupBase(ctx, await requireGroupId(ctx)), '--goal', goalId];
        if (verdict !== null) argv.push('--verdict', verdict);
        argv.push(...gates.flatMap((gate) => ['--gate', gate]));
        const result = await callCli(ctx, argv);
        if (result.code !== 0) failFromCli('audit_failed', result);
        return textResult(result.stdout.trim());
      }
      const argv = ['audit', params.action, ...groupBase(ctx, await requireGroupId(ctx)), '--goal', goalId];
      if (params.action === 'finish') {
        pushOpt(argv, '--verdict', optStr(params.verdict));
        argv.push(...(stringArray(params.gate) ?? []).flatMap((gate) => ['--gate', gate]));
        pushOpt(argv, '--summary', optStr(params.summary));
        pushOpt(argv, '--cause', optStr(params.cause));
      }
      if (params.action === 'skip') {
        const reason = optStr(params.reason);
        if (reason === null) fail('usage', 'audit skip 에는 reason 이 필요합니다');
        argv.push('--reason', reason);
        pushOpt(argv, '--by', optStr(params.by));
      }
      pushOpt(argv, '--scope', optStr(params.scope));
      pushOpt(argv, '--audit-session', optStr(params.auditSessionId));
      pushNum(argv, '--revision', optNum(params.revision));
      pushOpt(argv, '--commit', optStr(params.commit));
      pushOpt(argv, '--cwd', optStr(params.cwd) ?? ctx.cwd);
      pushOpt(argv, '--report', optStr(params.report));
      pushOpt(argv, '--model', optStr(params.model));
      const result = await callCli(ctx, argv);
      if (result.code !== 0) failFromCli('audit_failed', result);
      return textResult(result.stdout.trim());
    },
  });
}

// ── command (앱이 처리할 워크트리·세션·그룹 요청) ─────────────────────────
async function runCommandAndWait(
  ctx: HarnessToolContext,
  argv: string[],
  scope: { flag: '--project' | '--group'; id: string },
): Promise<string> {
  const started = await callCli(ctx, argv);
  if (started.code !== 0) failFromCli('command_rejected', started);
  const id = parseOkId(started.stdout, 'command');
  if (id === null) fail('command_rejected', `명령 id 를 읽지 못했습니다: ${started.stdout.trim()}`);
  const deadline = Date.now() + COMMAND_TIMEOUT_MS;
  for (;;) {
    const shown = await callCli(ctx, ['show', scope.flag, scope.id, '--type', 'command', '--id', id]);
    if (shown.code === 0) {
      try {
        const records = JSON.parse(shown.stdout) as AgentCommandRecord[];
        const record = records.at(-1);
        if (record?.status === 'done') return record.result ?? '완료';
        if (record?.status === 'failed') fail('command_rejected', record.result ?? '명령이 거부되었습니다');
      } catch (error: unknown) {
        if (error instanceof Error && error.message.startsWith('command_rejected')) throw error;
      }
    }
    if (Date.now() >= deadline) fail('command_timeout', `명령 ${id} 결과를 기다리다 시간이 초과되었습니다`);
    await delay(POLL_MS);
  }
}

type CreateGroupParams = { name: string; folder: string; preset: 'feature' | 'loop' | 'manual' | 'merge'; prompt?: string; target?: string };

export function createCreateGroupTool(ctx: HarnessToolContext): ToolDefinition<CreateGroupParams> {
  return defineTool<CreateGroupParams>({
    name: 'create_group',
    label: '그룹 만들기',
    description: '프로젝트에 새 그룹(허브 세션 포함)을 만든다. merge 프리셋은 병합할 대상 그룹 이름(target)이 필요하고 prompt 는 선택이다.',
    promptSnippet: 'create_group(name, folder, preset, prompt?, target?)로 새 그룹을 만든다. merge 는 target 이 필수다.',
    parameters: schema(
      {
        name: { type: 'string', description: '그룹 이름' },
        folder: { type: 'string', description: '그룹 폴더 이름(영문·숫자·-·_)' },
        preset: { type: 'string', enum: ['feature', 'loop', 'manual', 'merge'], description: '프리셋' },
        prompt: { type: 'string', description: '그룹 허브의 첫 프롬프트(merge 는 선택, 나머지는 필수)' },
        target: { type: 'string', description: 'merge 프리셋이 병합할 대상 그룹 이름' },
      },
      ['name', 'folder', 'preset'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['bot']);
      const name = optStr(params.name);
      const folder = optStr(params.folder);
      const prompt = optStr(params.prompt);
      const target = optStr(params.target);
      const preset = String(params.preset);
      if (name === null || folder === null || !['feature', 'loop', 'manual', 'merge'].includes(preset)) {
        fail('usage', 'name·folder·preset 이 필요합니다');
      }
      if (preset === 'merge' ? target === null : prompt === null || target !== null) {
        fail('usage', preset === 'merge' ? 'merge 프리셋에는 target 이 필요합니다' : 'prompt 가 필요하고 target 은 merge 프리셋에서만 씁니다');
      }
      const projectId = await requireProjectId(ctx);
      const argv = [
        'command',
        '--project',
        projectId,
        '--writer',
        ctx.sessionId,
        '--session',
        ctx.sessionId,
        '--action',
        'create-group',
        '--value',
        name,
        '--folder',
        folder,
        '--preset',
        preset,
      ];
      pushOpt(argv, '--prompt', prompt);
      pushOpt(argv, '--target', target);
      return textResult(await runCommandAndWait(ctx, argv, { flag: '--project', id: projectId }));
    },
  });
}

type CreateQueryParams = { name: string; prompt: string };

export function createCreateQueryTool(ctx: HarnessToolContext): ToolDefinition<CreateQueryParams> {
  return defineTool<CreateQueryParams>({
    name: 'create_query',
    label: '질의자 만들기',
    description: '읽기 전용 질의자 세션을 만든다. 봇은 프로젝트 방, 허브는 그룹에 만든다.',
    promptSnippet: 'create_query(name, prompt)로 질의자 세션을 만든다.',
    parameters: schema(
      { name: { type: 'string', description: '표시 이름' }, prompt: { type: 'string', description: '질문' } },
      ['name', 'prompt'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['bot', 'hub']);
      const name = optStr(params.name);
      const prompt = optStr(params.prompt);
      if (name === null || prompt === null) fail('usage', 'name 과 prompt 가 필요합니다');
      const isBot = ctx.role === 'bot';
      const scopeFlag = isBot ? '--project' : '--group';
      const scopeId = isBot ? await requireProjectId(ctx) : await requireGroupId(ctx);
      const argv = [
        'command',
        scopeFlag,
        scopeId,
        '--writer',
        ctx.sessionId,
        '--session',
        ctx.sessionId,
        '--action',
        'create-query',
        '--value',
        name,
        '--prompt',
        prompt,
      ];
      return textResult(await runCommandAndWait(ctx, argv, { flag: scopeFlag, id: scopeId }));
    },
  });
}

type RemoveQueryParams = { target: string };

export function createRemoveQueryTool(ctx: HarnessToolContext): ToolDefinition<RemoveQueryParams> {
  return defineTool<RemoveQueryParams>({
    name: 'remove_query',
    label: '질의자 제거',
    description: '질의자 세션을 닫는다. 봇은 프로젝트 방, 허브는 그룹 질의자를 대상으로 한다.',
    promptSnippet: 'remove_query(target)로 질의자 세션을 닫는다.',
    parameters: schema({ target: { type: 'string', description: '질의자 세션 id 또는 방/이름' } }, ['target']),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['bot', 'hub']);
      const target = optStr(params.target);
      if (target === null) fail('usage', 'target 이 필요합니다');
      const isBot = ctx.role === 'bot';
      const scopeFlag = isBot ? '--project' : '--group';
      const scopeId = isBot ? await requireProjectId(ctx) : await requireGroupId(ctx);
      const argv = [
        'command',
        scopeFlag,
        scopeId,
        '--writer',
        ctx.sessionId,
        '--session',
        ctx.sessionId,
        '--action',
        'remove-query',
        '--target',
        target,
      ];
      return textResult(await runCommandAndWait(ctx, argv, { flag: scopeFlag, id: scopeId }));
    },
  });
}

type CreateSessionParams = { role: string; name: string; repo?: string; prompt: string; item?: string; target?: string };

export function createCreateSessionTool(ctx: HarnessToolContext): ToolDefinition<CreateSessionParams> {
  return defineTool<CreateSessionParams>({
    name: 'create_session',
    label: '세션 만들기',
    description:
      '그룹에 역할 세션(planner·architect·implementer·senior·reviewer·knowledge·merger)을 만든다. planner·architect 는 워크트리 없이 그룹 폴더에서 시작하고 repo 는 선택이다.',
    promptSnippet: 'create_session(role, name, prompt, repo?, item?, target?)로 세션을 만든다. planner·architect 는 repo 를 생략한다.',
    parameters: schema(
      {
        role: {
          type: 'string',
          enum: ['planner', 'architect', 'implementer', 'senior', 'reviewer', 'knowledge', 'merger'],
          description: '세션 역할',
        },
        name: { type: 'string', description: '표시 이름' },
        repo: { type: 'string', description: '프로젝트 저장소 경로 (planner·architect 는 생략 가능)' },
        prompt: { type: 'string', description: '세션에 줄 지시' },
        item: { type: 'string', description: '맡은 List 항목 id' },
        target: { type: 'string', description: '기존 워크트리 id (planner·architect 불가)' },
      },
      ['role', 'name', 'prompt'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['hub']);
      const role = optStr(params.role);
      const name = optStr(params.name);
      const repo = optStr(params.repo);
      const prompt = optStr(params.prompt);
      const repoOptional = role === 'planner' || role === 'architect';
      if (
        role === null ||
        name === null ||
        (!repoOptional && repo === null) ||
        prompt === null ||
        !['planner', 'architect', 'implementer', 'senior', 'reviewer', 'knowledge', 'merger'].includes(role)
      ) {
        fail('usage', 'role·name·repo·prompt 가 필요합니다');
      }
      const groupId = await requireGroupId(ctx);
      const argv = [
        'command',
        '--group',
        groupId,
        '--writer',
        ctx.sessionId,
        '--session',
        ctx.sessionId,
        '--action',
        'create-session',
        '--role',
        role,
        '--value',
        name,
        '--prompt',
        prompt,
      ];
      pushOpt(argv, '--repo', repo);
      pushOpt(argv, '--item', optStr(params.item));
      pushOpt(argv, '--target', optStr(params.target));
      return textResult(await runCommandAndWait(ctx, argv, { flag: '--group', id: groupId }));
    },
  });
}

export function createRemoveWorktreeTool(ctx: HarnessToolContext): ToolDefinition<RemoveQueryParams> {
  return defineTool<RemoveQueryParams>({
    name: 'remove_worktree',
    label: '워크트리 제거',
    description: '그룹의 워크트리를 제거한다.',
    promptSnippet: 'remove_worktree(target)로 워크트리를 제거한다.',
    parameters: schema({ target: { type: 'string', description: '대상 워크트리 id' } }, ['target']),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['hub']);
      const target = optStr(params.target);
      if (target === null) fail('usage', 'target 이 필요합니다');
      const groupId = await requireGroupId(ctx);
      const argv = [
        'command',
        '--group',
        groupId,
        '--writer',
        ctx.sessionId,
        '--session',
        ctx.sessionId,
        '--action',
        'remove-worktree',
        '--target',
        target,
      ];
      return textResult(await runCommandAndWait(ctx, argv, { flag: '--group', id: groupId }));
    },
  });
}

export function createReflectTool(ctx: HarnessToolContext): ToolDefinition<Record<string, never>> {
  return defineTool<Record<string, never>>({
    name: 'reflect',
    label: 'Root 반영 요청',
    description: '병합이 끝난 대상 그룹의 지식을 Root 위키에 반영해 달라고 요청한다(Merge 허브 전용).',
    promptSnippet: 'reflect()로 Root 반영을 요청한다.',
    parameters: schema({}),
    async execute() {
      requireRole(ctx, ['hub']);
      const groupId = await requireGroupId(ctx);
      const argv = ['command', '--group', groupId, '--writer', ctx.sessionId, '--session', ctx.sessionId, '--action', 'reflect'];
      return textResult(await runCommandAndWait(ctx, argv, { flag: '--group', id: groupId }));
    },
  });
}

export function createRemoveGroupTool(ctx: HarnessToolContext): ToolDefinition<RemoveQueryParams> {
  return defineTool<RemoveQueryParams>({
    name: 'remove_group',
    label: '그룹 삭제',
    description: '그룹을 삭제한다. Merge 허브가 사용자 삭제 승인을 알렸거나 사용자가 직접 요청했을 때만 쓴다. 대상 그룹, Merge 그룹 순서로 지운다.',
    promptSnippet: 'remove_group(target)로 그룹을 삭제한다. target 은 그룹 이름이다.',
    parameters: schema({ target: { type: 'string', description: '그룹 이름' } }, ['target']),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['bot']);
      const target = optStr(params.target);
      if (target === null) fail('usage', 'target 이 필요합니다');
      const projectId = await requireProjectId(ctx);
      const argv = ['command', '--project', projectId, '--writer', ctx.sessionId, '--session', ctx.sessionId, '--action', 'remove-group', '--target', target];
      return textResult(await runCommandAndWait(ctx, argv, { flag: '--project', id: projectId }));
    },
  });
}
