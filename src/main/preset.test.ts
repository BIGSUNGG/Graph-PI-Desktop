/**
 * 허브 초기 프롬프트(preset.ts) 검증. `node --test` 로 그대로 실행된다.
 * Electron·orca 를 쓰지 않으므로 순수 문자열 규칙만 확인한다.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRESET_KINDS, PRESETS, type PresetKind } from '../shared/contract/index.ts';
import {
  MANUAL_WAIT_LINE,
  botFirstPrompt,
  botSystemPrompt,
  hubFirstPrompt,
  hubSystemPrompt,
  presetInstruction,
  roleFirstPrompt,
  roleSystemPrompt,
  querierSystemPrompt,
  type BotContext,
  type HubContext,
  type QuerierContext,
  type RoleContext,
} from './preset.ts';

/** 명령 목록의 show 항목: 필터를 주면 맞는 레코드 배열만 나온다는 안내(AX-04). */
const SHOW_LINE = 'show: 현재 하네스 상태를 JSON 으로 출력한다.';
const SHOW_FILTER_NOTE = '--type <종류> --status <상태> --id <id> 를 주면 맞는 레코드 배열만 출력한다';
/** 질문 답 확인 안내 — ask 출력의 질문 id 를 `--id` 로 더하면 그 질문 하나만 나온다. */
const QUESTION_ID_NOTE = 'ask 출력 `ok question <id> seq=…` 의 질문 id 를 `--id <id>` 로 더하면 그 질문 하나만 나온다';

function makeContext(overrides: Partial<HubContext> = {}): HubContext {
  return {
    groupId: 'g_alpha1',
    groupName: '고객 온보딩',
    groupCwd: 'C:/groups/alpha',
    cliPath: 'C:/app/packages/harness/src/cli.ts',
    preset: 'feature',
    firstPrompt: '로그인·회원가입을 백엔드에 구현해.',
    mergeTarget: null,
    project: {
      projectId: 'p_nimbus',
      projectName: 'Nimbus 웹',
      hubSessionId: 'sess-hub-1',
      repos: ['C:/repos/web', 'C:/repos/api'],
    },
    ...overrides,
  };
}

/** 허브 세션이 받는 입력 전체 = 시스템 지시(--append-system-prompt) + 첫 입력(@파일). */
const hubInput = (ctx: HubContext): string => [hubSystemPrompt(ctx), hubFirstPrompt(ctx)].join('\n\n');

test('시스템 지시에 그룹 id·그룹 폴더·CLI 경로가 그대로 들어간다', () => {
  const ctx = makeContext();
  const writer = ctx.project.hubSessionId;
  const text = hubSystemPrompt(ctx);
  assert.ok(text.includes(ctx.groupId), 'groupId 누락');
  assert.ok(text.includes(ctx.groupCwd), 'groupCwd 누락');
  assert.ok(text.includes(ctx.cliPath), 'cliPath 누락');
  assert.ok(text.includes(ctx.groupName), 'groupName 누락');
  // 상태 기록은 CLI 로만: 실행 형태가 프롬프트에 보여야 한다.
  assert.ok(text.includes(`node "${ctx.cliPath}"`), 'node "<cliPath>" 실행 형태 누락');
  assert.ok(text.includes(`--group ${ctx.groupId} --writer ${writer}`), '--group/--writer <허브 세션 id> 누락');
});

test('모든 프리셋에서 예외 없이 문자열이 나오고 flow 항목이 모두 들어간다', () => {
  for (const kind of PRESET_KINDS) {
    const meta = PRESETS.find((item) => item.id === kind);
    if (meta === undefined) assert.fail(`${kind} 프리셋 메타가 없다`);
    const prompt = hubInput(makeContext({ preset: kind }));
    assert.equal(typeof prompt, 'string');
    assert.ok(prompt.length > 0, `${kind}: 빈 문자열`);
    for (const step of meta.flow) {
      assert.ok(prompt.includes(step), `${kind}: flow 항목 "${step}" 누락`);
    }
  }
});

test('firstPrompt 가 비면 "첫 요청:" 줄이 없고 Manual 대기 문구가 있다', () => {
  const prompt = hubInput(makeContext({ firstPrompt: '' }));
  assert.ok(!prompt.includes('첫 요청:'), '빈 firstPrompt 인데 "첫 요청:" 줄이 있다');
  assert.ok(prompt.includes(MANUAL_WAIT_LINE), '수동 대기 문구 누락');
  assert.ok(prompt.includes('기다'), '대기 지시 누락');
});

// 첫 요청이 비면 Manual 로 취급하고 기다리라는 줄이 나가므로 "그대로 진행한다" 는 승인 범위 문장이 함께 있으면 두 지시가 부딪친다(AX-10 5차 리뷰 낮음 3).
test('firstPrompt 가 비면 Feature·Loop 허브 입력에 승인 범위 문장이 없다(AX-10)', () => {
  for (const kind of ['feature', 'loop'] as const) {
    for (const firstPrompt of ['', '  ']) {
      const ctx = makeContext({ preset: kind, firstPrompt });
      for (const input of [hubFirstPrompt(ctx), hubInput(ctx)]) {
        assert.ok(input.includes(MANUAL_WAIT_LINE), `${kind}: 대기 문구 누락`);
        assert.ok(!input.includes('이 프리셋 흐름은') && !input.includes('그대로 진행한다'), `${kind}: 첫 요청이 비었는데 승인 범위 문장이 있다`);
      }
    }
    assert.ok(hubFirstPrompt(makeContext({ preset: kind, firstPrompt: '보안 검토' })).includes('이 프리셋 흐름은'), `${kind}: 첫 요청이 있는데 승인 범위 문장이 없다`);
  }
});

test('firstPrompt 가 있으면 "첫 요청: …" 줄이 들어가고 대기 문구는 없다', () => {
  const prompt = hubInput(makeContext({ firstPrompt: '보안·속도·확장성을 검토해.' }));
  assert.ok(prompt.includes('첫 요청: 보안·속도·확장성을 검토해.'), '첫 요청 줄 누락');
  assert.ok(!prompt.includes(MANUAL_WAIT_LINE), 'firstPrompt 가 있는데 대기 문구가 붙었다');
});

test('ask·say·command 사용법과 answered 응답 확인 방법이 들어간다', () => {
  const ctx = makeContext();
  const text = hubSystemPrompt(ctx);
  assert.ok(text.includes('--question'), 'ask --question 누락');
  assert.ok(text.includes('--option'), 'ask --option 누락');
  assert.ok(text.includes('--multi'), 'ask --multi 누락');
  assert.ok(text.includes('--from') && text.includes('--to'), 'say --from/--to 누락');
  assert.ok(
    text.includes('remove-worktree') &&
      text.includes('rename-worktree') &&
      text.includes('remove-session') &&
      text.includes('rename-session'),
    'command --action 목록 누락',
  );
  assert.ok(
    text.includes(`node "${ctx.cliPath}" show --group ${ctx.groupId} --type question --status answered`),
    '답변 확인은 show 필터(--type question --status answered) 로 안내해야 한다',
  );
  assert.ok(text.includes(SHOW_LINE) && text.includes(SHOW_FILTER_NOTE), '명령 목록의 show 에 필터(--type·--status·--id) 안내가 있어야 한다');
  assert.ok(text.includes(QUESTION_ID_NOTE), '질문 하나만 보려면 ask 출력의 질문 id 를 --id 로 더하라고 안내해야 한다');
  assert.ok(text.includes('answer'), 'answer 필드 안내 누락');
  assert.ok(!text.includes('orca worktree create'), 'orca worktree create 안내가 들어 있다(세션·워크트리는 create-session 으로만 만든다)');
  assert.ok(text.includes('중복 생성하지 않는다'), '중복 질문 금지 안내 누락');
});

test('presetInstruction 은 프리셋마다 비어 있지 않은 지시 배열을 돌려준다', () => {
  for (const kind of PRESET_KINDS) {
    const lines = presetInstruction(kind);
    assert.ok(Array.isArray(lines), `${kind}: 배열이 아니다`);
    assert.ok(lines.length > 0, `${kind}: 빈 배열`);
    for (const line of lines) assert.ok(line.trim() !== '', `${kind}: 빈 지시문`);
  }
  const kinds: PresetKind[] = [...PRESET_KINDS];
  assert.deepEqual(kinds, ['feature', 'loop', 'manual', 'merge']);
});

// ---- 허브·봇·역할 세션 지시문(SPEC-bots 지시문 요건). 전문 스냅샷이 아니라 핵심 계약 문장만 includes 로 고정한다. ----

function makeBot(overrides: Partial<BotContext> = {}): BotContext {
  return {
    projectId: 'p_nimbus',
    projectName: 'Nimbus 웹',
    projectFolder: 'C:/workspaces/nimbus-web',
    repos: ['C:/repos/web', 'C:/repos/api'],
    cliPath: 'C:/app/packages/harness/src/cli.ts',
    sessionId: 'bot-session-1',
    ...overrides,
  };
}

function makeRole(overrides: Partial<RoleContext> = {}): RoleContext {
  return {
    role: 'implementer',
    projectId: 'p_nimbus',
    groupId: 'g_alpha1',
    groupName: '고객 온보딩',
    displayName: '구현자2',
    hubSessionId: 'sess-hub-1',
    sessionId: 'role-session-1',
    cliPath: 'C:/app/packages/harness/src/cli.ts',
    ...overrides,
  };
}

test('허브 지시문에는 orca worktree create 가 없고 create-session 안내가 있다', () => {
  for (const kind of PRESET_KINDS) {
    const prompt = hubInput(makeContext({ preset: kind }));
    assert.ok(!prompt.includes('orca worktree create'), `${kind}: orca worktree create 가 들어 있다`);
    assert.ok(prompt.includes('--action create-session'), `${kind}: create-session 안내 누락`);
  }
  const text = hubSystemPrompt(makeContext());
  for (const part of ['--role planner|architect|implementer|senior|reviewer|knowledge', '--repo', '--target', '--prompt', 'session=<id> name=<표시 이름> worktree=<id>']) {
    assert.ok(text.includes(part), `create-session 항목 누락: ${part}`);
  }
  for (const repo of ['C:/repos/web', 'C:/repos/api']) assert.ok(text.includes(repo), `프로젝트 저장소 목록 누락: ${repo}`);
  assert.ok(text.includes('show --group g_alpha1 --type question --status answered'), '프로젝트 허브의 답변 확인은 show 필터로 안내해야 한다');
  assert.ok(text.includes(SHOW_LINE) && text.includes(SHOW_FILTER_NOTE), '프로젝트 허브의 명령 목록 show 에도 필터 안내가 있어야 한다');
  assert.ok(text.includes(QUESTION_ID_NOTE), '프로젝트 허브도 질문 하나만 보려면 --id 를 더하라고 안내해야 한다');
  assert.ok(text.includes('show --group g_alpha1 --type command 가 내는 command 레코드 배열의 result'), '세션 생성 결과는 show --type command 필터로 확인하게 안내해야 한다');
  assert.ok(!text.includes('show 의 command 레코드 result'), '전체 JSON 에서 command 레코드를 찾게 하는 옛 안내가 남았다');
});

test('허브 지시문에는 도구 제한·say 의무·병합 규칙·결정 23 문장이 있다', () => {
  const text = hubSystemPrompt(makeContext());
  assert.ok(text.includes('`read`·`edit`·`write` 도구는 앱이 막아 두었다'), '도구 제한 안내 누락');
  assert.ok(text.includes('bash 로 파일을 읽고 쓰는 방법으로 이 제한을 우회하지 않는다'), '우회 금지 누락');
  assert.ok(text.includes('say --to 사용자'), 'say --to 사용자 의무 누락');
  assert.ok(text.includes('say --to Bot'), 'say --to Bot 안내 누락');
  assert.ok(text.includes('git merge --abort'), '충돌 시 병합 중단 안내 누락');
  assert.ok(text.includes('사용자가 요청했거나 승인한 뒤에만'), '병합 조건 누락');
  assert.ok(text.includes('커밋하지 않은 변경이 있는 워크트리도 네가 판단해서 지울 수 있다'), '결정 23 문장 누락');
  assert.ok(text.includes('--writer sess-hub-1'), '허브 세션 id writer 누락');
  assert.ok(text.includes('--project p_nimbus'), '--project 범위 누락');
  assert.ok(text.includes('고객-온보딩/허브'), '공백 → - 이름 규칙 예시 누락');
});

test('허브는 정리 전에 묻지 않는다: 결정 23 문장과 "ask 로 묻는다" 정리 규칙이 함께 있지 않다(검토 04c R-05)', () => {
  const hub = hubSystemPrompt(makeContext());
  assert.ok(hub.includes('사용자 확인은 따로 받지 않는다'));
  assert.ok(!hub.includes('정리(삭제)는 하기 전에'), '허브 지시문에 정리 전 질문 규칙이 남아 있다');
  // 봇은 정리를 직접 하지 않고 사용자에게 먼저 묻는다.
  assert.ok(botSystemPrompt(makeBot()).includes('정리(삭제)는 하기 전에 `ask` 로 묻는다'));
});

test('봇·허브·역할 세션 지시문에는 명령 인자 따옴표 규칙이 있다(검토 04c R-13, AX-10)', () => {
  for (const text of [botSystemPrompt(makeBot()), hubSystemPrompt(makeContext()), roleSystemPrompt(makeRole())]) {
    assert.ok(text.includes('명령 인자(--text·--prompt·--value 등)는 큰따옴표로 감싼다'), '따옴표 규칙 누락');
    assert.ok(text.includes('셸이 해석해 내용이 달라진다'), '이유 누락');
  }
});

test('hubFirstPrompt 는 프리셋 지시 + 첫 요청이고 시스템 지시는 담지 않는다', () => {
  for (const ctx of [makeContext({ preset: 'loop', firstPrompt: '보안 검토' }), makeContext({ firstPrompt: '' })]) {
    const first = hubFirstPrompt(ctx);
    assert.ok(!first.includes(hubSystemPrompt(ctx)), '첫 입력에 시스템 지시가 섞였다');
    assert.ok(first.includes(ctx.firstPrompt.trim() === '' ? MANUAL_WAIT_LINE : `첫 요청: ${ctx.firstPrompt}`));
  }
  const loop = hubFirstPrompt(makeContext({ preset: 'loop', firstPrompt: '보안 검토' }));
  for (const line of presetInstruction('loop')) assert.ok(loop.includes(line), `프리셋 지시 누락: ${line}`);
});

// AX-10 시나리오 5회차: 허브가 ask 로 '개선 범위' 를 물었고 추천안 '보고서만' 이 답으로 기록되자 Loop 6개·워크트리 생성을 '승인 범위 밖' 이라며 멈췄다(사용자 결정 2026-12-08).
test('Feature·Loop 허브 첫 입력에는 프리셋 흐름이 승인 범위라는 문장이 있고 Manual 에는 없다(AX-10)', () => {
  const scope = /이 프리셋 흐름은[^\n]*/;
  for (const kind of ['feature', 'loop'] as const) {
    const ctx = makeContext({ preset: kind });
    for (const input of [hubFirstPrompt(ctx), hubInput(ctx)]) {
      const line = scope.exec(input)?.[0] ?? '';
      assert.ok(line.includes('승인 범위다'), `${kind}: 승인 범위 문장 누락`);
      assert.ok(line.includes('Loop 6개·워크트리·세션 생성') && line.includes('ask 로 묻지 않고 그대로 진행한다'), `${kind}: 생성 단계를 묻지 않는다는 뜻 누락`);
      assert.ok(line.includes('흐름이 정하지 않은 것만 ask 로 묻는다'), `${kind}: 정해지지 않은 것만 묻는다는 뜻 누락`);
      assert.ok(!/["`$!]/.test(line), `${kind}: 문장에 셸이 해석하는 글자가 있다`);
    }
    // 승인 범위 문장은 `따라야 할 흐름:` 줄 바로 다음이다(생성 단계 줄보다 앞).
    const lines = presetInstruction(kind);
    const flowAt = lines.findIndex((text) => text.startsWith('따라야 할 흐름:'));
    const scopeAt = lines.findIndex((text) => text.startsWith('이 프리셋 흐름은'));
    assert.ok(flowAt >= 0 && scopeAt >= 0, `${kind}: 흐름 줄 또는 승인 범위 문장 누락`);
    assert.equal(scopeAt - flowAt, 1, `${kind}: 승인 범위 문장이 흐름 줄 바로 다음이 아니다`);
  }
  const manual = makeContext({ preset: 'manual' });
  assert.ok(!scope.test(hubFirstPrompt(manual)) && !scope.test(hubInput(manual)), 'Manual 에 승인 범위 문장이 있다');
});

test('허브 지시문은 Router 절에서 경로를 먼저 기록하고 그 roles 로만 세션을 만들게 한다', () => {
  const text = hubSystemPrompt(makeContext());
  for (const part of [
    '## 경로 판정(Router)',
    'route --group g_alpha1',
    '--item <항목 id> --path simple|normal|complex',
    'create-session --role planner|architect|implementer|senior|reviewer|knowledge|merger --item <항목 id>',
    'goal --session <세션 id> --parent-list-item <항목 id>',
    'goal submit --id <goalId>',
    'show --type route',
    'retry',
    'promote',
    'blocked',
  ]) {
    assert.ok(text.includes(part), `Router 절 누락: ${part}`);
  }
  assert.ok(!text.includes('goal complete --id'), '허브가 완료를 직접 확정하는 옛 안내가 남았다');
  assert.ok(text.includes('복잡: planner, architect, implementer, reviewer'), '복잡 경로 역할 목록 누락');
});

test('설계자·시니어·리뷰어 지시문에는 하는 일과 앱이 막는 도구가 있다', () => {
  const architect = roleSystemPrompt(makeRole({ role: 'architect', artifactDir: 'C:/data/groups/g_alpha1/artifacts/item-1' }));
  assert.ok(architect.includes('DESIGN.md·TASKS.md'), '설계자 산출물 안내 누락');
  assert.ok(architect.includes('앱이 막는 도구: 산출물 폴더 밖의 write·edit.'), '설계자 도구 제한 안내 누락');
  const senior = roleSystemPrompt(makeRole({ role: 'senior' }));
  assert.ok(senior.includes('이전 실패 감사 요약'), '시니어가 이전 실패를 읽는 안내 누락');
  const reviewer = roleSystemPrompt(makeRole({ role: 'reviewer' }));
  assert.ok(reviewer.includes('say 로 허브에 적는다'), '리뷰어 say 보고 안내 누락');
  assert.ok(reviewer.includes('앱이 막는 도구: edit·write.'), '리뷰어 도구 제한 안내 누락');
  const planner = roleSystemPrompt(makeRole({ role: 'planner' }));
  assert.ok(planner.includes('PRD.md'), '기획자 PRD 안내 누락');
});

test('지식 관리자 지시문은 scratch 폴더의 본문 파일을 쓴다', () => {
  const text = roleSystemPrompt(makeRole({ role: 'knowledge', scratchDir: 'C:/data/scratch' }));
  assert.ok(text.includes('C:/data/scratch/role-session-1-wiki-body.md'), 'scratch 본문 파일 경로 누락');
  assert.ok(text.includes('앱이 막는 도구: scratch 폴더 밖의 write·edit.'), '지식 관리자 도구 제한 안내 누락');
});

test('허브의 프리셋 지시는 create-session 으로 세션을 만든다', () => {
  for (const kind of ['feature', 'loop'] as const) {
    const lines = presetInstruction(kind).join('\n');
    assert.ok(lines.includes('create-session'), `${kind}: create-session 안내 누락`);
    assert.ok(!lines.includes('orca worktree create'), `${kind}: orca worktree create 가 들어 있다`);
    assert.ok(!lines.includes('`show` 의 command 레코드'), `${kind}: 전체 JSON 에서 command 레코드를 찾게 하는 옛 안내가 남았다`);
  }
  assert.ok(
    presetInstruction('feature').join('\n').includes('`show --group <groupId> --type command` 가 내는 command 레코드의 result'),
    'feature 단계 2 는 세션·워크트리 확인을 show --type command 필터로 안내해야 한다',
  );
  assert.ok(!presetInstruction('manual').join('\n').includes('orca worktree create'));
});

// AX-10: `loop` 는 생성할 때 `--goal` 이 필수다. 하위 Goal 을 먼저 만들게 하지 않으면 허브가 붙일 Goal id 가 없다. 문구 전체가 아니라 순서·소유 계약만 고정한다.
test('Loop 프리셋 지시문은 하위 Goal(--parent-goal)을 먼저 만들고 그 하위 Goal id 로 loop --goal 을 만들게 한다(AX-10)', () => {
  const text = presetInstruction('loop').join('\n');
  const parentAt = text.indexOf('--parent-goal <허브 Goal id>');
  const loopAt = text.search(/loop (--session <세션 id> )?--goal <하위 Goal id>/);
  assert.ok(parentAt >= 0, '--parent-goal <허브 Goal id> 안내 누락');
  assert.ok(loopAt >= 0, 'Loop 를 하위 Goal id(--goal <하위 Goal id>)에 붙이는 안내 누락');
  assert.ok(parentAt < loopAt, '하위 Goal(--parent-goal)이 loop --goal 보다 먼저여야 한다');
});

test('Loop 지시문은 세션을 먼저 만들고 하위 Goal·Loop 를 그 세션 소유로 만든다(AX-10, 결정 1)', () => {
  const text = presetInstruction('loop').join('\n');
  const sessionAt = text.indexOf('command --action create-session');
  const goalAt = text.indexOf('goal --session <세션 id> --parent-goal <허브 Goal id>');
  const loopAt = text.indexOf('loop --session <세션 id> --goal <하위 Goal id>');
  assert.ok(sessionAt >= 0 && goalAt >= 0 && loopAt >= 0, '세션 소유 하위 Goal·Loop 안내 누락');
  assert.ok(sessionAt < goalAt && goalAt < loopAt, 'create-session → 하위 Goal → Loop 순서여야 한다');
  // command 는 pending 으로 시작해 앱이 처리한 뒤 result 가 채워진다 — 출력 id 로 그 command 하나를 조회하고 pending 이면 기다리게 한다.
  const showAt = text.indexOf('show --group <그룹 id> --type command --id <command id>');
  assert.ok(showAt >= 0, 'command id 로 조회하는 안내 누락');
  assert.ok(sessionAt < showAt && showAt < goalAt, 'create-session 결과 조회가 하위 Goal 생성보다 먼저여야 한다');
  assert.ok(/status 가 pending 이면 [^.]*기다/.test(text), 'pending 이면 기다리라는 안내 누락');
  assert.ok(text.includes('say --to <세션 id>'), '세션에 하위 Goal id·Loop id 를 say 로 넘기는 안내 누락');
});

test('Loop 세션 규칙은 loop measure 의 --group·--value 와 허브 보고를 시키고 goal complete·audit 판정은 직접 하지 않게 하며 셸에서 깨질 글자가 없다(AX-10)', () => {
  const text = presetInstruction('loop').join('\n');
  // 세션 규칙은 허브가 세션에 보내는 --text·--prompt 에 그대로 넣는 한 문장이다(문장 끝은 줄 끝).
  const rule = /세션 규칙: [^\n]*/.exec(text)?.[0] ?? '';
  assert.ok(rule.includes('loop measure --group <그룹 id> --loop <Loop id> --value <측정값>'), 'loop measure 안내 누락');
  assert.ok(rule.includes('허브에 say 로 보고한다'), '허브 보고 안내 누락');
  assert.ok(rule.includes('goal complete 와 audit 판정은 직접 하지 않는다'), 'goal complete·audit 직접 금지 문장 누락');
  assert.ok(!rule.includes('goal complete --group'), '세션이 goal complete 를 직접 하게 한다(승인 기록이 없어 거부된다)');
  assert.ok(!rule.includes('audit start') && !rule.includes('audit finish'), '세션이 audit 를 직접 하게 한다');
  assert.ok(!/["`$!]/.test(rule), '세션 규칙에 셸이 해석하는 글자가 있다');
});

// 완료 판정은 앱이 띄우는 감사 에이전트만 한다(SPEC-hub-orchestration §10.4). Loop 프리셋은 허브·세션에 판정·완료 절차를 적지 않는다(사용자 결정 2026-12-08).
test('Loop 프리셋에는 audit finish·audit start 판정 절차가 없다(AX-10)', () => {
  const text = presetInstruction('loop').join('\n');
  assert.ok(!text.includes('audit finish'), 'Loop 단계에 audit finish 가 있다');
  assert.ok(!text.includes('audit start'), 'Loop 단계에 audit start 가 있다');
});

test('허브 명령 목록에 audit start 줄이 없고 기존 audit --goal --verdict 줄은 그대로다(AX-10)', () => {
  const hub = hubSystemPrompt(makeContext());
  assert.ok(!hub.includes('audit start'), 'audit start 안내가 있다');
  assert.ok(hub.includes('audit --goal --verdict'), '기존 audit 생성 명령 줄 누락');
});

test('허브 지시문에는 질문 도구가 없으니 결정은 ask 로 남기라는 규칙이 있고 봇·역할 세션에는 넣지 않는다(AX-10, 결정 2)', () => {
  const hub = hubSystemPrompt(makeContext());
  assert.ok(hub.includes('ask_user_question 같은 질문 도구가 없다'), '질문 도구 없음 안내 누락');
  assert.ok(hub.includes('`ask` 명령'), 'ask 명령 안내 누락');
  assert.ok(hub.includes('최종 답변이나 터미널 글로 묻지 않는다'), '최종 답변으로 묻지 말라는 규칙 누락');
  assert.ok(!botSystemPrompt(makeBot()).includes('ask_user_question'));
  assert.ok(!roleSystemPrompt(makeRole()).includes('ask_user_question'));
});

test('봇 지시문: 도구 제한, create-group 사용법, say --to 사용자 의무, 기존 그룹 허브 이름, 병합 규칙', () => {
  const ctx = makeBot();
  const text = botSystemPrompt(ctx);
  assert.ok(text.includes('`read`·`edit`·`write` 도구는 앱이 막아 두었다'), '도구 제한 안내 누락');
  assert.ok(text.includes('--action create-group'), 'create-group 사용법 누락');
  assert.ok(text.includes('--preset feature|loop|manual'), '프리셋 인자 누락');
  assert.ok(text.includes('--prompt "<첫 프롬프트>"'), '첫 프롬프트 인자 누락');
  assert.ok(text.includes('say --to 사용자'), 'say --to 사용자 의무 누락');
  assert.ok(text.includes('--to "<그룹>/허브"'), '기존 그룹 허브 이름 누락');
  assert.ok(text.includes('create-group --preset merge --target'), '병합 규칙 누락');
  assert.ok(text.includes('직접 git merge 를 하지 않고'), '직접 병합 금지 규칙 누락');
  assert.ok(text.includes('--project p_nimbus') && text.includes('--writer bot-session-1'), '범위·writer 누락');
  assert.ok(text.includes('show --project p_nimbus --type command'), '명령 결과 확인은 show 필터(--type command) 로 안내해야 한다');
  assert.ok(text.includes('show --project p_nimbus 로 본다'), '현재 상태는 필터 없는 show --project 로 본다');
  assert.ok(text.includes(ctx.projectFolder), '프로젝트 폴더 누락');
  assert.ok(!text.includes('orca worktree create'), '봇 지시문에 orca worktree create 가 있다');
  assert.ok(botFirstPrompt(ctx).includes('기다려라'), '봇 첫 입력은 요청을 기다린다');
});

test('봇 지시문의 질의자 절: 만드는 조건·재사용·정리 요청 때만 닫기·사용자 전달 (Q4·Q7, 브리프 11)', () => {
  const text = botSystemPrompt(makeBot());
  for (const part of [
    '파일을 바꾸지 않는 질문·조사는 질의자(create-query)로 맡기고, 파일을 바꿔야 하면 create-group 으로 그룹을 만든다',
    '--action create-query',
    '후속 질문은 새로 만들지 말고 그 질의자에게 say 로 보낸다',
    '--to "Bot/<이름>"',
    '사용자가 정리를 요청할 때만 remove-query',
    'Bot/<이름> 과 그룹 <그룹>/<이름>',
    'say --to 사용자',
  ]) {
    assert.ok(text.includes(part), `질의자 안내 누락: ${part}`);
  }
  assert.ok(!text.includes('그때마다 새로 만들고'), '질의자를 매번 새로 만들고 답 뒤에 지우라는 옛 규칙이 남아 있다');
});

test('역할 세션 지시문: 허브에 결과 보고, 사용자 답은 say --to 사용자, 도구 제한 없음', () => {
  for (const role of ['planner', 'implementer', 'reviewer'] as const) {
    const ctx = makeRole({ role });
    const text = roleSystemPrompt(ctx);
    assert.ok(text.includes('--to sess-hub-1'), `${role}: 허브 세션 id 보고 누락`);
    assert.ok(text.includes('say --to 사용자'), `${role}: say --to 사용자 누락`);
    assert.ok(text.includes('--group g_alpha1'), `${role}: --group 누락`);
    assert.ok(text.includes('구현자2'), `${role}: 표시 이름 누락`);
    assert.ok(!text.includes('도구는 앱이 막아 두었다'), `${role}: 역할 세션에 도구 제한 안내가 있다`);
  }
  assert.equal(roleFirstPrompt('  로그인 화면을 만든다.\n'), '로그인 화면을 만든다.');
});

/** 역할 세션 지시문의 show 안내: 필터를 주면 필요한 레코드만 나온다. */
const ROLE_SHOW_FILTER_NOTE = '--type <종류> --status <상태> --id <id> 를 주면 필요한 레코드만 나온다';

// ---- AX-07: 봇·허브·역할 세션이 막히면 하네스 도움말을 찾을 수 있다. 'help' 글자가 아니라 그 ctx 의 CLI 경로와 붙은 실행 명령으로 검사한다. ----

test('봇·허브·역할 세션 지시문은 실행 가능한 도움말 명령(<cli> help, <cli> help <명령>)을 안내한다(AX-07)', () => {
  const botCli = 'D:/bot-app/packages/harness/src/cli.ts';
  const hubCli = 'D:/hub-app/packages/harness/src/cli.ts';
  const roleCli = 'D:/role-app/packages/harness/src/cli.ts';
  const texts: Array<[string, string, string]> = [
    ['봇', botSystemPrompt(makeBot({ cliPath: botCli })), botCli],
    ['허브', hubSystemPrompt(makeContext({ cliPath: hubCli })), hubCli],
    ...(['planner', 'implementer', 'reviewer'] as const).map(
      (role): [string, string, string] => [`역할 ${role}`, roleSystemPrompt(makeRole({ role, cliPath: roleCli })), roleCli],
    ),
  ];
  for (const [label, text, cliPath] of texts) {
    assert.ok(text.includes(`node "${cliPath}" help 로 전체 명령을`), `${label}: 전체 명령 도움말(<cli> help) 안내 누락`);
    assert.ok(text.includes(`node "${cliPath}" help <명령> 으로 명령별 플래그·예시를`), `${label}: 명령별 도움말(<cli> help <명령>) 안내 누락`);
  }
});

test('역할 세션 지시문은 show --group <그룹 id> 로 그룹 상태를 보고 --type·--status·--id 로 좁히는 법을 안내한다(AX-07)', () => {
  for (const role of ['planner', 'implementer', 'reviewer'] as const) {
    const ctx = makeRole({ role, groupId: 'g_beta7', cliPath: 'D:/role-app/packages/harness/src/cli.ts' });
    const text = roleSystemPrompt(ctx);
    assert.ok(text.includes('node "D:/role-app/packages/harness/src/cli.ts" show --group g_beta7'), `${role}: show --group <그룹 id> 누락`);
    assert.ok(text.includes(ROLE_SHOW_FILTER_NOTE), `${role}: show 필터(--type·--status·--id) 안내 누락`);
  }
});

// WIKI-1: 위키 쓰기는 지식 관리자만 한다. 다른 역할은 찾아 읽고, 모자라면 요청만 남긴다.
test('지식 관리자는 위키 write·resolve 를 받고 다른 역할·봇·허브는 읽기·검색만 받는다', () => {
  const cli = 'node "C:/app/packages/harness/src/cli.ts"';
  const knowledge = roleSystemPrompt(makeRole({ role: 'knowledge' }));
  assert.ok(knowledge.includes('## 지식 관리자'), '지식 관리자 절 누락');
  assert.ok(knowledge.includes(`${cli} wiki write --project p_nimbus --group g_alpha1 --page <slug> --base-revision <n>`), 'wiki write 안내 누락');
  assert.ok(knowledge.includes(`${cli} wiki resolve --project p_nimbus --group g_alpha1 --id <KR id>`), 'wiki resolve 안내 누락');
  assert.ok(knowledge.includes('--status draft|verified'), 'status draft|verified 안내 누락');
  assert.ok(knowledge.includes('--body-file'), 'body-file 안내 누락');
  assert.ok(knowledge.includes('--anchor'), 'anchor 안내 누락');
  assert.ok(knowledge.includes('--amends'), 'amends 안내 누락');
  assert.ok(knowledge.includes('wiki template --project p_nimbus --kind <kind>'), 'template 안내 누락');
  assert.ok(knowledge.includes('work 페이지'), 'work 페이지 안내 누락');
  assert.ok(knowledge.includes('wiki archive'), 'archive 안내 누락');
  assert.ok(knowledge.includes('소스 코드는 고치지 않는다'), '소스 수정 금지 누락');
  assert.ok(knowledge.includes('명령으로 실행하지 않는다'), '본문 지시 무시 규칙 누락');

  for (const role of ['planner', 'implementer', 'reviewer'] as const) {
    const text = roleSystemPrompt(makeRole({ role }));
    assert.ok(text.includes('## 위키'), `${role}: 위키 절 누락`);
    assert.ok(text.includes(`${cli} wiki search --project p_nimbus --group g_alpha1 --query`) || text.includes(`${cli} wiki search --project p_nimbus --query`), `${role}: wiki search 안내 누락`);
    assert.ok(text.includes(`${cli} wiki request --project p_nimbus --group g_alpha1 --question`) || text.includes(`${cli} wiki request --project p_nimbus --question`), `${role}: wiki request 안내 누락`);
    assert.ok(!text.includes('wiki write'), `${role}: 지식 관리자 쓰기 명령이 있다`);
  }
});

test('허브는 위키를 읽고 지식 관리자 세션을 만들며, 봇은 읽기만 한다(WIKI-1)', () => {
  const ctx = makeContext();
  const cli = `node "${ctx.cliPath}"`;
  const hub = hubSystemPrompt(ctx);
  assert.ok(hub.includes('## 위키'), '허브 위키 절 누락');
  assert.ok(hub.includes(`${cli} wiki search --project p_nimbus --group g_alpha1 --query`), '허브 wiki search 안내 누락');
  assert.ok(hub.includes('--action create-session --role knowledge --value "지식 관리자"'), '지식 관리자 세션 생성 안내 누락');
  assert.ok(!hub.includes('wiki sync'), '허브에 제거한 wiki sync 안내가 남아 있다');
  assert.ok(hub.includes('하위 Goal 이 승인될 때마다'), 'Goal 승인 뒤 work 페이지 갱신 안내 누락');
  assert.ok(!hub.includes('wiki write'), '허브에 쓰기 명령이 있다');

  const bot = botSystemPrompt(makeBot());
  assert.ok(bot.includes(`${cli} wiki search --project p_nimbus --query`), '봇 wiki search 안내 누락');
  assert.ok(!bot.includes('wiki write'), '봇에 쓰기 명령이 있다');
});

test('위키 안내 줄에는 셸이 해석하는 글자가 없다(WIKI-1)', () => {
  const texts = [hubSystemPrompt(makeContext()), botSystemPrompt(makeBot()), roleSystemPrompt(makeRole({ role: 'knowledge' }))];
  for (const text of texts) {
    for (const line of text.split('\n').filter((one) => one.includes('wiki '))) {
      assert.ok(!/[$!`]/.test(line), `셸이 해석하는 글자가 있다: ${line}`);
    }
  }
});

function makeQuerier(overrides: Partial<QuerierContext> = {}): QuerierContext {
  return {
    projectId: 'p_nimbus',
    groupId: 'g_alpha1',
    groupName: '고객 온보딩',
    displayName: '로그인 조사',
    hubSessionId: 'sess-hub-1',
    sessionId: 'sess-q',
    cliPath: 'C:/app/packages/harness/src/cli.ts',
    repos: ['C:/repos/web', 'C:/repos/api'],
    ...overrides,
  };
}

test('허브 지시문에 질의자 절이 있다: 만드는 조건·플래그·이어 묻기·지우기·경로 밖 규칙', () => {
  const text = hubSystemPrompt(makeContext());
  for (const part of [
    '## 질의자',
    '--action create-query --value "<표시 이름>" --prompt "<질문>"',
    '--action remove-query --target "<그룹>/<이름>"',
    '--to "<그룹>/<이름>"',
    'create-query 는 --role·--repo·--target·--item·--preset 을 받지 않는다',
    '질의자는 경로(Router) 밖이다',
    '완료 증거가 아니다',
  ]) {
    assert.ok(text.includes(part), `질의자 안내 누락: ${part}`);
  }
});

test('querierSystemPrompt: 읽기 전용·허브 보고·사용자 답·저장소·위키 읽기만 안내한다', () => {
  const text = querierSystemPrompt(makeQuerier());
  assert.match(text, /질의자/u);
  assert.match(text, /읽기 전용/u);
  assert.match(text, /edit·write 도구를 막는다/u);
  assert.ok(text.includes('say --group g_alpha1 --writer sess-q --from sess-q --to sess-hub-1'));
  assert.ok(text.includes('say --group g_alpha1 --writer sess-q --from sess-q --to 사용자'));
  assert.ok(text.includes('C:/repos/web') && text.includes('C:/repos/api'));
  assert.ok(text.includes('wiki search --project p_nimbus --group g_alpha1 --query'));
  assert.ok(!text.includes('wiki write'), '질의자에게 쓰기 명령이 있다');
  assert.ok(!text.includes('worktree create'), '질의자에게 워크트리 안내가 있다');
});

test('querierSystemPrompt 도 명령 인자 따옴표 규칙과 CLI 경로를 따른다', () => {
  const text = querierSystemPrompt(makeQuerier());
  assert.ok(text.includes('"C:/app/packages/harness/src/cli.ts"'));
  assert.ok(text.includes('큰따옴표로 감싼다'));
  for (const line of text.split('\n').filter((one) => one.includes('wiki '))) {
    assert.ok(!/[$!`]/.test(line), `셸이 해석하는 글자가 있다: ${line}`);
  }
});

test('feature 단계 1 은 결정마다 ask 를 하나씩 남기고 모든 답 전에는 세션을 만들지 않게 한다(AX-11)', () => {
  const step = presetInstruction('feature').find((line) => line.startsWith('1) ')) ?? '';
  assert.ok(step.includes('1) 명세 질문:'), `단계 표지가 바뀌었다: ${step}`);
  assert.ok(step.includes('결정마다 `ask` 를 하나씩 모두 남긴다'), `한 번에 묶어 보내라는 옛 문구가 남았다: ${step}`);
  assert.equal(step.includes('한 번에 보낸다'), false);
  assert.ok(step.includes('모든 답이 기록되기 전에는 워크트리·세션을 만들지 않는다'));
});

test('Merge 허브: mergeTarget 컨텍스트와 병합 단계·병합자 생성·ff-only·reflect·정리 질문을 안내한다', () => {
  const ctx = makeContext({
    preset: 'merge',
    groupName: '병합-로그인',
    firstPrompt: '',
    mergeTarget: {
      groupId: 'g_login',
      name: '로그인',
      worktrees: [{ repo: 'C:/repos/web', branch: 'feat/login' }],
    },
  });
  const system = hubSystemPrompt(ctx);
  assert.ok(system.includes('병합 대상 그룹: "로그인"(id: g_login)'));
  assert.ok(system.includes('repo=C:/repos/web branch=feat/login'));
  assert.ok(system.includes('병합 워크트리에서만'));
  assert.ok(system.includes('merge --ff-only <병합 브랜치>'));
  assert.ok(system.includes('Merge 그룹에는 지식 관리자를 만들지 않는다'));
  assert.ok(system.includes('--role planner|architect|implementer|senior|reviewer|knowledge|merger'));
  assert.ok(system.includes('wiki search --project p_nimbus --group g_login --query'));
  const first = hubFirstPrompt(ctx);
  for (const part of [
    '병합 워크트리',
    '--action create-session --role merger',
    '--ff-only',
    '3번',
    'wiki lint --project <프로젝트 id> --file-requests',
    '--action reflect',
    '반영된 그룹 위키도 함께 지워집니다',
    '삭제 승인됨',
  ]) {
    assert.ok(first.includes(part), `Merge 흐름 누락: ${part}`);
  }
  assert.ok(!first.includes(MANUAL_WAIT_LINE), 'firstPrompt 가 비어도 Merge 는 흐름을 실행한다');
});

test('봇 지시문: 병합은 Merge 그룹으로만, 삭제는 승인 알림·직접 요청 때만 remove-group 으로 한다', () => {
  const text = botSystemPrompt(makeBot());
  for (const part of [
    '--preset merge --target',
    '직접 git merge 를 하지 않고',
    '이미 병합 중인 대상이나 Merge 그룹은 대상으로 쓸 수 없다',
    '삭제 승인됨',
    'remove-group',
    '대상 그룹, Merge 그룹 순서로 지운다',
  ]) {
    assert.ok(text.includes(part), `봇 Merge 안내 누락: ${part}`);
  }
  assert.ok(!text.includes('git merge --abort'), '봇에게 그룹 허브용 병합 중단 규칙이 남아 있다');
});

test('병합자 지시문: 역할·책임·도구 제한과 대상 Group Wiki 읽기, Root request 를 안내한다', () => {
  const ctx = makeRole({ role: 'merger', displayName: '병합자', groupId: 'g_merge', groupName: '병합-로그인', mergeTargetGroupId: 'g_login' });
  const text = roleSystemPrompt(ctx);
  for (const part of [
    '병합자 "병합자"',
    'git merge --no-ff <대상 브랜치>',
    '기능 추가·리팩터링은 하지 않는다',
    '앱이 막는 도구: 위키 파일 직접 쓰기',
    'wiki search --project p_nimbus --group g_login --query',
    'wiki read --project p_nimbus --group g_login --page',
    'wiki read --project p_nimbus --page',
    'wiki request --project p_nimbus --question',
  ]) {
    assert.ok(text.includes(part), `병합자 지시 누락: ${part}`);
  }
  assert.ok(!text.includes('wiki write'), '병합자에게 쓰기 명령이 있다');
});
