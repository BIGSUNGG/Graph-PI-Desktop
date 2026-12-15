// 목업 전용 더미 데이터. 실제 Pi JSONL / Orca CLI 와 무관하다.
// 가상의 제품 "Nimbus"(B2B SaaS)와 실험용 프로젝트 "Sandbox" 를 쓴다.
// 구조는 앱의 실제 모델을 따른다: 프로젝트 ⊃ 그룹 ⊃ 워크트리 ⊃ 세션 (SPEC-bots 사이드바 규칙).
window.MOCK = {
  nowLabel: '2026-12-15 10:00',

  // 프로젝트 — 봇(Bot) 세션은 프로젝트마다 하나다. 프로젝트 방(전체)의 참가자다.
  projects: [
    { id: 'p-nimbus', name: 'Nimbus', folder: 'C:\\Users\\DAESUNG\\orca\\projects\\nimbus', repos: ['web', 'api', 'worker'], bot: 's-bot-nimbus', selected: true },
    { id: 'p-sandbox', name: 'Sandbox', folder: 'C:\\Users\\DAESUNG\\orca\\projects\\sandbox', repos: ['scratch'], bot: 's-bot-sandbox', selected: false },
  ],

  // 그룹 — 폴더는 <프로젝트 폴더>/<그룹 슬러그>. 허브 세션은 그룹 폴더에서 시작한다.
  groups: [
    { id: 'g-onboard', projectId: 'p-nimbus', name: '고객-온보딩', hub: 's-hub-onboard', folder: 'C:\\Users\\DAESUNG\\orca\\projects\\nimbus\\고객-온보딩', note: '가입부터 첫 프로젝트 생성까지' },
    { id: 'g-billing', projectId: 'p-nimbus', name: '결제-개선', hub: 's-bill-hub', folder: 'C:\\Users\\DAESUNG\\orca\\projects\\nimbus\\결제-개선', note: '' },
    { id: 'g-lab', projectId: 'p-sandbox', name: '실험', hub: 's-lab-hub', folder: 'C:\\Users\\DAESUNG\\orca\\projects\\sandbox\\실험', note: '' },
  ],

  // 워크트리 — 루트(메인) 워크트리와 기능 워크트리. merge 는 from → to 머지 관계다.
  worktrees: [
    { id: 'wt-root-onboard', groupId: 'g-onboard', repo: 'web', branch: 'main', root: true, dirty: false, base: '' },
    { id: 'wt-onboard-api', groupId: 'g-onboard', repo: 'api', branch: 'feature/onboard-api', root: false, dirty: false, base: 'main' },
    { id: 'wt-onboard-web', groupId: 'g-onboard', repo: 'web', branch: 'feature/onboard-web', root: false, dirty: true, base: 'main' },
    { id: 'wt-billing-api', groupId: 'g-billing', repo: 'api', branch: 'feature/billing-retry', root: false, dirty: false, base: 'main' },
    { id: 'wt-lab-scratch', groupId: 'g-lab', repo: 'scratch', branch: 'main', root: true, dirty: false, base: '' },
  ],
  merges: [
    { from: 'wt-onboard-api', to: 'wt-root-onboard', label: 'merge' },
  ],

  // 세션 — role: 허브·기획자·설계자·구현자·시니어 구현자·리뷰어·지식 관리자·질의자·감사자·봇
  // status: running | waiting(질문 대기) | idle | done | failed
  // external: 앱 밖에서 띄운 pi 세션(보낼 수 없음). querier: 질의자 세션.
  sessions: [
    { id: 's-hub-onboard', groupId: 'g-onboard', worktreeId: null, title: '고객-온보딩/허브', role: '허브', status: 'running', model: 'anthropic/claude-sonnet-4.5', started: '08:40', last: '10:00', tokens: '182k', lastTool: 'create-session', parentId: null, audit: false, external: false, querier: false, questions: 1, slots: ['good', 'active'], terminal: 'live' },
    { id: 's-plan-onboard', groupId: 'g-onboard', worktreeId: 'wt-root-onboard', title: '온보딩 명세', role: '기획자', status: 'idle', model: 'openai/gpt-5', started: '08:44', last: '09:12', tokens: '64k', lastTool: 'read', parentId: 's-hub-onboard', audit: false, external: false, querier: false, questions: 0, slots: ['good'], terminal: 'exited' },
    { id: 's-impl-api', groupId: 'g-onboard', worktreeId: 'wt-onboard-api', title: '온보딩 API', role: '구현자', status: 'running', model: 'opencode-go/deepseek-v4.1-flash', started: '09:15', last: '09:58', tokens: '211k', lastTool: 'bash · pnpm test', parentId: 's-hub-onboard', audit: false, external: false, querier: false, questions: 0, slots: ['good', 'active'], terminal: 'live' },
    { id: 's-rev-api', groupId: 'g-onboard', worktreeId: 'wt-onboard-api', title: '온보딩 API 리뷰', role: '리뷰어', status: 'idle', model: 'anthropic/claude-haiku-5-5', started: '09:40', last: '09:47', tokens: '38k', lastTool: 'read', parentId: 's-impl-api', audit: false, external: false, querier: false, questions: 0, slots: [], terminal: 'exited' },
    { id: 's-impl-web', groupId: 'g-onboard', worktreeId: 'wt-onboard-web', title: '온보딩 화면', role: '구현자', status: 'waiting', model: 'opencode-go/deepseek-v4.1-flash', started: '09:22', last: '09:55', tokens: '146k', lastTool: 'question', parentId: 's-hub-onboard', audit: false, external: false, querier: false, questions: 1, slots: ['active', 'wait'], terminal: 'live' },
    { id: 's-audit-onboard', groupId: 'g-onboard', worktreeId: 'wt-root-onboard', title: '그룹 Audit', role: '감사자', status: 'done', model: 'anthropic/claude-haiku-5-5', started: '09:30', last: '09:36', tokens: '92k', lastTool: 'read', parentId: 's-hub-onboard', audit: true, external: false, querier: false, questions: 0, slots: ['bad'], terminal: 'exited' },
    { id: 's-q-onboard', groupId: 'g-onboard', worktreeId: null, title: 'Nimbus 결제 질의', role: '질의자', status: 'done', model: 'anthropic/claude-haiku-5-5', started: '09:05', last: '09:08', tokens: '21k', lastTool: 'read', parentId: null, audit: false, external: false, querier: true, questions: 0, slots: [], terminal: 'exited' },
    { id: 's-ext-1', groupId: 'g-onboard', worktreeId: 'wt-root-onboard', title: 'pi 직접 실행', role: '사용자', status: 'idle', model: 'openai/gpt-5', started: '07:55', last: '08:20', tokens: '12k', lastTool: '', parentId: null, audit: false, external: true, querier: false, questions: 0, slots: [], terminal: null },
    { id: 's-bill-hub', groupId: 'g-billing', worktreeId: null, title: '결제-개선/허브', role: '허브', status: 'idle', model: 'anthropic/claude-sonnet-4.5', started: '08:02', last: '09:30', tokens: '74k', lastTool: '', parentId: null, audit: false, external: false, querier: false, questions: 0, slots: ['wait'], terminal: 'exited' },
    { id: 's-impl-billing', groupId: 'g-billing', worktreeId: 'wt-billing-api', title: '재시도 로직', role: '구현자', status: 'running', model: 'openai/gpt-5', started: '09:50', last: '10:00', tokens: '58k', lastTool: 'edit', parentId: 's-bill-hub', audit: false, external: false, querier: false, questions: 0, slots: ['good', 'active'], terminal: 'live' },
    { id: 's-lab-hub', groupId: 'g-lab', worktreeId: null, title: '실험/허브', role: '허브', status: 'idle', model: 'pi 기본값', started: '07:30', last: '07:31', tokens: '3k', lastTool: '', parentId: null, audit: false, external: false, querier: false, questions: 0, slots: [], terminal: 'exited' },
    { id: 's-lab-impl', groupId: 'g-lab', worktreeId: 'wt-lab-scratch', title: '스크래치 실험', role: '구현자', status: 'failed', model: 'openai/gpt-5', started: '07:40', last: '07:52', tokens: '29k', lastTool: 'bash · npm run build', parentId: 's-lab-hub', audit: false, external: false, querier: false, questions: 0, slots: ['bad'], terminal: 'exited' },
    { id: 's-bot-nimbus', groupId: null, worktreeId: null, title: 'Bot', role: '봇', status: 'running', model: 'anthropic/claude-sonnet-4.5', started: '08:00', last: '10:00', tokens: '96k', lastTool: 'create-group', parentId: null, audit: false, external: false, querier: false, questions: 1, slots: ['good'], terminal: 'live' },
    { id: 's-bot-sandbox', groupId: null, worktreeId: null, title: 'Bot', role: '봇', status: 'idle', model: 'pi 기본값', started: '07:20', last: '07:25', tokens: '5k', lastTool: '', parentId: null, audit: false, external: false, querier: false, questions: 0, slots: [], terminal: 'exited' },
  ],

  // 참고: 봇 세션 역할은 '봇'. 사이드바 그룹 목록에는 나오지 않고 프로젝트 방(전체)의 참가자다.

  // 세션 메시지. 한 턴은 user 메시지 또는 assistant 턴(생각·도구·답변)이다.
  messages: {
    's-impl-api': [
      { t: '09:15', who: 'user', text: '온보딩 API 엔드포인트를 만들어. 스키마는 명세대로.' },
      { t: '09:16', who: 'assistant', think: '명세의 가입 필드와 기존 users 테이블을 대조한다.', tools: [{ name: 'read', arg: 'api/src/users/schema.ts', result: '142 lines' }], text: '가입 엔드포인트 POST /onboard 를 추가했고, 이메일 중복은 409 로 응답하게 했습니다.', tm: '09:17' },
      { t: '09:58', who: 'user', text: '테스트도 돌려 줘.' },
      { t: '09:58', who: 'assistant', think: '', tools: [{ name: 'bash', arg: 'pnpm test', result: '36 passed' }], text: '테스트 36개가 모두 통과했습니다.', tm: '09:59' },
    ],
    's-impl-web': [
      { t: '09:22', who: 'user', text: '온보딩 화면 3단계를 구현해. 목업은 mock/ 기준.' },
      { t: '09:55', who: 'assistant', think: '가입 완료 후 프로젝트 생성으로 넘어갈지 정해야 한다.', tools: [{ name: 'question', arg: '완료 후 이동', result: '대기 중' }], text: '가입 완료 뒤 어디로 보낼지 정해 주세요.', tm: '09:55' },
    ],
    's-hub-onboard': [
      { t: '08:40', who: 'user', text: '고객 온보딩 그룹을 시작하자. API와 화면을 나눠 줘.' },
      { t: '08:41', who: 'assistant', think: '', tools: [{ name: 'create-session', arg: 'role=구현자 worktree=feature/onboard-api', result: 'ok' }], text: '구현 세션을 두 개 만들었습니다. API 먼저 진행합니다.', tm: '08:41' },
      { t: '09:31', who: 'assistant', think: '', tools: [{ name: 'question', arg: '@사용자', result: '대기 중' }], text: '온보딩 화면의 마지막 이동 경로를 확인해야 합니다. 화면 질문에 답해 주세요.', tm: '09:31' },
    ],
    's-bot-nimbus': [
      { t: '08:00', who: 'user', text: 'Nimbus 프로젝트 봇입니다. 그룹을 나눠 줘.' },
      { t: '08:02', who: 'assistant', think: '', tools: [{ name: 'create-group', arg: '고객-온보딩 (prompt)', result: 'ok' }], text: '고객 온보딩 그룹을 만들었습니다.', tm: '08:02' },
      { t: '09:40', who: 'assistant', think: '', tools: [{ name: 'question', arg: '@사용자', result: '대기 중' }], text: '결제-개선 그룹도 같은 모델로 만들까요?', tm: '09:40' },
    ],
    's-q-onboard': [
      { t: '09:05', who: 'user', text: '결제 재시도 정책이 명세에 어떻게 적혀 있어?' },
      { t: '09:08', who: 'assistant', think: '', tools: [{ name: 'read', arg: 'docs/billing.md', result: '18 lines' }], text: '명세는 3회 재시도 후 실패로 기록한다고 적혀 있습니다. 읽기 전용으로 답했습니다.', tm: '09:08' },
    ],
  },

  // 프로젝트 방(전체). 줄 형식은 `시각  <보낸 이름> : @<받는 이름> 본문`.
  room: {
    'p-nimbus': [
      { t: '08:00', from: '사용자', to: 'Bot', text: 'Nimbus 프로젝트 봇입니다. 그룹을 나눠 줘.' },
      { t: '08:02', from: 'Bot', to: '고객-온보딩/허브', text: '고객 온보딩 범위를 맡겨 주세요. 첫 프롬프트 전달 완료.' },
      { t: '09:40', from: 'Bot', to: '사용자', text: '결제-개선 그룹도 같은 모델로 만들까요?', question: true, qid: 'q-room-1' },
      { t: '09:41', from: '고객-온보딩/허브', to: '사용자', text: '화면 질문 하나가 대기 중입니다. 답을 기다립니다.', question: true, qid: 'q-hub-1' },
    ],
  },

  // 답을 기다리는 질문. scope: room(프로젝트 범위, 방에서만) | group(그룹 범위, 인스펙터·인라인 카드에도)
  questions: [
    { id: 'q-hub-1', scope: 'group', sessionId: 's-hub-onboard', from: '고객-온보딩/허브', text: '온보딩 화면의 마지막 이동 경로를 확인해야 합니다.', options: ['프로젝트 생성', '대시보드'] },
    { id: 'q-impl-web', scope: 'group', sessionId: 's-impl-web', from: '온보딩 화면', text: '가입 완료 뒤 어디로 보낼지 정해 주세요.', options: ['프로젝트 생성', '대시보드'] },
    { id: 'q-room-1', scope: 'room', sessionId: null, from: 'Bot', text: '결제-개선 그룹도 같은 모델로 만들까요?', options: ['같은 모델', '다른 모델'] },
  ],

  // 오케스트레이션(Orca run). 읽기 전용 화면이다.
  runs: [
    {
      id: 'run-1', groupId: 'g-onboard', title: '온보딩 구현 Run', status: 'running',
      tasks: [
        { id: 't1', title: 'API 스키마', status: 'done', deps: [] },
        { id: 't2', title: '화면 3단계', status: 'running', deps: ['t1'] },
        { id: 't3', title: '통합 리뷰', status: 'pending', deps: ['t2'] },
      ],
      workers: [
        { id: 'w1', taskId: 't1', state: 'done', terminal: 'exited', attention: false, output: 'POST /onboard 추가. 테스트 36개 통과.' },
        { id: 'w2', taskId: 't2', state: 'waiting', terminal: 'live', attention: true, output: '완료 뒤 이동 경로 질문 대기 중.' },
      ],
    },
    { id: 'run-2', groupId: 'g-billing', title: '재시도 정책 검토', status: 'done', tasks: [{ id: 't4', title: '정책 정리', status: 'done', deps: [] }], workers: [{ id: 'w3', taskId: 't4', state: 'done', terminal: 'exited', attention: false, output: '3회 재시도 확인.' }] },
  ],

  // 히스토리 인덱스. 30일 이내 목록과 그 이전 항목을 함께 둔다. body 는 검색 대상 본문이다.
  history: [
    { id: 'h-1', groupId: 'g-onboard', sessionId: 's-impl-api', title: '온보딩 API', date: '2026-12-15', recent: true, body: 'POST /onboard 가입 엔드포인트, 이메일 중복 409 응답' },
    { id: 'h-2', groupId: 'g-onboard', sessionId: 's-plan-onboard', title: '온보딩 명세', date: '2026-12-14', recent: true, body: '가입 필드, 첫 프로젝트 생성 흐름, 실패 시 재시도' },
    { id: 'h-3', groupId: 'g-billing', sessionId: 's-impl-billing', title: '재시도 로직', date: '2026-12-15', recent: true, body: '결제 재시도 3회 후 실패 기록' },
    { id: 'h-4', groupId: 'g-billing', sessionId: null, title: '결제 정책 초안 (2026-10)', date: '2026-10-02', recent: false, body: '정책 초안. 재시도 간격과 알림 문구' },
  ],

  // 설정: 역할별 모델 10개 슬롯. 모델은 pi --list-models 결과다. 첫 항목 'pi 기본값'(빈칸)이 기본이다.
  roles: ['봇', '허브', '기획자', '설계자', '구현자', '시니어 구현자', '리뷰어', '지식 관리자', '질의자', '감사자'],
  models: ['pi 기본값', 'anthropic/claude-sonnet-4.5', 'anthropic/claude-haiku-5-5', 'openai/gpt-5', 'openai-codex/gpt-6.2-sol', 'opencode-go/deepseek-v4.1-flash'],
  thinking: ['기본값', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  roleModels: { '봇': ['anthropic/claude-sonnet-4.5', ''], '허브': ['anthropic/claude-sonnet-4.5', 'high'], '구현자': ['opencode-go/deepseek-v4.1-flash', 'max'], '질의자': ['anthropic/claude-haiku-5-5', 'low'], '감사자': ['anthropic/claude-haiku-5-5', 'xhigh'] },

  // 워크트리 생성에 쓰는 저장소 목록(Orca 등록 저장소). hidden 은 목록에서 빠진다.
  orcaRepos: [{ name: 'web' }, { name: 'api' }, { name: 'worker' }, { name: 'scratch' }, { name: 'smoke-tmp', hidden: true }],

  // 자동 삭제 알림(앱 시작 시). 프로젝트가 없는 그룹·정의 없는 파생 그룹은 삭제되고 이 알림이 남는다.
  autoDeleteNotice: { count: 2, names: ['임시-그룹-1', '임시-그룹-2'] },

  // 워크트리 삭제 미리보기 샘플(미커밋·병합 안 된 브랜치)
  deletePreview: { groups: 1, worktrees: 2, dirty: ['wt-onboard-web'], unmerged: ['feature/onboard-web'] },

  // 주의: 사용자 메시지·답변의 실제 한글 문구는 앱 라벨(docs/30-specs/SPEC-bots.md)과 맞춘다.
};
