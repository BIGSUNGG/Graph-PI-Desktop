/**
 * 하네스 CLI — Pi 세션이 bash 로 호출해 그룹 상태(Goal/List/Loop/Audit/TODO/질문/메시지)를 append 한다.
 * 앱은 같은 파일을 읽기만 하므로 두 프로세스가 동시에 열어도 안전하다(append-only).
 * 명령·플래그·예시의 단일 기준은 cli-help.ts 의 COMMAND_HELP(`help` 명령)다.
 *
 * 입력·사용법 오류는 validateUsage 가 저장소를 만들기 전에 argv 만으로 걸러 exit 2 로 끝낸다(아무것도 쓰지 않는다).
 * 저장된 상태를 읽어야 아는 오류(대상 없음·허용되지 않는 전이)만 exit 1 이다. 최상위 catch 도 UsageError 는 2 로 매핑한다.
 */
import type {
  AgentCommandAction,
  AgentCommandArgs,
  AgentCommandRecord,
  AgentMessageRecord,
  AuditGate,
  AuditRecord,
  AuditScope,
  AuditVerdict,
  GoalRecord,
  GroupEnvelope,
  HarnessEnvelope,
  HarnessRecord,
  HarnessRecordType,
  HarnessSnapshot,
  FailureCause,
  ListItemRecord,
  ListItemState,
  LoopDirection,
  LoopRecord,
  LoopStopReason,
  PauseReason,
  ProjectEnvelope,
  QuestionRecord,
  RoutePath,
  RouteRecord,
  RouteRisk,
  TodoRecord,
  TodoScope,
} from '../../../src/shared/contract/harness.ts';
import type { PresetKind } from '../../../src/shared/contract/app.ts';
import type { SessionRole } from '../../../src/shared/contract/bots.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMAND_HELP, COMMON_FLAGS, COMMANDS, SUBCOMMANDS, invocationFor, renderHelp, suggest } from './cli-help.ts';
import {
  FAILURE_CAUSES as CONTRACT_FAILURE_CAUSES,
  ROUTE_PATHS as CONTRACT_ROUTE_PATHS,
  ROUTE_RISKS as CONTRACT_ROUTE_RISKS,
} from '../../../src/shared/contract/harness.ts';
import type { CommandName } from './cli-help.ts';
import { ANY_STATUS_VALUES, GOAL_STATUSES, LOOP_STATUSES, TODO_STATUSES, contractValues, statusValuesOf } from './contract-values.ts';
import { makeEnvelope } from './envelope.ts';
import { dataDir, groupWikiDir, modelsDir, rootDir, stateFile, wikiDir } from './paths.ts';
import { groupFolderOf, projectFolderOf, projectFolderOfGroup, projectIdOfGroup, projectReposOf, projectView } from './project-view.ts';
import { createHarnessStore } from './store.ts';
import type { HarnessStore } from './store.ts';
import { createGitRunner, repoKeys } from './wiki/anchors.ts';
import { openEmbedder } from './wiki/embed.ts';
import { WIKI_KINDS, isWikiKind, renderTemplate } from './wiki/kinds.ts';
import { validateSlug } from './wiki/page.ts';
import { createWikiStore } from './wiki/store.ts';
import type { Actor, RepoRef, WikiStore } from './wiki/store.ts';
import { SESSION_ROLE_LABELS } from '../../../src/shared/contract/bots.ts';
import { botSessionName } from '../../../src/shared/bots/names.ts';
import { cancelGoal } from './state/goal.ts';
import type { LoopResult } from './state/loop.ts';
import { recordMeasurement, stopLoop } from './state/loop.ts';
import { finishAudit } from './state/audit.ts';
import {
  auditMayStart,
  auditVerdict,

  pinCommit,
  requiresGroupAudit,
} from './policy/audit-policy.ts';
import { bumpGoalRevision } from './policy/goal-policy.ts';
import { initialRoute, latestRouteFor, riskyPathError } from './policy/route-policy.ts';
import { settleAudit } from './policy/settle.ts';
import { completeApprovedGoal } from './policy/complete.ts';
import { freezeChildGoals } from './policy/list-policy.ts';
import { loopBoundReached, loopOutcome, onLoopOutcome } from './policy/loop-policy.ts';

type Args = { command: string; flags: Map<string, string[]>; positionals: string[] };

type Ctx = { args: Args; store: HarnessStore; dataDir: string; groupId: string; writer: string };

/**
 * 입력·사용법 오류. 상태 오류(exit 1)와 섞이지 않게 별도 타입으로 구분한다 — 최상위 catch 가 2 로 매핑하므로
 * validateUsage 를 빠져나온 인자 오류도 상태 오류로 오분류되지 않는다(저장소를 열기 전에 던지는 것이 원칙).
 */
class UsageError extends Error {
  readonly command: string;

  constructor(command: string, message: string) {
    super(message);
    this.name = 'UsageError';
    this.command = command;
  }
}

/** 허브가 요청하는 보드 조작 이름 — 계약 값만 받는다(commandAction 이 실행 가능한 값으로 좁힌다). */
const COMMAND_ACTIONS = contractValues<AgentCommandAction>()([
  'remove-worktree',
  'rename-worktree',
  'remove-session',
  'rename-session',
  'create-group',
  'create-session',
  'create-query',
  'remove-query',
  'reflect',
  'remove-group',
] as const);

const PRESETS = contractValues<PresetKind>()(['feature', 'loop', 'manual', 'merge'] as const);
const SESSION_ROLES = contractValues<SessionRole>()([
  'planner',
  'architect',
  'implementer',
  'senior',
  'reviewer',
  'knowledge',
  'merger',
  'querier',
] as const);

/** 허브가 요청하는 보드 조작 이름을 계약 값으로 좁힌다(오타를 조용히 저장하지 않는다). */
function commandAction(value: string): AgentCommandAction {
  const found = COMMAND_ACTIONS.find((action) => action === value);
  if (found === undefined) throw new Error(`알 수 없는 action: ${value} (가능: ${COMMAND_ACTIONS.join(', ')})`);
  return found;
}

const AUDIT_GATES = contractValues<AuditGate>()(['passed', 'pending', 'none'] as const);

/**
 * 값 유니언 플래그의 허용 값 — `contractValues` 가 계약 값과의 양방향 일치를 컴파일 시점에 증명한다.
 * 오타나 낡은 값을 상태 파일에 조용히 기록하지 않으려는 검증의 근거다.
 */
const PAUSE_REASONS = contractValues<PauseReason>()([
  'user',
  'agent',
  'audit_error',
  'question',
  'loop_bounds',
  'dependency',
  'standby',
  'blocked',
] as const);
const LIST_STATES = contractValues<ListItemState>()(['queued', 'active'] as const);
const LOOP_DIRECTIONS = contractValues<LoopDirection>()(['min', 'max'] as const);
const TODO_SCOPES = contractValues<TodoScope>()(['session', 'group'] as const);
const AUDIT_VERDICTS = contractValues<AuditVerdict>()(['approved', 'rejected', 'impossible', 'error'] as const);
const AUDIT_SCOPES = contractValues<AuditScope>()(['session', 'parent', 'group'] as const);
const FAILURE_CAUSES = contractValues<FailureCause>()([...CONTRACT_FAILURE_CAUSES] as const);
const ROUTE_PATHS = contractValues<RoutePath>()([...CONTRACT_ROUTE_PATHS] as const);
const ROUTE_RISKS = contractValues<RouteRisk>()([...CONTRACT_ROUTE_RISKS] as const);
const RECORD_TYPES = contractValues<HarnessRecordType>()([
  'goal',
  'list_item',
  'route',
  'loop',
  'audit',
  'todo',
  'question',
  'message',
  'command',
] as const);

/** 명령별 값 검증 규칙 — 계약 유니언 값을 받는 플래그를 모두 적는다(build() 를 읽어 확인한 목록). */
const VALUE_RULES: Partial<Record<CommandName, readonly (readonly [string, readonly string[]])[]>> = {
  goal: [
    ['status', GOAL_STATUSES],
    ['pause-reason', PAUSE_REASONS],
  ],
  list: [['state', LIST_STATES]],
  loop: [
    ['status', LOOP_STATUSES],
    ['direction', LOOP_DIRECTIONS],
  ],
  todo: [
    ['status', TODO_STATUSES],
    ['scope', TODO_SCOPES],
  ],
  audit: [
    ['verdict', AUDIT_VERDICTS],
    ['scope', AUDIT_SCOPES],
    ['gate', AUDIT_GATES],
  ],
  route: [
    ['path', ROUTE_PATHS],
    ['risk', ROUTE_RISKS],
  ],
  command: [
    ['action', COMMAND_ACTIONS],
    ['preset', PRESETS],
    ['role', SESSION_ROLES],
  ],
  wiki: [],
};

/**
 * 명령별 필수 플래그. 각 항목은 "이 중 하나" 묶음이고, 모든 묶음이 채워져야 통과한다.
 * argv 만으로 판정할 수 있는 요구만 적는다 — 저장된 상태가 있어야 아는 요구(대상 Goal 존재 등)는 여기 없다.
 */
type FlagRequirement = {
  /** 하위 명령 이름. null 은 하위 명령 없는 직접 호출(`goal --group …`)이다. */
  readonly sub: string | null;
  readonly flags: readonly (readonly string[])[];
  /** 이 플래그가 주어진 호출에만 적용한다(`goal --revision-bump` 는 생성이 아니다). */
  readonly onlyWith?: string;
  /** 이 플래그가 주어진 호출에는 적용하지 않는다(`goal --revision-bump` 는 --check 가 필요 없다). */
  readonly exceptWith?: string;
  /** 기본 문구(`--x 값이 필요합니다`) 대신 쓸 설명 — 사유가 분명한 경우에만 쓴다. */
  readonly message?: string;
};

const REQUIRED_FLAGS: Partial<Record<CommandName, readonly FlagRequirement[]>> = {
  goal: [
    { sub: null, flags: [['objective']], exceptWith: 'revision-bump' },
    {
      sub: null,
      flags: [['check']],
      exceptWith: 'revision-bump',
      message: '완료 조건이 하나 이상 필요합니다. --check "<검증 항목>" 을 지정하세요',
    },
    { sub: null, flags: [['id', 'goal-id']], onlyWith: 'revision-bump' },
    { sub: 'complete', flags: [['id', 'goal-id']] },
    { sub: 'abort', flags: [['id', 'goal-id']] },
    { sub: 'submit', flags: [['id', 'goal-id']] },
  ],
  list: [{ sub: null, flags: [['title']] }],
  route: [{ sub: null, flags: [['item'], ['path'], ['reason']] }],
  loop: [
    { sub: null, flags: [['goal'], ['target'], ['measure']] },
    {
      sub: 'measure',
      flags: [['loop', 'loop-id', 'id', 'goal']],
      message: '--loop 또는 --goal 값이 필요합니다',
    },
    { sub: 'measure', flags: [['value']] },
  ],
  todo: [{ sub: null, flags: [['text']] }],
  audit: [
    { sub: null, flags: [['goal']] },
    { sub: 'start', flags: [['goal']] },
    { sub: 'finish', flags: [['goal']] },
    { sub: 'skip', flags: [['goal']] },
    {
      sub: 'skip',
      flags: [['reason']],
      message: '감사를 생략하려면 --reason "<사유>" 가 필요합니다',
    },
  ],
  ask: [{ sub: null, flags: [['question']] }],
  say: [{ sub: null, flags: [['text']] }],
  // 나머지 필수 플래그(--target·--value·--preset 등)는 action 마다 다르므로 commandFlagLines 가 본다.
  command: [{ sub: null, flags: [['action']] }],
  wiki: [
    { sub: 'search', flags: [['query']] },
    { sub: 'read', flags: [['page']] },
    { sub: 'template', flags: [['kind']] },
    {
      sub: 'write',
      flags: [['page'], ['base-revision'], ['title'], ['kind'], ['summary'], ['body-file'], ['reason']],
    },
    { sub: 'archive', flags: [['page'], ['base-revision'], ['reason']] },
    { sub: 'history', flags: [['page']] },
    { sub: 'request', flags: [['question'], ['reason']] },
    { sub: 'resolve', flags: [['id']] },
    { sub: 'reflected', flags: [['group'], ['pages']] },
  ],
};

/** `ask` 에 비어 있지 않은 --option 이 없을 때의 오류 — 선택지가 없는 질문은 사용자가 답할 수 없고 질문한 에이전트는 계속 기다린다. */
const ASK_OPTION_REQUIRED = '--option 값이 필요합니다 (선택지가 없는 질문은 사용자가 답할 수 없습니다)';

/** 비어 있지 않은 --option 라벨. 공백뿐인 값은 없는 것으로 본다(required 와 같다). */
function optionLabels(args: Args): string[] {
  return (args.flags.get('option') ?? []).filter((label) => label.trim() !== '');
}

/** 숫자를 받는 플래그 — 형식 오류도 저장소를 열기 전에 걸러야 한다(num()·optionalNum() 과 같은 판정). */
const NUMBER_FLAGS: Partial<Record<CommandName, readonly string[]>> = {
  list: ['order'],
  loop: ['value', 'iteration', 'max', 'time-limit', 'token-limit', 'tokens-used', 'exit-code'],
  audit: ['revision'],
  ask: ['sequence'],
  wiki: ['limit', 'base-revision'],
};

/** 반복 지정이 정상인 플래그 — 값이 여러 개여도 따옴표 누락으로 보지 않는다. */
const REPEATABLE_FLAGS: ReadonlySet<string> = new Set([
  'check',
  'gate',
  'option',
  'child-goal',
  'goal-id',
  'source',
  'related',
  'scope',
  'unknown',
  'anchor',
  'supersedes',
  'amends',
  'pages',
]);

/** 검증을 통과한 유니언 값을 계약 타입으로 좁힌다 — 목록 밖 값은 null(호출부가 기본값을 쓴다). */
function enumFlag<T extends string>(args: Args, name: string, values: readonly T[]): T | null {
  const value = one(args, name);
  if (value === null) return null;
  return values.find((candidate) => candidate === value) ?? null;
}

/** `--state <state>` 같은 도움말 표기에서 플래그 이름만 뽑는다. */
function flagNameOf(usage: string): string {
  const match = /^--([^\s<]+)/.exec(usage);
  return match?.[1] ?? usage;
}

/** 명령별 허용 플래그 = 도움말 표 + 공통 플래그. 표에 없으면 실행해도 거부된다(단일 기준 유지). */
function allowedFlagNames(command: CommandName): Set<string> {
  const names = new Set<string>();
  for (const [usage] of COMMAND_HELP[command].flags) names.add(flagNameOf(usage));
  for (const [usage] of COMMON_FLAGS) names.add(flagNameOf(usage));
  return names;
}

/**
 * 입력·사용법 오류 문구. 저장소를 만들기 전에 만들어 호출부가 exit 2 로 끝낸다(입력 오류는 아무것도 쓰지 않는다).
 * 통과하면 null, 아니면 stderr 에 그대로 쓸 줄들을 돌려준다.
 *
 * 여기서는 argv 만으로 판정할 수 있는 오류만 본다 — 저장된 상태를 읽어야 아는 오류(대상 없음·허용되지 않는 전이)는
 * 각 명령 핸들러가 상태 오류(exit 1)로 알린다. 덕분에 "입력 오류는 아무것도 쓰지 않는다"가 구조적으로 보장된다.
 */
function validateUsage(args: Args): string[] | null {
  const command = args.command;
  // 모르는 명령은 unknownCommand 가 제안·도움말과 함께 처리한다.
  if (!isCommand(command)) return null;

  // 위치 인자(3)를 먼저 본다 — 하위 명령 이름이 검증의 다음 단계 입력이기 때문이다.
  const positionals = positionalLines(command, args);
  if (positionals !== null) return positionals;
  const sub = args.positionals[0] ?? null;

  return (
    unknownFlagLines(command, args) ??
    multiWordFlagLines(command, args) ??
    wikiScopeLines(command, args) ??
    wikiSubLines(command, args) ??
    wikiValueLines(command, args) ??
    refusedVerdictLines(command, sub, args) ??
    contractValueLines(command, args) ??
    showFilterLines(command, args) ??
    scopeFlagLines(command, args) ??
    requiredFlagLines(command, sub, args) ??
    askOptionLines(command, args) ??
    commandFlagLines(command, args) ??
    numberFlagLines(command, args) ??
    auditBasisLines(command, sub, args)
  );
}

/** 모르는 플래그 — 도움말 표에 없는 이름은 오타일 가능성이 높다. */
function unknownFlagLines(command: CommandName, args: Args): string[] | null {
  const allowed = allowedFlagNames(command);
  for (const name of args.flags.keys()) {
    if (allowed.has(name)) continue;
    const hint = suggest(name, [...allowed]);
    return [
      `알 수 없는 플래그: --${name}`,
      ...(hint === null ? [] : [`혹시 '--${hint}' 인가요?`]),
      helpLine(command),
    ];
  }
  return null;
}

/** 따옴표 없는 여러 단어 — 한 값을 받는 플래그에 단어가 여러 개 들어왔다. */
function multiWordFlagLines(command: CommandName, args: Args): string[] | null {
  for (const [name, values] of args.flags) {
    if (values.length <= 1 || REPEATABLE_FLAGS.has(name)) continue;
    return multiWordLines(command, name, values);
  }
  return null;
}

/** 위치 인자 — 명령 이름과 그 명령의 하위 명령 밖에는 받지 않는다. */
function positionalLines(command: CommandName, args: Args): string[] | null {
  const subcommands = SUBCOMMANDS[command] ?? [];
  const [first, ...extra] = args.positionals;
  if (subcommands.length === 0) {
    return args.positionals.length > 0 ? multiWordLines(command, null, args.positionals) : null;
  }
  if (first !== undefined && !subcommands.includes(first)) {
    const hint = suggest(first, subcommands);
    return [
      `알 수 없는 하위 명령: ${first}`,
      ...(hint === null ? [] : [`혹시 '${hint}' 인가요?`]),
      helpLine(command),
    ];
  }
  return extra.length > 0 ? multiWordLines(command, null, extra) : null;
}

/** 하위 명령이 받지 않는 판정 플래그 — 조용히 버리면 남기지 않은 판정을 남긴 것처럼 보인다. */
function refusedVerdictLines(command: CommandName, sub: string | null, args: Args): string[] | null {
  if (command !== 'audit' || (sub !== 'start' && sub !== 'skip')) return null;
  for (const name of ['verdict', 'gate']) {
    if ((args.flags.get(name) ?? []).length === 0) continue;
    return [`audit ${sub} 에서는 --${name} 를 받지 않습니다 — 판정은 audit finish 에서 남깁니다`, helpLine(command)];
  }
  return null;
}

/**
 * wiki 는 프로젝트 범위 전용이다(ADR-0016) — 그룹 상태를 쓰지 않으므로 `--group` 으로는 부르지 않는다.
 * 하위 명령이 없으면 할 일이 없으므로 바로 사용법 오류다.
 */
function wikiScopeLines(command: CommandName, args: Args): string[] | null {
  if (command !== 'wiki') return null;
  if (blank(one(args, 'project'))) return ['wiki 는 --project 범위 전용입니다', helpLine(command)];
  const sub = args.positionals[0] ?? null;
  if (sub === 'status' && args.flags.has('group')) {
    return ['wiki status 는 Root 위키 전용입니다 — --group 을 쓸 수 없습니다', helpLine(command)];
  }
  if (sub === 'lint' && args.flags.has('group') && args.flags.has('file-requests')) {
    return ['--group 과 --file-requests 는 함께 쓸 수 없습니다', helpLine(command)];
  }
  return null;
}

function wikiSubLines(command: CommandName, args: Args): string[] | null {
  if (command !== 'wiki' || args.positionals.length > 0) return null;
  return [`wiki 하위 명령이 필요합니다 (${(SUBCOMMANDS.wiki ?? []).join(', ')})`, helpLine(command)];
}

/**
 * wiki 값 검증 — 페이지 경로·level·status·본문 파일. 모두 argv·파일만으로 판정되므로 저장소를 열기 전에(exit 2)
 * 거부한다. `--body-file` 이 없거나 읽을 수 없으면 아무것도 쓰지 않는다.
 */
function wikiValueLines(command: CommandName, args: Args): string[] | null {
  if (command !== 'wiki') return null;
  const sub = args.positionals[0] ?? null;
  const page = one(args, 'page');
  if (page !== null) {
    const invalid = validateSlug(page);
    if (invalid !== null) return [invalid, helpLine(command)];
  }
  for (const slug of args.flags.get('pages') ?? []) {
    const invalid = validateSlug(slug);
    if (invalid !== null) return [invalid, helpLine(command)];
  }
  const kind = one(args, 'kind');
  if (kind !== null && !isWikiKind(kind)) {
    return [`모르는 위키 kind 입니다: ${kind} (가능: ${WIKI_KINDS.join(', ')})`, helpLine(command)];
  }
  const status = one(args, 'status');
  if (sub === 'write' && status !== null && status !== 'verified' && status !== 'draft') {
    return ['--status 는 verified|draft 중 하나여야 합니다', helpLine(command)];
  }
  if (sub === 'requests' && status !== null && status !== 'open' && status !== 'resolved') {
    return ['--status 는 open|resolved 중 하나여야 합니다', helpLine(command)];
  }
  if (sub === 'write') {
    const bodyFile = one(args, 'body-file');
    if (bodyFile !== null) {
      try {
        readFileSync(bodyFile);
      } catch {
        return [`${bodyFile} 를 읽을 수 없습니다`, helpLine(command)];
      }
    }
  }
  if (sub === 'resolve') {
    const unknown = (args.flags.get('unknown') ?? []).filter((value) => value.trim() !== '');
    if (blank(page) && unknown.length === 0) {
      return ['--page 또는 --unknown 값이 필요합니다', helpLine(command)];
    }
  }
  return null;
}

/** 계약 유니언 값을 받는 플래그 — 허용 목록 밖 값은 기록하지 않고 허용 값을 알린다. */
function contractValueLines(command: CommandName, args: Args): string[] | null {
  for (const [flag, values] of VALUE_RULES[command] ?? []) {
    for (const value of args.flags.get(flag) ?? []) {
      if (values.includes(value)) continue;
      return [`--${flag} 값 '${value}' 는 쓸 수 없습니다. 허용 값: ${values.join('|')}`, helpLine(command)];
    }
  }
  return null;
}

/**
 * `show` 필터(`--type`·`--status`·`--id`) — 주어졌다면 비어 있지 않아야 하고, `--type` 은 레코드 종류,
 * `--status` 는 그 종류(`--type` 이 없으면 모든 종류)의 상태 값이어야 한다. 허용 값은 계약 유니언에서 온다.
 */
function showFilterLines(command: CommandName, args: Args): string[] | null {
  if (command !== 'show') return null;
  for (const name of ['type', 'status', 'id']) {
    if (args.flags.has(name) && blank(one(args, name))) return [`--${name} 값이 필요합니다`, helpLine(command)];
  }
  const rawType = one(args, 'type');
  const type = enumFlag(args, 'type', RECORD_TYPES);
  if (rawType !== null && type === null) {
    return [`--type 값 '${rawType}' 는 쓸 수 없습니다. 허용 값: ${RECORD_TYPES.join('|')}`, helpLine(command)];
  }
  const status = one(args, 'status');
  if (status === null) return null;
  if (type === null) {
    return ANY_STATUS_VALUES.includes(status)
      ? null
      : [`--status 값 '${status}' 는 쓸 수 없습니다. 허용 값: ${ANY_STATUS_VALUES.join('|')}`, helpLine(command)];
  }
  const allowed = statusValuesOf(type);
  if (allowed.length === 0) {
    const withStatus = RECORD_TYPES.filter((kind) => statusValuesOf(kind).length > 0);
    return [`--type ${type} 는 status 가 없습니다 (status 가 있는 종류: ${withStatus.join('|')})`, helpLine(command)];
  }
  return allowed.includes(status)
    ? null
    : [`--status 값 '${status}' 는 ${type} 에서 쓸 수 없습니다. 허용 값: ${allowed.join('|')}`, helpLine(command)];
}

/**
 * 감사 판정 근거 — 직접 기록과 finish 는 `--verdict` 또는 `--gate` 중 하나가 필요하고 함께 쓸 수 없다.
 * 게이트로 표현할 수 없는 판정(impossible·error)이 있으므로 `--verdict` 경로는 막지 않는다.
 */
function auditBasisLines(command: CommandName, sub: string | null, args: Args): string[] | null {
  if (command !== 'audit' || (sub !== null && sub !== 'finish')) return null;
  const verdictGiven = (args.flags.get('verdict') ?? []).length > 0;
  const gateGiven = (args.flags.get('gate') ?? []).length > 0;
  if (verdictGiven && gateGiven) {
    return [
      '--verdict 와 --gate 는 함께 쓸 수 없습니다 — 게이트로 판정하려면 --gate 만, 판정을 직접 적으려면 --verdict 만 쓰세요',
      helpLine(command),
    ];
  }
  if (verdictGiven || gateGiven) return null;
  // 주어별 조사(은/는)를 섞지 않게 문장을 통째로 적는다 — 세션이 문구를 그대로 사용자에게 보여준다.
  if (sub === 'finish') {
    return [
      'audit finish 는 --verdict 또는 --gate 가 필요합니다 (판정 없이 결과를 기록할 수 없습니다)',
      helpLine(command),
    ];
  }
  return [
    'audit 은 --verdict 또는 --gate 가 필요합니다 (판정 없이 결과를 기록할 수 없습니다)',
    helpLine(command),
  ];
}

/**
 * 값이 없거나 공백뿐인지 — `--summary "   "` 는 값이 없는 것과 같다.
 * 공백만 넘긴 호출은 인자를 고쳐야 풀리는 문제이므로 상태 오류(1)가 아니라 사용법 오류(2)다.
 */
function blank(value: string | null): boolean {
  return value === null || value.trim() === '';
}

/** 프로젝트 범위(`--project`)에서 쓸 수 있는 명령. 나머지는 그룹 상태를 쓰므로 `--group` 이 필요하다(ADR-0013). */
const PROJECT_SCOPE_COMMANDS: readonly CommandName[] = ['command', 'say', 'ask', 'show', 'wiki'];

/** `command` 도 프로젝트 범위를 받지만 action 마다 다르다(ACTION_FLAGS). scopeFlagLines 는 명령 이름만 본다. */

type Scope = { kind: 'group' | 'project'; id: string };

/** 범위 플래그를 읽는다. 검증(scopeFlagLines)을 통과한 뒤에만 부른다 — 통과 못 했으면 사용법 오류(2)다. */
function scopeOf(args: Args): Scope {
  const projectId = one(args, 'project');
  if (projectId !== null && !blank(projectId)) return { kind: 'project', id: projectId };
  return { kind: 'group', id: required(args, 'group') };
}

/** `--group`(그룹 범위)과 `--project`(프로젝트 범위) 중 정확히 하나가 필요하다 — 저장소 경로가 여기서 정해진다. */
function scopeFlagLines(command: CommandName, args: Args): string[] | null {
  if (command === 'wiki') return null;
  if (args.flags.has('group') && args.flags.has('project')) {
    return ['--group 과 --project 는 함께 쓸 수 없습니다', helpLine(command)];
  }
  if (args.flags.has('project')) {
    if (blank(one(args, 'project'))) return ['--project 값이 필요합니다', helpLine(command)];
    if (!PROJECT_SCOPE_COMMANDS.includes(command)) {
      return [
        `--project 범위에서는 ${command} 명령을 쓸 수 없습니다 (가능: ${PROJECT_SCOPE_COMMANDS.join(', ')})`,
        helpLine(command),
      ];
    }
    return null;
  }
  return blank(one(args, 'group')) ? ['--group 또는 --project 값이 필요합니다', helpLine(command)] : null;
}

/**
 * action 별 플래그 규칙. `command` 의 플래그는 action 마다 필수·허용이 다르므로 표로 둔다.
 * 기존 네 action 은 이전과 같이 `--target` 이 필요하고, 새 플래그(--preset·--prompt·--role·--repo)는 쓰지 않는다.
 * 쓰지 않는 플래그를 조용히 버리지 않고 거부한다(오타·잘못된 action 조합이 상태에 남지 않게).
 */
type ActionFlags = {
  /** `both` 는 그룹·프로젝트 어느 쪽에서도 같은 action 을 쓴다(질의자, 결정 59). */
  readonly scope: 'group' | 'project' | 'both';
  readonly required: readonly string[];
  readonly optional: readonly string[];
};

const ACTION_FLAGS: Record<AgentCommandAction, ActionFlags> = {
  'remove-worktree': { scope: 'group', required: ['target'], optional: ['value'] },
  'rename-worktree': { scope: 'group', required: ['target'], optional: ['value'] },
  'remove-session': { scope: 'group', required: ['target'], optional: ['value'] },
  'rename-session': { scope: 'group', required: ['target'], optional: ['value'] },
  'create-group': { scope: 'project', required: ['value', 'folder', 'preset'], optional: ['prompt', 'target'] },
  'create-session': { scope: 'group', required: ['role', 'value', 'prompt'], optional: ['repo', 'target', 'item'] },
  'create-query': { scope: 'both', required: ['value', 'prompt'], optional: [] },
  'remove-query': { scope: 'both', required: ['target'], optional: [] },
  reflect: { scope: 'group', required: [], optional: [] },
  'remove-group': { scope: 'project', required: ['target'], optional: [] },
};

/** action 마다 달라지는 값 플래그. 이 밖의 플래그(--session·--id 등 공통)는 건드리지 않는다. */
const ACTION_VALUE_FLAGS = ['target', 'value', 'folder', 'preset', 'prompt', 'role', 'repo', 'item'] as const;

function commandFlagLines(command: CommandName, args: Args): string[] | null {
  if (command !== 'command') return null;
  const action = enumFlag(args, 'action', COMMAND_ACTIONS);
  if (action === null) return null;
  const rule = ACTION_FLAGS[action];
  // 질의자는 워크트리가 없는 역할이라 create-session 으로 만들 수 없다(SPEC-bots 질의자 세션).
  if (action === 'create-session' && enumFlag(args, 'role', SESSION_ROLES) === 'querier') {
    return ['create-session 으로 질의자를 만들 수 없습니다. create-query 를 쓰세요', helpLine(command)];
  }
  const scope = args.flags.has('project') ? 'project' : 'group';
  if (rule.scope !== 'both' && rule.scope !== scope) {
    return [`${action} 는 --${rule.scope} 범위 명령입니다 (--${scope} 로는 쓸 수 없습니다)`, helpLine(command)];
  }
  for (const name of ACTION_VALUE_FLAGS) {
    if (args.flags.has(name) && !rule.required.includes(name) && !rule.optional.includes(name)) {
      return [`--${name} 는 ${action} 에서 쓰지 않습니다`, helpLine(command)];
    }
  }
  for (const name of rule.required) {
    if (blank(one(args, name))) return [`--${name} 값이 필요합니다 (${action})`, helpLine(command)];
  }
  if (action === 'create-session') {
    const role = enumFlag(args, 'role', SESSION_ROLES);
    if (role !== null && role !== 'planner' && role !== 'architect' && blank(one(args, 'repo'))) {
      return ['--repo 값이 필요합니다 (create-session)', helpLine(command)];
    }
  }
  if (action === 'create-group') {
    const folder = one(args, 'folder');
    if (folder !== null && !/^[A-Za-z0-9_-]+$/.test(folder)) {
      return ['--folder 는 영문, 숫자, -, _ 만 쓸 수 있습니다.', helpLine(command)];
    }
    const preset = enumFlag(args, 'preset', PRESETS);
    if (preset === 'merge') {
      if (blank(one(args, 'target'))) return ['--target 값이 필요합니다 (create-group)', helpLine(command)];
    } else if (preset !== null) {
      if (blank(one(args, 'prompt'))) return ['--prompt 값이 필요합니다 (create-group)', helpLine(command)];
      if (!blank(one(args, 'target'))) return ['--target 는 merge 프리셋에서만 씁니다', helpLine(command)];
    }
  }
  return null;
}

/** 필수 플래그가 비어 있는 첫 묶음을 오류 줄로 만든다 — 모두 채워졌으면 null. */
function requiredFlagLines(command: CommandName, sub: string | null, args: Args): string[] | null {
  for (const rule of REQUIRED_FLAGS[command] ?? []) {
    if (rule.sub !== sub) continue;
    if (rule.onlyWith !== undefined && !args.flags.has(rule.onlyWith)) continue;
    if (rule.exceptWith !== undefined && args.flags.has(rule.exceptWith)) continue;
    const empty = rule.flags.find((names) => names.every((name) => blank(one(args, name))));
    if (empty === undefined) continue;
    const labels = empty.map((name) => `--${name}`).join(' 또는 ');
    return [rule.message ?? `${labels} 값이 필요합니다`, helpLine(command)];
  }
  return null;
}

/** `ask` 는 선택지가 하나 이상 있어야 한다 — 버튼이 0개인 카드는 답할 길이 없다. */
function askOptionLines(command: CommandName, args: Args): string[] | null {
  if (command !== 'ask' || optionLabels(args).length > 0) return null;
  return [ASK_OPTION_REQUIRED, helpLine(command)];
}

/**
 * 숫자 플래그의 형식 오류 — num()·optionalNum() 과 같은 판정을 저장소를 열기 전에 한다.
 * `Number('')`·`Number('  ')` 는 0 이므로 trim 이 빈 값이면 형식 오류로 본다(0 으로 조용히 기록하지 않는다).
 */
function numberFlagLines(command: CommandName, args: Args): string[] | null {
  for (const name of NUMBER_FLAGS[command] ?? []) {
    for (const value of args.flags.get(name) ?? []) {
      const trimmed = value.trim();
      if (trimmed !== '' && Number.isFinite(Number(trimmed))) continue;
      return [`--${name} 는 숫자여야 합니다`, helpLine(command)];
    }
  }
  return null;
}

function parseArgs(argv: string[]): Args {
  const [command = '', ...rest] = argv;
  const flags = new Map<string, string[]>();
  const positionals: string[] = [];
  let key: string | null = null;
  for (const token of rest) {
    if (token.startsWith('--')) {
      key = token.slice(2);
      if (!flags.has(key)) flags.set(key, []);
      continue;
    }
    // 플래그 값이 아닌 첫 토큰만 서브명령이다(예: `goal complete`).
    if (key === null) {
      positionals.push(token);
      continue;
    }
    flags.get(key)?.push(token);
  }
  return { command, flags, positionals };
}

function one(args: Args, name: string): string | null {
  const values = args.flags.get(name);
  return values === undefined || values.length === 0 ? null : (values[0] ?? null);
}

/** CLI 로직을 프로세스 밖(하네스 도구)에서도 부를 수 있게 출력·환경·cwd 를 주입한다. */
type CliIo = { out: (text: string) => void; err: (text: string) => void; env: Record<string, string | undefined>; cwd: string; argv1: string };
const defaultIo = (): CliIo => ({
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  env: process.env,
  cwd: process.cwd(),
  argv1: process.argv[1] ?? 'packages/harness/src/cli.ts',
});
const ioStore = new AsyncLocalStorage<CliIo>();
const io = (): CliIo => ioStore.getStore() ?? defaultIo();
const out = (text: string): void => io().out(text);
const err = (text: string): void => io().err(text);
const envNow = (): Record<string, string | undefined> => io().env;
const cwdNow = (): string => io().cwd;

/**
 * 기록자 세션 id — `--writer` 명시값 ?? PI_SESSION_ID(앞뒤 공백 제거 후 비어 있으면 없는 것) ?? 'cli'.
 * Pi 는 bash 도구 환경에 PI_SESSION_ID 를 넣으므로 허브·자식 세션이 매번 `--writer`·`--session` 을 붙이지 않아도
 * 자기 세션으로 기록된다. `--session` 은 생략 시 이 값(writer)을 따르고, `--from`·`--to` 는 생략 시
 * `--session` 값(`--session` 도 생략이면 이 writer 값)을 따른다.
 */
function writerFor(args: Args): string {
  const explicit = one(args, 'writer');
  if (explicit !== null) return explicit;
  const fromEnv = (envNow()['PI_SESSION_ID'] ?? '').trim();
  return fromEnv === '' ? 'cli' : fromEnv;
}

function required(args: Args, name: string): string {
  const value = one(args, name);
  // validateUsage 가 먼저 거르지만, 빠져나온 필수 인자도 상태 오류(1)가 아니라 사용법 오류(2)로 끝난다.
  // 공백만 있는 값은 필드 하나가 통째로 공백이 되어 나중에 빈 요약으로 보이므로 누락과 같이 본다.
  if (value === null || value.trim() === '') throw new UsageError(args.command, `--${name} 값이 필요합니다`);
  return value;
}

function num(args: Args, name: string, fallback: number): number {
  const value = one(args, name);
  if (value === null) return fallback;
  const parsed = value.trim() === '' ? Number.NaN : Number(value);
  if (!Number.isFinite(parsed)) throw new UsageError(args.command, `--${name} 는 숫자여야 합니다`);
  return parsed;
}

function optionalNum(args: Args, name: string): number | null {
  const value = one(args, name);
  if (value === null) return null;
  const parsed = value.trim() === '' ? Number.NaN : Number(value);
  if (!Number.isFinite(parsed)) throw new UsageError(args.command, `--${name} 는 숫자여야 합니다`);
  return parsed;
}

/** `--gate` 는 반복 지정한다. 계약 밖 값은 조용히 버리지 않고 오류로 알린다(verdict 근거가 사라진다). */
function gateFlags(args: Args): AuditGate[] {
  const raw = args.flags.get('gate') ?? [];
  return raw.map((value) => {
    const gate = AUDIT_GATES.find((candidate) => candidate === value);
    if (gate === undefined) {
      throw new UsageError(args.command, `--gate 는 ${AUDIT_GATES.join('|')} 중 하나여야 합니다`);
    }
    return gate;
  });
}

function verdictFlag(args: Args): AuditVerdict | null {
  const value = one(args, 'verdict');
  return value === null ? null : (AUDIT_VERDICTS.find((candidate) => candidate === value) ?? null);
}

/** 감사 기록의 시작·종료 차이. `audit start` 는 running 으로만 남기고 verdict 는 finish 에서 쓴다(§10.4). */
function auditStamp(args: Args): {
  state: AuditRecord['state'];
  verdict: AuditVerdict | null;
  commitHash: string | null;
  revision: number;
} {
  const revision = num(args, 'revision', 1);
  const pinned = pinCommit(String(revision), one(args, 'commit') ?? '');
  const gates = gateFlags(args);
  const sub = args.positionals[0] ?? null;

  let state: AuditRecord['state'] = 'finished';
  if (sub === 'start') state = 'running';
  else if (sub === 'skip') state = 'skipped';

  // 감사 시작·생략은 판정을 남기지 않는다 — 판정은 직접 기록·finish 경로에서만 남고, 둘 다 판정 근거를 요구한다.
  let verdict: AuditVerdict | null = null;
  if (state === 'finished') verdict = gates.length > 0 ? auditVerdict(gates) : verdictFlag(args);

  return {
    state,
    verdict,
    // 감사 시작 시 커밋 해시를 고정한다(§10.4) — 감사 중 변경 판정의 기준값이다.
    commitHash: pinned.commit === '' ? null : pinned.commit,
    revision,
  };
}

type EnvFor = <T extends HarnessRecord['type']>(type: T) => HarnessEnvelope & { type: T };

/** 보드 조작 `command` 의 추가 인자 — create-group·create-session·create-query 만 갖는다(create-query 는 prompt 뿐). */
function commandArgsOf(args: Args, action: AgentCommandAction): AgentCommandArgs | undefined {
  if (action !== 'create-group' && action !== 'create-session' && action !== 'create-query') return undefined;
  const out: AgentCommandArgs = {};
  if (action !== 'create-query') {
    if (action === 'create-group') {
      const folder = one(args, 'folder');
      if (folder !== null) out.folder = folder;
    }
    const preset = enumFlag(args, 'preset', PRESETS);
    if (preset !== null) out.preset = preset;
    const role = enumFlag(args, 'role', SESSION_ROLES);
    if (role !== null) out.role = role;
    const repo = one(args, 'repo');
    if (repo !== null) out.repo = repo;
    const item = one(args, 'item');
    if (item !== null) out.item = item;
  }
  const prompt = one(args, 'prompt');
  if (prompt !== null) out.prompt = prompt;
  return out;
}

/** 그룹·프로젝트 범위가 함께 쓰는 기록(질문·보드 조작·메시지). 봉투 범위만 `env` 가 정한다. */
function buildShared(
  args: Args,
  env: EnvFor,
  seq: number,
  writer: string,
  now: string,
): QuestionRecord | AgentCommandRecord | AgentMessageRecord | null {
  const sessionId = one(args, 'session') ?? writer;
  switch (args.command) {
    case 'ask': {
      const question = required(args, 'question');
      // validateUsage 가 먼저 거르지만, 빠져나온 옵션 없는 질문도 상태 오류(1)가 아니라 사용법 오류(2)로 끝난다.
      const labels = optionLabels(args);
      if (labels.length === 0) throw new UsageError(args.command, ASK_OPTION_REQUIRED);
      const record: QuestionRecord = {
        ...env('question'),
        sessionId,
        sequence: num(args, 'sequence', seq),
        questions: [
          {
            header: one(args, 'header') ?? '질문',
            question,
            multiSelect: args.flags.has('multi'),
            options: labels.map((label) => ({ label, description: '' })),
          },
        ],
        status: 'pending',
        answer: null,
        createdAt: now,
        deliveredAt: null,
        answeredAt: null,
        answerAppliedAt: null,
      };
      return record;
    }
    case 'command': {
      const action = commandAction(required(args, 'action'));
      const extra = commandArgsOf(args, action);
      const record: AgentCommandRecord = {
        ...env('command'),
        fromSessionId: sessionId,
        action,
        target: one(args, 'target') ?? '',
        value: one(args, 'value') ?? null,
        ...(extra === undefined ? {} : { args: extra }),
        status: 'pending',
        result: null,
        createdAt: now,
        executedAt: null,
      };
      return record;
    }
    case 'say': {
      const record: AgentMessageRecord = {
        ...env('message'),
        fromSessionId: one(args, 'from') ?? sessionId,
        toSessionId: one(args, 'to') ?? sessionId,
        body: required(args, 'text'),
        status: 'pending',
        createdAt: now,
        deliveredAt: null,
        failureReason: null,
        resumeAttempted: false,
      };
      return record;
    }
    default:
      return null;
  }
}

/** 프로젝트 범위 기록(ask·command·say)을 만든다. 봉투에는 `projectId` 만 담고 `groupId` 는 두지 않는다. */
function buildProject(args: Args, envelope: { projectId: string; seq: number; writer: string; id: string }): HarnessRecord {
  const now = new Date().toISOString();
  const env = <T extends HarnessRecord['type']>(type: T): ProjectEnvelope & { type: T } =>
    makeEnvelope({ ...envelope, type, at: now });
  const record = buildShared(args, env, envelope.seq, envelope.writer, now);
  if (record === null) throw new Error(`프로젝트 범위에서 처리할 수 없는 명령: ${args.command}`);
  return record;
}

function build(args: Args, envelope: { groupId: string; seq: number; writer: string; id: string }): HarnessRecord {
  const now = new Date().toISOString();
  const env = <T extends HarnessRecord['type']>(type: T): GroupEnvelope & { type: T } =>
    makeEnvelope({ ...envelope, type, at: now });
  const sessionId = one(args, 'session') ?? envelope.writer;

  switch (args.command) {
    case 'goal': {
      const record: GoalRecord = {
        ...env('goal'),
        sessionId,
        parentListItemId: one(args, 'parent-list-item'),
        parentGoalId: one(args, 'parent-goal'),
        supersededByGoalId: null,
        objective: required(args, 'objective'),
        acceptanceCriteria: (args.flags.get('check') ?? []).map((desc, index) => ({
          id: `c${index + 1}`,
          desc,
          passed: false,
          evidence: null,
        })),
        status: enumFlag(args, 'status', GOAL_STATUSES) ?? 'active',
        pauseReason: enumFlag(args, 'pause-reason', PAUSE_REASONS),
        auditAttemptCount: 0,
        revision: 1,
        loopId: one(args, 'loop'),
        verifyCmd: one(args, 'verify'),
        latestAuditId: null,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
        completedRevision: null,
        archivedAt: null,
      };
      return record;
    }
    case 'list': {
      const record: ListItemRecord = {
        ...env('list_item'),
        sessionId,
        goalId: one(args, 'goal'),
        parentGoalId: one(args, 'parent-goal'),
        title: required(args, 'title'),
        state: enumFlag(args, 'state', LIST_STATES) ?? 'queued',
        queueOrder: num(args, 'order', envelope.seq),
        childGoalIds: args.flags.get('child-goal') ?? [],
        supersededGoalIds: [],
        childGoalsFrozen: args.flags.has('frozen'),
        childGoalsFrozenAt: args.flags.has('frozen') ? now : null,
        integrationNote: one(args, 'note'),
        createdAt: now,
        activatedAt: null,
        completedAt: null,
        completedRevision: null,
      };
      return record;
    }
    case 'loop': {
      const value = optionalNum(args, 'value');
      const record: LoopRecord = {
        ...env('loop'),
        goalId: required(args, 'goal'),
        sessionId,
        target: required(args, 'target'),
        measureCmd: required(args, 'measure'),
        direction: enumFlag(args, 'direction', LOOP_DIRECTIONS) ?? 'min',
        currentValue: value,
        bestValue: value,
        iteration: num(args, 'iteration', 0),
        maxIterations: num(args, 'max', 50),
        timeLimitSeconds: optionalNum(args, 'time-limit'),
        tokenLimit: optionalNum(args, 'token-limit'),
        tokensUsed: num(args, 'tokens-used', 0),
        status: enumFlag(args, 'status', LOOP_STATUSES) ?? 'idle',
        pauseKind: null,
        stopReason: null,
        measureExitCode: optionalNum(args, 'exit-code'),
        measureStderr: one(args, 'stderr'),
        measuredAt: value === null ? null : now,
        history: [],
        startedAt: now,
        updatedAt: now,
      };
      return record;
    }
    case 'todo': {
      const record: TodoRecord = {
        ...env('todo'),
        scope: enumFlag(args, 'scope', TODO_SCOPES) ?? 'session',
        sessionId,
        title: required(args, 'text'),
        status: enumFlag(args, 'status', TODO_STATUSES) ?? 'todo',
        createdBySessionId: sessionId,
        createdAt: now,
        updatedAt: now,
      };
      return record;
    }
    case 'audit': {
      const stamp = auditStamp(args);
      const record: AuditRecord = {
        ...env('audit'),
        goalId: required(args, 'goal'),
        scope: enumFlag(args, 'scope', AUDIT_SCOPES) ?? 'session',
        auditSessionId: one(args, 'audit-session'),
        state: stamp.state,
        skipReason: stamp.state === 'skipped' ? (one(args, 'reason') ?? '') : null,
        // 생략 주체를 하위 명령 이름("skip")으로 남기면 누가 생략했는지 알 수 없다 — 작성자를 쓴다.
        skippedBy: stamp.state === 'skipped' ? (one(args, 'by') ?? envelope.writer) : null,
        skippedAt: stamp.state === 'skipped' ? now : null,
        verdict: stamp.verdict,
        cause: enumFlag(args, 'cause', FAILURE_CAUSES),
        commitHash: stamp.commitHash,
        worktreeState:
          stamp.state === 'running'
            ? worktreeSnapshot(one(args, 'cwd') ?? cwdNow())
            : null,
        criteriaResults: [],
        evidenceSummary: one(args, 'summary'),
        report: one(args, 'report'),
        model: one(args, 'model'),
        revision: stamp.revision,
        createdAt: now,
        finishedAt: stamp.state === 'running' ? null : now,
        durationMs: null,
      };
      return record;
    }
    case 'ask':
    case 'command':
    case 'say': {
      const record = buildShared(args, env, envelope.seq, envelope.writer, now);
      if (record === null) throw new Error(`처리할 수 없는 명령: ${args.command}`);
      return record;
    }
    default:
      throw new Error(`처리할 수 없는 명령: ${args.command}`);
  }
}

/** 거부는 stderr 한 줄 + exitCode 1 로 알린다 — Pi 세션이 문구를 그대로 사용자에게 보여준다. */
function fail(message: string): number {
  err(`${message}\n`);
  return 1;
}

type ShowFilter = { type: HarnessRecordType | null; status: string | null; id: string | null };

/** `show` 필터 플래그를 읽는다 — 하나도 없으면 null(스냅샷 전체를 그대로 낸다). showFilterLines 를 통과한 뒤에만 부른다. */
function showFilterOf(args: Args): ShowFilter | null {
  const filter: ShowFilter = { type: enumFlag(args, 'type', RECORD_TYPES), status: one(args, 'status'), id: one(args, 'id') };
  return filter.type === null && filter.status === null && filter.id === null ? null : filter;
}

/**
 * 스냅샷의 모든 레코드를 seq 순으로 펴서 필터(AND)에 맞는 것만 남긴다.
 * status 가 없는 종류(list_item·audit)는 `--status` 가 있으면 걸리지 않는다.
 */
function filterSnapshot(snapshot: HarnessSnapshot, filter: ShowFilter): HarnessRecord[] {
  const all: HarnessRecord[] = [
    ...snapshot.goals,
    ...snapshot.listItems,
    ...snapshot.routes,
    ...snapshot.loops,
    ...snapshot.audits,
    ...snapshot.todos,
    ...snapshot.questions,
    ...snapshot.messages,
    ...snapshot.commands,
  ].sort((a, b) => a.seq - b.seq);
  return all.filter(
    (record) =>
      (filter.type === null || record.type === filter.type) &&
      (filter.id === null || record.id === filter.id) &&
      (filter.status === null || ('status' in record && record.status === filter.status)),
  );
}

/**
 * 필터한 레코드를 JSON 배열로 낸다. 다른 스키마 버전의 파일은 앱이 해석할 수 없으므로 빈 배열처럼 보이지 않게 상태 오류(1)로 알린다.
 * 읽지 못한 줄 같은 `snapshot.warnings` 는 줄마다 stderr 에 `경고: …` 로 쓴다 — stdout 은 레코드 배열 그대로이고 exit 도 0 이다.
 */
function printFiltered(snapshot: HarnessSnapshot, filter: ShowFilter): number {
  if (snapshot.availability === 'version-mismatch') {
    return fail(`상태 파일의 스키마 버전이 달라 필터링할 수 없습니다: ${snapshot.warnings.join('; ')}`);
  }
  for (const warning of snapshot.warnings) err(`경고: ${warning}\n`);
  out(`${JSON.stringify(filterSnapshot(snapshot, filter), null, 2)}\n`);
  return 0;
}

/** 사용법 오류의 마지막 줄 — 세션이 바로 도움말을 찾아가게 실행 경로를 그대로 알려준다. */
function helpLine(command: string): string {
  return `도움말: ${invocationNow()} ${command} --help`;
}

/** 입력·사용법 오류는 stderr 여러 줄 + exit 2. 상태 파일은 건드리지 않는다(검증이 먼저다). */
function usageFail(lines: readonly string[]): number {
  err(`${lines.join('\n')}\n`);
  return 2;
}

/**
 * 따옴표를 빠뜨려 한 값이 여러 단어로 쪼개진 경우. 어느 플래그의 값인지 알려 주면 고치기 쉽다 —
 * 플래그를 특정할 수 없으면(위치 인자) 일반 문구로 알린다.
 */
function multiWordLines(command: string, flag: string | null, words: readonly string[]): string[] {
  const subject = flag === null ? '값' : `--${flag} 값`;
  return [
    `따옴표 없이 여러 단어를 넘긴 것 같습니다: ${subject}은 "${words.join(' ')}" 처럼 따옴표로 감싸세요`,
    helpLine(command),
  ];
}

/** 같은 id 를 다시 append 하면 마지막 레코드가 이긴다(applyRecords) — 전이는 seq 만 올려 덧붙인다. */
async function appendNext(
  store: HarnessStore,
  groupId: string,
  record: HarnessRecord,
): Promise<number> {
  const seq = await store.nextSeqFor(groupId);
  await store.append(groupId, { ...record, seq });
  return seq;
}

/** 기본 레코드 id — 병렬 호출이 같은 ms 에 id 를 만들어도 겹치지 않게 무작위 접미사를 붙인다. */
function newRecordId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
}

/** 프로젝트 범위 경로(ADR-0013) — ask·command·say 레코드 하나를 `projects/<id>/state.jsonl` 에 append 한다. */
async function appendProjectBuilt(store: HarnessStore, projectId: string, args: Args, writer: string): Promise<number> {
  const seq = await store.nextSeqFor(projectId);
  const record = buildProject(args, {
    projectId,
    seq,
    writer,
    id: one(args, 'id') ?? newRecordId(args.command),
  });
  await store.append(projectId, record);
  out(`ok ${record.type} ${record.id} seq=${record.seq}
`);
  return 0;
}

/** 기존 명령 경로 — 레코드 하나를 그대로 append 한다. */
async function appendBuilt(ctx: Ctx): Promise<number> {
  const seq = await ctx.store.nextSeqFor(ctx.groupId);
  const record = build(ctx.args, {
    groupId: ctx.groupId,
    seq,
    writer: ctx.writer,
    id: one(ctx.args, 'id') ?? newRecordId(ctx.args.command),
  });
  await ctx.store.append(ctx.groupId, record);
  out(`ok ${record.type} ${record.id} seq=${record.seq}\n`);
  return 0;
}

function goalIdFlag(args: Args): string | null {
  return one(args, 'goal-id') ?? one(args, 'id');
}

/** revision 을 밝히지 않으면 대상 Goal 의 현재 revision 으로 맞춘다 — 어긋난 승인은 완료 근거가 못 된다. */
function pinRevisionFlag(args: Args, revision: number): void {
  const given = args.flags.get('revision') ?? [];
  if (given.length > 0) return;
  args.flags.set('revision', [String(revision)]);
}

/** `goal complete` — 승인된 Audit 의 완료 전이를 직접 부르는 복구 명령이다(§10.1, §38). 감사 정산은 같은 경로를 자동으로 부른다. */
async function goalComplete(ctx: Ctx): Promise<number> {
  const id = goalIdFlag(ctx.args);
  // 필수 인자 누락은 사용법 오류다 — validateUsage 가 먼저 거르지만 여기서도 상태 오류(1)로 오분류하지 않는다.
  if (id === null) throw new UsageError('goal', '--id 또는 --goal-id 값이 필요합니다');

  const snapshot = await ctx.store.snapshot(ctx.groupId);
  const goal = snapshot.goals.find((candidate) => candidate.id === id);
  if (goal === undefined) return fail(`Goal 을 찾을 수 없습니다: ${id}`);

  // 승인 Audit 정산과 같은 경로를 쓴다 — 이전 정책으로 승인만 받은 active Goal 의 복구 명령이다.
  const completed = completeApprovedGoal(snapshot, goal, new Date().toISOString());
  if (!completed.ok) return fail(completed.reason);

  const auditId = completed.goal.latestAuditId ?? '';
  for (const record of completed.records) {
    const seq = await appendNext(ctx.store, ctx.groupId, record);
    printRecord(record, seq, {
      goal: `audit=${auditId}`,
      list: `closed=${record.type === 'list_item' && record.completedAt !== null ? 'yes' : 'no'}`,
    });
  }
  if (completed.blocked !== null) {
    out(`blocked list ${completed.blocked.itemId} reason=${completed.blocked.reason}\n`);
  }
  return 0;
}

/**
 * 감사 중인 Goal 의 소유 세션이 쓰기를 시도하면 거부한다(§10.4).
 * 읽기·테스트 실행은 막지 않는다 — 감사자는 저장소를 읽고 명령을 돌려 판정한다.
 */
async function refuseWritesWhileAuditing(ctx: Ctx): Promise<string | null> {
  if (!['goal', 'list', 'loop', 'todo', 'command'].includes(ctx.args.command)) return null;

  const snapshot = await ctx.store.snapshot(ctx.groupId);
  const auditing = snapshot.goals.filter((goal) => goal.status === 'auditing');
  if (auditing.length === 0) return null;

  const session = one(ctx.args, 'session') ?? ctx.writer;
  const target = auditing.find((goal) => goal.sessionId === session);
  if (target === undefined) return null;
  return `감사 중에는 쓰기를 할 수 없습니다: ${target.id}`;
}

/**
 * 감사 대상 워크트리의 상태 스냅샷. 감사 중 변경 여부를 비교하는 기준값이다(§10.4).
 * git 이 없거나 저장소가 아니면 null 을 돌려주고, 비교는 값이 있을 때만 한다.
 */
function worktreeSnapshot(cwd: string): string | null {
  try {
    const out = execFileSync('git', ['-C', cwd, 'status', '--porcelain', '--untracked-files=all'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.trim();
  } catch {
    return null;
  }
}

/** `goal abort --id --reason` — Goal 을 중단하고 아카이브에 남긴다(수용기준 54). */
async function goalAbort(ctx: Ctx): Promise<number> {
  const id = goalIdFlag(ctx.args);
  if (id === null) throw new UsageError('goal', '--id 또는 --goal-id 값이 필요합니다');

  const snapshot = await ctx.store.snapshot(ctx.groupId);
  const goal = snapshot.goals.find((candidate) => candidate.id === id);
  if (goal === undefined) return fail(`Goal 을 찾을 수 없습니다: ${id}`);

  // 완료·중단은 종료 상태다(§10.1) — 늦은 중단 요청이 아카이브 기록을 덮어쓰지 않게 거부한다.
  const canceled = cancelGoal(goal);
  if (!canceled.ok) return fail(canceled.error);

  const at = new Date().toISOString();
  const seq = await appendNext(ctx.store, ctx.groupId, { ...canceled.record, archivedAt: at });
  out(
    `ok goal ${goal.id} seq=${seq} status=aborted reason=${one(ctx.args, 'reason') ?? ''}\n`,
  );
  return 0;
}

/** `archive` — 아카이브에 남은 Goal 과 그 Audit 이력을 보여준다(수용기준 54). */
async function archiveReport(ctx: Ctx): Promise<number> {
  const snapshot = await ctx.store.snapshot(ctx.groupId);
  const archived = snapshot.goals.filter((goal) => goal.archivedAt !== null);
  for (const goal of archived) {
    const audits = snapshot.audits.filter((audit) => audit.goalId === goal.id).length;
    out(
      `archived ${goal.id} status=${goal.status} archivedAt=${goal.archivedAt ?? ''} audits=${audits}\n`,
    );
  }
  out(`ok archive count=${archived.length}\n`);
  return 0;
}

/** `goal --revision-bump` — 조건 개정으로 이전 승인을 무효화한다(§10.1, §37). */
async function goalRevisionBump(ctx: Ctx): Promise<number> {
  const id = goalIdFlag(ctx.args);
  if (id === null) throw new UsageError('goal', '--id 또는 --goal-id 값이 필요합니다');

  const snapshot = await ctx.store.snapshot(ctx.groupId);
  const goal = snapshot.goals.find((candidate) => candidate.id === id);
  if (goal === undefined) return fail(`Goal 을 찾을 수 없습니다: ${id}`);

  const bumped = bumpGoalRevision(goal, one(ctx.args, 'revision-bump') ?? '');
  const seq = await appendNext(ctx.store, ctx.groupId, bumped);
  out(`ok goal ${bumped.id} seq=${seq} revision=${bumped.revision}\n`);
  return 0;
}

/** `list freeze` — 배정이 끝난 항목의 하위 Goal 집합을 고정한다(§10.2, §40). */
async function listFreeze(ctx: Ctx): Promise<number> {
  const snapshot = await ctx.store.snapshot(ctx.groupId);
  const assigned = ctx.args.flags.get('goal-id') ?? [];
  const at = new Date().toISOString();
  let frozen = 0;

  for (const item of snapshot.listItems) {
    // 이미 고정된 항목은 집합이 바뀌면 완료 판정 근거가 달라지므로 건너뛴다.
    if (item.childGoalsFrozen) continue;
    const goalIds = assigned.length > 0 ? assigned : item.childGoalIds;
    const seq = await appendNext(
      ctx.store,
      ctx.groupId,
      freezeChildGoals(item, goalIds, at),
    );
    out(`ok list_item ${item.id} seq=${seq} frozen=${goalIds.length}\n`);
    frozen += 1;
  }

  out(`ok list_item frozen=${frozen}\n`);
  return 0;
}

/** `audit start` gate — 직계 자식 정산과 그룹 Audit 대상을 확인한다(§10.4, §47~§49). */
async function auditStartGate(ctx: Ctx): Promise<{ ok: boolean; reason: string }> {
  const id = one(ctx.args, 'goal');
  if (id === null) throw new UsageError('audit', '--goal 값이 필요합니다');

  const snapshot = await ctx.store.snapshot(ctx.groupId);
  const goal = snapshot.goals.find((candidate) => candidate.id === id);
  if (goal === undefined) return { ok: false, reason: `Goal 을 찾을 수 없습니다: ${id}` };

  const children = snapshot.goals.filter((child) => child.parentGoalId === goal.id);
  if (one(ctx.args, 'scope') === 'group' && !requiresGroupAudit([goal], children)) {
    return { ok: false, reason: '그룹 Goal 이 만든 세션의 하위 Goal 이 없어 그룹 Audit 을 시작하지 않습니다.' };
  }

  pinRevisionFlag(ctx.args, goal.revision);
  return auditMayStart({ children, goals: snapshot.goals });
}

/**
 * `audit finish` — 진행 중 감사 기록에 verdict 를 남긴다. 없으면 한 번에 기록하는 기존 경로로 돌아간다.
 */
/** `audit start` 직후 Goal 을 `auditing` 으로 옮긴다. 이미 그 상태면 다시 쓰지 않는다. */
async function goalBeginAuditing(ctx: Ctx): Promise<number> {
  const id = one(ctx.args, 'goal');
  if (id === null) return 0;
  const snapshot = await ctx.store.snapshot(ctx.groupId);
  const goal = snapshot.goals.find((candidate) => candidate.id === id);
  if (goal === undefined || goal.status === 'auditing') return 0;

  const seq = await appendNext(ctx.store, ctx.groupId, { ...goal, status: 'auditing' });
  out(`ok goal ${goal.id} seq=${seq} status=auditing
`);
  return 0;
}

async function auditFinish(ctx: Ctx): Promise<number> {
  const id = required(ctx.args, 'goal');
  const snapshot = await ctx.store.snapshot(ctx.groupId);

  let running: AuditRecord | null = null;
  for (const audit of snapshot.audits) {
    if (audit.goalId !== id || audit.state !== 'running') continue;
    if (running === null || audit.seq >= running.seq) running = audit;
  }
  if (running === null) {
    const goal = snapshot.goals.find((candidate) => candidate.id === id);
    if (goal !== undefined) pinRevisionFlag(ctx.args, goal.revision);
    // 기록·Goal 전이 경로를 하나로 유지한다 — 판정이 있으면 Goal 도 함께 옮긴다.
    return await auditDirect(ctx);
  }

  const gates = gateFlags(ctx.args);
  const requested = gates.length > 0 ? auditVerdict(gates) : verdictFlag(ctx.args);
  // 진행 중 Audit 의 revision 과 다른 값을 조용히 무시하면 엉뚱한 revision 을 감사한 것처럼 남는다.
  const givenRevision = optionalNum(ctx.args, 'revision');
  if (givenRevision !== null && givenRevision !== running.revision) {
    return usageFail([
      `진행 중인 Audit 의 revision 은 ${running.revision} 입니다. --revision ${givenRevision} 대신 그 값을 쓰거나 --revision 을 빼세요`,
      helpLine('audit'),
    ]);
  }

  // 사용법 검증이 finish 의 --verdict/--gate 를 요구하므로 여기서 null 이면 입력 오류다(방어적 처리).
  if (requested === null) {
    return usageFail([
      'audit finish 는 --verdict 또는 --gate 가 필요합니다 (판정 없이 결과를 기록할 수 없습니다)',
      helpLine('audit'),
    ]);
  }

  // 감사 중 워크트리가 바뀌면 승인 근거가 무효다 — verdict 를 error 로 고정한다(§10.4).
  const actual = worktreeSnapshot(one(ctx.args, 'cwd') ?? cwdNow());
  const drifted =
    running.worktreeState !== null && actual !== null && running.worktreeState !== actual;
  const verdict: AuditVerdict = drifted ? 'error' : requested;
  const summary = drifted
    ? `${required(ctx.args, 'summary')} (감사 중 워크트리 변경 감지 — verdict 를 error 로 기록)`
    : required(ctx.args, 'summary');

  const finished = finishAudit(running, {
    verdict,
    summary,
    gates,
    cause: enumFlag(ctx.args, 'cause', FAILURE_CAUSES),
    at: new Date().toISOString(),
  });
  if (!finished.ok) return fail(finished.error);

  const seq = await appendNext(ctx.store, ctx.groupId, finished.record);
  out(
    `ok audit ${finished.record.id} seq=${seq} state=${finished.record.state} verdict=${verdict}${drifted ? ' drift=1' : ''}\n`,
  );
  return await applyAuditVerdictToGoal(ctx, finished.record);
}

/** `route` — List 항목의 경로 판정을 남긴다(ADR-0017 D1·D2·D3). 위험 태그가 있으면 complex 만 허용한다. */
async function routeCommand(ctx: Ctx): Promise<number> {
  const itemId = required(ctx.args, 'item');
  const snapshot = await ctx.store.snapshot(ctx.groupId);
  const item = snapshot.listItems.find((candidate) => candidate.id === itemId);
  if (item === undefined) return fail(`List 항목을 찾을 수 없습니다: ${itemId}`);

  const path = enumFlag(ctx.args, 'path', ROUTE_PATHS);
  // validateUsage 가 이미 막지만, 여기서 null 이면 상태 오류(1)가 아니라 사용법 오류(2)로 남긴다.
  if (path === null) return usageFail([`--path 값이 필요합니다. 허용 값: ${ROUTE_PATHS.join('|')}`, helpLine('route')]);
  const risks = (ctx.args.flags.get('risk') ?? []) as RouteRisk[];
  const risky = riskyPathError(path, risks);
  if (risky !== null) return usageFail([risky, helpLine('route')]);

  const draft = initialRoute({
    path,
    risks,
    previous: latestRouteFor(snapshot, itemId),
    reason: required(ctx.args, 'reason'),
  });
  const seq = await ctx.store.nextSeqFor(ctx.groupId);
  const record: RouteRecord = {
    ...makeEnvelope({
      groupId: ctx.groupId,
      seq,
      type: 'route',
      at: new Date().toISOString(),
      writer: ctx.writer,
      id: one(ctx.args, 'id') ?? newRecordId('route'),
    }),
    listItemId: itemId,
    ...draft,
    krId: one(ctx.args, 'kr'),
  };
  await ctx.store.append(ctx.groupId, record);
  out(
    `ok route ${record.id} seq=${seq} item=${itemId} path=${record.path} roles=${record.roles.join(',')} trigger=${record.trigger} attempt=${record.attempt}${record.krId === null ? '' : ` kr=${record.krId}`}\n`,
  );
  return 0;
}

/** `goal submit` — 완료 주장을 접수해 Goal 을 auditing 으로 넘긴다. Audit 레코드는 audit start 가 만든다. */
async function goalSubmit(ctx: Ctx): Promise<number> {
  const id = goalIdFlag(ctx.args);
  if (id === null) throw new UsageError('goal', '--id 또는 --goal-id 값이 필요합니다');

  const snapshot = await ctx.store.snapshot(ctx.groupId);
  const goal = snapshot.goals.find((candidate) => candidate.id === id);
  if (goal === undefined) return fail(`Goal 을 찾을 수 없습니다: ${id}`);
  if (goal.status !== 'active') return fail(`완료 주장은 active Goal 만 할 수 있습니다: ${goal.status}`);
  if (goal.acceptanceCriteria.length === 0) {
    return fail('Goal 을 완료하려면 완료 조건이 하나 이상 필요합니다.');
  }

  const seq = await appendNext(ctx.store, ctx.groupId, {
    ...goal,
    status: 'auditing',
    updatedAt: new Date().toISOString(),
  });
  out(`ok goal ${goal.id} seq=${seq} status=auditing submit=1\n`);
  return 0;
}

/**
 * Audit verdict 로 Goal 상태를 옮겨 새 레코드로 덧붙인다(§52, §53).
 * 승인·거부·불가능·오류 외의 기록(진행 중·판정 없음)은 Goal 을 건드리지 않는다.
 */
/**
 * Goal·List·Loop 레코드를 CLI 한 줄로 출력한다 — `goal complete` 와 감사 정산이 같은 형식을 쓴다.
 * Loop 는 id·seq·status 만 쓰고, Goal·List 의 꼬리말은 호출부가 뜻을 알고 넘긴다.
 */
function printRecord(
  record: HarnessRecord,
  seq: number,
  tail: { goal?: string; list?: string },
): void {
  if (record.type === 'goal') {
    out(`ok goal ${record.id} seq=${seq} status=${record.status} ${tail.goal ?? ''}\n`);
  } else if (record.type === 'list_item') {
    out(`ok list ${record.id} seq=${seq} state=${record.state} ${tail.list ?? ''}\n`);
  } else if (record.type === 'loop') {
    out(`ok loop ${record.id} seq=${seq} status=${record.status}\n`);
  }
}

/** 정산이 만든 List 항목의 꼬리말 — 닫힘·다음 항목·보완 항목을 구분한다. */
function listTail(record: ListItemRecord, complementId: string): string {
  if (record.completedAt !== null) return 'closed=yes';
  if (record.state === 'active') return 'activated=yes';
  return `complement=${complementId}`;
}

async function applyAuditVerdictToGoal(ctx: Ctx, audit: AuditRecord): Promise<number> {
  if (audit.state !== 'finished' || audit.verdict === null) return 0;

  const snapshot = await ctx.store.snapshot(ctx.groupId);
  const goal = snapshot.goals.find((candidate) => candidate.id === audit.goalId);
  // 감사 대상 Goal 이 아카이브/외부 정리로 사라졌으면 상태를 옮길 대상이 없다.
  if (goal === undefined) return 0;

  const at = new Date().toISOString();
  const settled = settleAudit(snapshot, audit, at, {
    routeId: newRecordId('route'),
    complementItemId: newRecordId('item'),
  });
  if (settled.records.length === 0) return 0;

  // 위키 원인 재라우팅은 KR 을 먼저 만든다(D10). 프로젝트를 못 찾으면 krId 없이 기록하고 경고만 남긴다.
  let krId: string | null = null;
  if (settled.needsKr) {
    const projectId = await projectIdOfGroup(ctx.dataDir, ctx.groupId);
    const projectFolder = projectId === null ? null : await projectFolderOfGroup(ctx.dataDir, ctx.groupId);
    if (projectId === null || projectFolder === null) {
      err(`경고: 그룹의 프로젝트를 찾을 수 없어 KR 을 만들지 않았습니다: ${ctx.groupId}
`);
    } else {
      const groupFolder = await groupFolderOf(ctx.dataDir, ctx.groupId);
      const repos = await wikiReposOf(ctx.dataDir, projectId);
      if (!groupFolder.ok || !repos.ok) {
        err(`경고: 그룹 위키를 찾을 수 없어 KR 을 만들지 않았습니다: ${ctx.groupId}\n`);
      } else {
        const store = wikiStoreFor(groupWikiDir(groupFolder.folder), 'group', repos.repos, wikiDir(projectFolder));
        const request = await store.request(
          {
            question: audit.evidenceSummary ?? audit.report ?? '',
            reason: `감사 실패 원인: 위키 공백 (${audit.goalId})`,
            scope: [],
          },
          { sessionId: audit.writer, role: 'auditor' },
        );
        if (!request.ok) {
          err(`경고: KR 을 만들지 못했습니다: ${request.error}\n`);
        } else {
          krId = request.value.id;
          out(`ok request ${request.value.id}\n`);
        }
      }
    }
  }

  const owner =
    snapshot.listItems.find((item) => item.id === goal.parentListItemId) ??
    snapshot.listItems.find((item) => item.childGoalIds.includes(goal.id)) ??
    null;

  for (const draft of settled.records) {
    const record = draft.type === 'route' && krId !== null ? { ...draft, krId } : draft;
    const seq = await appendNext(ctx.store, ctx.groupId, record);
    printRecord(record, seq, {
      goal: `pause=${record.type === 'goal' ? record.pauseReason ?? 'none' : 'none'} verdict=${audit.verdict}`,
      list: record.type === 'list_item' ? listTail(record, owner?.id ?? '') : '',
    });
    if (record.type === 'route') {
      out(
        `ok route ${record.id} seq=${seq} item=${record.listItemId} path=${record.path} roles=${record.roles.join(',')} trigger=${record.trigger}${record.krId === null ? '' : ` kr=${record.krId}`}
`,
      );
    }
  }
  if (settled.completion.reason !== null) {
    out(`incomplete goal ${audit.goalId} reason=${settled.completion.reason}
`);
  }
  return 0;
}

/** `audit` 한 번에 기록 — 판정이 있으면 Goal 전이 레코드까지 덧붙인다(§52, §53, §57). */
async function auditDirect(ctx: Ctx): Promise<number> {
  const seq = await ctx.store.nextSeqFor(ctx.groupId);
  const record = build(ctx.args, {
    groupId: ctx.groupId,
    seq,
    writer: ctx.writer,
    id: one(ctx.args, 'id') ?? newRecordId('audit'),
  });
  if (record.type !== 'audit') return fail('audit 명령이 Audit 레코드를 만들지 못했습니다.');

  await ctx.store.append(ctx.groupId, record);
  out(
    `ok audit ${record.id} seq=${record.seq} verdict=${record.verdict ?? 'none'}\n`,
  );
  return await applyAuditVerdictToGoal(ctx, record);
}

function findLoop(
  loops: readonly LoopRecord[],
  loopId: string | null,
  goalId: string | null,
): LoopRecord | null {
  if (loopId !== null) {
    for (const loop of loops) {
      if (loop.id === loopId) return loop;
    }
    return null;
  }

  let latest: LoopRecord | null = null;
  for (const loop of loops) {
    if (goalId !== null && loop.goalId !== goalId) continue;
    if (latest === null || loop.seq >= latest.seq) latest = loop;
  }
  return latest;
}

function boundStopReason(code: 'max' | 'time' | 'tokens' | null): LoopStopReason {
  if (code === 'time') return 'time_limit';
  if (code === 'tokens') return 'token_limit';
  return 'max_iterations';
}

/**
 * `loop measure` — 측정값을 기록하고 상한·목표 도달이면 Loop 와 Goal 을 함께 전이시킨다(§10.3, §57).
 * 이미 감사 대기·중지된 Loop 는 측정값만 기록하고 전이를 반복하지 않는다.
 */
async function loopMeasure(ctx: Ctx): Promise<number> {
  const loopId = one(ctx.args, 'loop') ?? one(ctx.args, 'loop-id') ?? one(ctx.args, 'id');
  const goalId = one(ctx.args, 'goal');
  if (loopId === null && goalId === null) throw new UsageError('loop', '--loop 또는 --goal 값이 필요합니다');
  if (one(ctx.args, 'value') === null) throw new UsageError('loop', '--value 값이 필요합니다');

  const snapshot = await ctx.store.snapshot(ctx.groupId);
  const loop = findLoop(snapshot.loops, loopId, goalId);
  if (loop === null) return fail('대상 Loop 을 찾을 수 없습니다. --loop 또는 --goal 값을 확인하세요.');

  const measured = recordMeasurement(loop, {
    value: num(ctx.args, 'value', 0),
    exitCode: num(ctx.args, 'exit-code', 0),
    stderr: one(ctx.args, 'stderr') ?? undefined,
    at: new Date().toISOString(),
  });
  if (!measured.ok) return fail(measured.error);

  const bound = loopBoundReached(measured.record);
  const outcome = loopOutcome(measured.record, []).outcome;
  const goal = snapshot.goals.find((candidate) => candidate.id === measured.record.goalId) ?? null;
  const settled =
    measured.record.status === 'stopped' ||
    measured.record.status === 'done' ||
    measured.record.pauseKind === 'audit';

  // 상한·목표 도달은 Loop 와 Goal 을 함께 전이시키고 두 레코드를 덧붙인다(§57).
  if (goal !== null && !settled && (outcome === 'goal' || outcome === 'bounds')) {
    const transition = onLoopOutcome(measured.record, outcome, goal);
    const loopSeq = await appendNext(ctx.store, ctx.groupId, transition.loop);
    out(
      `ok loop ${transition.loop.id} seq=${loopSeq} status=${transition.loop.status} outcome=${outcome}\n`,
    );

    // 완료·중단된 Goal 은 전이시키지 않으므로 바뀐 경우에만 덧붙인다.
    if (transition.goal !== goal) {
      const goalSeq = await appendNext(ctx.store, ctx.groupId, transition.goal);
      out(
        `ok goal ${transition.goal.id} seq=${goalSeq} status=${transition.goal.status} pause=${transition.goal.pauseReason ?? 'none'}\n`,
      );
    }
    return 0;
  }

  // 상한 도달도 Goal 을 멈춘다 — Loop 만 세우고 Goal 을 계속 돌리면 작업자가 남아 있는 상태가 된다(§57).
  if (bound.reached && goal !== null) {
    const transition = onLoopOutcome(measured.record, 'bounds', goal);
    const loopSeq = await appendNext(ctx.store, ctx.groupId, transition.loop);
    out(
      `ok loop ${transition.loop.id} seq=${loopSeq} status=${transition.loop.status} outcome=bounds\n`,
    );
    if (transition.goal !== goal) {
      const goalSeq = await appendNext(ctx.store, ctx.groupId, transition.goal);
      out(
        `ok goal ${transition.goal.id} seq=${goalSeq} status=${transition.goal.status} pause=${transition.goal.pauseReason ?? 'none'}\n`,
      );
    }
    return 0;
  }

  const finished: LoopResult = bound.reached
    ? stopLoop(measured.record, { reason: boundStopReason(bound.code) })
    : measured;
  if (!finished.ok) return fail(finished.error);

  const seq = await appendNext(ctx.store, ctx.groupId, finished.record);
  out(
    `ok loop ${finished.record.id} seq=${seq} status=${finished.record.status} bound=${bound.code ?? 'none'}
`,
  );
  return 0;
}

/**
 * 도움말 요청 판정은 파싱 결과로 한다 — `-h` 가 플래그 값으로 쓰인 `say --text -h` 는 도움말이 아니다.
 * `--help` 는 `--` 로 시작해 값이 될 수 없으므로 플래그 키 존재만 본다.
 */
/**
 * `wiki` 하위 명령(ADR-0016). 페이지 파일·색인·요청은 wiki/store.ts 가 쓰고, 이 함수는 CLI 입력을 계약 값으로
 * 좁히고 결과를 정해진 출력으로 옮긴다. 쓰기권한 거부는 exit 1(상태 오류), 경로·값 오류는 이미 validateUsage 가
 * exit 2 로 걸렀다.
 */
function wikiActor(writer: string): Actor {
  const env = envNow();
  const role = (env['GRAPH_PI_ROLE'] ?? '').trim();
  const sessionId = (env['GRAPH_PI_SESSION_ID'] ?? '').trim() || writer;
  return { sessionId, role: role === '' ? 'knowledge' : role };
}

function wikiFail(result: { ok: false; error: string; code?: 1 | 2 }): number {
  return result.code === 2 ? usageFail([result.error, helpLine('wiki')]) : fail(result.error);
}

async function wikiReposOf(
  dataDir: string,
  projectId: string,
): Promise<{ ok: true; repos: RepoRef[] } | { ok: false; error: string }> {
  const found = await projectReposOf(dataDir, projectId);
  if (!found.ok) return found;
  const keys = repoKeys(found.repos.map((path) => ({ path })));
  return { ok: true, repos: [...keys.entries()].map(([key, path]) => ({ key, path })) };
}

function wikiStoreFor(dir: string, scope: 'root' | 'group', repos: RepoRef[], rootDirPath?: string): WikiStore {
  const base = {
    dir,
    scope,
    repos,
    git: createGitRunner(),
    embedder: async () => {
      const opened = await openEmbedder(modelsDir());
      if (opened.ok) return opened.embedder;
      if (opened.reason === 'model-error') throw new Error(opened.error);
      return null;
    },
  };
  return createWikiStore(rootDirPath === undefined ? base : { ...base, rootDir: rootDirPath });
}

type WikiStores =
  | { ok: true; root: WikiStore; group: WikiStore | null; repos: RepoRef[] }
  | { ok: false; error: string };

async function wikiStoresOf(
  dataDir: string,
  projectId: string,
  projectFolder: string,
  groupId: string | null,
): Promise<WikiStores> {
  const repos = await wikiReposOf(dataDir, projectId);
  if (!repos.ok) return repos;
  const root = wikiStoreFor(wikiDir(projectFolder), 'root', repos.repos);
  if (groupId === null) return { ok: true, root, group: null, repos: repos.repos };
  const owner = await projectIdOfGroup(dataDir, groupId);
  const folder = await groupFolderOf(dataDir, groupId);
  if (owner !== projectId || !folder.ok) return { ok: false, error: `그룹을 찾을 수 없습니다: ${groupId}` };
  const group = wikiStoreFor(groupWikiDir(folder.folder), 'group', repos.repos, wikiDir(projectFolder));
  return { ok: true, root, group, repos: repos.repos };
}

async function notifyRootKr(
  projectStore: HarnessStore,
  projectId: string,
  writer: string,
  ids: string[],
): Promise<boolean> {
  try {
    const seq = await projectStore.nextSeqFor(projectId);
    const now = new Date().toISOString();
    const record: AgentMessageRecord = {
      ...makeEnvelope({
        type: 'message',
        projectId,
        seq,
        writer,
        id: `say-${Date.now().toString(36)}`,
        at: now,
      }),
      fromSessionId: writer,
      toSessionId: botSessionName(SESSION_ROLE_LABELS.knowledge),
      body: `Root KR ${ids.join(', ')}`,
      status: 'pending',
      createdAt: now,
      deliveredAt: null,
      failureReason: null,
      resumeAttempted: false,
    };
    await projectStore.append(projectId, record);
    return true;
  } catch {
    return false;
  }
}

async function wikiCommand(input: {
  dataDir: string;
  projectId: string;
  projectFolder: string;
  args: Args;
  writer: string;
  projectStore: HarnessStore;
}): Promise<number> {
  const { dataDir, projectId, projectFolder, args, writer } = input;
  const sub = args.positionals[0] ?? '';
  const actor = wikiActor(writer);
  const flagGroup = one(args, 'group');
  const groupId = sub === 'reflected' || sub === 'status' ? null : flagGroup;
  const stores = await wikiStoresOf(dataDir, projectId, projectFolder, groupId);
  if (!stores.ok) return fail(stores.error);
  const target = groupId === null ? stores.root : stores.group;
  if (target === null) return fail(`그룹을 찾을 수 없습니다: ${groupId ?? ''}`);
  const page = one(args, 'page') ?? '';

  switch (sub) {
    case 'search': {
      const query = required(args, 'query');
      const limit = num(args, 'limit', 10);
      const kind = one(args, 'kind') ?? undefined;
      const includeArchived = args.flags.has('all');
      const parts: { label: 'group' | 'root'; store: WikiStore }[] = [];
      if (groupId !== null && stores.group !== null) parts.push({ label: 'group', store: stores.group });
      parts.push({ label: 'root', store: stores.root });
      let hits = 0;
      let mode: 'hybrid' | 'keyword' = 'hybrid';
      let reason: string | undefined;
      let detail: string | undefined;
      for (const part of parts) {
        const result = await part.store.search(query, {
          ...(kind === undefined ? {} : { kind }),
          limit,
          includeArchived,
        });
        if (!result.ok) return wikiFail(result);
        hits += result.value.hits.length;
        if (result.value.mode === 'keyword') {
          mode = 'keyword';
          if (reason === undefined) reason = result.value.reason;
          if (detail === undefined) detail = result.value.error;
        }
        for (const hit of result.value.hits) {
          out(
            `${part.label}\t${hit.slug}\t${hit.kind}\t${hit.status}\t${hit.freshness.state}\t${hit.title}\t${hit.summary}\n`,
          );
        }
      }
      if (mode === 'keyword' && reason === 'model-error' && detail !== undefined) {
        err(`${detail}\n`);
      }
      out(`ok search hits=${hits} mode=${mode}${reason === undefined ? '' : ` reason=${reason}`}\n`);
      return 0;
    }
    case 'read': {
      const result = await target.read(page);
      if (!result.ok) return wikiFail(result);
      const read = result.value;
      const lines = [
        `page: ${read.page.slug}`,
        `wiki: ${groupId === null ? 'root' : `group ${groupId}`}`,
        `kind: ${read.page.kind}`,
        `status: ${read.page.status}`,
        `revision: ${read.page.revision}`,
        `freshness: ${read.freshness.state}`,
      ];
      if (read.freshness.state === 'stale') {
        for (const reason of read.freshness.reasons) {
          lines.push(`stale: ${reason.name} ${reason.repoKey}@${reason.branch}:${reason.path}`);
        }
      }
      lines.push(
        `backlinks: ${read.backlinks.length === 0 ? '-' : read.backlinks.join(', ')}`,
        `amends: ${read.page.amends.length === 0 ? '-' : read.page.amends.join(', ')}`,
        '---',
        read.page.body,
        '',
      );
      out(lines.join('\n'));
      return 0;
    }
    case 'template': {
      const kind = required(args, 'kind');
      if (!isWikiKind(kind)) return usageFail([`모르는 위키 kind 입니다: ${kind}`, helpLine('wiki')]);
      out(renderTemplate(kind));
      return 0;
    }
    case 'write': {
      const status = one(args, 'status');
      const result = await target.write(
        {
          slug: page,
          baseRevision: num(args, 'base-revision', 0),
          title: required(args, 'title'),
          kind: required(args, 'kind'),
          summary: required(args, 'summary'),
          body: readFileSync(required(args, 'body-file'), 'utf8'),
          ...(status === 'verified' || status === 'draft' ? { status } : {}),
          anchors: args.flags.get('anchor') ?? [],
          supersedes: args.flags.get('supersedes') ?? [],
          amends: args.flags.get('amends') ?? [],
          kr: one(args, 'kr'),
          reason: required(args, 'reason'),
        },
        actor,
      );
      if (!result.ok) return wikiFail(result);
      out(`ok wiki ${result.value.slug} rev=${result.value.revision}\n`);
      for (const warning of result.value.warnings) {
        out(`warn\t${warning.rule}\t${warning.detail}\n`);
      }
      for (const note of result.value.notes) out(`note: ${note}\n`);
      return 0;
    }
    case 'archive': {
      const result = await target.archive(
        {
          slug: page,
          baseRevision: num(args, 'base-revision', 0),
          reason: required(args, 'reason'),
        },
        actor,
      );
      if (!result.ok) return wikiFail(result);
      out(`ok archive ${result.value.slug} rev=${result.value.revision}\n`);
      for (const note of result.value.notes) out(`note: ${note}\n`);
      return 0;
    }
    case 'history': {
      const result = await target.history(page);
      if (!result.ok) return wikiFail(result);
      for (const entry of result.value) {
        out(`${entry.rev}\t${entry.at}\t${entry.by}\t${entry.reason}\n`);
      }
      return 0;
    }
    case 'request': {
      const requestPage = one(args, 'page');
      const result = await target.request(
        {
          question: required(args, 'question'),
          reason: required(args, 'reason'),
          scope: args.flags.get('scope') ?? [],
          ...(requestPage === null ? {} : { page: requestPage }),
        },
        actor,
      );
      if (!result.ok) return wikiFail(result);
      out(`ok request ${result.value.id}${result.value.duplicate ? ' duplicate' : ''}\n`);
      if (groupId === null && !result.value.duplicate) {
        const notified = await notifyRootKr(input.projectStore, projectId, actor.sessionId, [result.value.id]);
        if (!notified) out('note: 지식 관리자에게 알리지 못했습니다\n');
      }
      return 0;
    }
    case 'requests': {
      const status = one(args, 'status');
      const id = one(args, 'id');
      const filter: { status?: 'open' | 'resolved'; id?: string } = {};
      if (status === 'open' || status === 'resolved') filter.status = status;
      if (id !== null) filter.id = id;
      const result = await target.requests(filter);
      if (!result.ok) return wikiFail(result);
      for (const request of result.value) {
        out(`${request.id}\t${request.status}\t${request.requestedBy}\t${request.question}\n`);
      }
      return 0;
    }
    case 'resolve': {
      const resolvePage = one(args, 'page');
      const result = await target.resolve(
        {
          id: required(args, 'id'),
          ...(resolvePage === null ? {} : { page: resolvePage }),
          unknown: args.flags.get('unknown') ?? [],
        },
        actor,
      );
      if (!result.ok) return wikiFail(result);
      out(`ok resolve ${result.value.id} page=${result.value.page ?? '-'}\n`);
      return 0;
    }
    case 'lint': {
      const lintPage = one(args, 'page');
      const result = await target.lint(
        {
          ...(lintPage === null ? {} : { page: lintPage }),
          fileRequests: args.flags.has('file-requests'),
        },
        actor,
      );
      if (!result.ok) return wikiFail(result);
      for (const issue of result.value.issues) {
        out(`${issue.rule}\t${issue.slug}\t${issue.detail}\n`);
      }
      if (args.flags.has('file-requests')) {
        out(`ok lint requests=${result.value.requestsCount}\n`);
        if (groupId === null && result.value.createdRequests.length > 0) {
          const notified = await notifyRootKr(
            input.projectStore,
            projectId,
            actor.sessionId,
            result.value.createdRequests,
          );
          if (!notified) out('note: 지식 관리자에게 알리지 못했습니다\n');
        }
      } else if (result.value.issues.length === 0) {
        out('ok lint issues=0\n');
      }
      for (const note of result.value.notes) out(`note: ${note}\n`);
      return 0;
    }
    case 'status': {
      const pending = args.flags.has('pending');
      const result = await stores.root.status({ pending });
      if (!result.ok) return wikiFail(result);
      if (pending) {
        for (const row of result.value.pending) {
          out(`${row.groupId}\t${row.name}\t${row.mergedAt}\t${row.mergeHubSessionId ?? '-'}\n`);
        }
        out(`ok status pending=${result.value.pending.length}\n`);
        return 0;
      }
      for (const row of result.value.rows) {
        out(`${row.name}\t${row.label}\t${row.startedAt}\t${row.lastChange}\t${row.summary}\n`);
      }
      return 0;
    }
    case 'reflected': {
      if (flagGroup === null) return usageFail(['--group 값이 필요합니다', helpLine('wiki')]);
      const result = await stores.root.reflected(
        { groupId: flagGroup, pages: args.flags.get('pages') ?? [] },
        actor,
      );
      if (!result.ok) return wikiFail(result);
      out(`ok reflected ${result.value.groupId} pages=${result.value.pages.length}\n`);
      return 0;
    }
    default:
      return usageFail([`알 수 없는 하위 명령: ${sub}`, helpLine('wiki')]);
  }
}

function helpRequested(args: Args): boolean {
  return args.flags.has('help') || args.positionals.includes('-h');
}

function isCommand(name: string): name is (typeof COMMANDS)[number] {
  return (COMMANDS as readonly string[]).includes(name);
}

const invocationNow = (): string => invocationFor(io().argv1);

/** 모르는 명령은 오타일 수 있다 — 제안과 도움말 경로를 알려 세션이 스스로 고치게 한다(종료 코드 2 는 유지). */
function unknownCommand(command: string): number {
  err(`알 수 없는 명령: ${command}\n`);
  const hint = suggest(command, COMMANDS);
  if (hint !== null) err(`혹시 '${hint}' 인가요?\n`);
  err(`도움말: ${invocationNow()} help\n`);
  return 2;
}

async function run(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  // 도움말은 아무것도 쓰지 않는 경로다 — 그룹 검사·저장소 생성보다 먼저 끝낸다.
  if (
    args.command === '' ||
    args.command === 'help' ||
    args.command === '--help' ||
    args.command === '-h'
  ) {
    // `help -h`·`help --help` 는 대상 이름이 아니라 도움말 플래그라 개요를 보여준다.
    const target = args.positionals.find((token) => token !== '-h' && token !== '--help');
    if (target === undefined) {
      out(renderHelp(undefined, invocationNow()));
      return 0;
    }
    // `help <모르는명령>` 은 모르는 명령 호출과 같게 다룬다.
    if (!isCommand(target)) return unknownCommand(target);
    out(renderHelp(target, invocationNow()));
    return 0;
  }
  // 도움말은 기록을 남기지 않는다 — --group 이 없어도 여기서 끝난다.
  if (helpRequested(args)) {
    if (!isCommand(args.command)) return unknownCommand(args.command);
    out(renderHelp(args.command, invocationNow()));
    return 0;
  }
  if (!isCommand(args.command)) return unknownCommand(args.command);

  // 입력·사용법 오류는 저장소를 만들기 전에 exit 2 로 거부한다(무기록). 필수 플래그·숫자 형식·--check 요구도
  // 여기서 끝나므로 저장소 경로가 잘못되었거나 폴더가 없어도 입력 오류가 상태 오류(1)로 섞이지 않는다.
  const invalid = validateUsage(args);
  if (invalid !== null) return usageFail(invalid);

  const sub = args.positionals[0] ?? null;

  const dir = envNow()['GRAPH_PI_DATA_DIR'] ?? dataDir();
  const scope = scopeOf(args);

  if (scope.kind === 'project') {
    const resolved = await projectFolderOf(dir, scope.id);
    if (!resolved.ok) return fail(resolved.error);
    const projectStore = createHarnessStore({ stateFile: stateFile(rootDir(resolved.folder)), scope: 'project' });
    if (args.command === 'wiki') {
      return await wikiCommand({
        dataDir: dir,
        projectId: scope.id,
        projectFolder: resolved.folder,
        args,
        writer: writerFor(args),
        projectStore,
      });
    }
    if (args.command === 'show') {
      const view = await projectView({ dataDir: dir, projectId: scope.id, projectStore });
      if (!view.ok) return fail(view.error);
      const filter = showFilterOf(args);
      if (filter !== null) return printFiltered(view.view.snapshot, filter);
      out(`${JSON.stringify(view.view, null, 2)}
`);
      return 0;
    }
    return await projectStore.transaction(scope.id, async () =>
      appendProjectBuilt(projectStore, scope.id, args, writerFor(args)),
    );
  }

  const resolvedGroup = await groupFolderOf(dir, scope.id);
  if (!resolvedGroup.ok) return fail(resolvedGroup.error);
  const store = createHarnessStore({ stateFile: stateFile(resolvedGroup.folder) });
  const groupId = scope.id;

  if (args.command === 'show') {
    const snapshot = await store.snapshot(groupId);
    const filter = showFilterOf(args);
    if (filter !== null) return printFiltered(snapshot, filter);
    out(`${JSON.stringify(snapshot, null, 2)}\n`);
    return 0;
  }

  const ctx: Ctx = { args, store, dataDir: dir, groupId, writer: writerFor(args) };

  // 명령 하나의 읽기→판단→append 전체를 같은 프로세스·다른 프로세스에 대해 직렬화한다.
  return await store.transaction(groupId, async () => {
    // 감사 중에는 소유 세션의 쓰기를 거부한다(§10.4 읽기 전용 감사).
    const refusal = await refuseWritesWhileAuditing(ctx);
    if (refusal !== null) return fail(refusal);
    if (args.command === 'goal' && sub === 'abort') return await goalAbort(ctx);
    if (args.command === 'archive') return await archiveReport(ctx);
    if (args.command === 'goal' && sub === 'complete') return await goalComplete(ctx);
    // 완료 주장은 감사 전 단계다 — active Goal 만 auditing 으로 넘기고 감사 레코드는 만들지 않는다(ADR-0017).
    if (args.command === 'goal' && sub === 'submit') return await goalSubmit(ctx);
    // 경로 판정은 List 항목 단위 기록이다(ADR-0017 D1). 위험 태그·허용 경로 검사는 routeCommand 가 한다.
    if (args.command === 'route') return await routeCommand(ctx);
    if (args.command === 'goal' && args.flags.has('revision-bump')) return await goalRevisionBump(ctx);
    if (args.command === 'list' && sub === 'freeze') return await listFreeze(ctx);
    if (args.command === 'audit' && sub === 'finish') return await auditFinish(ctx);
    if (args.command === 'audit' && sub === 'start') {
      const gate = await auditStartGate(ctx);
      if (!gate.ok) return fail(gate.reason);
      const started = await appendBuilt(ctx);
      if (started !== 0) return started;
      // 감사가 시작되면 대상 Goal 은 읽기 전용 `auditing` 이 된다(SPEC-hub §51, §10.4).
      return await goalBeginAuditing(ctx);
    }
    // 생략된 감사도 사유와 생략 주체를 남긴다(§48, §611) — 사유 필수 검사는 validateUsage 의 필수 플래그 표가 한다.
    if (args.command === 'audit' && sub === 'skip') return await appendBuilt(ctx);
    // verdict 를 바로 받는 한 번짜리 `audit` 기록도 Goal 전이까지 연결한다(§52, §53).
    if (args.command === 'audit' && sub === null) return await auditDirect(ctx);
    if (args.command === 'loop' && sub === 'measure') return await loopMeasure(ctx);

    // 완료 조건 없는 Goal 은 감사가 판정할 근거가 없다(SPEC §10.1) — 요구 자체는 validateUsage 의 필수 플래그 표가
    // 저장소를 열기 전에(exit 2) 한다. `goal --revision-bump` 는 생성이 아니라 개정이라 --check 없이 통과한다.

    return await appendBuilt(ctx);
  });
}

export type CliOptions = {
  dataDir?: string;
  env?: Record<string, string | undefined>;
  cwd?: string;
  argv1?: string;
};

/** 도구에서 CLI 로직을 그대로 호출한다. process 출력·종료 코드를 건드리지 않고 결과만 돌려준다. */
export async function runCli(argv: string[], options: CliOptions = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const base = defaultIo();
  const captured: CliIo = {
    out: (text) => {
      stdout += text;
    },
    err: (text) => {
      stderr += text;
    },
    env: { ...base.env, ...(options.env ?? {}) },
    cwd: options.cwd ?? base.cwd,
    argv1: options.argv1 ?? base.argv1,
  };
  if (options.dataDir !== undefined) captured.env['GRAPH_PI_DATA_DIR'] = options.dataDir;
  const code = await ioStore.run(captured, async () => {
    try {
      return await run(argv);
    } catch (error: unknown) {
      // 입력·사용법 오류(필수 인자·숫자 형식)는 validateUsage 가 먼저 걸러지만, 남아 있으면 여기서도 1 이 아니라 2 로 끝낸다.
      if (error instanceof UsageError) return usageFail([error.message, helpLine(error.command)]);
      captured.err(`${error instanceof Error ? error.message : String(error)}\n`);
      return 1;
    }
  });
  return { code, stdout, stderr };
}

/** `main` 진입점. 기존 CLI 프로세스 동작(종료 코드·출력)을 유지한다. */
export function runMain(argv: string[]): void {
  runCli(argv)
    .then(({ code, stdout, stderr }) => {
      if (stdout !== '') process.stdout.write(stdout);
      if (stderr !== '') process.stderr.write(stderr);
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}

const direct = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) runMain(process.argv.slice(2));
