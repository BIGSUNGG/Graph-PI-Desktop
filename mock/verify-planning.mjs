import { chromium } from '@playwright/test';
import { pathToFileURL, fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const ev = path.join(root, '_evidence');
const coveragePath = path.join(root, 'COVERAGE.md');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errs = [];
page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
page.on('pageerror', e => errs.push('page: ' + e.message));

const url = pathToFileURL(path.join(root, 'index.html')).href;
const shot = async (name, locator) => {
  await page.waitForTimeout(180);
  if (locator) await locator.screenshot({ path: path.join(ev, name) });
  else await page.screenshot({ path: path.join(ev, name) });
};
const go = async (view) => { await page.click(`[data-view="${view}"]`); await page.waitForTimeout(250); };
const group = async (gid) => {
  if (!(await page.locator('#view-board').isVisible())) await go('board');
  const row = page.locator('.grp').filter({ has: page.locator(`[data-grp="${gid}"]`) }).first();
  for (let i = 0; i < 2; i++) {
    const cls = (await row.getAttribute('class')) || '';
    if (cls.includes('is-active') && !cls.includes('is-closed')) return;
    await page.click(`[data-grp="${gid}"]`);
    await page.waitForTimeout(300);
  }
};
const session = async (sid) => { if (!(await page.locator('#view-board').isVisible())) await go('board'); await page.locator(`g[data-session="${sid}"]`).evaluate(el => el.dispatchEvent(new MouseEvent('click', { bubbles: true }))); await page.waitForTimeout(300); };
const tab = async (name) => { await page.click(`.sup-tab[data-tab="${name}"]`); await page.waitForTimeout(160); };
const contains = async (sel, needle, label) => {
  try {
    const t = await page.locator(sel).first().innerText();
    if (!t.includes(needle)) errs.push(label + ' (missing ' + needle + ')');
  } catch { errs.push(label + ' (selector ' + sel + ')'); }
};
const reload = async () => { await page.goto(url); await page.waitForTimeout(500); };

await page.goto(url);
await page.waitForTimeout(500);

// 1. 프로젝트 ⊃ 그룹 사이드바 · 사용자 그룹 생성 UI 없음 · Manual 그룹
if (await page.locator('#group-new').count() || await page.locator('[title="새 그룹"]').count()) errs.push('user group-create entry still present');
if ((await page.locator('.sidebar').innerText()).includes('프로젝트 없음')) errs.push('sidebar still shows a 프로젝트 없음 section (ADR-0014)');
await contains('.sidebar', 'Nimbus 웹', 'sidebar project list');
await shot('planning-sidebar-projects.png', page.locator('.sidebar'));
await group('g-manual');
await shot('planning-manual.png');

// 1b. Bots 방: 시간순 `<보낸> : @<받는> 본문` · @사용자 · @ 후보 · 자동 @Bot · 질문 카드 · 도구/사고 기록 없음
await go('bots');
await shot('planning-bots-room.png');
await contains('#bots-log', '고객-온보딩/허브', 'room dash names');
if (!/사용자\s*:\s*@Bot/.test(await page.locator('#bots-log').innerText())) errs.push('room user -> @Bot line missing');
if (!/Bot\s*:\s*@사용자/.test(await page.locator('#bots-log').innerText())) errs.push('room @사용자 reply missing');
if (await page.locator('#bots-log .tool-row, #bots-log .think').count()) errs.push('room shows tool/think rows');
// command 레코드(create-group·create-session)의 --prompt 는 방 줄로 합성된다(설계 검토 H1).
if (await page.locator('#bots-log [data-via="create-group"]').count() < 1 || await page.locator('#bots-log [data-via="create-session"]').count() < 1) errs.push('room command-origin lines missing');
await page.focus('#bots-input');
await page.keyboard.type('@');
await page.waitForTimeout(160);
if (await page.locator('#bots-menu [data-name]').count() < 5) errs.push('@ participant popup < 5 candidates');
await shot('planning-bots-at-popup.png');
await page.keyboard.press('Escape');
await page.fill('#bots-input', '로그인 기능을 추가해줘');
await page.keyboard.press('Enter');
await page.waitForTimeout(250);
if (!/사용자\s*:\s*@Bot\s+로그인 기능을 추가해줘/.test(await page.locator('#bots-log').innerText())) errs.push('no-@ message did not get @Bot');
await page.fill('#bots-input', '@없는이름 안녕');
await page.keyboard.press('Enter');
await page.waitForTimeout(160);
await contains('#bots-status', '받는 이름을 찾을 수 없습니다', 'unknown @ name error');
await page.fill('#bots-input', '');
const roomQ = await page.locator('#bots-log [data-act="ask-answer"]').count();
if (!roomQ) errs.push('room pending question card missing');
await shot('planning-bots-question.png');
await page.locator('#bots-log [data-act="ask-answer"]').first().click();
await page.waitForTimeout(250);
if ((await page.locator('#bots-log [data-act="ask-answer"]').count()) >= roomQ) errs.push('room question not answered');
await page.click('[data-proj]:has-text("인프라 운영")');
await page.waitForTimeout(250);
await shot('planning-bots-failed.png');
await contains('#bots-banner', '봇을 시작하지 못했습니다', 'bot start failure banner');

// 1c. 프로젝트 대화상자: 생성 · 편집(사용 중 저장소) · 삭제(이름 입력) · 그룹 편집(이름 규칙) · 역할별 모델
await page.click('#project-new');
await page.waitForTimeout(220);
await page.click('#dlg-ok');
await page.waitForTimeout(200);
await contains('#dialog', '프로젝트 이름을 입력하세요.', 'project create name error');
await contains('#dialog', '저장소를 하나 이상 추가하세요.', 'project create repo error');
await page.fill('#dlg-prepo', String.raw`C:\Users\DAESUNG\work\notes`);
await page.click('#dlg-prepo-add');
await contains('#dialog', 'git 저장소가 아닙니다.', 'project create not-git error');
await page.fill('#dlg-prepo', String.raw`C:\Users\DAESUNG\work\docs`);
await page.click('#dlg-prepo-add');
await page.fill('#dlg-pname', '문서 사이트');
await shot('planning-project-create.png');
await page.keyboard.press('Escape');
await page.locator('[data-proj-edit]').first().click({ force: true });
await page.waitForTimeout(220);
await contains('#dialog', '사용 중이라 제거할 수 없습니다', 'project edit in-use repo');
if (await page.locator('[data-repo-del][disabled]').count() < 1) errs.push('in-use repo remove button not disabled');
await shot('planning-project-edit.png');
await page.click('.dlg-extra');
await page.waitForTimeout(220);
await contains('#dialog', '이 삭제는 되돌릴 수 없습니다', 'project delete irreversible');
await contains('#dialog', '병합되지 않은 브랜치', 'project delete unmerged list');
await contains('#dlg-pdel-excluded', '제외한 항목', 'project delete excluded heading');
await contains('#dialog', '메인 워크트리', 'project delete excluded main worktree');
await contains('#dlg-pdel-kept', '남겨 둘 항목', 'project delete kept heading');
await contains('#dlg-pdel-unchecked', '확인 불가', 'project delete unchecked heading');
await contains('#dialog', 'notes.txt', 'project delete kept path');
if (!(await page.locator('#dlg-ok').isDisabled())) errs.push('project delete enabled without name');
await shot('planning-project-delete.png');
await page.fill('#dlg-pdel-name', 'Nimbus 웹');
if (await page.locator('#dlg-ok').isDisabled()) errs.push('project delete not enabled by exact name');
// 결정 21: 삭제를 누르면 먼저 멈추고 목록을 다시 계산한다. 달라졌으면 지우지 않고 새 목록으로 다시 그린다(이름 입력칸 비움).
await contains('#dialog', '목록을 다시 확인합니다', 'project delete recheck note');
await page.click('#dlg-pdemo-changed');
await page.click('#dlg-ok');
await page.waitForTimeout(220);
await contains('#dlg-pdel-changed', '삭제 대상이 바뀌었습니다', 'project delete changed alert');
if ((await page.locator('#dlg-pdel-changed').getAttribute('role')) !== 'alert') errs.push('changed alert is not role=alert');
if ((await page.inputValue('#dlg-pdel-name')) !== '' || !(await page.locator('#dlg-ok').isDisabled())) errs.push('changed delete must clear the name and disable ok');
if (!(await page.evaluate(() => window.MOCK.projects.some(p => p.id === 'p-nimbus')))) errs.push('project deleted although the list changed');
await shot('planning-project-delete-changed.png');
await page.keyboard.press('Escape');
// 삭제가 일부만 되고 멈춘 프로젝트: 사이드바 `삭제 실패 · 다시 시도`, 방에서는 메시지를 받지 않는다.
await contains('.sidebar', '삭제 실패 · 다시 시도', 'sidebar delete retry row');
await page.locator('[data-proj-retry]').click({ force: true });
await page.waitForTimeout(220);
await contains('#dialog', '남은 항목만 다시 지웁니다', 'project delete retry last error');
await shot('planning-project-delete-retry.png');
await page.keyboard.press('Escape');
const manualGid = await page.evaluate(() => window.MOCK.groups.find(g => g.name === '보안 점검').id);
await page.locator(`[data-grp-edit="${manualGid}"]`).click({ force: true });
await page.waitForTimeout(220);
// ADR-0014: 그룹 편집은 이름·메모·그룹 삭제만이다. 프로젝트 선택·부모 저장소·폴더 안내·이동 안내는 없다.
for (const sel of ['#dlg-gproject', '#dlg-gproject-err', '#dlg-grepo-edit', '#dlg-grepo-wrap', '#dlg-gfolder', '#dlg-gmove-note', '#dialog select']) {
  if (await page.locator(sel).count()) errs.push('group edit still has ' + sel);
}
await contains('#dialog', '그룹 삭제', 'group edit delete button');
await contains('#dialog', '메모', 'group edit memo field');
// 결정 24: 새 그룹 이름에는 이름 규칙(금지 문자·유일성)을 적용한다.
await page.fill('#dlg-gedit', 'a/b');
await contains('#dlg-gname-err', '쓸 수 없는 이름입니다', 'group rename forbidden char error');
if ((await page.locator('#dlg-gname-err').getAttribute('role')) !== 'alert') errs.push('group name error is not role=alert');
await page.fill('#dlg-gedit', '고객-온보딩');
await contains('#dlg-gname-err', '이미 있는 그룹 이름입니다.', 'group rename duplicate (- form) error');
if (!(await page.locator('#dlg-ok').isDisabled())) errs.push('group edit ok must be disabled on a name error');
await page.fill('#dlg-gedit', 'Bot');
await contains('#dlg-gname-err', '쓸 수 없는 이름입니다', 'group rename reserved word error');
// 결정 27·28·29: 예약어는 대소문자 무시, 그룹 금지 문구에 허브가 없고, 그룹 `허브`는 허용, Windows 예약 장치 이름은 거부.
await page.fill('#dlg-gedit', 'bOt');
await contains('#dlg-gname-err', '쓸 수 없는 이름입니다', 'group rename reserved word is case-insensitive');
if ((await page.locator('#dlg-gname-err').innerText()).includes('허브')) errs.push('group name forbidden message must not mention 허브');
await page.fill('#dlg-gedit', 'NUL');
await contains('#dlg-gname-err', 'Windows에서 쓸 수 없는 이름입니다.', 'group rename windows reserved name error');
await page.fill('#dlg-gedit', '허브');
if (await page.locator('#dlg-gname-err').innerText() !== '') errs.push('group name 허브 must be allowed');
await page.fill('#dlg-gedit', 'Bot');
await contains('#dlg-gname-err', '쓸 수 없는 이름입니다', 'group rename reserved word error again');
await shot('planning-group-edit.png');
await page.keyboard.press('Escape');
await page.click('#settings-open');
await page.waitForTimeout(220);
if (await page.locator('#dialog select').count() !== 10) errs.push('role model slots != 5 x (model, thinking)');
await contains('#dialog', '비워 두면 pi 기본 모델을 씁니다', 'role model blank note');
await page.click('#dlg-models-loading-demo');
await contains('#dlg-models-loading', '모델 목록을 읽는 중입니다…', 'role model loading text');
await page.click('#dlg-models-loading-demo');
await page.click('#dlg-settings-save-fail');
await page.click('#dlg-ok');
await contains('#dlg-settings-save-error', '설정을 저장하지 못했습니다', 'role model save failure stays in dialog');
if (await page.locator('#dialog select').count() !== 10) errs.push('settings dialog closed after save failure');
await shot('planning-role-models.png');
await page.keyboard.press('Escape');
// 결정 33: 앱이 만들지 않은 항목이 있어도 삭제는 성공으로 끝나고 남긴 경로를 대화상자 안 문구로 알린다. 이 프로젝트는 여기서 사라진다.
await page.locator('[data-proj-edit]').first().click({ force: true });
await page.waitForTimeout(220);
await page.click('.dlg-extra');
await page.waitForTimeout(220);
await page.fill('#dlg-pdel-name', 'Nimbus 웹');
await page.click('#dlg-ok');
await page.waitForTimeout(220);
await contains('#dlg-pdel-result', 'notes.txt', 'project delete kept result path');
if ((await page.locator('#dlg-pdel-result').getAttribute('role')) !== 'status') errs.push('delete result is not role=status');
if (await page.locator('#dlg-ok').isVisible()) errs.push('delete result dialog must offer only the close button');
if (await page.evaluate(() => window.MOCK.projects.some(p => p.id === 'p-nimbus'))) errs.push('project not deleted when only kept items remain');
await shot('planning-project-delete-kept.png');
await page.keyboard.press('Escape');
await reload();

// 2. feature board / sessions / question
await group('g-feature');
await shot('planning-overview.png');
await shot('planning-slot-priority.png');
await shot('planning-board-badges.png');
const badSlots = await page.locator('.slot-badges').evaluateAll(els => els.filter(e => e.querySelectorAll('[data-slot]').length !== 4).length);
if (badSlots) errs.push('slot containers without 4 slots: ' + badSlots);
await shot('planning-feature-worktrees.png');
await shot('planning-sidebar.png', page.locator('.sidebar'));
await shot('planning-session-lineage.png', page.locator('.sidebar'));
if (await page.locator('.sidebar .sess-guide').count() < 2) errs.push('sidebar lineage guide missing');
if (await page.locator('.sidebar .audit-badge').count() < 1) errs.push('sidebar audit badge missing');
if (await page.locator('.sidebar .sess-parent-mark').count() < 1) errs.push('sidebar cross-worktree parent mark missing');
if (!(await page.locator('.sidebar').innerText()).includes('│  └─')) errs.push('sidebar depth-2 guide missing');
if (await page.locator('#graph path.sess-edge.is-hub').count() < 1) errs.push('board hub session edge missing');
if (await page.locator('#graph path.sess-edge.is-cross').count() < 1) errs.push('board cross-worktree session edge missing');
if (await page.locator('#graph path.sess-edge:not([marker-end])').count()) errs.push('session edge without direction');
if (await page.locator('#graph path[stroke="#525252"]').count()) errs.push('worktree hierarchy edge still drawn');
const overlappingEdges = await page.evaluate(() => {
  const points = d => [...d.matchAll(/[ML]\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map(m => [+m[1], +m[2]]);
  const edges = [...document.querySelectorAll('#graph path.sess-edge:not(.is-hub):not(.is-cross)')]
    .map(p => points(p.getAttribute('d')));
  const segments = [];
  for (const e of edges) {
    for (let i = 1; i < e.length; i++) {
      const a = e[i - 1], b = e[i];
      if (a[1] === b[1] && a[0] !== b[0]) {
        segments.push({ parent: e[0].join(','), axis: 'h', at: a[1], from: Math.min(a[0], b[0]), to: Math.max(a[0], b[0]) });
      } else if (a[0] === b[0] && a[1] !== b[1]) {
        segments.push({ parent: e[0].join(','), axis: 'v', at: a[0], from: Math.min(a[1], b[1]), to: Math.max(a[1], b[1]) });
      }
    }
  }
  return segments.some((a, i) => segments.some((b, j) =>
    i < j && a.parent !== b.parent && a.axis === b.axis && a.at === b.at && a.from < b.to && b.from < a.to));
});
if (overlappingEdges) errs.push('same-column session edges overlap');
if (await page.locator('#graph g[data-session="s-onb-audit"]').count() < 1) errs.push('board audit session node missing');
await session('s-onb-api');
await tab('audit');
await shot('planning-session-audit-complete.png', page.locator('.sup-panel'));
await contains('.sup-panel', '세션 Audit', 'session audit scope');
await contains('.sup-panel', '승인', 'session audit approved');
await shot('planning-readonly.png', page.locator('#inspector'));
await group('g-feature');
await session('s-onb-hub');
await tab('audit');
await shot('planning-group-audit-gate.png', page.locator('.audit-gate'));
await shot('planning-group-audit-skip.png', page.locator('.audit-card.skipped'));
await contains('.audit-gate', '시작 가능 · 2/2', 'group audit gate ready');
await contains('.audit-card.skipped', '통합 감사 생략', 'group audit skipped');
await contains('.audit-card.skipped', 'audit-agent', 'group audit skip actor');
const gateStyle = await page.locator('.audit-gate.ready').evaluate(el => {
  const cs = getComputedStyle(el);
  return { bg: cs.backgroundColor, border: cs.borderTopColor };
});
if (gateStyle.bg === 'rgba(0, 0, 0, 0)') errs.push('group audit gate ready has no background');
if (await page.locator('.sup-panel').innerText().then(t => t.includes('Audit 세션'))) errs.push('standalone audit session still shown');
await session('s-onb-web');
await tab('audit');
await shot('planning-parent-audit.png', page.locator('.sup-panel'));
await contains('.sup-panel', '상위 세션 Audit', 'parent audit scope');
await contains('.audit-gate', '시작 가능 · 1/1 자식 Goal 승인', 'parent audit gate ready');
await contains('.sup-panel', '승인', 'parent audit approved');
await contains('.sup-panel', '자식 QA 1/1 포함', 'parent audit child integration');
await contains('.sup-panel', '이전 감사', 'audit history');
await shot('planning-session-lineage-inspector.png', page.locator('.insp-lineage'));
await contains('.insp-lineage', 'Code Review', 'inspector lineage review');
await contains('.insp-lineage', 'Goal Audit', 'inspector lineage audit');
await contains('.insp-lineage', '온보딩 E2E', 'inspector lineage qa');
await session('s-onb-worker');
await contains('.insp-lineage', '온보딩 API', 'inspector lineage cross parent');
if (await page.locator('.insp-lineage .lin-wt').count() < 1) errs.push('inspector cross-worktree badge missing');
await session('s-onb-web');
await go('chat');
await page.locator('#chat-log').evaluate(el => { el.scrollTop = 0; });
await shot('planning-feature-mockup.png', page.locator('#chat-log'));
await page.locator('.agent-msg').last().scrollIntoViewIfNeeded();
await shot('planning-feature-api.png', page.locator('#chat-log'));
await shot('planning-chat.png');
await shot('planning-chat-lineage.png', page.locator('#chat-list'));
await contains('#chat-list', 'Code Review', 'chat lineage review');
if (await page.locator('#chat-list .sess-guide').count() < 2) errs.push('chat lineage guide missing');
if (await page.locator('#chat-list .sess-parent-mark').count() < 1) errs.push('chat cross-worktree parent mark missing');
await session('s-onb-web');
await shot('planning-todo.png', page.locator('.todo-panel'));
await shot('planning-todo-status.png', page.locator('.todo-panel'));
await contains('.todo-panel', '그룹', 'todo group');
await contains('.todo-panel', '세션', 'todo session');
if (await page.locator('.todo-panel button').count()) errs.push('todo panel is not read-only');

// 3. loop preset / integration / fan-out / audit
await group('g-loop');
await shot('planning-loop-worktrees.png');
await session('s-perf-hub');
await tab('goal');
await shot('planning-hub-goal.png', page.locator('.sup'));
await shot('planning-hub-autonomy.png', page.locator('.sup'));
await contains('.sup', '허브 활동', 'hub actions');
await contains('.sup', '확인 없음', 'hub confirmation-free action');
await tab('audit');
await shot('planning-group-audit-wait.png', page.locator('.audit-gate'));
await contains('.audit-gate', '대기 · 1/3', 'group audit gate wait');
const waitStyle = await page.locator('.audit-gate.wait').evaluate(el => getComputedStyle(el).backgroundColor);
if (waitStyle === 'rgba(0, 0, 0, 0)') errs.push('group audit gate wait has no background');
await tab('goal');
await shot('planning-hub-aggregate.png', page.locator('.sup'));
await shot('planning-loop-integration.png', page.locator('.sup-panel'));
await tab('list');
await shot('planning-hub-fanout.png', page.locator('.sup-panel'));
await shot('planning-list-queue.png', page.locator('.sup-panel'));
await session('s-perf-index');
await tab('audit');
await shot('planning-audit-evidence.png', page.locator('.sup-panel'));
await contains('.sup-panel', 'pass', 'audit criteria pass');
await session('s-perf-query');
await tab('goal');
await shot('planning-session-goal.png', page.locator('.sup-panel'));
await go('chat');
await shot('planning-agent-chat.png', page.locator('#chat-log'));
await session('s-perf-query');
await shot('planning-question-pending.png', page.locator('.sup-question'));
await session('s-perf-cache');
await tab('loop');
await shot('planning-loop-states.png', page.locator('.sup-panel'));
await tab('audit');
await shot('planning-audit-rejected.png', page.locator('.sup-panel'));
await contains('.sup-panel', '거부', 'audit rejected');
await session('s-perf-query');
await go('chat');
await shot('planning-agent-pending.png', page.locator('#chat-log'));
await shot('planning-agent-failed.png', page.locator('#chat-log'));
await contains('#chat-log', '전달 실패', 'agent delivery failure');

// 4. manual question / inline / sidebar / archive / blocked list
await group('g-manual');
await session('s-sec-audit');
await shot('planning-question.png', page.locator('.sup-question'));
await shot('planning-sidebar-question.png', page.locator('.sidebar'));
await shot('planning-board-question.png');
if (await page.locator('[data-attn="question"]').count() < 1) errs.push('board question attention missing');
await go('chat');
await shot('planning-question-inline.png', page.locator('#chat-log'));
const qBefore = await page.locator('#chat-log [data-act="ask-answer"]').count();
if (qBefore < 1) errs.push('no question answer button');
else {
  await page.locator('#chat-log [data-act="ask-answer"]').first().click();
  await page.waitForTimeout(250);
  const qAfter = await page.locator('#chat-log [data-act="ask-answer"]').count();
  if (qAfter >= qBefore) errs.push('question did not resolve');
  if (await page.locator('#inspector [data-act="ask-answer"]').count()) errs.push('inspector question did not sync');
}
await group('g-fix');
if (await page.locator('#graph path.sess-edge:not([marker-end])').count()) errs.push('g-fix session edge without direction');
if (await page.locator('#graph path[stroke="#525252"]').count()) errs.push('g-fix worktree hierarchy edge still drawn');
if (await page.locator('#graph path[stroke="#d4a300"]:not(.loop-arc)[marker-end="url(#arwl)"]').count() < 1) errs.push('worktree merge edge missing');
await session('s-fix-sec');
await tab('audit');
await shot('planning-audit-impossible.png', page.locator('.sup-panel'));
await contains('.sup-panel', '불가능', 'audit impossible');
await tab('list');
await page.click('[data-act="arch-toggle"]');
await page.waitForTimeout(200);
await shot('planning-archive-failed.png', page.locator('.sup-panel'));
await contains('.sup-panel', '불가능', 'blocked archive');
await session('s-fix-perf');
await tab('loop');
await shot('planning-loop-bounds.png', page.locator('.sup-panel'));
await session('s-fix-hub');
await tab('audit');
await shot('planning-group-audit-none.png', page.locator('.sup-panel'));
await contains('.sup-panel', '그룹 Goal이 만든 세션의 작업을 통합 검사', 'group audit scope heading');
await contains('.sup-panel', '그룹 Goal이 만든 세션에서 진행된 Goal이 없어', 'group audit no group-created goal');
if (await page.locator('.audit-gate').count()) errs.push('group audit gate shown without group-created goal');
await tab('list');
await shot('planning-list-queue.png', page.locator('.sup-panel'));
await group('g-feature');
await session('s-onb-web');
await tab('list');
await page.click('[data-act="arch-toggle"]');
await page.waitForTimeout(200);
await shot('planning-archive.png', page.locator('.sup-panel'));

// 5. @ references
await group('g-feature');
await go('chat');
await page.fill('#chat-input', '@');
await page.dispatchEvent('#chat-input', 'input');
await page.waitForTimeout(200);
if (!(await page.locator('#ref-menu').isVisible())) errs.push('ref menu not visible');
if ((await page.locator('#ref-menu .ref-item').count()) < 3) errs.push('ref menu projects < 3');
await shot('planning-ref-menu.png');
await page.locator('#ref-menu .ref-item', { hasText: 'Backend' }).click();
await page.fill('#chat-input', '@backend/feature');
await page.dispatchEvent('#chat-input', 'input');
await page.waitForTimeout(200);
await page.locator('#ref-menu .ref-item', { hasText: 'feature/account' }).click();
await page.waitForTimeout(250);
if (!(await page.locator('#dialog').isVisible())) errs.push('worktree create dialog not shown');
await shot('planning-ref-create.png', page.locator('#dialog'));
await page.click('#dlg-cancel');
await page.waitForTimeout(200);
await page.fill('#chat-input', '@backend/feature/account');
await page.dispatchEvent('#chat-input', 'input');
await page.waitForTimeout(200);
await shot('planning-ref-branch.png');
await page.fill('#chat-input', '@backend');
await page.dispatchEvent('#chat-input', 'input');
await page.waitForTimeout(200);
await page.locator('#ref-menu .ref-item', { hasText: 'src/routes/onboarding.ts' }).click();
await page.waitForTimeout(200);
await shot('planning-ref-file.png');
await page.fill('#chat-input', '@backend/src/routes/onboarding.ts 기준으로 API 연결 계획을 정리해.');
await page.press('#chat-input', 'Enter');
await page.waitForTimeout(450);
if (!(await page.locator('#chat-log').innerText()).includes('@backend/src/routes/onboarding.ts')) errs.push('ref not handed off to prompt');
await shot('planning-ref-prompt.png', page.locator('#chat-log'));
await page.fill('#chat-input', '@nope');
await page.dispatchEvent('#chat-input', 'input');
await page.waitForTimeout(150);
await page.press('#chat-input', 'Enter');
await page.waitForTimeout(250);
if (!(await page.locator('#toast').innerText()).includes('해석하지 못한')) errs.push('unresolved ref not blocked');
await shot('planning-ref-blocked.png');

// 6. ADE views / worktree dialog / 4 tabs + 4 slots
await page.fill('#chat-input', '');
await go('orch');
await contains('#view-orch', '목적', 'run purpose label');
await shot('planning-run-purpose.png');
await shot('planning-orch.png');
await go('history');
await shot('planning-history.png');
await go('board');
await group('g-feature');
const tabs = await page.locator('.sup-tab').count();
if (tabs !== 4) errs.push('sup tabs !== 4: ' + tabs);
for (const t of ['goal', 'list', 'loop', 'audit']) if (!(await page.locator(`.sup-tab[data-tab="${t}"]`).count())) errs.push('missing tab ' + t);
const slots = await page.locator('[data-slot]').count();
if (slots < 4 || slots % 4 !== 0) errs.push('slot count not 4x: ' + slots);
await page.click('[data-act="wt-new"]');
await page.waitForTimeout(250);
await shot('planning-worktree-add.png', page.locator('#dialog'));
await page.click('#dlg-cancel');

await group('g-billing');
await session('s-bill-web');
await tab('audit');
await shot('planning-audit-error.png', page.locator('.sup-panel'));
await contains('.sup-panel', '오류', 'audit error');

await reload();
await group('g-loop');
await session('s-perf-query');
await shot('planning-question-persist.png', page.locator('.sup-question'));
if (await page.locator('.sup-question').count() < 1) errs.push('question not persisted after reload');

await page.goto(url + '#harness-missing');
await page.waitForTimeout(500);
await group('g-feature');
await session('s-onb-hub');
await shot('planning-harness-missing.png');
if (!(await page.locator('#harness-banner').isVisible())) errs.push('harness banner not visible');
await contains('.sup-empty', '비활성', 'harness disabled message');
if (await page.locator('[data-slot]').count()) errs.push('harness missing still shows slots');
if (await page.locator('.audit-run').count()) errs.push('harness missing still shows audit card');
if (await page.locator('#slot-legend').isVisible()) errs.push('harness missing still shows legend');
await reload();

// 6b. 시작 시 자동 삭제 알림(ADR-0014, SPEC-bots `시작 시 자동 삭제`): 상단 배너 한 개, Orca 끊김이 먼저, `닫기`로 닫는다.
const visibleBanners = () => page.locator('#banner-live .banner:not(.hidden)').count();
await page.goto(url + '#loose-groups-removed');
await page.waitForTimeout(500);
await group('g-feature');
if (!(await page.locator('#loose-banner').isVisible())) errs.push('loose banner not visible at start');
await contains('#loose-banner', '프로젝트에 속하지 않은 그룹 2개를 지웠습니다.', 'loose banner text (all removed)');
if ((await page.locator('#loose-banner').innerText()).includes('워크트리')) errs.push('loose banner (all removed) must not mention worktrees');
if ((await page.locator('#loose-banner-close').innerText()).trim() !== '닫기') errs.push('loose banner close button label != 닫기');
if ((await visibleBanners()) !== 1) errs.push('exactly one banner must be visible, got ' + (await visibleBanners()));
if ((await page.locator('.sidebar').innerText()).includes('프로젝트 없음')) errs.push('sidebar shows 프로젝트 없음 in the loose-banner scene');
await shot('planning-loose-groups-removed.png');
// 우선순위: Orca 연결 배너가 먼저다. 연결이 돌아오면 자동 삭제 알림이 다시 보인다.
await page.click('#orca-toggle');
await page.waitForTimeout(200);
if (!(await page.locator('#banner').isVisible()) || (await page.locator('#loose-banner').isVisible())) errs.push('Orca banner must hide the loose banner');
if ((await visibleBanners()) !== 1) errs.push('Orca off: exactly one banner must be visible');
await page.click('#orca-toggle');
await page.waitForTimeout(200);
if (!(await page.locator('#loose-banner').isVisible()) || (await page.locator('#banner').isVisible())) errs.push('loose banner must return after Orca reconnects');
// 닫기: 닫으면 사라지고 다른 그룹으로 옮겨도 다시 보이지 않는다.
await page.click('#loose-banner-close');
await page.waitForTimeout(200);
if (await page.locator('#loose-banner').isVisible()) errs.push('loose banner not closed by 닫기');
await group('g-billing');
if (await page.locator('#loose-banner').isVisible()) errs.push('closed loose banner came back after a group change');
// 남은 워크트리가 있는 경우: 데모 버튼으로 바꾸면 알림이 다시 보이고 개수와 사유를 말한다. 한 번 더 누르면 꺼진다.
await page.click('#loose-demo');
await page.waitForTimeout(200);
await contains('#loose-banner', '프로젝트에 속하지 않은 그룹 2개를 지웠습니다. 워크트리 1개는 미커밋 변경이 있어 Orca 에 남겼습니다.', 'loose banner text (kept worktree)');
await shot('planning-loose-groups-kept.png');
await page.click('#loose-demo');
await page.waitForTimeout(200);
if (await page.locator('#loose-banner').isVisible()) errs.push('loose banner still visible after the demo is turned off');
await page.goto(url + '#loose-groups-removed-kept');
await page.waitForTimeout(500);
await contains('#loose-banner', '워크트리 1개는 미커밋 변경이 있어 Orca 에 남겼습니다.', 'loose banner text from #loose-groups-removed-kept');
await reload();

// 7. coverage + screenshots
const md = fs.readFileSync(coveragePath, 'utf8');
const rows = md.split('\n').filter(l => /^\|\s*\d+\s*\|/.test(l));
if (rows.length < 44) errs.push('COVERAGE rows < 44: ' + rows.length);
for (const r of rows) {
  if (!/`planning-[a-z-]+\.png`/.test(r)) errs.push('COVERAGE row missing screenshot: ' + r.slice(0, 60));
  if (!/(SPEC-hub-orchestration|SPEC-graph-pi-ade|SPEC-bots|같은 문서)/.test(r)) errs.push('COVERAGE row missing SPEC ref: ' + r.slice(0, 60));
}
const refs = [...new Set([...md.matchAll(/`(planning-[a-z-]+\.png)`/g)].map(m => m[1]))];
for (const f of refs) {
  const p = path.join(ev, f);
  if (!fs.existsSync(p) || fs.statSync(p).size === 0) errs.push('missing screenshot ' + f);
}
console.log(JSON.stringify({ rows: rows.length, screenshots: refs.length, tabs, slots, errors: errs }, null, 2));
await browser.close();
if (errs.length) process.exit(1);
