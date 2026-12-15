// 보드: 그룹의 허브와 워크트리 열, 세션 노드, 연결선(부모→자식 실선, 머지 주황 점선).
import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Pill, Tag } from './ui';
import { Inspector } from './Inspector';
import { M, ui, useStore, emit, grp, hubOf, wtsOf, lineage, sessOfGroup, wtOf, selectSession } from './store';
import type { Session } from './types';

type Edge = { d: string; merge: boolean; label?: string; lx?: number; ly?: number };

function Node({ s, depth }: { s: Session; depth: number }) {
  const sel = ui.sel.kind === 'session' && ui.sel.id === s.id;
  return (
    <div className={'node' + (sel ? ' is-sel' : '')} role="button" tabIndex={0} data-node={s.id}
      style={{ marginLeft: depth * 14 }} onClick={() => selectSession(s.id, false)}>
      <div>
        {s.title}{' '}
        {s.audit && <Tag variant="error">Audit</Tag>}{' '}
        {s.external && <Tag variant="neutral">외부</Tag>}
      </div>
      <small>{`${s.role} · `}<Pill status={s.status} />{` · ${s.last}`}</small>
      {s.lastTool && <div className="tool">{s.lastTool}</div>}
    </div>
  );
}

export function Board() {
  useStore();
  const g = grp(ui.groupId);
  const hub = hubOf(g.id);
  const wts = wtsOf(g.id).slice().sort((a, b) => (b.root ? 1 : 0) - (a.root ? 1 : 0));
  const hubSel = ui.sel.kind === 'hub' || ui.sel.id === hub.id;
  const wrap = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });

  // 연결선 좌표는 그린 뒤에 측정한다. 값이 같으면 다시 그리지 않아 무한 갱신을 막는다.
  useLayoutEffect(() => {
    const gr = wrap.current;
    if (!gr) return;
    const base = gr.getBoundingClientRect();
    const rect = (id: string) => {
      const el = gr.querySelector(`[data-node="${id}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height };
    };
    const curve = (a: NonNullable<ReturnType<typeof rect>>, b: NonNullable<ReturnType<typeof rect>>) => {
      const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
      return `M${x1} ${y1} C${x1 + 40} ${y1}, ${x2 - 40} ${y2}, ${x2} ${y2}`;
    };
    const next: Edge[] = [];
    sessOfGroup(g.id).forEach((s) => {
      if (!s.parentId) return;
      const a = rect(s.parentId), b = rect(s.id);
      if (a && b) next.push({ d: curve(a, b), merge: false });
    });
    M.merges.forEach((m) => {
      if (wtOf(m.from).groupId !== g.id) return;
      const a = rect('wt:' + m.from), b = rect('wt:' + m.to);
      if (!a || !b) return;
      next.push({ d: curve(a, b), merge: true, label: m.label, lx: (a.x + a.w + b.x) / 2, ly: (a.y + b.y) / 2 + a.h / 2 - 6 });
    });
    setEdges((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    setSize((prev) => (prev.w === gr.scrollWidth && prev.h === gr.scrollHeight ? prev : { w: gr.scrollWidth, h: gr.scrollHeight }));
  });

  return (
    <div className="board">
      <div className="graph-wrap" ref={wrap}>
        <div className="graph">
          <svg className="edges" aria-hidden="true" width={size.w} height={size.h}>
            <defs>
              <marker id="arr" viewBox="0 0 10 10" refX={9} refY={5} markerWidth={6} markerHeight={6} orient="auto-start-reverse">
                <path d="M0 0L10 5L0 10z" fill="#737373" />
              </marker>
              <marker id="arr-m" viewBox="0 0 10 10" refX={9} refY={5} markerWidth={6} markerHeight={6} orient="auto-start-reverse">
                <path d="M0 0L10 5L0 10z" fill="#f59e0b" />
              </marker>
            </defs>
            {edges.map((e, i) => (
              <path key={i} d={e.d} fill="none" stroke={e.merge ? '#f59e0b' : '#737373'} strokeWidth={1.5}
                strokeDasharray={e.merge ? '6 4' : undefined} markerEnd={e.merge ? 'url(#arr-m)' : 'url(#arr)'} />
            ))}
            {edges.filter((e) => e.merge).map((e, i) => (
              <text key={'t' + i} x={e.lx} y={e.ly} fill="#f59e0b" fontSize={11}>{e.label}</text>
            ))}
          </svg>
          <div className={'hub' + (hubSel ? ' is-sel' : '')} role="button" tabIndex={0} data-node={hub.id} onClick={() => selectSession(hub.id, false)}>
            <div><b>{hub.title}</b>{' '}<span className="badge">허브 · 그룹 폴더</span>{' '}<Pill status={hub.status} /></div>
            <small className="dim">{g.folder}</small>
          </div>
          {wts.length
            ? (
              <div className="cols">
                {wts.map((w) => {
                  const lin = lineage(w.id, g.id);
                  const wsel = ui.sel.kind === 'wt' && ui.sel.id === w.id;
                  const kids: ReactNode[] = lin.map((x) => <Node key={x.s.id} s={x.s} depth={x.depth} />);
                  return (
                    <div className="col" key={w.id}>
                      <div className={'wtcard' + (wsel ? ' is-sel' : '')} role="button" tabIndex={0} data-node={'wt:' + w.id}
                        onClick={() => { ui.sel = { kind: 'wt', id: w.id }; ui.insp = 'detail'; emit(); }}>
                        <div className="wt-title">
                          {`${w.repo} · ${w.branch} `}
                          {w.root && <span className="badge">루트</span>}{' '}
                          {w.dirty && <span className="wt-dirty">미커밋</span>}
                        </div>
                      </div>
                      {lin.length ? kids : <div className="sess-empty">세션 없음</div>}
                    </div>
                  );
                })}
              </div>
            )
            : <div className="empty-note">빈 그룹 — 워크트리를 추가하세요.</div>}
        </div>
        <div className="zoom"><span>100%</span></div>
      </div>
      <Inspector />
    </div>
  );
}

