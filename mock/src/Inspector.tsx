// 보드 인스펙터: 선택 대상의 상세와 Goal·List·Loop·Audit 탭. 탭 줄은 Astryx TabList 를 쓴다.
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { Btn, Empty, KV, Pill, QCard } from './ui';
import { Turns, SessComposer } from './Session';
import {
  M, ui, useStore, emit, sess, wtOf, groupQsOf, isEnded, openDialog, resumeSession, stopSession,
} from './store';
import type { InspTab } from './store';

// 이 목업의 Goal·List·Loop 는 고정 샘플이다(실제 값은 앱 데이터에서 온다).
const GOALS: Record<string, { goal: string; state: string; items: string[]; done: boolean[] }> = {
  's-impl-api': { goal: '온보딩 API 완성', state: '진행', items: ['가입 엔드포인트', '이메일 중복 409', '테스트 통과'], done: [true, true, true] },
  's-impl-web': { goal: '온보딩 화면 3단계', state: '질문 대기', items: ['1단계 입력', '2단계 확인', '3단계 완료 이동'], done: [true, true, false] },
  's-impl-billing': { goal: '재시도 3회 후 실패 기록', state: '진행', items: ['재시도 횟수', '실패 기록', '알림'], done: [true, false, false] },
};
const LOOPS: Record<string, { measure: string; reason: string }> = {
  's-impl-web': { measure: '측정값 3 · 회차 2/5 · 상한 5', reason: '종료 이유 없음 (질문 대기 중)' },
};

const TABS: { value: InspTab; label: string }[] = [
  { value: 'detail', label: '상세' }, { value: 'goal', label: 'Goal' }, { value: 'list', label: 'List' },
  { value: 'loop', label: 'Loop' }, { value: 'audit', label: 'Audit' },
];

function WorktreeDetail({ id }: { id: string }) {
  const w = wtOf(id);
  const merges = M.merges.filter((m) => m.from === w.id || m.to === w.id)
    .map((m) => (m.from === w.id ? `→ ${wtOf(m.to).branch} (${m.label})` : `← ${wtOf(m.from).branch} (${m.label})`));
  return (
    <>
      <h4>{`${w.repo} · ${w.branch}`}</h4>
      <KV pairs={[['루트', w.root ? '예' : '아니오'], ['베이스', w.base || '—'], ['상태', w.dirty ? '미커밋 변경 있음' : '깨끗함'], ['머지', merges.join(', ') || '없음']]} />
      {!w.root && <Btn label="워크트리 삭제" variant="destructive" onClick={() => openDialog({ kind: 'worktree-delete', id: w.id })} />}
    </>
  );
}

function SessionDetail({ sid }: { sid: string }) {
  const s = sess(sid);
  if (!s) return <Empty>그룹이나 세션을 고르세요.</Empty>;
  const loc = s.worktreeId ? (() => { const w = wtOf(s.worktreeId!); return `${w.repo} · ${w.branch}`; })() : (s.role === '허브' ? '그룹 폴더' : '—');
  const parent = s.parentId ? sess(s.parentId) : null;
  const kids = M.sessions.filter((x) => x.parentId === s.id);
  const qs = groupQsOf(s.id).filter((q) => !ui.answered[q.id]);
  return (
    <>
      <h4>{s.title} <Pill status={s.status} /></h4>
      <KV pairs={[['역할', s.role], ['모델', s.model], ['시작', s.started], ['마지막 활동', s.last], ['토큰', s.tokens], ['위치', loc]]} />
      {(parent || kids.length) ? (
        <div className="card">
          <div className="muted">계보</div>
          {parent && <div>{`↑ ${parent.title}`}</div>}
          {kids.map((k) => <div key={k.id}>{`└─ ${k.title}`}</div>)}
        </div>
      ) : null}
      {qs.map((q) => <QCard key={q.id} q={q} />)}
      <div className="actions" style={{ margin: '8px 0' }}>
        {s.role === '허브' && <Btn label="허브 제거" onClick={() => openDialog({ kind: 'hub-recreate' })} />}
        {isEnded(s) && <Btn label="재개" onClick={() => resumeSession(s.id)} />}
        {(s.status === 'running' || s.status === 'waiting') && <Btn label="중단" onClick={() => stopSession(s.id)} />}
      </div>
      <div className="board-chat" style={{ margin: 0 }}>
        <div className="log" style={{ maxHeight: 160, padding: 0 }}><Turns sid={s.id} limit={2} /></div>
        <SessComposer s={s} compact />
      </div>
    </>
  );
}

function TabBody({ sid }: { sid: string | null }) {
  if (ui.insp === 'goal') {
    const g = sid ? GOALS[sid] : undefined;
    return g
      ? <div className="card"><h4>세션 Goal</h4><div>{g.goal}</div><div className="muted">{`상태: ${g.state}`}</div></div>
      : <div className="empty-note">Goal 이 없습니다.</div>;
  }
  if (ui.insp === 'list') {
    const g = sid ? GOALS[sid] : undefined;
    return g
      ? <div className="card"><h4>세션 List · Goal 큐</h4>{g.items.map((t, i) => <div key={t}>{`${g.done[i] ? '✓' : '○'} ${t}`}</div>)}</div>
      : <div className="empty-note">대기 중인 List 항목이 없습니다.</div>;
  }
  if (ui.insp === 'loop') {
    const l = sid ? LOOPS[sid] : undefined;
    return l
      ? <div className="card"><h4>Loop 측정·회차·상한·종료 이유</h4><div>{l.measure}</div><div className="muted">{l.reason}</div></div>
      : <div className="empty-note">Loop 가 없습니다.</div>;
  }
  const a = sid ? M.sessions.find((x) => x.audit && x.groupId === ui.groupId) : undefined;
  return a
    ? (
      <div className="card">
        <h4>그룹 Audit · 그룹 Goal이 만든 세션의 작업을 통합 검사</h4>
        <div>판정: 문제 1건 — 화면 질문 경로가 미정입니다. (감사 문제는 강조 1순위)</div>
        <div className="muted">{`완료 ${a.last} · 감사자 ${a.model}`}</div>
      </div>
    )
    : <div className="empty-note">감사 기록이 없습니다.</div>;
}

export function Inspector() {
  useStore();
  const sid = ui.sel.kind === 'session' || ui.sel.kind === 'hub' ? ui.sel.id : null;
  return (
    <aside className="inspector" aria-label="인스펙터">
      <div role="tablist" aria-label="인스펙터 탭">
        <TabList value={ui.insp} onChange={(v) => { ui.insp = v as InspTab; emit(); }}>
          {TABS.map((t) => <Tab key={t.value} value={t.value} label={t.label} />)}
        </TabList>
      </div>
      <div className="insp-body">
        {ui.sel.kind === 'wt'
          ? <WorktreeDetail id={ui.sel.id} />
          : ui.insp === 'detail' && sid
            ? <SessionDetail sid={sid} />
            : ui.insp === 'detail'
              ? <Empty>그룹이나 세션을 고르세요.</Empty>
              : <TabBody sid={sid} />}
      </div>
    </aside>
  );
}
