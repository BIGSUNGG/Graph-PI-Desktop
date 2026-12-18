/**
 * 역할별 도구·리소스 정의(순수 데이터, 부수효과 없음). 설계 §1-1.
 * 도구 이름·배정의 단일 기준이다. 런처(W-S3a)는 이 표를 SDK `tools`·`customTools` 로 그대로 넘긴다.
 */
import type { SessionRole } from '../../shared/contract/bots.ts';

/** 세션 역할(병합자 포함) + 봇·허브·감사자. 사용자 직접 세션(user-direct)은 이 표에 넣지 않는다(런타임 기본값 사용). */
export type Role = 'bot' | 'hub' | 'auditor' | SessionRole;

/** 런타임 내장 도구 이름. */
export type BuiltinToolName = 'read' | 'bash' | 'edit' | 'write' | 'grep' | 'find' | 'ls';

/** 하네스 도구 이름 — `packages/harness/src/tools` 의 `createHarnessTools` 와 1:1 이다. */
export const HARNESS_TOOL_NAMES = [
  'say',
  'ask',
  'goal',
  'route',
  'list',
  'loop',
  'todo',
  'loop_measure',
  'audit',
  'create_group',
  'create_query',
  'remove_query',
  'create_session',
  'remove_worktree',
  'show',
  'wiki_search',
  'wiki_read',
  'wiki_template',
  'wiki_write',
  'wiki_archive',
  'wiki_history',
  'wiki_request',
  'wiki_requests',
  'wiki_resolve',
  'wiki_lint',
  'wiki_status',
  'wiki_reflected',
  'reflect',
  'remove_group',
  'git_merge',
  'git_merge_abort',
  'git_status',
  'git_log',
  'git_diff',
  'verify',
  'request_verify',
  'register_verify',
] as const;

export type HarnessToolName = (typeof HARNESS_TOOL_NAMES)[number];

/** 역할 고정 리소스. 지금은 전 역할 빈 배열(고정 0개) — 사용자 허용 목록 합성은 설계 §4(S3). */
export interface FixedResources {
  skills: readonly string[];
  extensions: readonly string[];
  mcp: readonly string[];
}

export const NO_FIXED_RESOURCES: FixedResources = { skills: [], extensions: [], mcp: [] };

export interface RoleDefinition {
  role: Role;
  /** 런타임 내장 도구. 정의 순서가 곧 active 도구 순서다. */
  baseTools: readonly BuiltinToolName[];
  /** 하네스 도구. 정의 순서가 곧 active 도구 순서다. */
  harnessTools: readonly HarnessToolName[];
  /** guard 확장 로드 여부. */
  guard: boolean;
  fixedResources: FixedResources;
}

const HUB_HARNESS: readonly HarnessToolName[] = [
  'say',
  'ask',
  'goal',
  'route',
  'list',
  'loop',
  'todo',
  'audit',
  'create_session',
  'create_query',
  'remove_query',
  'remove_worktree',
  'show',
  'wiki_search',
  'wiki_read',
  'wiki_lint',
  'reflect',
  'git_merge',
  'git_merge_abort',
  'git_status',
  'git_log',
  'git_diff',
];

const REVIEWER_HARNESS: readonly HarnessToolName[] = [
  'say',
  'show',
  'wiki_search',
  'wiki_read',
  'wiki_request',
  'verify',
  'request_verify',
];

export const ROLE_DEFINITIONS: Readonly<Record<Role, RoleDefinition>> = {
  bot: {
    role: 'bot',
    baseTools: [],
    harnessTools: [
      'say',
      'ask',
      'create_group',
      'remove_group',
      'create_query',
      'remove_query',
      'show',
      'wiki_search',
      'wiki_read',
      'wiki_status',
      'register_verify',
    ],
    guard: true,
    fixedResources: NO_FIXED_RESOURCES,
  },
  hub: {
    role: 'hub',
    baseTools: [],
    harnessTools: HUB_HARNESS,
    guard: true,
    fixedResources: NO_FIXED_RESOURCES,
  },
  querier: {
    role: 'querier',
    baseTools: ['read', 'grep', 'find', 'ls'],
    harnessTools: ['say', 'show', 'wiki_search', 'wiki_read', 'git_log', 'git_diff'],
    guard: true,
    fixedResources: NO_FIXED_RESOURCES,
  },
  reviewer: {
    role: 'reviewer',
    baseTools: ['read', 'grep', 'find', 'ls'],
    harnessTools: REVIEWER_HARNESS,
    guard: true,
    fixedResources: NO_FIXED_RESOURCES,
  },
  auditor: {
    role: 'auditor',
    baseTools: ['read', 'grep', 'find', 'ls'],
    harnessTools: ['say', 'show', 'wiki_search', 'wiki_read', 'audit', 'verify', 'request_verify'],
    guard: true,
    fixedResources: NO_FIXED_RESOURCES,
  },
  planner: {
    role: 'planner',
    baseTools: ['read', 'grep', 'find', 'ls', 'write', 'edit', 'bash'],
    harnessTools: ['say', 'ask', 'show', 'wiki_search', 'wiki_read', 'wiki_request'],
    guard: true,
    fixedResources: NO_FIXED_RESOURCES,
  },
  architect: {
    role: 'architect',
    baseTools: ['read', 'grep', 'find', 'ls', 'write', 'edit', 'bash'],
    harnessTools: ['say', 'ask', 'show', 'wiki_search', 'wiki_read', 'wiki_request'],
    guard: true,
    fixedResources: NO_FIXED_RESOURCES,
  },
  implementer: {
    role: 'implementer',
    baseTools: ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'],
    harnessTools: ['say', 'show', 'wiki_search', 'wiki_read', 'wiki_request', 'loop_measure'],
    guard: true,
    fixedResources: NO_FIXED_RESOURCES,
  },
  senior: {
    role: 'senior',
    baseTools: ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'],
    harnessTools: ['say', 'show', 'wiki_search', 'wiki_read', 'wiki_request', 'loop_measure'],
    guard: true,
    fixedResources: NO_FIXED_RESOURCES,
  },
  knowledge: {
    role: 'knowledge',
    baseTools: ['read', 'grep', 'find', 'ls', 'write', 'bash'],
    harnessTools: [
      'say',
      'show',
      'wiki_search',
      'wiki_read',
      'wiki_template',
      'wiki_write',
      'wiki_archive',
      'wiki_history',
      'wiki_requests',
      'wiki_resolve',
      'wiki_lint',
      'wiki_status',
      'wiki_reflected',
    ],
    guard: true,
    fixedResources: NO_FIXED_RESOURCES,
  },
  merger: {
    role: 'merger',
    baseTools: ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'],
    harnessTools: ['say', 'show', 'wiki_search', 'wiki_read', 'wiki_request'],
    guard: true,
    fixedResources: NO_FIXED_RESOURCES,
  },
};

/** 세션에 넘길 active 도구 이름들 — baseTools 다음 harnessTools, 정의 순서 그대로. */
export function activeToolNames(role: Role): string[] {
  const definition = ROLE_DEFINITIONS[role];
  return [...definition.baseTools, ...definition.harnessTools];
}
