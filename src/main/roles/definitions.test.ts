import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HARNESS_TOOL_NAMES, NO_FIXED_RESOURCES, ROLE_DEFINITIONS, activeToolNames } from './definitions.ts';
import type { HarnessToolName, Role } from './definitions.ts';

const ROLES: readonly Role[] = [
  'bot',
  'hub',
  'querier',
  'reviewer',
  'auditor',
  'planner',
  'architect',
  'implementer',
  'senior',
  'knowledge',
  'merger',
];

test('역할 정의가 plan §5 표와 일치한다', () => {
  const table: Record<Role, { base: string[]; harness: HarnessToolName[] }> = {
    bot: {
      base: [],
      harness: ['say', 'ask', 'create_group', 'remove_group', 'create_query', 'remove_query', 'show', 'wiki_search', 'wiki_read', 'wiki_status', 'register_verify'],
    },
    hub: {
      base: [],
      harness: [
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
      ],
    },
    querier: { base: ['read', 'grep', 'find', 'ls'], harness: ['say', 'show', 'wiki_search', 'wiki_read', 'git_log', 'git_diff'] },
    reviewer: {
      base: ['read', 'grep', 'find', 'ls'],
      harness: ['say', 'show', 'wiki_search', 'wiki_read', 'wiki_request', 'verify', 'request_verify'],
    },
    auditor: {
      base: ['read', 'grep', 'find', 'ls'],
      harness: ['say', 'show', 'wiki_search', 'wiki_read', 'audit', 'verify', 'request_verify'],
    },
    planner: {
      base: ['read', 'grep', 'find', 'ls', 'write', 'edit', 'bash'],
      harness: ['say', 'ask', 'show', 'wiki_search', 'wiki_read', 'wiki_request'],
    },
    architect: {
      base: ['read', 'grep', 'find', 'ls', 'write', 'edit', 'bash'],
      harness: ['say', 'ask', 'show', 'wiki_search', 'wiki_read', 'wiki_request'],
    },
    implementer: {
      base: ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'],
      harness: ['say', 'show', 'wiki_search', 'wiki_read', 'wiki_request', 'loop_measure'],
    },
    senior: {
      base: ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'],
      harness: ['say', 'show', 'wiki_search', 'wiki_read', 'wiki_request', 'loop_measure'],
    },
    knowledge: {
      base: ['read', 'grep', 'find', 'ls', 'write', 'bash'],
      harness: [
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
    },
    merger: { base: ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'], harness: ['say', 'show', 'wiki_search', 'wiki_read', 'wiki_request'] },
  };
  assert.deepEqual(Object.keys(ROLE_DEFINITIONS).sort(), [...ROLES].sort());
  for (const role of ROLES) {
    const definition = ROLE_DEFINITIONS[role];
    assert.equal(definition.role, role);
    assert.deepEqual([...definition.baseTools], table[role].base, `${role} baseTools`);
    assert.deepEqual([...definition.harnessTools], table[role].harness, `${role} harnessTools`);
    assert.equal(definition.guard, true);
    assert.deepEqual(definition.fixedResources, NO_FIXED_RESOURCES);
    assert.deepEqual(activeToolNames(role), [...definition.baseTools, ...definition.harnessTools]);
  }
});

test('하네스 도구 이름은 중복이 없고 모든 역할 배정이 그 안에 있다', () => {
  assert.equal(HARNESS_TOOL_NAMES.length, 37);
  assert.equal(new Set(HARNESS_TOOL_NAMES).size, 37);
  for (const role of ROLES) {
    for (const name of ROLE_DEFINITIONS[role].harnessTools) {
      assert.ok((HARNESS_TOOL_NAMES as readonly string[]).includes(name), `${role}: ${name}`);
    }
  }
});

test('봇·허브에는 base 도구가 없고 사용자 직접 세션은 표에 없다', () => {
  assert.deepEqual(ROLE_DEFINITIONS.bot.baseTools, []);
  assert.deepEqual(ROLE_DEFINITIONS.hub.baseTools, []);
  assert.equal('user-direct' in ROLE_DEFINITIONS, false);
});
