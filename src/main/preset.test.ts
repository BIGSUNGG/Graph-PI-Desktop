/**
 * 허브 초기 프롬프트(preset.ts) 검증. `node --test` 로 그대로 실행된다.
 * Electron 을 쓰지 않으므로 순수 문자열 규칙만 확인한다.
 * 지시문은 도구(packages/harness 커스텀 도구)만 안내하고 하네스 CLI 명령줄은 안내하지 않는다(설계 §1).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRESET_KINDS, PRESETS } from '../shared/contract/index.ts';
import {
  MANUAL_WAIT_LINE,
  botFirstPrompt,
  botSystemPrompt,
  hubFirstPrompt,
  hubSystemPrompt,
  presetInstruction,
  querierSystemPrompt,
  roleFirstPrompt,
  roleSystemPrompt,
  type BotContext,
  type HubContext,
  type QuerierContext,
  type RoleContext,
} from './preset.ts';

const CLI_PATH = 'C:/app/packages/harness/src/cli.ts';

function makeContext(overrides: Partial<HubContext> = {}): HubContext {
  return {
    groupId: 'g_alpha1',
    groupName: '고객 온보딩',
    groupCwd: 'C:/groups/alpha',
    cliPath: CLI_PATH,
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

function makeBot(overrides: Partial<BotContext> = {}): BotContext {
  return {
    projectId: 'p_nimbus',
    projectName: 'Nimbus 웹',
    projectFolder: 'C:/workspaces/nimbus-web',
    repos: ['C:/repos/web', 'C:/repos/api'],
    cliPath: CLI_PATH,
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
    cliPath: CLI_PATH,
    ...overrides,
  };
}

function makeQuerier(overrides: Partial<QuerierContext> = {}): QuerierContext {
  return {
    projectId: 'p_nimbus',
    groupId: 'g_alpha1',
    groupName: '고객 온보딩',
    hubSessionId: 'sess-hub-1',
    displayName: '조사자',
    sessionId: 'q-session-1',
    cliPath: CLI_PATH,
    repos: ['C:/repos/web', 'C:/repos/api'],
    ...overrides,
  };
}

/** 허브 세션이 받는 입력 전체 = 시스템 지시(--append-system-prompt) + 첫 입력(@파일). */
const hubInput = (ctx: HubContext): string => [hubSystemPrompt(ctx), hubFirstPrompt(ctx)].join('\n\n');

/** 어느 지시문에도 하네스 CLI 명령줄·셸 인용 규칙이 남지 않는다(설계 §1). */
function assertNoCli(text: string, label: string): void {
  assert.ok(!text.includes(`node "${CLI_PATH}"`), `${label}: node "<cliPath>" 가 남아 있다`);
  assert.ok(!text.includes(CLI_PATH), `${label}: cliPath 가 남아 있다`);
  assert.ok(!text.includes('--writer'), `${label}: --writer CLI 인자가 남아 있다`);
  assert.ok(!text.includes('help <명령>'), `${label}: CLI help 안내가 남아 있다`);
  assert.ok(!text.includes('큰따옴표로 감싼다'), `${label}: 셸 인용 규칙이 남아 있다`);
}

test('허브 지시문에 그룹·프로젝트 정보와 도구 이름이 들어간다', () => {
  const ctx = makeContext();
  const text = hubSystemPrompt(ctx);
  for (const part of [ctx.groupId, ctx.groupCwd, ctx.groupName, ctx.project.projectId, ctx.project.projectName, 'C:/repos/web', 'C:/repos/api', '고객-온보딩/허브']) {
    assert.ok(text.includes(part), `${part} 누락`);
  }
  assertNoCli(text, 'hubSystemPrompt');
  // 상태는 도구로만 기록한다.
  assert.ok(text.includes('상태 JSON 파일을 직접 쓰거나 편집하지 않는다'), '상태 파일 직접 편집 금지 안내 누락');
  for (const tool of [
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
    'say',
    'ask',
    'wiki_search',
    'wiki_read',
    'wiki_lint',
    'git_merge',
    'git_merge_abort',
    'git_status',
    'git_log',
    'git_diff',
  ]) {
    assert.ok(text.includes(tool), `허브 도구 ${tool} 안내 누락`);
  }
  assert.ok(!text.includes('worktree create'), 'worktree create 안내가 들어 있다(세션·워크트리는 create_session 으로만 만든다)');
});

test('허브 지시문은 say·ask 도구 사용과 사용자 대화 규칙을 알려준다', () => {
  const text = hubSystemPrompt(makeContext());
  assert.ok(text.includes('say 도구') && text.includes('사용자에게 보이는 모든 답은 반드시 say 도구로'), 'say 도구 의무 누락');
  assert.ok(text.includes('최종 답변이나 터미널 글로 묻지 않는다'), '허브 ask 규칙 누락');
  assert.ok(text.includes('`ask` 도구'), 'ask 도구 안내 누락');
  assert.ok(text.includes('답이 기록될 때까지 기다렸다가 답을 돌려준다'), 'ask 응답 대기 안내 누락');
  assert.ok(text.includes('(type "question", status "answered", id <질문 id>)'), '질문 응답 확인 안내 누락');
  assert.ok(text.includes('중복 생성하지 않는다'), '중복 질문 금지 안내 누락');
  assert.ok(!text.includes('ask_user_question'), 'ask_user_question 옛 문장이 남아 있다');
});

test('허브 지시문은 show 로 상태를 읽고 type·status·id 로 좁히게 한다', () => {
  const text = hubSystemPrompt(makeContext());
  assert.ok(text.includes('show: 현재 하네스 상태를 JSON 으로 돌려준다.'), 'show 안내 누락');
  assert.ok(text.includes('type <종류>, status <상태>, id <id>'), 'show 필터 안내 누락');
});

test('허브 지시문은 audit 은 record 만 쓰고 서브에이전트 감사 명령을 쓰지 않게 한다', () => {
  const text = hubSystemPrompt(makeContext());
  assert.ok(text.includes('audit: `audit` 도구는 허브가 판정을 기록할 때만 쓴다(action record, goalId, verdict? 또는 gate?)'), 'audit record 안내 누락');
  assert.ok(text.includes('서브에이전트 감사 시작·종료 명령은 쓰지 않는다'), '감사 시작·종료 금지 안내 누락');
  assert.ok(!text.includes('audit start'), '허브 지시문에 audit start 가 있다');
  assert.ok(!text.includes('audit finish'), '허브 지시문에 audit finish 가 있다');
});

test('허브 Router 절: list·route 로 먼저 기록하고 그 roles 로만 create_session 을 한다', () => {
  const text = hubSystemPrompt(makeContext());
  assert.ok(text.includes('`list` 도구로 항목을 만들고'), 'list 안내 누락');
  assert.ok(text.includes('`route` 도구(item <항목 id>, path simple|normal|complex'), 'route 안내 누락');
  assert.ok(text.includes('최신 route 가 정한 roles 중에서만 `create_session` 도구로 item 을 지정해 만든다'), 'roles 한정 안내 누락');
  assert.ok(text.includes('단순: implementer / 일반: architect, implementer, reviewer / 복잡: planner, architect, implementer, reviewer'), '경로별 roles 안내 누락');
  assert.ok(text.includes('trigger 가 retry 면 같은 역할로 다시, promote 면 새 roles 로 세션을 만들고, knowledge 면 krId 를 지식 관리자에게 전하고, blocked 면 `ask` 도구로 사용자에게 묻는다'), '감사 결과 처리 안내 누락');
});

test('허브 세션 생성 절: create_session 인자·저장소·결과 형식을 알려준다', () => {
  const text = hubSystemPrompt(makeContext());
  assert.ok(text.includes('create_session({role, name, repo, prompt, item?, target?})'), 'create_session 시그니처 누락');
  assert.ok(text.includes('planner(기획자)·architect(설계자)·implementer(구현자)·senior(시니어 구현자)·reviewer(리뷰어)·knowledge(지식 관리자)'), '역할 목록 누락');
  assert.ok(text.includes('repo 는 이 프로젝트의 저장소 중 하나다: "C:/repos/web", "C:/repos/api"'), '저장소 목록 누락');
  assert.ok(text.includes('메인 체크아웃은 쓸 수 없다'), '메인 체크아웃 금지 안내 누락');
  assert.ok(text.includes('session=<id> name=<표시 이름> worktree=<id>'), '결과 형식 안내 누락');
  assert.ok(text.includes('실패하면 오류 사유를 고쳐 다시 요청한다'), '실패 처리 안내 누락');
});

test('허브 지시문은 위키 검색·읽기와 지식 관리자 세션 생성을 안내하고 직접 쓰지 않는다', () => {
  const text = hubSystemPrompt(makeContext());
  assert.ok(text.includes('wiki_search({query: "<검색어>", group: "g_alpha1"})'), 'wiki_search 안내 누락');
  assert.ok(text.includes('wiki_read({page: "<slug>", group: "g_alpha1"})'), 'wiki_read 안내 누락');
  assert.ok(text.includes('create_session({role: "knowledge"'), '지식 관리자 생성 안내 누락');
  assert.ok(text.includes('너는 검색·읽기만 한다'), '쓰기 금지 안내 누락');
  assert.ok(text.includes('wiki_lint'), 'wiki_lint 안내 누락');
});

test('허브 지시문은 질의자 절에서 create_query·say·remove_query 사용법을 알려준다', () => {
  const text = hubSystemPrompt(makeContext());
  assert.ok(text.includes('create_query({name: "<표시 이름>", prompt: "<질문>"})'), 'create_query 안내 누락');
  assert.ok(text.includes('say({to: "<그룹>/<이름>", text: "<질문>"})'), '이어 묻기 say 안내 누락');
  assert.ok(text.includes('remove_query({target: "<그룹>/<이름>"})'), 'remove_query 안내 누락');
  assert.ok(text.includes('질의자는 경로(Router) 밖이다'), '경로 밖 규칙 누락');
  assert.ok(text.includes('질의자의 답은 완료 증거가 아니다'), '완료 증거 아님 안내 누락');
});

test('허브는 정리 전에 묻지 않는다: remove_worktree 와 사용자 확인 없음 규칙이 함께 있다', () => {
  const text = hubSystemPrompt(makeContext());
  assert.ok(text.includes('remove_worktree({target: <워크트리 id>})'), 'remove_worktree 안내 누락');
  assert.ok(text.includes('사용자 확인은 따로 받지 않는다'), '결정 23 문장 누락');
});

test('허브 지시문 병합 규칙은 git_merge·git_merge_abort 도구를 쓴다', () => {
  const text = hubSystemPrompt(makeContext());
  assert.ok(text.includes('`git_merge` 도구로 병합하고, 충돌이 나면 `git_merge_abort` 도구로 되돌리고 사용자에게 알린다'), '병합 규칙 누락');
  assert.ok(!text.includes('git merge --abort'), 'CLI git merge 안내가 남아 있다');
});

test('presetInstruction 은 프리셋마다 비어 있지 않은 지시 배열을 돌려주고 flow 항목을 모두 담는다', () => {
  for (const kind of PRESET_KINDS) {
    const lines = presetInstruction(kind);
    assert.ok(Array.isArray(lines), `${kind}: 배열이 아니다`);
    assert.ok(lines.length > 0, `${kind}: 빈 배열`);
    for (const line of lines) assert.ok(line.trim() !== '', `${kind}: 빈 지시문`);
    const text = lines.join('\n');
    const meta = PRESETS.find((item) => item.id === kind);
    assert.ok(meta !== undefined);
    assert.ok(text.includes(meta.desc), `${kind}: 프리셋 설명 누락`);
    assert.ok(text.includes('따라야 할 흐름:'), `${kind}: 흐름 줄 누락`);
    assertNoCli(text, `presetInstruction(${kind})`);
  }
  assert.deepEqual([...PRESET_KINDS], ['feature', 'loop', 'manual', 'merge']);
});

test('firstPrompt 가 비면 "첫 요청:" 줄이 없고 Manual 대기 문구가 있다', () => {
  const ctx = makeContext({ firstPrompt: '' });
  assert.ok(!hubFirstPrompt(ctx).includes('첫 요청:'));
  assert.ok(hubFirstPrompt(ctx).includes(MANUAL_WAIT_LINE));
});

test('firstPrompt 가 있으면 "첫 요청: …" 줄이 들어가고 대기 문구는 없다', () => {
  const ctx = makeContext({ firstPrompt: '로그인을 만들어.' });
  const text = hubFirstPrompt(ctx);
  assert.ok(text.includes('첫 요청: 로그인을 만들어.'));
  assert.ok(!text.includes(MANUAL_WAIT_LINE));
});

test('허브 첫 입력에는 프리셋 지시 + 첫 요청만 담고 시스템 지시는 담지 않는다', () => {
  const ctx = makeContext();
  const first = hubFirstPrompt(ctx);
  assert.ok(first.includes('로그인·회원가입을 백엔드에 구현해.'));
  assert.ok(!first.includes('## 사용 가능한 도구'), '시스템 지시가 첫 입력에 들어 있다');
  assert.ok(!hubSystemPrompt(ctx).includes('첫 요청:'), '시스템 지시에 첫 요청이 들어 있다');
});

test('승인 범위 문장은 Feature·Loop 허브 첫 입력에만 있고 Manual 에는 없다(AX-10)', () => {
  const scope = /이 프리셋 흐름은 그룹을 만들 때 정해진 승인 범위다[^\n]*/;
  for (const kind of ['feature', 'loop'] as const) {
    const ctx = makeContext({ preset: kind });
    for (const input of [hubFirstPrompt(ctx), hubInput(ctx), presetInstruction(kind).join('\n')]) {
      const line = scope.exec(input)?.[0] ?? '';
      assert.ok(line !== '', `${kind}: 승인 범위 문장 누락`);
      assert.ok(line.includes('Loop 6개·워크트리·세션 생성') && line.includes('ask 로 묻지 않고 그대로 진행한다'), `${kind}: 생성 단계를 묻지 않는다는 뜻 누락`);
      assert.ok(line.includes('흐름이 정하지 않은 것만 ask 로 묻는다'), `${kind}: 정해지지 않은 것만 묻는다는 뜻 누락`);
    }
    const lines = presetInstruction(kind);
    const flowAt = lines.findIndex((text) => text.startsWith('따라야 할 흐름:'));
    const scopeAt = lines.findIndex((text) => text.startsWith('이 프리셋 흐름은'));
    assert.ok(flowAt >= 0 && scopeAt >= 0, `${kind}: 흐름 줄 또는 승인 범위 문장 누락`);
    assert.equal(scopeAt - flowAt, 1, `${kind}: 승인 범위 문장이 흐름 줄 바로 다음이 아니다`);
  }
  for (const input of [hubFirstPrompt(makeContext({ preset: 'manual' })), hubInput(makeContext({ preset: 'manual' }))]) {
    assert.ok(!scope.test(input), 'Manual 에 승인 범위 문장이 있다');
  }
  const noFirst = makeContext({ firstPrompt: '' });
  assert.ok(!scope.test(hubFirstPrompt(noFirst)), '첫 요청이 없는데 승인 범위 문장이 있다');
});

test('Feature 프리셋: 항목·경로 → 기획자 → 설계자 → 구현자 순서로 세션을 만든다', () => {
  const text = presetInstruction('feature').join('\n');
  assert.ok(text.includes('0) 항목·경로'), '항목·경로 단계 누락');
  assert.ok(text.includes('`list` 도구로 기능 항목을 만들고 `route` 도구로 path "complex", risk ["core-feature"] 를 기록한다'), 'list·route 기준 누락');
  assert.ok(text.includes('이후 만드는 세션은 모두 item 에 그 항목 id 를 넣는다'), 'item 규칙 누락');
  assert.ok(text.includes('role "planner", item, prompt 에 첫 요청 원문과 "명세 질문은 네가 ask 로 직접 묻는다"'), '기획자 생성 안내 누락');
  assert.ok(text.includes('기획자는 워크트리 없이 그룹 폴더에서 시작한다'), '기획자 무워크트리 안내 누락');
  assert.ok(text.includes('허브는 명세 질문을 ask 로 하지 않는다'), '허브 명세 질문 금지 안내 누락');
  assert.ok(text.includes('role "architect", item, prompt 에 PRD 경로'), '설계자 생성 안내 누락');
  assert.ok(text.includes('role "implementer", item, prompt 에 PRD·DESIGN·TASKS 경로와 맡을 TASKS 번호'), '구현자 생성 안내 누락');
  assert.ok(text.includes('`show` 도구(type "session")로 확인한다'), '세션 확인 안내 누락');
  assert.ok(!text.includes('`ask` 도구를 하나씩 모두 남긴다'), '옛 허브 명세 질문 단계가 남아 있다');
  const order = ['0) 항목·경로', '1) 기획자 세션', '2) 명세 질문은 기획자가 한다', '3) 설계자 세션', '4) 구현자 세션', '5) 목업 선택', '6) API 중계'];
  let previous = -1;
  for (const marker of order) {
    const at = text.indexOf(marker);
    assert.ok(at > previous, `Feature 단계 순서 오류: ${marker}`);
    previous = at;
  }
});

test('Feature 목업 선택: 프론트엔드가 say 로 초안을 보내면 허브를 거쳐 기획자가 ask 도구로 묻는다', () => {
  const text = presetInstruction('feature').join('\n');
  assert.ok(text.includes('허브가 기획자 세션에 `say` 로 넘기고 기획자가 `ask` 도구로 사용자에게 묻는다'), '목업 질문 흐름 안내 누락');
  assert.ok(text.includes('기획자가 답을 PRD 에 반영해 허브에 `say` 로 보고하면 허브가 프론트엔드 세션에 `say` 로 전한다'), '목업 답 전달 흐름 안내 누락');
  assert.ok(text.includes('답이 기록되기 전에는 적용하지 않는다'), '적용 보류 안내 누락');
  assert.ok(!text.includes('--session'), 'CLI ask --session 안내가 남아 있다');
});

test('Feature API 중계: 같은 세션에 두 번 보내지 않고 say 를 두 번 다른 세션으로 한다', () => {
  const text = presetInstruction('feature').join('\n');
  assert.ok(text.includes('`say` 도구를 두 번 호출한다'), 'say 두 번 안내 누락');
  assert.ok(text.includes('첫 호출은 to 를 프론트엔드 세션 id 로, 두 번째 호출은 to 를 백엔드 세션 id 로 지정한다'), 'say to 대상 안내 누락');
  assert.ok(text.includes('같은 세션에 두 번 보내지 않는다'), '중복 전송 금지 안내 누락');
});

test('Loop 프리셋: 허브 Goal → 세션 → 하위 Goal → Loop 순서와 도구 인자를 지시한다', () => {
  const text = presetInstruction('loop').join('\n');
  const hubGoal = text.indexOf('`goal` 도구 action create, objective');
  const session = text.indexOf('(a) 세션을 먼저 만든다(`create_session` 도구)');
  const childGoal = text.indexOf('parentGoalId <허브 Goal id>');
  const loop = text.indexOf('`loop` 도구 action create, session <세션 id>, goalId <하위 Goal id>');
  assert.ok(hubGoal >= 0, '허브 Goal 안내 누락');
  assert.ok(session > hubGoal, '허브 Goal 뒤에 세션을 만들라고 안내해야 한다');
  assert.ok(childGoal > session, '세션 뒤에 하위 Goal 을 만들라고 안내해야 한다');
  assert.ok(loop > childGoal, '하위 Goal 뒤에 Loop 를 만들라고 안내해야 한다');
  assert.ok(text.includes('session=<세션 id> 와 worktree=<id>'), '세션 결과 읽기 안내 누락');
  assert.ok(text.includes('`say` 도구(to <세션 id>, text "<내용>")'), '세션 say 안내 누락');
});

test('Loop 세션 규칙: loop_measure·허브 say 보고, goal complete·audit record 금지', () => {
  const text = presetInstruction('loop').join('\n');
  assert.ok(text.includes('loop_measure 도구로 loopId <Loop id>, value <측정값> 을 기록한다'), 'loop_measure 규칙 누락');
  assert.ok(text.includes('say 도구로 to 를 허브 세션 id 로 해 보고한다'), '허브 보고 규칙 누락');
  assert.ok(text.includes('goal complete 와 audit record 는 직접 하지 않는다'), '직접 완료·판정 금지 규칙 누락');
  assert.ok(text.includes('완료는 Audit 으로 검증된다'), 'Audit 검증 문장 누락');
});

test('Loop 프리셋에는 허브용 audit record 외에 audit 시작·종료 절차가 없다', () => {
  const text = presetInstruction('loop').join('\n');
  assert.ok(!text.includes('audit start'), 'loop 지시문에 audit start 가 있다');
  assert.ok(!text.includes('audit finish'), 'loop 지시문에 audit finish 가 있다');
  assert.ok(text.includes('`loop` 도구로 상태와 요약을 남긴다'), '종료 통합 loop 안내 누락');
});

test('봇 지시문: 도구 제한·create_group·ask·기존 그룹 허브 say·병합 규칙', () => {
  const ctx = makeBot();
  const text = botSystemPrompt(ctx);
  assertNoCli(text, 'botSystemPrompt');
  for (const part of [ctx.projectId, ctx.projectName, ctx.projectFolder, 'C:/repos/web', 'Bot']) assert.ok(text.includes(part), `${part} 누락`);
  assert.ok(text.includes('`read`·`edit`·`write` 도구는 앱이 막아 두었다'), '도구 제한 안내 누락');
  assert.ok(text.includes('create_group({name: "<그룹 이름>", folder: "<폴더 이름>", preset: "feature|loop|manual", prompt: "<첫 프롬프트>"})'), 'create_group 안내 누락');
  assert.ok(text.includes('preset: "merge", target: "<대상 그룹 이름>"'), 'merge create_group 안내 누락');
  assert.ok(text.includes('그룹 폴더는 프로젝트 폴더 아래 group_<folder> 다'), '그룹 폴더 규칙 누락');
  assert.ok(text.includes('say({text: "<내용>", to: "사용자"})'), '사용자 say 안내 누락');
  assert.ok(text.includes('ask({question: "<질문>", options: ["<선택지>" ...]})'), 'ask 도구 안내 누락');
  assert.ok(text.includes('say({to: "<그룹>/허브", text: "<내용>"})'), '기존 그룹 허브 say 안내 누락');
  assert.ok(text.includes('create_group` 도구로 preset "merge" 와 target 을 줘 Merge 그룹을 만든다'), '병합 규칙 누락');
  assert.ok(text.includes('워크트리·브랜치 정리(삭제)는 하기 전에 `ask` 도구로 묻는다'), '정리 전 ask 규칙 누락');
  assert.ok(text.includes('register_verify({projectId, command, kind: "exact|prefix", reason})'), 'register_verify 안내 누락');
  assert.ok(botFirstPrompt(ctx).includes('Bot'));
});

test('봇 질문 영역과 프리셋 판정: 프로젝트 범위만 묻고 새 기능은 feature 로 보낸다', () => {
  const text = botSystemPrompt(makeBot());
  assert.ok(text.includes('사용자에게는 프로젝트 범위 결정만 `ask` 도구로 묻는다'), '봇 질문 영역 누락');
  assert.ok(text.includes('기능 세부 명세·기술 선택은 묻지 않고 그룹 허브에 맡긴다'), '봇 기능 세부 금지 누락');
  assert.ok(text.includes('ask 전에 `show` 도구(type "question")로 같은 질문이 이미 있는지 확인한다'), '봇 중복 확인 누락');
  assert.ok(text.includes('사용자에게 보이는 새 기능 추가(API 추가·CRUD 포함)는 feature, 개선·버그 수정·리팩터링은 manual/loop 중 요청에 맞게 고른다'), '봇 프리셋 판정 기준 누락');
});

test('허브 질문 영역과 Router 판정: 기획자·설계자 영역은 넘기고 새 기능 추가는 복잡으로 보낸다', () => {
  const text = hubSystemPrompt(makeContext());
  assert.ok(text.includes('기획자·설계자 영역의 결정은 해당 세션에 `say` 로 넘기고 그 세션이 ask 로 묻는다'), 'HUB_ASK_RULE 예외 누락');
  assert.ok(text.includes('허브는 그룹 범위 결정만 묻는다'), '허브 질문 영역 누락');
  assert.ok(text.includes('목업·시안 선택(기획자 경유)'), '허브 목업 선택 안내 누락');
  assert.ok(text.includes('기획자·설계자가 없는 단순 작업의 명세 질문'), '허브 대행 명세 질문 안내 누락');
  assert.ok(text.includes('질문 초안이 기획 영역이고 기획자 세션이 있으면 그 세션에 `say` 로 넘긴다'), '허브 분류 규칙 누락');
  assert.ok(text.includes('기술 선택이고 설계자가 있으면 설계자 세션에 `say` 로 넘긴다'), '허브 설계자 위임 누락');
  assert.ok(text.includes('프로젝트 차원 결정(다른 그룹 생성·프리셋 선택)은 봇에 맡긴다'), '허브 봇 위임 누락');
  assert.ok(text.includes('ask 전에 `show` 도구(type "question")로 같은 질문이 이미 있는지 확인한다'), '허브 중복 확인 누락');
  assert.ok(text.includes('사용자에게 보이는 새 기능 추가(API 추가·CRUD 포함)는 복잡으로 보낸다'), 'Router 새 기능 기준 누락');
  assert.ok(text.includes('일반은 기존 기능 보강·버그 수정·리팩터링'), 'Router 일반 기준 누락');
  assert.ok(!text.includes('일반은 CRUD·API 추가'), 'Router 옛 일반 기준이 남아 있다');
});

test('허브 세션 생성 절: planner·architect 는 워크트리 없이 그룹 폴더에서 시작한다', () => {
  const text = hubSystemPrompt(makeContext());
  assert.ok(text.includes('planner·architect 는 워크트리 없이 그룹 폴더에서 시작된다. repo 는 읽을 저장소를 알릴 때만 주고, planner·architect 에는 target 을 쓸 수 없다.'), '무워크트리 세션 안내 누락');
});

test('승인 범위 문장은 기획자·설계자·구현자 세션 생성도 묻지 않는다', () => {
  const line = presetInstruction('feature').join('\n');
  assert.ok(line.includes('Feature 프리셋의 기획자·설계자·구현자 세션 생성'), 'Feature 세션 생성 승인 범위 누락');
  assert.ok(line.includes('"만들까요?" 라고 ask 로 묻지 않고 그대로 진행한다'), '만들까요 금지 문구 누락');
});

test('봇 지시문 질의자 절: 만드는 조건·이어 묻기·정리 때만 닫기·사용자 전달', () => {
  const text = botSystemPrompt(makeBot());
  assert.ok(text.includes('create_query({name: "<이름>", prompt: "<질문>"})'), 'create_query 안내 누락');
  assert.ok(text.includes('`create_query` 는 role·repo·target·item·preset 을 받지 않는다'), '질의자 인자 제한 안내 누락');
  assert.ok(text.includes('say({to: "Bot/<이름>", text: "<질문>"})'), '이어 묻기 안내 누락');
  assert.ok(text.includes('사용자가 정리를 요청할 때만 remove_query 도구로 닫는다'), '정리 조건 안내 누락');
  assert.ok(text.includes('질의자의 답은 사용자에게 say 도구로 전한다'), '사용자 전달 안내 누락');
});

test('질문 영역: 기획자·설계자는 ask 로 자기 영역만 묻고 금지 주제는 넘긴다', () => {
  const planner = roleSystemPrompt(makeRole({ role: 'planner', artifactDir: 'C:/artifacts' }));
  assert.ok(planner.includes('제품 요구 — 범위 포함·제외, 사용자 흐름, 화면 동작, 데이터, 권한, 오류 정책, 수용 기준'), '기획자 질문 영역 누락');
  assert.ok(planner.includes('구현·기술·API 세부는 묻지 않고 설계자에게'), '기획자 금지 주제 누락');
  assert.ok(planner.includes('진행·병합·삭제 승인은 허브에'), '기획자 허브 위임 누락');
  assert.ok(planner.includes('프로젝트 범위는 봇에 맡긴다'), '기획자 봇 위임 누락');
  assert.ok(planner.includes('PRD.md 에 반영하고 경로를 허브에 `say` 로 보고한다'), '기획자 PRD 보고 누락');
  assert.ok(planner.includes('ask 전에 `show` 도구(type "question")로 같은 질문이 이미 있는지 확인한다'), '기획자 중복 확인 누락');
  const architect = roleSystemPrompt(makeRole({ role: 'architect', artifactDir: 'C:/artifacts' }));
  assert.ok(architect.includes('의존성 추가, 스키마·마이그레이션, 모듈 대안, 되돌리기 어려운 API 계약 모양, 호환 깨짐'), '설계자 질문 영역 누락');
  assert.ok(architect.includes('무엇을 만들지는 묻지 않고 기획자·허브에 맡기며'), '설계자 금지 주제 누락');
  assert.ok(architect.includes('DESIGN.md·TASKS.md 에 반영하고 경로를 허브에 `say` 로 보고한다'), '설계자 보고 누락');
  assert.ok(architect.includes('ask 전에 `show` 도구(type "question")로 같은 질문이 이미 있는지 확인한다'), '설계자 중복 확인 누락');
});

test('질문 영역: ask 없는 역할은 허브에 질문 초안·결정 필요를 say 로 보낸다', () => {
  for (const role of ['implementer', 'senior'] as const) {
    const text = roleSystemPrompt(makeRole({ role }));
    assert.ok(text.includes('너는 `ask` 도구가 없다'), `${role}: ask 없음 안내 누락`);
    assert.ok(text.includes('결정 한 줄 + 선택지 2~4개와 장단점 + 추천 + 막힌 작업을 질문 초안으로 만들어 허브에 `say` 로 보낸다'), `${role}: 질문 초안 안내 누락`);
  }
  const reviewer = roleSystemPrompt(makeRole({ role: 'reviewer' }));
  assert.ok(reviewer.includes('사용자 결정이 필요한 발견 사항은 허브에 `say` 보고에 "사용자 결정 필요" 머리말을 붙여 보낸다'), '리뷰어 결정 필요 안내 누락');
  const knowledge = roleSystemPrompt(makeRole({ role: 'knowledge' }));
  assert.ok(knowledge.includes('사용자만 답할 수 있는 점은 `wiki_resolve` 의 unknown 으로 남기거나 허브에 `say` 로 보낸다'), '지식 관리자 unknown 안내 누락');
  const querier = querierSystemPrompt(makeQuerier());
  assert.ok(querier.includes('사용자 결정이 필요한 항목은 보고에 "결정 필요" 를 붙여 적는다'), '질의자 결정 필요 안내 누락');
});

test('모든 역할 지시문은 사용자에게 프로즈로 묻지 않고 ask 또는 허브 초안을 쓴다', () => {
  const common = '사용자에게 묻는 글을 터미널·최종 답변·say(to 사용자)로 쓰지 않는다. ask 가 있는 역할은 ask 로 묻고, 없으면 허브에 질문 초안을 say 로 보낸다.';
  for (const text of [
    botSystemPrompt(makeBot()),
    hubSystemPrompt(makeContext()),
    roleSystemPrompt(makeRole({ role: 'planner' })),
    roleSystemPrompt(makeRole({ role: 'architect' })),
    roleSystemPrompt(makeRole({ role: 'implementer' })),
    roleSystemPrompt(makeRole({ role: 'senior' })),
    roleSystemPrompt(makeRole({ role: 'reviewer' })),
    roleSystemPrompt(makeRole({ role: 'knowledge' })),
    querierSystemPrompt(makeQuerier()),
  ]) {
    assert.ok(text.includes(common), '프로즈 질문 금지·ask/허브 초안 규칙 누락');
  }
});

test('역할 세션 지시문: 허브 보고 say·사용자 답 say·위키 읽기·역할별 도구', () => {
  const ctx = makeRole();
  const text = roleSystemPrompt(ctx);
  assertNoCli(text, 'roleSystemPrompt');
  assert.ok(text.includes('say({text: "<내용>", to: "sess-hub-1"})'), '허브 보고 say 누락');
  assert.ok(text.includes('say({text: "<내용>", to: "사용자"})'), '사용자 say 누락');
  assert.ok(text.includes('wiki_search({query: "<검색어>"') && text.includes('wiki_read({page: "<slug>"'), '위키 읽기 안내 누락');
  assert.ok(text.includes('wiki_request({question: "<질문>", reason: "<왜 필요한지>", scope: "<저장소 기준 경로>"})'), 'wiki_request 안내 누락');
  assert.ok(text.includes('loop_measure({loopId: "<Loop id>", value: "<측정값>"})'), '구현자 loop_measure 안내 누락');
  assert.ok(!text.includes('wiki_write'), '구현자 지시문에 위키 쓰기가 있다');
});

test('역할별 도구 안내: 리뷰어 verify·request_verify, 지식 관리자 wiki_write·wiki_resolve, 기획자·설계자 위키 읽기만', () => {
  const reviewer = roleSystemPrompt(makeRole({ role: 'reviewer' }));
  assert.ok(reviewer.includes('verify({command})') && reviewer.includes('request_verify({command, reason})'), '리뷰어 verify 안내 누락');
  assert.ok(!reviewer.includes('loop_measure'), '리뷰어 지시문에 loop_measure 가 있다');
  const knowledge = roleSystemPrompt(makeRole({ role: 'knowledge', scratchDir: 'C:/tmp/scratch' }));
  assert.ok(knowledge.includes('wiki_write({page: "<slug>", baseRevision'), '지식 관리자 wiki_write 안내 누락');
  assert.ok(knowledge.includes('wiki_resolve({id: "<KR id>", page: "<slug>"})'), 'wiki_resolve 안내 누락');
  const planner = roleSystemPrompt(makeRole({ role: 'planner', artifactDir: 'C:/artifacts' }));
  assert.ok(planner.includes('산출물 폴더: C:/artifacts'), '산출물 폴더 안내 누락');
  assert.ok(planner.includes('위키 파일을 직접 열거나 고치지 않는다'), '위키 파일 금지 안내 누락');
  assert.ok(planner.includes('wiki_request('), '기획자 wiki_request 안내 누락');
  assert.ok(!planner.includes('wiki_write'), '기획자 지시문에 위키 쓰기가 있다');
  const senior = roleSystemPrompt(makeRole({ role: 'senior' }));
  assert.ok(senior.includes('loop_measure('), '시니어 loop_measure 안내 누락');
  assert.ok(planner.includes('앱이 막는 도구: 산출물 폴더 밖의 write·edit.'), '기획자 도구 제한 안내 누락');
  assert.ok(reviewer.includes('앱이 막는 도구: edit·write.'), '리뷰어 도구 제한 안내 누락');
  assert.ok(knowledge.includes('앱이 막는 도구: scratch 폴더 밖의 write·edit.'), '지식 관리자 도구 제한 안내 누락');
});

test('지식 관리자는 위키 write·resolve 를 받고 다른 역할·봇·허브는 읽기·검색만 받는다', () => {
  const knowledge = roleSystemPrompt(makeRole({ role: 'knowledge' }));
  assert.ok(knowledge.includes('wiki_write(') && knowledge.includes('wiki_resolve('));
  for (const text of [roleSystemPrompt(makeRole()), botSystemPrompt(makeBot()), hubSystemPrompt(makeContext())]) {
    assert.ok(!text.includes('wiki_write({'), '위키 쓰기 도구 안내가 지식 관리자 밖에 있다');
  }
});

test('roleFirstPrompt 는 지시를 trim 해 돌려준다', () => {
  assert.equal(roleFirstPrompt('  일을 하자 \n'), '일을 하자');
});

test('querierSystemPrompt 그룹: 허브 id 로 say·사용자 say·읽기 전용·위키·git 도구만 안내한다', () => {
  const ctx = makeQuerier();
  const text = querierSystemPrompt(ctx);
  assertNoCli(text, 'querierSystemPrompt(group)');
  assert.ok(text.includes(ctx.projectId) && text.includes('C:/repos/web'), '프로젝트 정보 누락');
  assert.ok(text.includes('읽기 전용이다'), '읽기 전용 안내 누락');
  assert.ok(text.includes('say({text: "<내용>", to: "sess-hub-1"})'), '그룹 허브 say 안내 누락');
  assert.ok(text.includes(`say({text: "<내용>", to: "사용자"})`), '사용자 say 안내 누락');
  assert.ok(text.includes('wiki_search({query: "<검색어>"') && text.includes('wiki_read({page: "<slug>"'), '위키 읽기 안내 누락');
  assert.ok(text.includes('git_log({limit?, path?})') && text.includes('git_diff({ref?, path?})'), 'git 읽기 도구 안내 누락');
  assert.ok(text.includes('`show` 도구'), 'show 안내 누락');
  assert.ok(!text.includes('create_session') && !text.includes('remove_worktree'), '질의자 지시문에 세션·워크트리 도구가 있다');
});

test('querierSystemPrompt 프로젝트: Bot 에게 보고하고 그룹 정보가 없다', () => {
  const ctx = makeQuerier({ groupId: undefined, groupName: undefined, hubSessionId: undefined });
  const text = querierSystemPrompt(ctx);
  assertNoCli(text, 'querierSystemPrompt(project)');
  assert.ok(text.includes('say({text: "<내용>", to: "Bot"})'), '프로젝트 봇 보고 안내 누락');
  assert.ok(text.includes('프로젝트(프로젝트 id: p_nimbus)'), '프로젝트 문맥 누락');
  assert.ok(!text.includes('허브('), '그룹이 없는데 허브 안내가 있다');
});

test('모든 프리셋·문맥의 지시문에 CLI 명령줄과 셸 인용 규칙이 없다', () => {
  for (const kind of PRESET_KINDS) {
    const ctx = makeContext({ preset: kind });
    assertNoCli(hubInput(ctx), `hub(${kind})`);
    assertNoCli(presetInstruction(kind).join('\n'), `preset(${kind})`);
  }
  assertNoCli(botSystemPrompt(makeBot()), 'bot');
  for (const role of ['planner', 'architect', 'implementer', 'senior', 'reviewer', 'knowledge'] as const) {
    assertNoCli(roleSystemPrompt(makeRole({ role })), `role(${role})`);
  }
  assertNoCli(querierSystemPrompt(makeQuerier()), 'querier');
});

test('Merge 허브: mergeTarget 컨텍스트와 병합 단계·병합자 생성·ff-only·reflect·정리 질문을 도구로 안내한다', () => {
  const ctx = makeContext({
    preset: 'merge',
    groupName: '병합-로그인',
    firstPrompt: '',
    mergeTarget: { groupId: 'g_login', name: '로그인', worktrees: [{ repo: 'C:/repos/web', branch: 'feat/login' }] },
  });
  const system = hubSystemPrompt(ctx);
  assert.ok(system.includes('병합 대상 그룹: "로그인"(id: g_login)'));
  assert.ok(system.includes('repo=C:/repos/web branch=feat/login'));
  assert.ok(system.includes('병합 워크트리에서만'));
  assert.ok(system.includes('merge --ff-only <병합 브랜치>'));
  assert.ok(system.includes('허브가 직접 하지 않는다'), 'Merge 허브가 메인을 직접 갱신하게 안내한다');
  assert.ok(!system.includes('bash 로 `git -C'), 'Merge 허브에게 bash 로 메인을 갱신하라는 안내가 남아 있다');
  assert.ok(system.includes('Merge 그룹에는 지식 관리자를 만들지 않는다'));
  assert.ok(system.includes('wiki_search'));
  const first = hubFirstPrompt(ctx);
  for (const part of ['병합 워크트리', 'create_session({role: "merger"', '--ff-only', '3번', 'wiki_lint({fileRequests: true})', '`reflect` 도구', '반영된 그룹 위키도 함께 지워집니다', '삭제 승인됨', '병합자에게 `say` 로', '새 메인 HEAD']) {
    assert.ok(first.includes(part), `Merge 흐름 누락: ${part}`);
  }
  assert.ok(!first.includes(MANUAL_WAIT_LINE), 'firstPrompt 가 비어도 Merge 는 흐름을 실행한다');
});

test('봇 지시문: 병합은 Merge 그룹으로만, 삭제는 승인 알림·직접 요청 때만 remove_group 으로 한다', () => {
  const text = botSystemPrompt(makeBot());
  for (const part of ['preset "merge"', '직접 병합하지 않고', '이미 병합 중인 대상이나 Merge 그룹은 대상으로 쓸 수 없다', '삭제 승인됨', 'remove_group', '대상 그룹, Merge 그룹 순서로 지운다']) {
    assert.ok(text.includes(part), `봇 Merge 안내 누락: ${part}`);
  }
  assert.ok(!text.includes('git merge --abort'), '봇에게 그룹 허브용 병합 중단 규칙이 남아 있다');
});

test('병합자 지시문: 역할·책임과 대상 Group Wiki 읽기, Root request 를 도구로 안내한다', () => {
  const ctx = makeRole({ role: 'merger', displayName: '병합자', groupId: 'g_merge', groupName: '병합-로그인', mergeTargetGroupId: 'g_login' });
  const text = roleSystemPrompt(ctx);
  for (const part of ['병합자 "병합자"', 'git merge --no-ff <대상 브랜치>', '기능 추가·리팩터링은 하지 않는다', 'wiki_search', 'wiki_read', 'wiki_request', 'g_login', '허브가 `say` 로 지시한 뒤에만', 'merge --ff-only <병합 브랜치>', '새 메인 HEAD']) {
    assert.ok(text.includes(part), `병합자 지시 누락: ${part}`);
  }
  assert.ok(!text.includes('wiki_write'), '병합자에게 쓰기 도구가 있다');
});
