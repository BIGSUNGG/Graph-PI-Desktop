/** `show` — 그룹·프로젝트 상태 스냅샷(설계 §1-2). 봇은 프로젝트, 나머지는 그룹 범위. */
import { callCli, defineTool, failFromCli, requireGroupId, requireProjectId, schema, textResult } from './define-tool.ts';
import type { HarnessToolContext, ToolDefinition } from './define-tool.ts';

type ShowParams = { type?: string; status?: string; id?: string };

export function createShowTool(ctx: HarnessToolContext): ToolDefinition<ShowParams> {
  return defineTool<ShowParams>({
    name: 'show',
    label: '상태 보기',
    description: '그룹·프로젝트 상태 스냅샷(JSON)을 본다. type·status·id 를 주면 그 조건에 맞는 레코드 배열만 낸다.',
    promptSnippet: 'show(type?, status?, id?)로 상태 스냅샷을 확인한다.',
    parameters: schema({
      type: {
        type: 'string',
        enum: ['goal', 'list_item', 'route', 'loop', 'audit', 'todo', 'question', 'message', 'command'],
        description: '레코드 종류',
      },
      status: { type: 'string', description: '상태 값' },
      id: { type: 'string', description: '레코드 id' },
    }),
    async execute(_toolCallId, params) {
      const projectScope = ctx.role === 'bot' || ctx.groupDir === '';
      const argv = projectScope
        ? ['show', '--project', await requireProjectId(ctx)]
        : ['show', '--group', await requireGroupId(ctx)];
      if (typeof params.type === 'string' && params.type !== '') argv.push('--type', params.type);
      if (typeof params.status === 'string' && params.status !== '') argv.push('--status', params.status);
      if (typeof params.id === 'string' && params.id !== '') argv.push('--id', params.id);
      const result = await callCli(ctx, argv);
      if (result.code !== 0) failFromCli('not_found', result);
      return textResult(result.stdout.trimEnd());
    },
  });
}
