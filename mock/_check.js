const fs = require('fs');
// autocrlf 체크아웃(Windows)에서도 `\n` 으로 줄을 가르는 아래 점검이 같게 동작하도록 CRLF 를 LF 로 맞춘다.
const html = fs.readFileSync('mock/index.html', 'utf8').replace(/\r\n/g, '\n');
const js = html.match(/<script>([\s\S]*?)<\/script>/)[1];
global.window = {};
eval(fs.readFileSync('mock/mock-data.js', 'utf8'));
const M = global.window.MOCK;
const hubIds = new Set(M.groups.filter((g) => g.hubSessionId).map((g) => g.hubSessionId));
const errs = [];
try { new Function(js); } catch (e) { errs.push('inline js syntax: ' + e.message); }
const ids = [...js.matchAll(/\$\("([a-z0-9-]+)"\)/g)].map((m) => m[1]);
const all = (html + js).replace(/\\"/g, '"');
const declared = new Set([...all.matchAll(/id="([a-z0-9-]+)"/g)].map((m) => m[1]));
for (const id of new Set(ids)) if (!declared.has(id)) errs.push('missing id: ' + id);
for (const v of ['bots', 'board', 'chat', 'orch', 'history']) {
  if (!declared.has('view-' + v)) errs.push('missing view-' + v);
  if (!html.includes('data-view="' + v + '"')) errs.push('missing nav ' + v);
}
if (!/window\.MOCK/.test(fs.readFileSync('mock/mock-data.js', 'utf8'))) errs.push('MOCK not exported');
if (!M.sessions.every((s) => (s.wt == null ? hubIds.has(s.id) || !!s.querier : M.worktrees.some((w) => w.id === s.wt)))) errs.push('session wt orphan');
// 질의자: 워크트리 없는 세션이고 만든 쪽이 bot(프로젝트 폴더) 이거나 hub(그룹 폴더)다. 루트 세션이다.
if (!M.sessions.every((s) => !s.querier || (s.wt == null && !hubIds.has(s.id) && (s.querier === 'bot' || s.querier === 'hub')))) errs.push('querier invalid: worktree-free root made by bot or hub');
if (!M.sessions.every((s) => !s.querier || s.parent == null)) errs.push('querier must be a root session');
if (!M.sessions.some((s) => s.querier === 'bot') || !M.sessions.some((s) => s.querier === 'hub')) errs.push('need bot and hub querier examples');
if (!M.sessions.some((s) => (M.messages[s.id] || []).some((m) => m.role === 'tool'))) errs.push('no tool messages');
if ((M.messages['s-onb-hub'] || []).filter((m) => m.think).length < 1) errs.push('s-onb-hub think missing');
if (!M.tasks.every((t) => M.runs.some((r) => r.id === t.run))) errs.push('task run orphan');
if (!M.workers.every((w) => M.tasks.some((t) => t.id === w.task))) errs.push('worker task orphan');
const legacy = html.match(/#(?:7aa2f7|14171d|262b33|e7e9ee|5f6672|191d24|8a919e|5a6474|4a5160|3a1f24|1d3b2e|2e2717|1d2637|f07178|6ed3a1|e0af68|3a4150|a9b1c1)/g) || [];
if (legacy.length) errs.push('legacy hex: ' + legacy.join(','));
if ((html.match(/\.innerHTML\s*=/g) || []).length) errs.push('innerHTML assignment');
if (!fs.existsSync('mock/fonts/Geist-Variable.woff2')) errs.push('font missing');
for (const c of ['renderSidebar', 'wt-list', 'nav-search', 'tb-status']) if (!html.includes(c)) errs.push('missing ' + c);
if (!/\.app\{display:grid;grid-template-rows:var\(--tb\)/.test(html)) errs.push('shell grid missing');
if (!/--sidebar:#2a2a2a/.test(html)) errs.push('orca sidebar token missing');
if (!/font:13px\/1\.5 'Geist'/.test(html)) errs.push('Geist body font missing');
if (!/titlebar\{[\s\S]{0,200}?height:var\(--tb\)/.test(html)) errs.push('titlebar height missing');

// 보드 기하: 그룹 · 관리 세션 · 칩이 열 안에 들어가는지
const G = (html.match(/var G = \{ pad: (\d+), colW: (\d+), gap: (\d+), head: (\d+), rowH: (\d+), chipH: (\d+), hubH: (\d+) \}/) || []).slice(1).map(Number);
if (G.length !== 7) errs.push('G const missing');
else {
  const colW = G[1];
  const head = G[3];
  const rowH = G[4];
  const maxToolW = colW - 42;
  if (32 + maxToolW > colW - 10) errs.push('tool chip overflows column: ' + (32 + maxToolW) + ' > ' + (colW - 10));
  if (head + 4 + rowH < 40) errs.push('card header too short for one row');
  // 질의자 열: 허브 오른쪽에 붙는 좌은 열. 워크트리 열보다 좌고 허브 전용 보드(900x480)를 넘지 않는다.
  const Qm = (html.match(/var Q = \{ w: (\d+), head: (\d+), cardH: (\d+), rowGap: (\d+), gap: (\d+) \}/) || []).slice(1).map(Number);
  if (Qm.length !== 5) errs.push('Q const missing (querier column geometry)');
  else {
    const [qw, qhead, qcard, qgap, qgutter] = Qm;
    if (qw >= colW) errs.push('querier column must be narrower than a worktree column');
    if (qgutter > G[2]) errs.push('querier gutter must not exceed the column gap');
    if (G[0] * 2 + 320 + qgutter + qw > 900) errs.push('querier column overflows the hub-only board');
    if (qhead + 3 * (qcard + qgap) + G[0] > 480) errs.push('querier column overflows the hub-only board height');
    if (!/x: G\.pad \+ boardHubW\(totalW, n\) \+ Q\.gap/.test(js)) errs.push('querier column must sit right of the hub card');
    if (!js.includes('totalW - G.pad * 2 - (n ? Q.w + Q.gap : 0)')) errs.push('hub card width must give up the querier column');
  }
}
if (!Array.isArray(M.groups) || M.groups.length !== 6) errs.push('groups !== 6');
if (M.worktrees.length !== 22) errs.push('worktrees !== 22');
if (M.sessions.length !== 38) errs.push('sessions !== 38');
if (M.tasks.length < 15) errs.push('tasks < 15');
if (M.workers.length < 8) errs.push('workers < 8');
if (M.gates.length < 6) errs.push('gates < 6');
if (!M.sessions.every((s) => s.group && M.groups.some((g) => g.id === s.group) && (s.wt == null ? hubIds.has(s.id) || !!s.querier : M.worktrees.some((w) => w.id === s.wt && w.group === s.group)))) errs.push('session group mismatch');
for (const g of M.groups) {
  const h = g.hubSessionId ? M.sessions.filter((s) => s.id === g.hubSessionId)[0] : null;
  if (!h || h.removed) errs.push('group hub orphan: ' + g.id);
  else if (h.wt !== null) errs.push('hub session must bind no worktree: ' + g.id);
  else if (h.group !== g.id) errs.push('hub session group mismatch: ' + g.id);
}
if (M.worktrees.some((w) => w.hub === true)) errs.push('hub worktrees must be 0');
if (!M.sessions.every((s) => Array.isArray(M.messages[s.id]) && M.messages[s.id].length >= 1)) errs.push('session messages missing');
const sessIds = new Set(M.sessions.map((s) => s.id));
const parentOf = (id) => { const s = M.sessions.find((k) => k.id === id); return s && s.parent; };
if (!M.sessions.every((s) => !s.parent || sessIds.has(s.parent))) errs.push('session parent orphan');
if (M.sessions.some((s) => s.parent === s.id)) errs.push('session parent self');
if (M.sessions.some((s) => {
  let slow = s.id, fast = s.id;
  for (let i = 0; i < 40; i++) {
    slow = parentOf(slow); fast = parentOf(parentOf(fast));
    if (!slow || !fast) return false;
    if (slow === fast) return true;
  }
  return true;
})) errs.push('session parent cycle');
if (!M.sessions.some((s) => s.id === 's-onb-review' && s.parent === 's-onb-web' && s.wt === 'wt-onb-web')) errs.push('review session missing');
if (!M.sessions.some((s) => s.id === 's-onb-audit' && s.parent === 's-onb-web' && s.audit)) errs.push('audit session missing');
if (!M.sessions.some((s) => s.id === 's-onb-qa' && s.parent === 's-onb-review')) errs.push('review child session mismatch');
if (!M.worktrees.every((w) => w.loop == null || (w.loop.prompt && w.loop.maxRounds >= 1 && w.loop.round >= 0 && M.loopStates.includes(w.loop.status)))) errs.push('loop invalid');
if (!M.orcaOnly.every((o) => !o.blockedBy || M.groups.some((g) => g.id === o.blockedBy))) errs.push('orcaOnly blockedBy orphan');
if (!Object.keys(M.deletePreview).every((gid) => M.groups.some((g) => g.id === gid))) errs.push('deletePreview group orphan');
if (!M.worktrees.every((w) => M.groups.some((g) => g.id === w.group))) errs.push('worktree group orphan');
const hub = M.sessions.filter((s) => M.sessions.filter((k) => k.parent === s.id && k.wt !== s.wt).length >= 2)[0];
if (!hub) errs.push('hub session missing');
if (!M.sessions.some((s) => s.loop)) errs.push('loop session missing');
if (!M.sessions.some((s) => s.mergeTo)) errs.push('merge session missing');
const fixWts = M.worktrees.filter((w) => w.group === 'g-fix');
const fixRoots = fixWts.filter((w) => fixWts.some((k) => k.parent === w.id));
if (!(fixRoots.length === 1 && fixRoots[0].id === 'wt-develop')) errs.push('fix root must be wt-develop');
if (fixWts.filter((w) => w.parent === 'wt-develop').length !== 2) errs.push('develop child count !== 2');
for (const c of ['.edge-flow', '.edge-dot', 'prefers-reduced-motion', 'animateMotion', 'id="sess-arw"', 'marker-end="url(#sess-arw)"']) if (!html.includes(c)) errs.push('missing ' + c);
if (html.includes('class="legend"')) errs.push('legend markup still present');

// 연결선: 루프 화살촉 + 제거된 회색 계층선
if (!/class="loop-arc"[^;]*?marker-end="url\(#arwl\)"/.test(js)) errs.push('loop arc with marker-end missing');
if (/525252/.test(js)) errs.push('worktree hierarchy edge still drawn');

for (const c of ['#dialog .dialog-wide', '#dialog .dialog-xl', '#dialog .wizard', '#dialog .preset-grid', '#dialog .preset', '#dialog .preset .p-name', '#dialog .preset .p-desc', '#dialog .preset .p-tag', '.panel', '#dialog .kv', '#dialog .side-actions', '#dialog .hintx', '#dialog .del-list', '#dialog .del-item', '#dialog .stats', '#dialog .imp-row', '#dialog .imp-main', '#dialog .imp-name', '#dialog .imp-meta', '#dialog .tabs', '#dialog .tab', '#dialog .loop-actions', '#dialog .field', '#dialog .grid2', '#dialog .notice']) if (!html.includes(c)) errs.push('missing ' + c);
for (const c of ['insp-tools', '세션별 최근 도구', 'tool-row', 'data-tool']) if (!html.includes(c)) errs.push('missing ' + c);
for (const f of ['function lastTool', 'function toolName', 'function toolTextW', 'var maxW = c.w - 42', 'measureText']) if (!js.includes(f)) errs.push('missing ' + f);
for (const f of ['function applyView', 'function setZoom', 'function resetView', 'state.nodePts =', 'pointerdown']) if (!js.includes(f)) errs.push('missing ' + f);
for (const f of ['function sessionRoot', 'function sessionParent', 'function sessionForest', 'function lineageHTML', 'function defaultChat', 'function chatTarget', 'groupSessions(state.group)']) if (!js.includes(f)) errs.push('missing ' + f);
if (!M.runs.every((r) => M.groups.some((g) => g.id === r.group))) errs.push('run group missing');
for (const f of ['M.runs.filter(function (r) { return r.group === state.group; })', '(s.group || "") === state.group', 'histOpen', 'h-item', 'h-detail', 'h-ev', 'h-toggle', 'data-hist']) if (!html.includes(f)) errs.push('missing ' + f);
for (const c of ['.msg.user .bubble', '.think', '.think-line', '.tool-row', '.think-count', '.think .think-at', '.msg.agent .answer-at', '.tool-at']) if (!html.includes(c)) errs.push('missing ' + c);
if (html.includes('class="agent-head"')) errs.push('agent-head still rendered');
if (html.includes('<b>나</b>')) errs.push('user label still rendered');
if (html.includes('.msg.user .head b')) errs.push('user label style still present');
for (const f of ['function turnsOf', 'function thinkHTML', 'function turnHTML', 'function toolParts', 'function toolIcon', 'Thought for ', 'Thinking...', 'class="think"', 'msg user']) if (!js.includes(f)) errs.push('missing ' + f);
if (!M.sessions.some((s) => (M.messages[s.id] || []).some((m) => m.role === 'assistant' && m.think))) errs.push('no assistant think text');
if (!M.sessions.some((s) => (M.messages[s.id] || []).some((m) => m.role === 'assistant' && m.thinkFor > 0))) errs.push('no thinkFor data');
for (const f of ["function dfield", "function dopts", "size: 'dialog-xl'", "size: 'dialog-wide'", 'id="dlg-wtbase"', 'id="dlg-wtmodel"', 'id="dlg-wtprompt"', 'data-loop-act="start"']) if (!js.includes(f)) errs.push('missing ' + f);

// 워크트리 추가 팝업의 레포지토리 선택
const REPOS = M.repos || [];
if (REPOS.length !== 6) errs.push('M.repos must list 6 repositories');
for (const w of M.worktrees.concat(M.orcaOnly)) if (w.repo !== 'hub' && !REPOS.includes(w.repo)) errs.push('seeded repo not in M.repos: ' + w.repo);
for (const f of ['id="dlg-wtrepo"', 'id="dlg-wtfilter"', "dfield('레포지토리'", '<option value="">전체</option>']) if (!js.includes(f)) errs.push('missing ' + f);
if (js.includes('repo: M.repo,')) errs.push('worktree create still hardcodes M.repo');

// 부모 저장소 + 허브
if (!M.workspacesRoot) errs.push('M.workspacesRoot missing');
if (typeof M.slug !== 'function') errs.push('M.slug missing');
for (const [name, want] of [
  ['고객 온보딩', 'gogaek-onboding'],
  ['구독 결제', 'gudok-gyeolje'],
  ['API 성능 루프', 'api-seongneung-rupeu'],
  ['릴리스 안정화', 'rilliseu-anjeonghwa'],
  ['결제 화면', 'gyeolje-hwamyeon'],
  ['보안 점검', 'boan-jeomgeom'],
  ['v2 스프린트', 'v2-seupeurinteu'],
  ['A  B!', 'a-b'],
  ['!!!', ''],
  ['🎉', '']
]) {
  const got = typeof M.slug === 'function' ? M.slug(name) : '';
  if (got !== want) errs.push('slug(' + name + '): ' + got);
}
// R14(결정 9, ADR-0014): 모든 그룹은 프로젝트에 속하고 폴더(hubCwd)는 <프로젝트 폴더>\<그룹 슬러그>이다. 부모 저장소 필드는 없다.
for (const g of M.groups) {
  if ('parentRepo' in g) errs.push('group still has parentRepo: ' + g.id);
  const p = M.projects.filter((x) => x.id === g.project)[0];
  if (!p) errs.push('group without project: ' + g.id);
  else if (g.hubCwd !== p.folder + '\\' + M.slug(g.name)) errs.push('project group hubCwd: ' + g.id + ' = ' + g.hubCwd);
}
for (const w of M.worktrees) {
  const g = M.groups.filter((x) => x.id === w.group)[0];
  if (!g) continue;
  const want = w.hub ? g.hubCwd : g.hubCwd + '\\' + M.slug(w.name);
  if (!w.path) errs.push('worktree path missing: ' + w.id);
  else if (w.path !== want) errs.push('worktree path mismatch: ' + w.id + ' = ' + w.path);
}
if (/M\.repo(?!s)/.test(js)) errs.push('M.repo still referenced');
// ADR-0014: 그룹 편집은 이름·메모·그룹 삭제만이다. 프로젝트 선택·부모 저장소·폴더 안내·이동 안내와 이동 검사 함수는 없다.
for (const f of ['id="dlg-gproject"', 'dlg-gproject-err', 'id="dlg-grepo-edit"', 'dlg-grepo-wrap', 'dlg-gfolder', 'dlg-gmove-note', 'function groupMoveError', 'canMove']) if ((html + js).includes(f)) errs.push('removed group move/parent-repo UI still present: ' + f);
for (const f of ['dlg-gname-err', 'function groupNameError', 'dlg-pdel-excluded', 'dlg-models-loading', 'dlg-settings-save-error', 'M.roomSessions[s.id] && s.id !== g.hubSessionId']) if (!js.includes(f)) errs.push('missing ' + f);
if (M.sessions.some((s) => s.id === 's-infra-qa') && M.roomSessions['s-infra-qa']) errs.push('user-launched session must not be a room participant');
// 사용자 그룹 생성 UI 는 없다(SPEC-bots 결정 7). 그룹은 봇이 만든다.
for (const f of ['id="dlg-grepo"', 'id="dlg-gdup"', 'id="dlg-gprompt"', 'id="dlg-gname"', 'id="group-new"', 'groupCreateDialog', 'PRESET_INFO', 'data-preset="manual"']) {
  if ((html + js).includes(f)) errs.push('removed group-create UI still present: ' + f);
}
if (/dfield\('부모 저장소'[\s\S]{0,240}?dfield\('모델'/.test(js)) errs.push('group create: model/parent repo row still present');
if (!js.includes('id="dlg-wtprompt" rows="4"')) errs.push('worktree add: prompt rows != 4');

// 프로젝트·봇 (SPEC-bots): 화면 전환 맨 위 Bots, 프로젝트 대화상자, 역할별 모델
if (!/<nav class="nav" id="nav">\s*<button class="nav-item[^"]*" data-view="bots">/.test(html)) errs.push('Bots nav button must be first in the nav');
for (const id of ['view-bots', 'n-bots', 'bots-log', 'bots-composer', 'bots-input', 'bots-menu', 'bots-list', 'bots-send', 'project-new', 'settings-open']) if (!declared.has(id)) errs.push('missing bots id: ' + id);
for (const f of ['function renderBots', 'function projectCreateDialog', 'function projectEditDialog', 'function projectDeleteDialog', 'function settingsDialog', 'function parseRoomInput', 'id="dlg-pname"', 'id="dlg-prepo"', 'id="dlg-pdel-name"', 'id="dlg-role-', '프로젝트 없음', '이 삭제는 되돌릴 수 없습니다', '병합되지 않은 브랜치', '비워 두면 pi 기본 모델을 씁니다', '받는 이름을 찾을 수 없습니다', 'from: "user", to: r.key']) if (!js.includes(f)) errs.push('missing bots hook ' + f);
if (!Array.isArray(M.projects) || M.projects.length < 2) errs.push('projects missing');
const roleKeys = Object.keys(M.roleLabels || {});
if (roleKeys.join() !== 'bot,hub,planner,implementer,reviewer,querier') errs.push('role slots must be bot,hub,planner,implementer,reviewer,querier');
if (roleKeys.some((r) => !M.roleModels || !M.roleModels[r] || !('model' in M.roleModels[r]) || !('thinking' in M.roleModels[r]))) errs.push('roleModels slot missing');
if (!M.projects.every((p) => p.repos.length >= 1 && p.repos.every((r) => REPOS.includes(r)))) errs.push('project repo invalid');
if (!M.groups.every((g) => M.projects.some((p) => p.id === g.project))) errs.push('every group must belong to an existing project (ADR-0014)');
// 그룹의 워크트리가 쓰는 저장소는 그 프로젝트의 저장소에 있어야 한다(결정 17의 불변식).
for (const g of M.groups) {
  const p = M.projects.filter((x) => x.id === g.project)[0];
  if (p) for (const w of M.worktrees) if (w.group === g.id && !p.repos.includes(w.repo)) errs.push('worktree repo outside project: ' + w.id);
}
// 방: 기록은 시간순이고 보낸·받는 이름이 실제 참가자이며, 질문·메시지 참조가 맞는다. 도구 호출·사고 기록은 없다.
const partKey = (k) => k === 'user' || k === 'bot' || M.sessions.some((s) => s.id === k);
for (const pid of Object.keys(M.room)) {
  if (!M.projects.some((p) => p.id === pid)) errs.push('room project orphan: ' + pid);
  let last = '';
  for (const e of M.room[pid]) {
    if (e.at < last) errs.push('room not chronological: ' + pid + ' ' + e.at);
    last = e.at;
    if (e.msg && !M.agentMessages.some((m) => m.id === e.msg)) errs.push('room msg orphan: ' + e.msg);
    if (e.q && !M.questions.concat(M.botQuestions).some((q) => q.id === e.q)) errs.push('room question orphan: ' + e.q);
    if (e.q && !partKey(e.by)) errs.push('room question sender orphan: ' + e.q);
    if (!e.msg && !e.q && (!partKey(e.from) || !partKey(e.to) || !e.text)) errs.push('room entry invalid at ' + e.at);
    if (e.role || e.think || e.tool) errs.push('room entry carries tool/think data at ' + e.at);
  }
  const mine = M.groups.filter((g) => g.project === pid).map((g) => g.id);
  for (const e of M.room[pid]) for (const k of [e.from, e.to, e.by]) {
    const sess = M.sessions.filter((s) => s.id === k)[0];
    if (sess && !mine.includes(sess.group)) errs.push('room entry outside project: ' + pid + ' ' + k);
  }
}
if (!M.room[M.projects[0].id].some((e) => e.to === 'user' && e.from === 'bot')) errs.push('room: no @사용자 reply from bot');
if (!M.room[M.projects[0].id].some((e) => e.from === 'user' && e.to === 'bot')) errs.push('room: no user -> bot message');
if (!M.room[M.projects[0].id].some((e) => e.q && M.questions.concat(M.botQuestions).some((q) => q.id === e.q && q.status === 'pending'))) errs.push('room: no pending question card');
if (!M.botQuestions.every((q) => q.project && M.projects.some((p) => p.id === q.project))) errs.push('bot question project orphan');
// 설계 검토 반영(03b): 방 합성 줄(H1), 삭제 재확인(결정 21), 삭제 실패 상태(M7), 슬러그 충돌(B3)
for (const pid of Object.keys(M.room)) for (const e of M.room[pid]) {
  if (!e.via) continue;
  // command 레코드의 --prompt 에서 만든 줄만 via 를 가진다: create-group 은 봇→허브, create-session 은 허브→세션, create/close-querier 는 봇→질의자.
  if (e.via === 'create-group' && !(e.from === 'bot' && /-hub$/.test(e.to))) errs.push('room via create-group must be bot -> hub: ' + e.at);
  else if (e.via === 'create-session' && !(/-hub$/.test(e.from) && !/-hub$/.test(e.to) && e.to !== 'user' && e.to !== 'bot')) errs.push('room via create-session must be hub -> session: ' + e.at);
  else if (e.via === 'create-querier' && !(e.from === 'bot' && M.sessions.some((s) => s.id === e.to && s.querier === 'bot'))) errs.push('room via create-querier must be bot -> bot querier: ' + e.at);
  else if (e.via === 'close-querier' && !(e.from === 'bot' && M.sessions.some((s) => s.id === e.to && s.querier === 'bot'))) errs.push('room via close-querier must be bot -> bot querier: ' + e.at);
  else if (['create-group', 'create-session', 'create-querier', 'close-querier'].indexOf(e.via) < 0) errs.push('room via unknown action: ' + e.via);
  if (e.msg || e.q) errs.push('room via entry must be a plain line: ' + e.at);
}
if (!M.room[M.projects[0].id].some((e) => e.via === 'create-group')) errs.push('room: no create-group prompt line');
if (!M.room[M.projects[0].id].some((e) => e.via === 'create-session')) errs.push('room: no create-session prompt line');
if (!M.room[M.projects[0].id].some((e) => e.via === 'create-querier')) errs.push('room: no create-querier prompt line');
if (!M.room[M.projects[0].id].some((e) => e.via === 'close-querier')) errs.push('room: no close-querier line');
if (!M.room[M.projects[0].id].some((e) => e.from === 's-q-dep' && e.to === 'bot')) errs.push('room: querier answer line missing');
// 질의자 UI 훅: 이름은 <그룹>/<이름>, 사이드바·보드·방·채팅·인스펙터에 나오고 대화는 일반 세션과 같다.
for (const f of ['function querierName', 'function groupQueriers', 'function projectQueriers', 'function querierFolder', 'function querierBundleHTML', 'function querierRowHTML', 'function boardQuerierSvg', 'function boardQuerierCol', '질의 (워크트리 없음)', 's.querier ? querierName(s) : s.title', 'x.querier ? querierName(x) : x.title', 'kind: "질의자"', 'data-qb', "s.querier ? '<p class=\"insp-note\">", 'if (!s || s.querier || s.state === "running"', 'if (qCol) maxBottom = Math.max(maxBottom, qCol.y + qCol.h);']) {
  if (js.indexOf(f) < 0) errs.push('missing querier hook ' + f);
}
// 사이드바 번들: 프로젝트 행 아래 `질의`, 그룹 안 `질의 (워크트리 없음)` 은 워크트리 행보다 앞이다.
if (!js.includes('querierBundleHTML("p:" + p.id, "질의"')) errs.push('sidebar project bundle must be labelled 질의');
if (!/querierBundleHTML\("g:" \+ g\.id, "질의 \(워크트리 없음\)"/.test(js)) errs.push('group bundle must be labelled 질의 (워크트리 없음)');
if (!/'<div class="grp-body">' \+ qhtml \+ body/.test(js)) errs.push('group querier bundle must sit before the worktree rows');
// 방(@ 목록)의 참가자에는 질의자가 들어간다. 데이터로 이름이 Bot/의존성조사 가 되는지 확인한다.
if (!/function roomParticipants[\s\S]{0,900}?projectQueriers\(pid\)/.test(js)) errs.push('room participants must include project queriers');
if (!/function roomParticipants[\s\S]{0,1400}?groupQueriers\(g\.id\)/.test(js)) errs.push('room participants must include hub queriers');
{
  const dep = M.sessions.find((s) => s.id === 's-q-dep');
  if (!dep || dep.querier !== 'bot' || dep.title !== '의존성조사') errs.push('Bot/의존성조사 seed missing (room @ menu item)');
  const api = M.sessions.find((s) => s.id === 's-q-api');
  const apiGroup = api && M.groups.find((g) => g.id === api.group);
  if (!api || api.querier !== 'hub' || !apiGroup) errs.push('hub querier seed missing (room @ menu item)');
  else if (!js.includes('(s.querier === "bot" ? "Bot" : (g ? g.name : s.group)) + "/" + s.title')) errs.push('querier name must be Bot/<이름> or <그룹>/<이름>');
}
// 설정 역할표: 질의자 행은 다른 역할과 같은 select 두 개를 쓴다.
if (!js.includes('Object.keys(M.roleLabels).map(function (r)')) errs.push('settings role rows must come from roleLabels (querier row)');
if (!M.room[M.projects[0].id].some((e) => !e.via && e.from === 'user' && e.to === 'bot')) errs.push('room: say-origin line without via missing');
for (const f of ['data-via=', 'function projectDeleteDialog', 'id="dlg-pdel-changed"', 'role="alert" id="dlg-pdel-changed"', 'id="dlg-pdel-recheck"', 'id="dlg-pdemo-changed"', '삭제를 누르면 봇·허브·세션을 먼저 멈추고 목록을 다시 확인합니다.', '삭제 대상이 바뀌었습니다. 새 목록을 확인하고 이름을 다시 입력하세요.', 'sig(again) !== sig(shown)', '삭제 실패 · 다시 시도', 'data-proj-retry', 'id="dlg-pdel-last"', '프로젝트를 삭제하는 중입니다.']) {
  if (!(html + js).includes(f)) errs.push('missing design-review hook: ' + f);
}
// 결정 21: 이름 입력칸을 비우고 목록을 다시 그린다 — 다시 그린 본문에 입력칸이 새로 들어간다.
if (!/setHTML\(\$\("dlg-body"\), body\(shown, "삭제 대상이 바뀌었습니다/.test(js)) errs.push('delete dialog must redraw the body with the new list');
// 결정 33: 앱이 만들지 않은 항목은 `남겨 둘 항목`으로 미리 보이고 삭제는 그것만 남기고 성공으로 끝난다(결과는 대화상자 안 문구).
for (const f of ['dlg-pdel-kept', 'dlg-pdel-result', '남겨 둘 항목', 'dlg-pdel-unchecked', '확인 불가']) if (!(html + js).includes(f)) errs.push('missing decision-33 hook: ' + f);
// 결정 41(ADR-0014 뒤): 이동이 없으므로 이동 안내는 없다. 다른 그룹이 쓰는 폴더는 그룹 이름을 붙여 남겨 둘 항목에 보인다.
for (const f of ['다른 그룹이 쓰는 폴더']) if (!(html + js).includes(f)) errs.push('missing decision-41 hook: ' + f);
if (!M.projects.some((p) => (p.kept || []).length > 0)) errs.push('no project with kept items example');
if (M.projects.some((p) => p.deleting && /앱이 만들지 않은 항목/.test(p.deleting.lastError))) errs.push('kept items must not be a delete failure (decision 33)');
// 삭제 실패로 멈춘 프로젝트: 봇을 시작하지 않고 메시지를 받지 않는다(M7).
const stuck = M.projects.filter((p) => p.deleting);
if (!stuck.length) errs.push('no deleting-failed project example');
for (const p of stuck) {
  if (!p.deleting.lastError || !p.deleting.lastError.startsWith('삭제하지 못했습니다: ')) errs.push('deleting.lastError copy: ' + p.id);
  if (p.bot === 'running') errs.push('deleting project must not run its bot: ' + p.id);
  if (M.groups.some((g) => g.project === p.id) && !M.room[p.id]) errs.push('deleting project room missing: ' + p.id);
}
// B3: 슬러그 충돌은 생성뿐 아니라 이름 변경·저장소 추가에도 검사한다(대소문자 무시).
if (!/p\.slug\.toLowerCase\(\) === low/.test(js)) errs.push('project name check must compare slugs case-insensitively');
if (!/draft\.err\.path = "같은 이름의 작업 폴더가 이미 있습니다\."/.test(js)) errs.push('repo add must reject a folder name equal to a project slug');
if (!/function projectNameError\(name, selfId\)[\s\S]{0,900}?p\.id !== selfId/.test(js)) errs.push('rename must check the new slug against other projects');
if (!js.includes('function inspChatHTML')) errs.push('missing function inspChatHTML');
for (const f of ['id="insp-thread"', 'id="insp-input"', 'id="insp-resize"', 'inspChatH']) if (!js.includes(f)) errs.push('missing ' + f);
if (js.includes('data-act="open-chat"')) errs.push('inspector chat button still present');

// 허브 오케스트레이션: Goal·List·Loop·Audit·TODO·질문·@참조
for (const f of ['data-tab="goal"', 'data-tab="list"', 'data-tab="loop"', 'data-tab="audit"', 'data-act="ask-answer"', 'data-slot="goal"', 'data-slot="list"', 'data-slot="loop"', 'data-slot="audit"', '목적: ', 'function supervisionHTML', 'function refCreateDialog', 'function questionHTML']) {
  if (!js.includes(f)) errs.push('missing planning hook ' + f);
}
if (!html.includes('id="ref-menu"')) errs.push('missing ref-menu');
if (!Array.isArray(M.goals) || M.goals.length < 10) errs.push('goals missing');
if (!Array.isArray(M.listItems) || M.listItems.length < 10) errs.push('listItems missing');
if (!Array.isArray(M.loops) || M.loops.length < 5) errs.push('loops missing');
if (!Array.isArray(M.audits) || M.audits.length < 8) errs.push('audits missing');
if (!Array.isArray(M.todos) || M.todos.length < 8) errs.push('todos missing');
if (!Array.isArray(M.questions) || !M.questions.some((q) => q.status === 'pending')) errs.push('pending question missing');
if (!Array.isArray(M.agentMessages) || !M.agentMessages.length) errs.push('agentMessages missing');
if (!Array.isArray(M.refProjects) || !M.refProjects.some((p) => p.branches.includes('feature/account'))) errs.push('refProjects missing');
if (!M.goals.every((g) => M.sessions.some((s) => s.id === g.sessionId))) errs.push('goal session orphan');
if (!M.audits.every((a) => M.goals.some((g) => g.id === a.goalId))) errs.push('audit goal orphan');
if (!M.audits.every((a) => a.scope === 'session' || a.scope === 'parent' || a.scope === 'group')) errs.push('audit scope invalid');
if (M.auditRuns || M.audits.some((a) => a.sessionId)) errs.push('legacy audit session shape remains');
const goalIds = new Set(M.goals.map((g) => g.id));
if (!M.goals.every((g) => Object.prototype.hasOwnProperty.call(g, 'parentGoalId') && (g.parentGoalId === null || goalIds.has(g.parentGoalId)))) errs.push('goal parentGoalId orphan');
const hasCycle = M.goals.some((g) => {
  let cur = g, seen = new Set();
  while (cur && cur.parentGoalId) {
    if (seen.has(cur.id)) return true;
    seen.add(cur.id);
    cur = M.goals.find((x) => x.id === cur.parentGoalId);
  }
  return false;
});
if (hasCycle) errs.push('goal parentGoalId cycle');
const auditFieldsOk = M.audits.every((a) => {
  const target = M.goals.find((g) => g.id === a.goalId);
  const hasChild = M.goals.some((g) => g.parentGoalId === a.goalId);
  const isHub = target && M.groups.some((g) => g.hubSessionId === target.sessionId);
  const payloadOk = a.state === 'skipped' ? Boolean(a.skipReason) : Boolean(a.verdict);
  if (!payloadOk) return false;
  if (a.scope === 'session') return !hasChild;
  if (a.scope === 'parent') return hasChild && !isHub;
  return Boolean(isHub);
});
if (!auditFieldsOk) errs.push('audit scope fields invalid');
if (!M.audits.some((a) => a.scope === 'group' && a.state === 'skipped')) errs.push('group audit skip example missing');
if (!M.loops.every((l) => M.goals.some((g) => g.id === l.goalId))) errs.push('loop goal orphan');
if (!M.listItems.every((li) => (!li.parentGoalId || M.goals.some((g) => g.id === li.parentGoalId)) && (!li.sessionId || M.sessions.some((s) => s.id === li.sessionId)))) errs.push('list goal/session orphan');
if (!M.todos.every((t) => M.groups.some((g) => g.id === t.groupId) && (!t.sessionId || M.sessions.some((s) => s.id === t.sessionId)))) errs.push('todo group/session orphan');
if (!M.questions.every((q) => M.sessions.some((s) => s.id === q.sessionId))) errs.push('question session orphan');
if (!M.agentMessages.every((m) => M.sessions.some((s) => s.id === m.from) && M.sessions.some((s) => s.id === m.to))) errs.push('agent message session orphan');

// 사이드바: 워크트리 선택 시 하위 세션 펼침 (승인 설계: .wt-item/.wt-chev/.wt-sess/.wt-sess-row/.wt-sess-empty)
for (const c of ['.wt-item', '.wt-chev', '.wt-sess', '.wt-sess-row', '.wt-sess-row.is-sel', '.wt-sess-name', '.wt-sess-time', '.wt-sess-empty', '.sess-guide', '.audit-badge', '.sess-parent-mark', '.sess-edge', '.insp-lineage', '.lin-wt']) {
  if (!html.includes(c)) errs.push('missing ' + c);
}
for (const f of ['data-sess="', 'aria-expanded="true"', '[data-sess]', 'state.selected = { type: "session", id: sid };', 'state.selected = { type: "wt", id: wid };', '세션 없음']) {
  if (!js.includes(f)) errs.push('missing ' + f);
}
if (js.includes('sideOpenWt')) errs.push('sidebar tree must stay open, not toggle');
if (js.includes('data-wt-toggle')) errs.push('caret toggle handler must not exist, row click selects');
if (js.includes('function sessionsOf')) errs.push('sessionsOf is not in the approved design');
if (!/state\.view === "history"\) \{ setView\("chat"\); renderSidebar\(\); return; \}/.test(js)) errs.push('history session click must open chat');
if (/' data-sess="' \+ s\.id \+ '" data-wt=/.test(js)) errs.push('session row must not carry data-wt');
if ((js.match(/querySelectorAll\("\[data-sess\]"\)/g) || []).length !== 1) errs.push('sidebar session handler count !== 1');
// AI-04: 사이드바 머리는 선택과 무관하게 질문 대기 수를 보인다(그룹 = 그룹 pending, 프로젝트 = 봇 질문 + 소속 그룹 합, Bots 탭 = 선택한 프로젝트 합).
for (const f of ['function groupPending', 'function projectPending', 'function pendingBadge', 'data-question-count="', 'pendingBadge(groupPending(g.id))', 'pendingBadge(projectPending(p.id))', '$("n-bots").textContent = projectPending(state.project)']) if (!js.includes(f)) errs.push('missing AI-04 hook ' + f);
if (!/\.grp-q\{[^}]*color:var\(--amber\)/.test(html)) errs.push('missing .grp-q style');
const pendingGroups = M.questions.filter((q) => q.status === 'pending').map((q) => q.group);
if (new Set(pendingGroups).size < 2) errs.push('AI-04: need pending questions in at least two groups (one is not selected)');
if (!M.groups.some((g) => g.project && pendingGroups.includes(g.id))) errs.push('AI-04: need a pending question in a project group');
if (!M.botQuestions.some((q) => q.status === 'pending')) errs.push('AI-04: need a pending bot question (project total = bot + groups)');
// UX-02: 배너는 role="status" 이고 × 로 닫는다. 닫은 배너만 숨기고(키로 기억), 문제가 풀리면 잊는다.
// 라이브 영역은 배너가 없을 때도 DOM 에 있어야 보조기술이 배너가 생길 때 읽는다: 두 배너를 감싼 래퍼가 role="status" 를 갖고 배너 자신은 갖지 않는다(중첩 라이브 영역 방지).
if (!/<div class="banner-live" id="banner-live" role="status">\s*<div class="banner hidden" id="banner">[\s\S]*?<div class="banner hidden" id="loose-banner">[\s\S]*?<div class="banner hidden" id="harness-banner">[\s\S]*?<\/div>\s*<\/div>\s*<header class="topbar">/.test(html)) errs.push('UX-02: #banner, #loose-banner and #harness-banner must sit inside <div class="banner-live" role="status">');
const bannerClose = { banner: 'banner-close', 'loose-banner': 'loose-banner-close', 'harness-banner': 'harness-banner-close' };
for (const id of Object.keys(bannerClose)) {
  if (new RegExp('id="' + id + '"[^>]*role="status"').test(html)) errs.push('UX-02: #' + id + ' must not carry its own role="status" (the .banner-live wrapper does)');
  if (!new RegExp('id="' + bannerClose[id] + '"[^>]*aria-label="배너 닫기"').test(html)) errs.push('UX-02: #' + id + ' needs a close button named 배너 닫기');
}
for (const f of ['function dismissBanner', 'dismissed: {}', 'delete state.dismissed[keys.orca]', 'delete state.dismissed[keys.loose]', 'delete state.dismissed[keys.harness]', 'return { orca: "orca-off", loose: "loose-removed", harness: "harness-missing:" + state.group }']) if (!js.includes(f)) errs.push('missing UX-02 hook ' + f);
// 시작 시 자동 삭제 알림(SPEC-bots `시작 시 자동 삭제`, ADR-0014): 우선순위는 Orca 끊김 > 이 알림 > 하네스. 문구·`닫기`·두 장면 해시·데모 버튼이 있다.
if (!/candidates\.push\(keys\.orca\);[\s\S]*?candidates\.push\(keys\.loose\);[\s\S]*?candidates\.push\(keys\.harness\)/.test(js)) errs.push('loose banner priority must be Orca > loose > harness');
for (const f of ['id="loose-banner-close"', '>닫기</button>', 'id="loose-demo"', 'function looseFromHash', 'function setLoose', '"#loose-groups-removed"', '"#loose-groups-removed-kept"', '$("loose-banner-close").onclick = function () { dismissBanner(bannerKeys().loose); };']) if (!(html + js).includes(f)) errs.push('missing loose-banner hook ' + f);
{
  // 문구는 목업이 그대로 만든다(SPEC-bots `상태·오류 처리`). 실행하지 않고 소스의 조각으로 확인한다.
  const lt = (js.match(/  function looseText[\s\S]*?\n  }\n/) || [''])[0];
  for (const f of ['"프로젝트에 속하지 않은 그룹 " + l.groups + "개를 지웠습니다."', '" 워크트리 " + l.kept + "개는 지우지 못해 Orca 에 남겼습니다."']) if (!lt.includes(f)) errs.push('loose banner text lacks ' + f);
  // 사이드바에 `프로젝트 없음` 구역이 없고, 그룹 편집 대화상자에는 프로젝트 선택·부모 저장소가 없다.
  for (const f of ['proj-none', 'projectGroups(null)', 'class="proj-head static"']) if ((html + js).includes(f)) errs.push('no-project sidebar section still present: ' + f);
  const edit = (js.match(/  function groupEditDialog[\s\S]*?\n  }\n/) || [''])[0];
  for (const f of ['id="dlg-gedit"', 'id="dlg-gnote"', '그룹 삭제']) if (!edit.includes(f)) errs.push('group edit dialog lacks ' + f);
  for (const f of ['<select', 'dlg-gproject', '부모 저장소', 'g.project =', 'g.parentRepo =']) if (edit.includes(f)) errs.push('group edit dialog must not contain ' + f);
}
// UX-07: 검색 버튼과 Ctrl/⌘+K 는 같은 동작(히스토리 검색 입력 포커스·전체 선택)이다. 옛 토스트는 없다. 입력 id 는 history-search.
if (html.includes('검색 팔레트는 목업 범위 밖입니다')) errs.push('UX-07: nav-search must not toast the palette notice');
if (!/<button[^>]*id="nav-search"[^>]*aria-keyshortcuts="Control\+K Meta\+K"/.test(html)) errs.push('UX-07: #nav-search needs aria-keyshortcuts="Control+K Meta+K"');
if (!/<input id="history-search" type="search"/.test(html)) errs.push('UX-07: the history search input needs id="history-search"');
for (const f of ['function openHistorySearch', '$("nav-search").onclick = openHistorySearch', 'e.code === "KeyK"', 'input.select()', 'if (!$("dialog").classList.contains("hidden")) return;']) if (!js.includes(f)) errs.push('missing UX-07 hook ' + f);
// UX-07 후속: 앱과 같은 무시 조건(입력 중 초안 보호). 조합 중·키 반복·이미 처리된 키·글 쓰는 요소는 무시하되 히스토리 검색 입력은 예외, 배열 판정은 key 가 ASCII 영문자면 key 만 본다.
for (const f of ['function isSearchKey', 'function isTextTarget', '/^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === "k" : e.code === "KeyK"', 't.id === "history-search"', 't.isContentEditable || t.tagName === "TEXTAREA"', 'e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat || isTextTarget(e.target)']) if (!js.includes(f)) errs.push('missing UX-07 follow-up hook ' + f);
// UX-07 후속 2: keydown 의 무시 조건에 다이얼로그 열림이 있고, preventDefault 보다 앞에서 거른다(앱은 Sidebar.tsx 에서 preventDefault 전에 빠져나간다).
if (!js.includes('if (!$("dialog").classList.contains("hidden") || e.defaultPrevented || e.isComposing')) errs.push('UX-07: the Ctrl K keydown must ignore the key while a dialog is open');
if (!/if \(!\$\("dialog"\)\.classList\.contains\("hidden"\) \|\| e\.defaultPrevented[^\n]*\n\s*e\.preventDefault\(\);/.test(js)) errs.push('UX-07: the dialog guard must come right before preventDefault in the Ctrl K keydown');
// UX-12: 워크트리 삭제 확인은 열 때 미커밋 변경을 확인한다. 확인 중에는 삭제를 막고, 결과는 role="status" 영역에 확인 중 → 미커밋 있음 / 확인하지 못함 / (없음) 으로 바뀐다.
for (const f of ['function worktreeChangesNotice', 'id="dlg-wtdel-changes" role="status"', '미커밋 변경을 확인하는 중입니다…', '미커밋 변경을 확인하지 못했습니다(', '변경이 있으면 삭제가 거부될 수 있습니다.', '미커밋 변경이 있습니다. 이 상태에서는 삭제가 거부될 수 있으니 먼저 커밋하거나 정리하세요.', 'live.isConnected']) if (!js.includes(f)) errs.push('missing UX-12 hook ' + f);
if (!/function worktreeDeleteDialog[\s\S]*?ok\.disabled = true;[\s\S]*?setHTML\(live, worktreeChangesNotice\(wt\)\);\s*ok\.disabled = false;/.test(js)) errs.push('UX-12: the delete button must stay disabled until the changes check ends');
// 앱은 --force 없이 삭제하므로 미커밋 변경이 있으면 Orca 가 삭제를 거부할 수 있다. 알림 함수에 "사라진다" 문구를 두지 않는다.
const noticeBody = (/function worktreeChangesNotice[\s\S]*?\n  }\n/.exec(js) || [''])[0];
if (!noticeBody.includes('변경이 있으면 삭제가 거부될 수 있습니다.') || /사라집니다|사라질 수/.test(noticeBody)) errs.push('UX-12: the worktree delete notice must say the delete may be refused, not that the changes will be lost');
if (!M.worktrees.some((w) => w.unchecked && !w.dirty)) errs.push('UX-12: need a worktree whose changes could not be checked');
if (!M.worktrees.some((w) => w.dirty && !w.unchecked)) errs.push('UX-12: need a dirty worktree');
// UX-10: 그룹 삭제 확인은 행마다 미커밋 변경·그룹의 실행 중 세션을 확인한다. 확인 중에는 삭제를 막고, 첫 실패에서 멈추며 지운 것·남은 것을 알리고, 다시 누르면 이어서 지운다.
for (const f of ['id="dlg-gdel-status" role="status"', 'id="dlg-gdel-error"', '미커밋 변경이 있는 워크트리 ', '미커밋 변경을 확인하지 못한 워크트리 ', '실행 중인 세션이 ', '그룹을 지우면 이 그룹의 터미널이 닫혀 응답이 끊깁니다.', '삭제에 실패해 멈췄습니다: ', '. 지운 워크트리: ', '. 남은 워크트리: ', '그룹은 남아 있습니다. 다시 삭제를 누르면 남은 워크트리부터 이어서 지웁니다.', "if (done[w.id] === 'removed') continue;", '>지움</span>', '>실패</span>', '>확인 못 함</span>', '<span class="muted">확인 중</span>']) if (!js.includes(f)) errs.push('missing UX-10 hook ' + f);
if (!/function groupDeleteDialog[\s\S]*?ok\.disabled = true;[\s\S]*?checking = false;\s*paint\(\);\s*ok\.disabled = false;/.test(js)) errs.push('UX-10: the group delete button must stay disabled until the checks end');
const gdelBody = (/function groupDeleteDialog[\s\S]*?\n  }\n/.exec(js) || [''])[0];
if (/사라집니다|사라질 수/.test(gdelBody)) errs.push('UX-10: the group delete dialog must say the delete may be refused, not that the changes will be lost');
for (const gid of new Set(M.worktrees.filter((w) => w.removeFail).map((w) => w.group))) {
  const rows = M.worktrees.filter((w) => w.group === gid && !w.orcaMissing);
  const at = rows.findIndex((w) => w.removeFail);
  if (at < 1 || at >= rows.length - 1) errs.push('UX-10: a worktree with removeFail needs one worktree before it (removed) and one after it (left) in group ' + gid);
}
if (!M.worktrees.some((w) => w.removeFail)) errs.push('UX-10: need a worktree whose delete fails (removeFail)');
if (!M.worktrees.some((w) => w.orcaMissing)) errs.push('UX-10: need a worktree missing from Orca (shown as 없음, never deleted)');
// UX-10 후속: 실행 중 세션 수를 읽지 못한 상태(삭제는 막지 않는다)와 워크트리는 모두 지웠는데 그룹만 실패한 상태도 목업에 있어야 한다.
for (const f of ['실행 중 세션을 확인하지 못했습니다(', '실행 중 세션 ' + "' + (checking ? '확인 중' : sessFail ? '확인 못 함'", '개는 모두 지웠지만 ', '그룹을 지우지 못했습니다: ', '다시 삭제를 누르면 그룹만 지웁니다.', 'failedOnce.group']) if (!js.includes(f)) errs.push('missing UX-10 follow-up hook ' + f);
const sessFailGroup = M.groups.find((g) => g.sessionsFail);
const deleteFailGroup = M.groups.find((g) => g.deleteFail);
if (!sessFailGroup) errs.push('UX-10: need a group whose running sessions could not be checked (sessionsFail)');
if (!deleteFailGroup) errs.push('UX-10: need a group whose delete fails after its worktrees are removed (deleteFail)');
else if (!M.worktrees.some((w) => w.group === deleteFailGroup.id && !w.orcaMissing) || M.worktrees.some((w) => w.group === deleteFailGroup.id && w.removeFail)) errs.push('UX-10: the deleteFail group needs worktrees that all delete fine (no removeFail), so only the group fails');
if (sessFailGroup && deleteFailGroup && sessFailGroup.id === deleteFailGroup.id) errs.push('UX-10: sessionsFail and deleteFail must be on different groups so each state can be seen on its own');
// UX-13 시작 화면(규칙은 docs/30-specs/SPEC-bots.md 상태·오류 처리 표 UX-13 행). `#first-run` 해시가 프로젝트·그룹이 없는 데이터를 만든다.
for (const f of ['if (location.hash === "#first-run") { M.projects = []; M.groups = []; M.worktrees = []; M.sessions = []; }', 'function viewAtStartup(saved) { return M.projects.length === 0 && M.groups.length === 0 ? "bots" : saved; }', 'state.view = viewAtStartup("board");', '프로젝트가 없습니다. 프로젝트를 만들면 봇이 시작됩니다.<br><button class="btn primary" type="button" data-act="project-new">새 프로젝트</button>']) if (!js.includes(f)) errs.push('missing UX-13 hook ' + f);
if (!/state\.view = viewAtStartup\("board"\);\s*refreshAll\(\);/.test(js)) errs.push('UX-13: the start view must be chosen by viewAtStartup before the first render (refreshAll)');
if (M.groups.some((g) => g.id === 'first-run' || g.id === 'harness-missing')) errs.push('UX-13: group ids must not collide with the #first-run / #harness-missing hashes');
// UX-14: 워크트리 추가의 레포지토리 선택은 Orca 에서 숨긴 저장소(orcaRepos 의 hidden)를 뺀 목록이다(규칙은 docs/30-specs/SPEC-graph-pi-ade.md §6 3항).
for (const f of ['function pickableRepos() { return M.orcaRepos.filter(function (r) { return !r.hidden; })', "dopts(pickableRepos(), state.repo)"]) if (!js.includes(f)) errs.push('missing UX-14 hook ' + f);
if (js.includes('dopts(M.repos, state.repo)')) errs.push('UX-14: the new worktree repository select must not list M.repos directly (hidden repositories would show)');
if (!Array.isArray(M.orcaRepos)) errs.push('UX-14: M.orcaRepos missing');
else {
  const shown = M.orcaRepos.filter((r) => !r.hidden).map((r) => r.name);
  if (JSON.stringify(shown) !== JSON.stringify(M.repos)) errs.push('UX-14: the visible orcaRepos must be exactly M.repos (' + shown.join(',') + ')');
  if (!M.orcaRepos.some((r) => r.hidden)) errs.push('UX-14: need a hidden Orca repository so the exclusion is visible in the mock');
  if (M.orcaRepos.some((r) => r.hidden && M.repos.includes(r.name))) errs.push('UX-14: a hidden Orca repository must not also be in M.repos');
}
// UX-15: 새 세션·워크트리 추가의 모델 선택은 설정과 같은 목록(M.piModels = `pi --list-models`)이고 첫 선택지 `pi 기본값`(값 "")이 기본이다(규칙은 docs/30-specs/SPEC-graph-pi-ade.md 결정표 `모델 목록`).
for (const f of [`<select id="dlg-smodel" aria-describedby="dlg-s-models-status dlg-s-models-error"><option value="">pi 기본값</option>' + (mst.loading || mst.failed ? [] : M.piModels).map(`, `<select id="dlg-wtmodel" aria-label="모델" aria-describedby="dlg-wt-models-status dlg-wt-models-error"><option value="">pi 기본값</option>' + dopts(mst.loading || mst.failed ? [] : M.piModels, '')`, `model: $('dlg-wtmodel').value || 'pi 기본값'`, `model: $("dlg-smodel").value || "pi 기본값"`]) if (!js.includes(f)) errs.push('missing UX-15 hook ' + f);
for (const f of ['M.models.map', 'dopts(M.models', '|| M.models[0]']) if (js.includes(f)) errs.push('UX-15: the session and worktree dialogs must list M.piModels, not ' + f);
if (!Array.isArray(M.piModels) || M.piModels.length === 0) errs.push('UX-15: M.piModels must be a non-empty list');
// UX-15 후속: 새 세션·워크트리 추가 대화상자도 앱 설정처럼 모델 목록 읽는 중(role="status")·실패(role="alert") 상태를 그린다. 문구는 앱·설정 목업과 같고(설정 + 공용 modelsNote), 두 대화상자가 같은 modelsNote·예시 버튼을 쓴다.
const LOADING_TEXT = '모델 목록을 읽는 중입니다…';
const FAILED_TEXT = '모델 목록을 불러오지 못했습니다: pi 실행 파일을 찾을 수 없습니다';
for (const [name, text] of [['loading', LOADING_TEXT], ['failed', FAILED_TEXT]]) {
  const n = js.split(text).length - 1;
  if (n !== 2) errs.push('UX-15: the ' + name + ' text must appear exactly twice (settings dialog + modelsNote), found ' + n);
}
for (const f of [`id="' + p + '-models-status" role="status"`, `id="' + p + '-models-error" role="alert"`, `modelsNote("dlg-s", mst)`, `modelsNote('dlg-wt', mst)`, `modelsDemo("dlg-s", mst)`, `modelsDemo('dlg-wt', mst)`, `bindModelsDemo("dlg-s", mst, redrawModels)`, `bindModelsDemo('dlg-wt', mst, redrawModels)`]) if (!js.includes(f)) errs.push('missing UX-15 state hook ' + f);
// UX-15 후속 2: 읽는 중·실패 예시로 모델 칸을 다시 그려도 고른 모델을 잃지 않는다(두 대화상자 모두 고른 값을 기억하고 목록이 채워지면 다시 고른다).
for (const f of [`sel.onchange = function () { mst.chosen = sel.value; };`, `if (!(mst.loading || mst.failed)) sel.value = mst.chosen;`, `var sel = $("dlg-smodel");`, `var sel = $('dlg-wtmodel');`]) if (!js.includes(f)) errs.push('missing UX-15 chosen-model hook ' + f);
if (js.split('sel.onchange = function () { mst.chosen = sel.value; };').length - 1 !== 2) errs.push('UX-15: both dialogs must remember the chosen model');
// AI-03: 대화·Bots 방 상태 문구 요소는 하나의 role="status" 이고, 보내는 중 문구는 `보내는 중…` 이다(전송 중… 은 없다).
if (!html.includes('<span class="status" id="chat-status" role="status">')) errs.push('AI-03: #chat-status needs role="status"');
if (!html.includes('<span class="status" id="bots-status" role="status">')) errs.push('AI-03: #bots-status needs role="status"');
if (html.includes('id="bots-status" role="alert"')) errs.push('AI-03: #bots-status must not be role="alert"');
if (!js.includes('보내는 중…')) errs.push('AI-03: sending text 보내는 중… missing');
if ((html + js).includes('전송 중…')) errs.push('AI-03: old sending text 전송 중… still present');
// UX-04: 보드 확대·이동 — 보드 화면에서만 Ctrl +/-/0, Ctrl+휠은 커서 기준, 휠은 이동, 그룹별 보기 기억, 배율 막대·status.
for (const f of [
  'function zoomAtClient(cx, cy, factor)',
  'function viewScale()',
  'function syncZoomUI()',
  'function queueZoomAnnounce()',
  'var saved = state.views[state.group];',
  'state.views[state.group] = { zoom: state.zoom, vx: vx, vy: vy };',
  'Math.pow(1.2, -e.deltaY / 100)',
  '{ passive: false }',
  'if (e.key === "0")',
  '$("board-zoom-status").textContent = "보드 배율 " + zoomPct() + "%";',
  '$("board-zoom-reset").disabled = Math.abs(state.zoom - 1) < 0.001',
  'id="board-zoom-pct"',
  'id="board-zoom-reset"',
  'id="board-zoom-status" role="status"',
  '<div class="graph-wrap" id="graph-wrap">',
  '#view-board{display:grid;grid-template-rows:auto minmax(0,1fr);min-height:0}',
  '.visually-hidden{position:absolute;width:1px;height:1px'
]) if (!(html + js).includes(f)) errs.push('missing UX-04 hook ' + f);
if (!js.includes('if (!$("dialog").classList.contains("hidden") || isTextTarget(e.target)) return;')) errs.push('UX-04: zoom keys must ignore dialogs and text targets before preventDefault');
{
  const wi = js.indexOf('$("graph-wrap").addEventListener("wheel"');
  const pd = wi < 0 ? -1 : js.indexOf('e.preventDefault();', wi);
  const ck = wi < 0 ? -1 : js.indexOf('e.ctrlKey || e.metaKey', wi);
  if (wi < 0 || pd < 0 || ck < 0 || pd > ck) errs.push('UX-04: wheel must prevent page scroll before ctrl/meta zoom');
  if (!js.slice(wi, wi + 500).includes('{ passive: false }')) errs.push('UX-04: wheel listener must be passive:false so preventDefault works');
}
if (/state\._lastGroup !== state\.group[\s\S]{0,200}?resetView\(\)/.test(js)) errs.push('UX-04: group switch must restore the saved view, not resetView()');
console.log(
  errs.length
    ? 'FAIL\n' + errs.join('\n')
    : 'PASS ids=' + new Set(ids).size + ' sessions=' + M.sessions.length + ' worktrees=' + M.worktrees.length + ' tasks=' + M.tasks.length + ' workers=' + M.workers.length
);
process.exit(errs.length ? 1 : 0);
