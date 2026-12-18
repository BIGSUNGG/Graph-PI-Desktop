/**
 * 하네스 도구 등록 진입점(설계 §1-6). `createHarnessTools(ctx)` 가 도구를 모두 돌려준다.
 * 어떤 도구를 세션에 노출할지는 `src/main/roles/definitions.ts` 의 `harnessTools` 가 정한다(런처 W-S3a).
 */
import { createAskTool } from './ask.ts';
import {
  createAuditTool,
  createCreateGroupTool,
  createCreateQueryTool,
  createCreateSessionTool,
  createListTool,
  createLoopMeasureTool,
  createLoopTool,
  createReflectTool,
  createRemoveGroupTool,
  createRemoveQueryTool,
  createRemoveWorktreeTool,
  createRouteTool,
  createTodoTool,
} from './commands.ts';
import type { HarnessToolContext, ToolDefinition } from './define-tool.ts';
import {
  createGitDiffTool,
  createGitLogTool,
  createGitMergeAbortTool,
  createGitMergeTool,
  createGitStatusTool,
} from './git.ts';
import { createGoalTool } from './goal.ts';
import { createSayTool } from './say.ts';
import { createShowTool } from './show.ts';
import { createRegisterVerifyTool, createRequestVerifyTool, createVerifyTool } from './verify.ts';
import {
  createWikiArchiveTool,
  createWikiHistoryTool,
  createWikiLintTool,
  createWikiReadTool,
  createWikiReflectedTool,
  createWikiRequestTool,
  createWikiRequestsTool,
  createWikiResolveTool,
  createWikiSearchTool,
  createWikiStatusTool,
  createWikiTemplateTool,
  createWikiWriteTool,
} from './wiki.ts';

export function createHarnessTools(ctx: HarnessToolContext): ToolDefinition[] {
  return [
    createSayTool(ctx),
    createAskTool(ctx),
    createGoalTool(ctx),
    createRouteTool(ctx),
    createListTool(ctx),
    createLoopTool(ctx),
    createTodoTool(ctx),
    createLoopMeasureTool(ctx),
    createAuditTool(ctx),
    createCreateGroupTool(ctx),
    createCreateQueryTool(ctx),
    createRemoveQueryTool(ctx),
    createCreateSessionTool(ctx),
    createRemoveWorktreeTool(ctx),
    createShowTool(ctx),
    createWikiSearchTool(ctx),
    createWikiReadTool(ctx),
    createWikiTemplateTool(ctx),
    createWikiWriteTool(ctx),
    createWikiArchiveTool(ctx),
    createWikiHistoryTool(ctx),
    createWikiRequestTool(ctx),
    createWikiRequestsTool(ctx),
    createWikiResolveTool(ctx),
    createWikiLintTool(ctx),
    createWikiStatusTool(ctx),
    createWikiReflectedTool(ctx),
    createReflectTool(ctx),
    createRemoveGroupTool(ctx),
    createGitMergeTool(ctx),
    createGitMergeAbortTool(ctx),
    createGitStatusTool(ctx),
    createGitLogTool(ctx),
    createGitDiffTool(ctx),
    createVerifyTool(ctx),
    createRequestVerifyTool(ctx),
    createRegisterVerifyTool(ctx),
  ];
}

export * from './define-tool.ts';
