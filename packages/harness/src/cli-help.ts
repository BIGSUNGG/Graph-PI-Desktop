/**
 * CLI 도움말 표 — cli.ts 가 실제로 읽는 명령·플래그를 한 곳에 적고, cli.ts 는 COMMANDS 를 여기서 가져다 쓴다.
 * 도움말과 동작이 두 곳에서 갈라지지 않게 하려는 의도다(에이전트는 이 문구만 보고 명령을 만든다).
 */

import { STATUS_VALUES } from './contract-values.ts';

/** `show --status` 의 종류별 허용 값 안내 — 검증이 쓰는 STATUS_VALUES 에서 만든다(손으로 복사하지 않는다). */
const STATUS_BY_TYPE = Object.entries(STATUS_VALUES)
  .map(([type, values]) => `${type}: ${values.join(' | ')}`)
  .join(', ');

export type CommandHelp = {
  summary: string;
  usage: readonly string[];
  flags: readonly (readonly [string, string])[];
  examples: readonly string[];
};

export const COMMANDS = [
  'goal',
  'list',
  'route',
  'loop',
  'todo',
  'audit',
  'ask',
  'say',
  'command',
  'show',
  'archive',
  'wiki',
] as const;

export type CommandName = (typeof COMMANDS)[number];

/**
 * 도움말에 쓸 실행 접두사를 만든다. 에이전트는 git-bash 에서 도움말 예시를 복사해 실행하므로
 * 역슬래시는 이스케이프로 먹힌다 — 경로를 `/` 로 바꿔 bash 에서 그대로 쓸 수 있게 한다.
 * 경로에 공백이 있어도 깨지지 않게 따옴표로 감싼다.
 */
export function invocationFor(scriptPath: string): string {
  return `node "${scriptPath.replaceAll('\\', '/')}"`;
}

export const COMMON_FLAGS: readonly (readonly [string, string])[] = [
  ['--group <id>', '그룹 범위 id (--project 와 둘 중 정확히 하나 필수)'],
  ['--project <id>', '프로젝트 범위 id — command(create-group)·say·ask·show·wiki 만 (wiki 는 --group 을 함께 쓸 수 있다)'],
  ['--writer <id>', '기록자 세션 id (기본 PI_SESSION_ID, 그것도 없으면 cli)'],
  ['--session <id>', '기록할 세션 id (기본은 --writer 값)'],
  ['--id <id>', '레코드 id — 같은 id 로 다시 쓰면 마지막 레코드가 이긴다'],
];

/**
 * 명령별 하위 명령. cli.ts 는 이 목록 밖의 위치 인자를 입력 오류로 거부하므로
 * 사용법(usage)과 검증이 같은 목록을 본다 — 목록을 두 곳에 적지 않는다.
 */
export const SUBCOMMANDS: Partial<Record<CommandName, readonly string[]>> = {
  goal: ['complete', 'abort', 'submit'],
  list: ['freeze'],
  loop: ['measure'],
  audit: ['start', 'finish', 'skip'],
  wiki: ['search', 'read', 'template', 'write', 'archive', 'history', 'request', 'requests', 'resolve', 'lint', 'status', 'reflected'],
};

const ENV_VARS: readonly (readonly [string, string])[] = [
  ['GRAPH_PI_DATA_DIR', '상태 폴더 (기본 ~/.graph-pi/data)'],
  ['PI_SESSION_ID', 'Pi 가 bash 에 넣는 현재 세션 id (--writer 기본값, 공백은 무시)'],
];

export const COMMAND_HELP: Record<CommandName, CommandHelp> = {
  goal: {
    summary: 'Goal 생성·완료·중단·조건 개정',
    usage: [
      `goal --group <id> --objective "<목적>" --check "<완료 조건>" [--check ...]`,
      `goal complete --group <id> --id <goalId> [--summary "<요약>"]`,
      `goal abort --group <id> --id <goalId> [--reason "<사유>"]`,
      `goal submit --group <id> --id <goalId>`,
      `goal --group <id> --id <goalId> --revision-bump "<사유>"`,
    ],
    flags: [
      ['--objective <text>', 'Goal 목적 (생성 시 필수)'],
      ['--check <text>', '완료 조건 (생성 시 하나 이상, 반복 지정)'],
      ['--status <status>', 'active | auditing | complete | paused | aborted (기본 active)'],
      [
        '--pause-reason <reason>',
        'user | agent | audit_error | question | loop_bounds | dependency | standby | blocked',
      ],
      ['--loop <loopId>', '연결할 Loop id'],
      ['--verify <cmd>', '완료 주장 전에 앱이 실행할 자동 검증 명령 (생성·--revision-bump 시)'],
      ['--parent-list-item <id>', '이 Goal 을 배정한 List 항목 id'],
      ['--parent-goal <goalId>', '부모 Goal id'],
      [
        '--id <goalId>',
        '대상 Goal id (complete·abort·revision-bump 에서 필수, 생성 시에는 레코드 id)',
      ],
      ['--goal-id <goalId>', '--id 대신 쓸 대상 Goal id (complete·abort·revision-bump)'],
      [
        '--summary <text>',
        'complete 의 완료 요약 — 현재 revision 을 승인한 Audit 이 없으면 완료는 거부된다(복구용 명령)',
      ],
      ['--reason <text>', 'abort 의 중단 사유 (생략 가능)'],
      [
        '--revision-bump <text>',
        '조건 개정 사유 — revision 을 올려 이전 승인을 무효화한다 (조건 통과·증거도 초기화된다)',
      ],
    ],
    examples: [
      `goal --group g1 --writer s1 --id goal_1 --objective "로그인 API 완성" --check "npm test"`,
      `goal complete --group g1 --id goal_1 --summary "테스트 통과"`,
      `goal abort --group g1 --id goal_1 --reason "범위 변경"`,
      `goal submit --group g1 --id goal_1`,
      `goal --group g1 --id goal_1 --revision-bump "완료 조건 변경"`,
    ],
  },
  list: {
    summary: 'List 항목 생성·하위 Goal 고정',
    usage: [
      `list --group <id> --title "<제목>" [--state queued|active] [--goal <goalId>]`,
      `list freeze --group <id> [--goal-id <goalId> ...]`,
    ],
    flags: [
      ['--title <text>', '항목 제목 (생성 시 필수, freeze 에서는 읽지 않는다)'],
      ['--state <state>', 'queued | active (기본 queued)'],
      ['--goal <goalId>', '이 항목의 Goal id'],
      ['--parent-goal <goalId>', '상위 Goal id'],
      ['--order <n>', '큐 순서 (기본 seq)'],
      ['--child-goal <goalId>', '하위 Goal id (반복 지정)'],
      ['--frozen', '하위 Goal 집합을 지금 고정한다'],
      ['--note <text>', '통합 메모'],
      [
        '--goal-id <goalId>',
        'freeze 에서 고정할 하위 Goal id (반복 지정, 생략 시 기존 집합) — 아직 고정되지 않은 항목 전체에 적용된다',
      ],
    ],
    examples: [
      `list --group g1 --writer hub --title "로그인 API" --state queued`,
      `list --group g1 --title "로그인 API" --child-goal goal_1 --child-goal goal_2`,
      `list freeze --group g1 --goal-id goal_1 --goal-id goal_2`,
    ],
  },
  route: {
    summary: 'List 항목의 경로 판정 기록(라우터) — select-session 의 --item 검사와 감사 모델 선택이 이 기록을 본다',
    usage: [
      `route --group <id> --item <listItemId> --path simple|normal|complex --reason "<사유>" [--risk <위험> ...] [--kr <KR-id>]`,
    ],
    flags: [
      ['--item <listItemId>', '판정할 List 항목 id (필수)'],
      ['--path <path>', 'simple | normal | complex (필수) — 위험이 하나라도 있으면 complex 만 쓸 수 있다'],
      [
        '--risk <위험>',
        'auth | payment | concurrency | db-migration | architecture | core-feature (반복 지정, 하나라도 있으면 complex)',
      ],
      ['--reason <text>', '판정 사유 (필수, 감사·이력의 근거가 된다)'],
      ['--kr <KR-id>', '판정에 참고한 지식 요청 id (선택, 여러 개면 첫 값만 남는다)'],
    ],
    examples: [
      `route --group g1 --item item-1 --path complex --risk auth --reason "인증 토큰 검증 변경"`,
      `route --group g1 --item item-2 --path simple --reason "오타 수정"`,
    ],
  },
  loop: {
    summary: 'Loop 시작·측정 기록',
    usage: [
      `loop --group <id> --goal <goalId> --target "<목표>" --measure "<측정 명령>" [--value <n>]`,
      `loop measure --group <id> --loop <loopId> --value <n> [--exit-code <n>]`,
    ],
    flags: [
      ['--goal <goalId>', 'Loop 이 향하는 Goal id (생성 시 필수, measure 에서는 그 Goal 의 최신 Loop)'],
      ['--target <text>', '목표 설명 (생성 시 필수)'],
      ['--measure <cmd>', '측정 명령 (생성 시 필수)'],
      ['--direction <dir>', 'min | max (기본 min)'],
      ['--value <n>', '측정값 (measure 에서 필수)'],
      ['--iteration <n>', '반복 회차 (기본 0)'],
      ['--max <n>', '최대 반복 (기본 50)'],
      ['--time-limit <n>', '시간 상한(초)'],
      ['--token-limit <n>', '토큰 상한'],
      ['--tokens-used <n>', '사용 토큰 (기본 0)'],
      ['--status <status>', 'idle | running | waiting | paused | done | stopped (기본 idle)'],
      ['--loop <loopId>', '대상 Loop id (measure) — 생략하면 --goal 의 최신 Loop'],
      ['--loop-id <loopId>', '--loop 대신 쓸 대상 Loop id (--id 도 같은 값으로 읽는다)'],
      ['--exit-code <n>', '측정 명령 종료 코드 (기본 0)'],
      ['--stderr <text>', '측정 명령 stderr 요약'],
    ],
    examples: [
      `loop --group g1 --writer s1 --id loop_1 --goal goal_1 --target "실패 0" --measure "npm test" --value 3`,
      `loop measure --group g1 --loop loop_1 --value 0 --exit-code 0`,
    ],
  },
  todo: {
    summary: 'TODO 생성·상태 갱신',
    usage: [
      `todo --group <id> --text "<할 일>" [--status todo|doing|done] [--scope session|group]`,
      `todo --group <id> --id <todoId> --text "<할 일>" --status done`,
    ],
    flags: [
      ['--text <text>', '할 일 내용 (필수)'],
      ['--status <status>', 'todo | doing | done (기본 todo)'],
      ['--scope <scope>', 'session | group (기본 session)'],
    ],
    examples: [`todo --group g1 --writer s1 --text "로그인 화면 점검" --status doing`],
  },
  audit: {
    summary: 'Audit 기록·시작·종료·생략',
    usage: [
      `audit --group <id> --goal <goalId> (--verdict <verdict> | --gate <gate> ...) [--summary "<근거>"]`,
      `audit start --group <id> --goal <goalId>`,
      `audit finish --group <id> --goal <goalId> (--verdict <verdict> | --gate <gate> ...) --summary "<근거>"`,
      `audit skip --group <id> --goal <goalId> --reason "<사유>" [--by <id>]`,
    ],
    flags: [
      ['--goal <goalId>', '감사 대상 Goal id (필수)'],
      [
        '--gate <gate>',
        'passed | pending | none (반복 지정 — 모두 passed 여야 approved, 아니면 rejected. --verdict 와 함께 쓸 수 없고 start·skip 에서는 받지 않는다)',
      ],
      [
        '--verdict <verdict>',
        'approved | rejected | impossible | error (게이트로 표현할 수 없는 판정용 — 직접 기록·finish 모두 --verdict 또는 --gate 중 하나가 필수, start·skip 에서는 받지 않는다)',
      ],
      ['--summary <text>', '판정 근거 요약 (진행 중인 Audit 을 끝낼 때 필수)'],
      ['--scope <scope>', 'session | parent | group (기본 session)'],
      ['--audit-session <id>', '감사 세션 id'],
      [
        '--revision <n>',
        '감사 대상 revision (기본 1 — start·finish 는 생략 시 대상 Goal 의 현재 revision. 진행 중 Audit 을 끝낼 때 그 Audit 의 revision 과 다르면 거부한다)',
      ],
      ['--commit <hash>', '감사 기록에 고정할 커밋 해시 (감사 중 변경 판정 기준)'],
      ['--cwd <path>', '워크트리 상태를 비교할 경로 (기본 현재 디렉터리)'],
      ['--report <text>', '상세 보고'],
      [
        '--cause <원인>',
        'rejected 의 실패 원인: impl | design | requirement | wiki | env (기본 impl). 재라우팅 규칙이 이 값으로 갈린다',
      ],
      ['--model <name>', '감사에 쓴 모델'],
      ['--reason <text>', 'skip 사유 (skip 에서 필수)'],
      ['--by <id>', 'skip 을 결정한 주체 (기본은 --writer 값)'],
    ],
    examples: [
      `audit --group g1 --writer audit-agent --goal goal_1 --gate passed --summary "테스트 통과"`,
      `audit start --group g1 --writer audit-agent --goal goal_1`,
      `audit finish --group g1 --goal goal_1 --gate none --summary "만료 처리 누락"`,
      `audit skip --group g1 --goal goal_1 --reason "하위 Goal 없음" --by hub`,
    ],
  },
  ask: {
    summary: '사용자 질문 남기기',
    usage: [
      `ask --group <id> --question "<질문>" --option <a> [--option <b> ...] [--multi]`,
      `ask --project <id> --question "<질문>" --option <a> [--option <b> ...] [--multi]`,
    ],
    flags: [
      ['--question <text>', '질문 본문 (필수)'],
      ['--header <text>', '질문 제목 (기본 질문)'],
      ['--option <label>', '선택지 (필수, 하나 이상 반복 지정 — 선택지가 없으면 사용자가 답할 수 없어 거부된다)'],
      ['--multi', '복수 선택 허용'],
      ['--sequence <n>', '질문 순번 (기본 seq)'],
    ],
    examples: [
      `ask --group g1 --writer s1 --question "배포 시점?" --option 지금 --option 내일`,
      `ask --project p1 --writer bot1 --question "새 그룹 이름은?" --option 로그인 --option 결제`,
    ],
  },
  say: {
    summary: '세션 사이 메시지 남기기',
    usage: [
      `say --group <id> --text "<본문>" [--from <sessionId>] [--to <sessionId>]`,
      `say --project <id> --text "<본문>" --to <받는 이름>`,
    ],
    flags: [
      ['--text <text>', '메시지 본문 (필수)'],
      ['--from <sessionId>', '보내는 세션 id (기본 --session 값, 생략 시 기록자)'],
      [
        '--to <받는 이>',
        '받는 세션 id (기본 --session 값, 생략 시 기록자). --project 범위에서는 방의 이름: Bot · <그룹>/허브 · 사용자 (공백은 - 로)',
      ],
    ],
    examples: [
      `say --group g1 --from s1 --to s2 --text "API 스키마 확정했습니다"`,
      `say --group g1 --to 사용자 --text "구현을 마쳤습니다"`,
      `say --project p1 --writer bot1 --to 로그인/허브 --text "로그인 그룹을 만들었습니다. 시작하세요"`,
      `say --project p1 --writer hub1 --to Bot --text "그룹 준비가 끝났습니다"`,
    ],
  },
  command: {
    summary: '워크트리·세션·그룹 조작 요청',
    usage: [
      `command --group <id> --action <action> --target <id> [--value "<새 이름>"]`,
      `command --project <id> --action create-group --value "<그룹 이름>" --folder <폴더 이름> --preset feature|loop|manual --prompt "<첫 프롬프트>"`,
      `command --project <id> --action create-group --value "병합-<대상 그룹 이름>" --folder <폴더 이름> --preset merge --target <대상 그룹 이름> [--prompt "<사용자 요청 원문>"]`,
      `command --project <id> --writer <봇 세션 id> --action create-query --value "<이름>" --prompt "<질문>"`,
      `command --project <id> --writer <봇 세션 id> --action remove-query --target <질의자 세션 id 또는 Bot/이름 또는 그룹/이름>`,
      `command --group <id> --action create-session --role planner|architect|implementer|senior|reviewer|knowledge|merger --value "<표시 이름>" [--repo "<저장소>"] [--item <List 항목 id>] [--target <워크트리 id>] --prompt "<지시>"`,
      `command --group <id> --action create-query --value "<이름>" --prompt "<질문>"`,
      `command --group <id> --action remove-query --target <질의자 세션 id 또는 그룹/이름>`,
      `command --group <id> --action reflect`,
      `command --project <id> --action remove-group --target <그룹 이름>`,
    ],
    flags: [
      [
        '--action <action>',
        'remove-worktree | rename-worktree | remove-session | rename-session | create-group | create-session | create-query | remove-query | reflect | remove-group (필수)',
      ],
      ['--target <id>', '대상 워크트리·세션·질의자 id. create-group 은 merge 프리셋의 대상 그룹 이름(필수), remove-group 은 그룹 이름, create-session 은 기존 워크트리를 쓸 때만(planner·architect 는 쓸 수 없다). 프로젝트 범위 remove-query 는 세션 id·Bot/이름·그룹/이름'],
      ['--item <id>', 'create-session 이 맡은 과업 List 항목 id. 있으면 그 항목의 최신 경로가 허용한 역할만 만들 수 있다'],
      ['--value <text>', 'rename 일 때 새 이름, create-group 은 그룹 이름, create-session 은 세션 표시 이름'],
      ['--preset <kind>', 'create-group 의 프리셋: feature | loop | manual | merge (필수)'],
      ['--folder <folder>', 'create-group 의 그룹 폴더 이름. 영문·숫자·-·_ 만 쓸 수 있고 폴더는 <프로젝트 폴더>/group_<folder> 다 (필수)'],
      ['--prompt <text>', 'create-group 은 그룹 허브의 첫 프롬프트(merge 는 선택, 나머지는 필수), create-session 은 세션에 줄 지시 (필수)'],
      [
        '--role <role>',
        'create-session 의 역할: planner | architect | implementer | senior | reviewer | knowledge | merger (필수). 병합자는 Merge 그룹에서만, 질의자는 create-query 로 만든다. planner·architect 는 워크트리 없이 그룹 폴더에서 시작한다',
      ],
      ['--repo <path>', 'create-session 이 일할 프로젝트 저장소 경로 (planner·architect 는 생략 가능, 그 외 역할은 필수)'],
    ],
    examples: [
      `command --group g1 --writer hub --action rename-worktree --target wt1 --value "로그인 API"`,
      `command --project p1 --writer bot1 --action create-group --value "로그인" --folder login --preset feature --prompt "로그인 화면을 만든다"`,
      `command --project p1 --writer bot1 --action create-group --value "병합-로그인" --folder login-merge --preset merge --target 로그인`,
      `command --project p1 --writer bot1 --action create-query --value "의존성 조사" --prompt "이 저장소 의존성 최신인가?"`,
      `command --group g1 --writer hub1 --action create-session --role implementer --value "구현자" --repo "C:/work/web" --prompt "로그인 API 를 구현한다"`,
    ],
  },
  show: {
    summary: '그룹·프로젝트 상태 스냅샷(JSON) 출력 — 필터를 주면 맞는 레코드 배열만 출력',
    usage: [
      `show --group <id> [--type <종류>] [--status <상태>] [--id <id>]`,
      `show --project <id> [--type <종류>] [--status <상태>] [--id <id>]`,
    ],
    flags: [
      [
        '--type <종류>',
        'goal | list_item | route | loop | audit | todo | question | message | command — 그 종류의 레코드만. 필터(--type·--status·--id)를 하나라도 주면 스냅샷 대신 맞는 레코드의 JSON 배열만 내고, 없으면 []',
      ],
      [
        '--status <상태>',
        `그 status 를 가진 레코드만. --type 이 있으면 그 종류의 값만 쓴다 — ${STATUS_BY_TYPE}. --type 이 없으면 위 모든 값. list_item·audit 는 status 가 없다`,
      ],
      ['--id <id>', '그 id 의 레코드만 (필터 세 개는 모두 만족해야 한다 — AND)'],
    ],
    examples: [
      `show --group g1`,
      `show --project p1`,
      `show --group g1 --type question --status pending`,
      `show --project p1 --type command`,
    ],
  },
  archive: {
    summary: '아카이브된 Goal 과 Audit 이력 출력',
    usage: [`archive --group <id>`],
    flags: [],
    examples: [`archive --group g1`],
  },
  wiki: {
    summary: '프로젝트 위키 페이지 검색·읽기·쓰기와 지식 요청(KR)·반영',
    usage: [
      `wiki search --project <id> --query "<질문>" [--group <id>] [--kind <kind>] [--limit 10] [--all]`,
      `wiki read --project <id> --page <slug> [--group <id>]`,
      `wiki template --project <id> --kind <kind>`,
      `wiki write --project <id> --page <slug> --base-revision <n> --title "<제목>" --kind <kind> --summary "<요약>" --body-file <경로> --reason "<이유>" [--group <id>] [--status draft|verified] [--anchor <repoKey>@[<branch>:]<path> ...] [--supersedes <slug> ...] [--amends <slug> ...] [--kr <KR-id>]`,
      `wiki archive --project <id> --page <slug> --base-revision <n> --reason "<이유>" [--group <id>]`,
      `wiki history --project <id> --page <slug> [--group <id>]`,
      `wiki request --project <id> --question "<질문>" --reason "<이유>" [--group <id>] [--scope <경로> ...] [--page <slug>]`,
      `wiki requests --project <id> [--group <id>] [--status open|resolved] [--id <KR-id>]`,
      `wiki resolve --project <id> --id <KR-id> (--page <slug> | --unknown <점> ...) [--group <id>]`,
      `wiki lint --project <id> [--group <id>] [--page <slug>] [--file-requests]`,
      `wiki status --project <id> [--pending]`,
      `wiki reflected --project <id> --group <id> --pages <slug> ...`,
    ],
    flags: [
      ['--page <slug>', '위키 페이지 slug (read·write·archive·history·resolve·lint 에서 사용)'],
      ['--kind <kind>', '페이지 종류: structure | feature | plan | term | work | decision | issue | attempt | howto (template·write 필수, search 선택)'],
      ['--title <text>', '페이지 제목 (write 필수)'],
      ['--summary <text>', '페이지 요약 20~200자 (write 필수)'],
      ['--status <status>', 'write 의 저장 status: draft | verified. requests 필터: open | resolved'],
      ['--body-file <path>', '본문을 읽을 파일 (write 필수)'],
      ['--base-revision <n>', '기준 revision 번호 (write·archive 필수)'],
      ['--reason <text>', '쓰기·보관·지식 요청 이유 (write·archive·request 필수)'],
      ['--anchor <anchor>', '코드 앵커 <repoKey>@[<branch>:]<path> (반복 지정)'],
      ['--supersedes <slug>', '대체하는 같은 위키 페이지 slug (반복 지정)'],
      ['--amends <slug>', '고치는 Root 페이지 slug (Group Wiki, 반복 지정)'],
      ['--kr <KR-id>', '해결한 지식 요청 id'],
      ['--query <text>', '검색어 (search 필수)'],
      ['--limit <n>', '검색 결과 최대 개수 (기본 10, 그룹과 Root 각각)'],
      ['--all', 'archived 페이지 포함 (search)'],
      ['--question <text>', '지식 요청 질문 (request 필수)'],
      ['--scope <path>', '지식 요청 범위 경로 (반복 지정)'],
      ['--unknown <text>', '해결하며 밝힌 모르는 점 (resolve, 반복 지정)'],
      ['--file-requests', 'stale 페이지마다 Root KR 자동 생성 (lint, Root 전용)'],
      ['--pending', '반영 대기 그룹만 출력 (status)'],
      ['--pages <slug>', '반영한 Root 페이지 slug (reflected, 반복 지정)'],
    ],
    examples: [
      `wiki search --project p1 --query "토큰 갱신" --group g1`,
      `wiki read --project p1 --page auth-flow`,
      `wiki template --project p1 --kind feature`,
      `wiki write --project p1 --group g1 --writer km --page auth-flow --base-revision 0 --title "인증 흐름" --kind feature --summary "토큰 갱신 흐름을 정리한다" --body-file "C:/tmp/body.md" --reason "조사 결과"`,
      `wiki request --project p1 --writer impl --question "토큰 만료는 어디서 처리하나?" --reason "소스에서 못 찾음" --scope src/auth.ts`,
      `wiki requests --project p1 --status open`,
      `wiki resolve --project p1 --writer km --id KR-001 --page auth-flow`,
      `wiki lint --project p1 --file-requests`,
      `wiki status --project p1 --pending`,
      `wiki reflected --project p1 --writer km --group g1 --pages auth-flow`,
    ],
  },
};

function padded(entries: readonly (readonly [string, string])[]): string[] {
  const width = Math.max(...entries.map(([name]) => name.length));
  return entries.map(([name, desc]) => `  ${name.padEnd(width)}  ${desc}`);
}

function renderOverview(invocation: string): string {
  const commandEntries = COMMANDS.map((name): readonly [string, string] => [
    name,
    COMMAND_HELP[name].summary,
  ]);
  const lines = [
    '하네스 CLI — 그룹 상태(Goal·List·Loop·Audit·TODO·질문·메시지)를 append-only 로 남긴다.',
    '',
    '사용법:',
    `  ${invocation} <명령> [플래그...]`,
    `  ${invocation} <명령> --help`,
    `  ${invocation} help [명령]`,
    '',
    '명령:',
    ...padded(commandEntries),
    '',
    '공통 플래그:',
    ...padded(COMMON_FLAGS),
    '',
    '환경변수:',
    ...padded(ENV_VARS),
    '',
    `명령별 사용법은 \`${invocation} <명령> --help\` 로 확인한다.`,
  ];
  return `${lines.join('\n')}\n`;
}

/**
 * usage·examples 는 명령부터 적는다(호출 경로는 렌더할 때 붙인다) — 실행 접두사가 실제 호출 경로와
 * 어긋나면 에이전트가 복사한 예시가 실패하므로, 접두사는 호출자만 정한다.
 */
function renderCommandHelp(name: CommandName, invocation: string): string {
  const help = COMMAND_HELP[name];
  const lines = [
    `${name} — ${help.summary}`,
    '',
    '사용법:',
    ...help.usage.map((usage) => `  ${invocation} ${usage}`),
  ];
  if (help.flags.length > 0) {
    lines.push('', '플래그:', ...padded(help.flags));
  }
  lines.push(
    '',
    '예시:',
    ...help.examples.map((example) => `  ${invocation} ${example}`),
    '',
    `공통 플래그와 환경변수는 \`${invocation} help\` 에서 확인한다.`,
  );
  return `${lines.join('\n')}\n`;
}

/**
 * 인자가 없으면 명령 목록·공통 플래그·환경변수 개요를, 명령을 주면 그 명령의 사용법·플래그·예시를 돌려준다.
 * `invocation` 은 `node "<경로>"` 같은 완성된 실행 접두사 — 실제 호출 경로를 그대로 보여주려고 받는다.
 * 모르는 이름은 호출자가 이미 걸러내지만, 도움말이 예외로 실패하지 않도록 개요로 물러난다.
 */
export function renderHelp(command: string | undefined, invocation: string): string {
  const known = COMMANDS.find((candidate) => candidate === command);
  return known === undefined ? renderOverview(invocation) : renderCommandHelp(known, invocation);
}

/** 레벤슈타인 편집거리 — 오타 제안에만 쓰므로 의존성 없이 직접 센다. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const substituted = (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      const deleted = (previous[j] ?? 0) + 1;
      const inserted = (current[j - 1] ?? 0) + 1;
      current.push(Math.min(substituted, deleted, inserted));
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

/**
 * 편집거리 2 이내에서 가장 가까운 후보를 돌려준다. 거리가 같으면 앞의 후보를 지킨다
 * (COMMANDS 순서가 곧 추천 우선순위다). 후보가 없으면 null.
 */
export function suggest(input: string, candidates: readonly string[]): string | null {
  let best: string | null = null;
  let bestDistance = 3; // 3 은 제안하지 않는 거리 — 2 이하만 후보가 된다.
  for (const candidate of candidates) {
    const distance = editDistance(input, candidate);
    if (distance >= bestDistance) continue;
    best = candidate;
    bestDistance = distance;
  }
  return best;
}
