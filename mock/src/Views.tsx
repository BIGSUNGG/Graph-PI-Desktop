// 오케스트레이션(읽기 전용)과 히스토리 화면.
import { Badge } from '@astryxdesign/core/Badge';
import { M, ui, useStore, emit, grp, selectSession, setView } from './store';

export function Orchestration() {
  useStore();
  const runs = M.runs;
  const cur = runs.find((r) => r.id === ui.run) || runs[0];
  const w = cur.workers.find((x) => x.id === ui.worker) || cur.workers[0];
  return (
    <div className="split" id="orch">
      <div className="panel">
        <p className="ro-note">읽기 전용 화면입니다. 이 화면에서는 어떤 변경도 하지 않습니다.</p>
        {runs.map((r) => (
          <div key={r.id} className={'hist-row' + (r.id === cur.id ? ' is-sel' : '')} role="button" tabIndex={0}
            onClick={() => { ui.run = r.id; ui.worker = null; emit(); }}>
            <b>{r.title}</b><small>{` · ${r.status} · ${grp(r.groupId).name}`}</small>
          </div>
        ))}
      </div>
      <div className="panel">
        <h4>{cur.title} <span className="pill">{cur.status}</span></h4>
        <div className="muted">Task</div>
        {cur.tasks.map((t) => (
          <div key={t.id} className="task">
            <i className={'dot ' + (t.status === 'done' ? 'done' : t.status === 'running' ? 'running' : '')} />
            <span>{t.title}</span>
            <span className="pill">{t.status}</span>
            <span className="deps">{t.deps.length ? '의존: ' + t.deps.map((d) => cur.tasks.find((x) => x.id === d)!.title).join(', ') : '의존 없음'}</span>
          </div>
        ))}
        <div className="muted" style={{ marginTop: 10 }}>Worker</div>
        {cur.workers.map((x) => (
          <div key={x.id} className={'hist-row' + (x.id === w.id ? ' is-sel' : '')} role="button" tabIndex={0}
            onClick={() => { ui.worker = x.id; emit(); }}>
            <b>{x.id}</b>{` · ${x.state} · ${x.terminal} `}
            {x.attention && <Badge label="주의" variant="error" />}
          </div>
        ))}
        <div className="card"><div className="muted">출력 일부</div><div>{w.output}</div></div>
      </div>
    </div>
  );
}

export function History() {
  useStore();
  const q = ui.histQuery.trim();
  const g = grp(ui.groupId);
  const rows = M.history.filter((x) => (q
    ? (x.title + ' ' + x.body).includes(q) || (M.messages[x.sessionId ?? ''] || []).some((m) => (m.text || '').includes(q))
    : x.groupId === g.id && x.recent));
  const older = M.history.filter((x) => !x.recent && x.groupId === g.id && !q);

  const item = (x: (typeof M.history)[number]) => {
    const open = !!ui.histOpen[x.id];
    return (
      <div key={x.id} className="hist-row" role="button" tabIndex={0} onClick={() => { ui.histOpen[x.id] = !open; emit(); }}>
        <b>{x.title}</b><small>{` ${grp(x.groupId).name} · ${x.date}`}</small>
        {open && (
          <div className="body">
            {x.sessionId
              ? (M.messages[x.sessionId] || []).map((m, i) => <div key={i}><b>{m.who === 'user' ? '사용자' : 'assistant'}</b>{` ${m.t} · ${m.text}`}</div>)
              : <div>{x.body}</div>}
            {x.sessionId && (
              <div style={{ marginTop: 6 }}>
                <button className="btn sm" onClick={(e) => { e.stopPropagation(); selectSession(x.sessionId!, true); setView('chat'); }}>세션 채팅으로</button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="split" id="hist">
      <div className="panel">
        <input className="search" id="hist-q" aria-label="히스토리 검색" placeholder="세션 제목·본문 검색" value={ui.histQuery}
          onChange={(e) => { ui.histQuery = e.target.value; emit(); }} />
        <p className="ro-note" style={{ marginTop: 8 }}>{`${q ? '검색 결과 (30일 이전 포함)' : `${g.name} · 최근 30일`} · 인덱싱 ${M.history.length}건`}</p>
        {rows.length ? rows.map(item) : <div className="empty-note">이 필터에 해당하는 항목이 없습니다.</div>}
        {!q && older.length > 0 && <div className="muted">30일 이전 (검색에서만)</div>}
        {!q && older.map(item)}
      </div>
      <div className="panel">
        <div className="empty-note">행을 펼치면 메시지 기록(시각·역할·본문)이 보입니다.</div>
      </div>
    </div>
  );
}


