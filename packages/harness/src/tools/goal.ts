/** `goal` — 허브의 Goal 완료 주장·완료·중단(설계 §1-2). */
import { callCli, defineTool, fail, failFromCli, requireGroupId, requireRole, schema, textResult } from './define-tool.ts';
import type { HarnessToolContext, ToolDefinition } from './define-tool.ts';

type GoalParams = {
  action: 'create' | 'submit' | 'complete' | 'abort';
  goalId?: string;
  objective?: string;
  check?: string[];
  parentGoalId?: string;
  parentListItemId?: string;
  verify?: string;
  session?: string;
  summary?: string;
  reason?: string;
};

export function createGoalTool(ctx: HarnessToolContext): ToolDefinition<GoalParams> {
  return defineTool<GoalParams>({
    name: 'goal',
    label: 'Goal 처리',
    description:
      'Goal 을 생성(create, 허브 전용)·감사에 제출(submit)·완료(complete)·중단(abort)한다. goalId 는 대상 Goal id 다.',
    promptSnippet: 'goal(action, goalId, ...)로 Goal 을 생성·제출·완료·중단한다.',
    parameters: schema(
      {
        action: { type: 'string', enum: ['create', 'submit', 'complete', 'abort'], description: '수행할 동작' },
        goalId: { type: 'string', description: '대상 Goal id (create 외)' },
        objective: { type: 'string', description: "create 의 목표" },
        check: { type: 'array', items: { type: 'string' }, description: 'create 의 완료 조건들' },
        parentGoalId: { type: 'string', description: 'create 의 상위 Goal id' },
        parentListItemId: { type: 'string', description: 'create 의 상위 List 항목 id' },
        verify: { type: 'string', description: 'create 의 검증 명령' },
        session: { type: 'string', description: 'create 의 맡을 세션 id' },
        summary: { type: 'string', description: 'complete 의 완료 요약' },
        reason: { type: 'string', description: 'abort 의 중단 사유' },
      },
      ['action'],
    ),
    async execute(_toolCallId, params) {
      requireRole(ctx, ['hub']);
      if (
        params.action !== 'create' &&
        params.action !== 'submit' &&
        params.action !== 'complete' &&
        params.action !== 'abort'
      ) {
        fail('usage', `action 은 create|submit|complete|abort 여야 합니다: ${String(params.action)}`);
      }
      const groupId = await requireGroupId(ctx);
      if (params.action === 'create') {
        const objective = typeof params.objective === 'string' ? params.objective.trim() : '';
        if (objective === '') fail('usage', 'objective 가 필요합니다');
        const checks = (params.check ?? []).filter((item): item is string => typeof item === 'string' && item.trim() !== '');
        if (checks.length === 0) fail('usage', 'check 가 하나 이상 필요합니다');
        const argv = ['goal', '--group', groupId, '--writer', ctx.sessionId, '--objective', objective];
        for (const item of checks) argv.push('--check', item.trim());
        const parentGoalId = typeof params.parentGoalId === 'string' ? params.parentGoalId.trim() : '';
        if (parentGoalId !== '') argv.push('--parent-goal', parentGoalId);
        const parentListItemId = typeof params.parentListItemId === 'string' ? params.parentListItemId.trim() : '';
        if (parentListItemId !== '') argv.push('--parent-list-item', parentListItemId);
        const verify = typeof params.verify === 'string' ? params.verify.trim() : '';
        if (verify !== '') argv.push('--verify', verify);
        const session = typeof params.session === 'string' ? params.session.trim() : '';
        if (session !== '') argv.push('--session', session);
        const created = await callCli(ctx, argv);
        if (created.code !== 0) failFromCli('goal_state', created);
        return textResult(created.stdout.trim());
      }
      const goalId = typeof params.goalId === 'string' ? params.goalId.trim() : '';
      if (goalId === '') fail('usage', 'goalId 가 필요합니다');
      const argv = ['goal', params.action, '--group', groupId, '--writer', ctx.sessionId, '--id', goalId];
      if (params.action === 'complete' && typeof params.summary === 'string' && params.summary.trim() !== '') {
        argv.push('--summary', params.summary.trim());
      }
      if (params.action === 'abort' && typeof params.reason === 'string' && params.reason.trim() !== '') {
        argv.push('--reason', params.reason.trim());
      }
      const result = await callCli(ctx, argv);
      if (result.code !== 0) failFromCli('goal_state', result);
      return textResult(result.stdout.trim());
    },
  });
}
