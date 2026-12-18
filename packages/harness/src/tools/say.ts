/** `say` — 세션 사이 메시지(설계 §1-2). 전 역할. */
import { callCli, defineTool, failFromCli, parseOkId, requireProjectId, requireGroupId, schema, textResult, requireRole, fail } from './define-tool.ts';
import type { HarnessToolContext, ToolDefinition, ToolRole } from './define-tool.ts';

const ALL_ROLES: readonly ToolRole[] = ['bot', 'hub', 'auditor', 'planner', 'architect', 'implementer', 'senior', 'reviewer', 'knowledge', 'merger', 'querier'];
const DEFAULT_TO = '사용자';

type SayParams = { text: string; to?: string };

export function createSayTool(ctx: HarnessToolContext): ToolDefinition<SayParams> {
  return defineTool<SayParams>({
    name: 'say',
    label: '메시지 보내기',
    description:
      '다른 세션 또는 사용자에게 메시지를 보낸다. 봇은 프로젝트 방(--to Bot·<그룹>/허브·사용자), 나머지는 그룹 방(--to 세션 id 또는 사용자).',
    promptSnippet: 'say(text, to?)로 세션·사용자에게 메시지를 보낸다.',
    parameters: schema(
      {
        text: { type: 'string', description: '메시지 본문' },
        to: { type: 'string', description: '받는 세션 id 또는 방 이름(기본 사용자)' },
      },
      ['text'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, ALL_ROLES);
      const text = typeof params.text === 'string' ? params.text.trim() : '';
      if (text === '') fail('usage', 'text 가 필요합니다');
      const to = typeof params.to === 'string' && params.to.trim() !== '' ? params.to.trim() : DEFAULT_TO;
      // 프로젝트 범위: 봇, 그룹 없는 질의자, 그리고 허브가 Bot 에게 보내는 메시지.
      const projectScope = ctx.role === 'bot' || ctx.groupDir === '' || (ctx.role === 'hub' && to === 'Bot');
      const argv = projectScope
        ? ['say', '--project', await requireProjectId(ctx), '--writer', ctx.sessionId, '--to', to, '--text', text]
        : [
            'say',
            '--group',
            await requireGroupId(ctx),
            '--writer',
            ctx.sessionId,
            '--session',
            ctx.sessionId,
            '--to',
            to,
            '--text',
            text,
          ];
      const result = await callCli(ctx, argv);
      if (result.code !== 0) failFromCli('say_failed', result);
      const id = parseOkId(result.stdout, 'message');
      return textResult(id === null ? result.stdout.trim() : `전달됨: ${id}`, id === null ? undefined : { id });
    },
  });
}
