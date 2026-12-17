/** `ask` — 사용자 질문을 남기고 답이 기록될 때까지 기다린다(설계 §1-2). 봇·허브·기획자·설계자. */
import { rootDir, stateFile } from '../paths.ts';
import { createHarnessStore } from '../store.ts';
import { callCli, defineTool, fail, failFromCli, parseOkId, requireGroupId, requireProjectId, schema, textResult } from './define-tool.ts';
import type { HarnessToolContext, ToolDefinition } from './define-tool.ts';

type AskParams = { question: string; options?: string[] };

const POLL_MS = 300;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function createAskTool(ctx: HarnessToolContext): ToolDefinition<AskParams> {
  return defineTool<AskParams>({
    name: 'ask',
    label: '사용자 질문',
    description: '사용자에게 질문을 남기고 답을 기다린다(허브·봇·기획자·설계자). options 는 선택지 목록이며 하나 이상 필요하다.',
    promptSnippet: 'ask(question, options)로 사용자에게 묻고 답을 받는다.',
    parameters: schema(
      {
        question: { type: 'string', description: '질문 본문' },
        options: { type: 'array', items: { type: 'string' }, description: '선택지(하나 이상)' },
      },
      ['question', 'options'],
    ),
    async execute(_toolCallId, params, signal) {
      if (ctx.role !== 'bot' && ctx.role !== 'hub' && ctx.role !== 'planner' && ctx.role !== 'architect') {
        fail('guard_denied', `역할 ${ctx.role} 에서는 ask 를 쓸 수 없습니다`);
      }
      const question = typeof params.question === 'string' ? params.question.trim() : '';
      const options = (Array.isArray(params.options) ? params.options : []).filter((item): item is string => typeof item === 'string' && item.trim() !== '');
      if (question === '') fail('usage', 'question 이 필요합니다');
      if (options.length === 0) fail('usage', 'options 가 하나 이상 필요합니다');

      const scopeArg = ctx.role === 'bot' ? '--project' : '--group';
      const scopeId = ctx.role === 'bot' ? await requireProjectId(ctx) : await requireGroupId(ctx);
      const argv = [
        'ask',
        scopeArg,
        scopeId,
        '--writer',
        ctx.sessionId,
        '--session',
        ctx.sessionId,
        '--question',
        question,
        ...options.flatMap((option) => ['--option', option]),
      ];
      const result = await callCli(ctx, argv);
      if (result.code !== 0) failFromCli('ask_failed', result);
      const id = parseOkId(result.stdout, 'question');
      if (id === null) fail('ask_failed', `질문 id 를 읽지 못했습니다: ${result.stdout.trim()}`);

      const store =
        ctx.role === 'bot'
          ? createHarnessStore({ stateFile: stateFile(rootDir(ctx.projectDir)), scope: 'project' })
          : createHarnessStore({ stateFile: stateFile(ctx.groupDir) });
      const scopeIdForStore = ctx.role === 'bot' ? await requireProjectId(ctx) : await requireGroupId(ctx);
      for (;;) {
        if (signal?.aborted === true) fail('ask_cancelled', `질문 ${id} 이 취소되었습니다`);
        const snapshot = await store.snapshot(scopeIdForStore);
        const record = snapshot.questions.find((item) => item.id === id);
        if (record !== undefined) {
          if (record.status === 'canceled') fail('ask_cancelled', `질문 ${id} 이 취소되었습니다`);
          if (record.status === 'answered' && record.answer !== null) {
            const lines = Object.entries(record.answer).map(([key, values]) => `- ${key}: ${values.join(', ')}`);
            return textResult(`질문 ${id} 답변:\n${lines.join('\n')}`, { id, answer: record.answer });
          }
        }
        await delay(POLL_MS);
      }
    },
  });
}
