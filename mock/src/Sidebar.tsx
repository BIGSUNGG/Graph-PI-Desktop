// 타이틀바와 사이드바(검색·화면 탭·프로젝트 트리).
import type { MouseEvent, ReactNode } from 'react';
import { Btn, Dot, QCount, Tag } from './ui';
import {
  M, ui, useStore, setView, selectGroup, selectSession, openDialog, emit,
  groupsOf, wtsOf, sessOfGroup, hubOf, lineage, nonWt, pendingQ, grp,
} from './store';
import type { Session } from './types';

// 중첩 버튼(⋯, ×)은 바깥 행의 클릭을 막는다.
const stop = (fn: () => void) => (e: MouseEvent) => { e.stopPropagation(); fn(); };

function SessRow({ s, depth }: { s: Session; depth: number }) {
  const q = pendingQ(s.id);
  const active = ui.sel.id === s.id;
  return (
    <div className={'sess-row' + (active ? ' is-sel' : '')} role="button" tabIndex={0}
      style={{ paddingLeft: 6 + depth * 14 }} onClick={() => selectSession(s.id, false)}>
      <Dot status={s.status} />
      <span>{s.title}</span>
      {s.audit && <Tag variant="error">Audit</Tag>}
      {s.external && <Tag variant="neutral">외부</Tag>}
      {s.querier && <Tag variant="purple">질의자</Tag>}
      {q > 0 && <span className="q-count" data-question-count={q}><QCount n={q} /></span>}
    </div>
  );
}

function GroupNode({ gid }: { gid: string }) {
  const g = grp(gid);
  const hub = hubOf(gid);
  const gq = sessOfGroup(gid).reduce((n, s) => n + pendingQ(s.id), 0);
  const kids: ReactNode[] = [];
  wtsOf(gid).forEach((w) => {
    kids.push(
      <div key={w.id} className={'row wt' + (ui.sel.id === w.id ? ' is-sel' : '')} onClick={() => { ui.sel = { kind: 'wt', id: w.id }; ui.insp = 'detail'; emit(); }}>
        <span>{`${w.repo} · ${w.branch}`}</span>
        {w.dirty && <Tag variant="warning">미커밋</Tag>}
        {!w.root && <button className="ibtn" aria-label={`${w.repo} · ${w.branch} 워크트리 삭제`} onClick={stop(() => openDialog({ kind: 'worktree-delete', id: w.id }))}>×</button>}
      </div>,
    );
    const lin = lineage(w.id, gid);
    if (!lin.length) kids.push(<div key={w.id + '-e'} className="sess-empty">세션 없음</div>);
    lin.forEach((x) => kids.push(<SessRow key={x.s.id} s={x.s} depth={x.depth + 1} />));
  });
  const extra = nonWt(gid);
  if (extra.length) {
    kids.push(<div key="no-wt" className="row wt"><span>질의 (워크트리 없음)</span></div>);
    extra.forEach((s) => kids.push(<SessRow key={s.id} s={s} depth={1} />));
  }
  return (
    <div className="grp">
      <div className={'row' + (ui.groupId === gid ? ' is-sel' : '')} onClick={() => selectGroup(gid)}>
        <span>{g.name}</span>
        {gq > 0 && <span className="q-count" data-question-count={gq} title={`답을 기다리는 질문 ${gq}건`}><QCount n={gq} /></span>}
        <button className="ibtn" aria-label={`${g.name} 그룹 편집`} style={{ marginLeft: 'auto' }} onClick={stop(() => openDialog({ kind: 'group-edit', id: gid }))}>⋯</button>
      </div>
      <div className={'sess-row' + (ui.sel.id === hub.id ? ' is-sel' : '')} role="button" tabIndex={0} style={{ paddingLeft: 20 }} onClick={() => selectSession(hub.id, false)}>
        <Dot status={hub.status} /><span>허브</span>
      </div>
      {kids}
    </div>
  );
}

function Tree() {
  return (
    <>
      {M.projects.map((p) => {
        const gs = groupsOf(p.id);
        return (
          <div key={p.id} className="proj">
            <div className="row" onClick={() => selectGroup(gs[0].id)}>
              <span className="proj-name">{p.name}</span>
              <span className="meta">{`그룹 ${gs.length}`}</span>
              <button className="ibtn" aria-label={`${p.name} 편집`} onClick={stop(() => openDialog({ kind: 'project-edit', id: p.id }))}>⋯</button>
            </div>
            {gs.map((g) => <GroupNode key={g.id} gid={g.id} />)}
          </div>
        );
      })}
    </>
  );
}

export function Titlebar() {
  useStore();
  return (
    <header className="titlebar">
      <span className="mark" aria-hidden="true" />
      <span className="tb-name">Graph PI Desktop</span>
      <div className="tb-right">
        <Btn label={ui.bg ? '보드 배경 끔' : '보드 배경'} variant="ghost" size="sm" onClick={() => { ui.bg = !ui.bg; emit(); }} />
        <Btn label="앱 설정" size="sm" onClick={() => openDialog({ kind: 'settings' })} />
        <button className="ibtn" aria-label="창 닫기" data-act="close-window" onClick={() => openDialog({ kind: 'close' })}>×</button>
      </div>
    </header>
  );
}

const NAV: { view: string; label: string; count?: () => number }[] = [
  { view: 'board', label: '보드' },
  { view: 'orchestration', label: '오케스트레이션', count: () => M.runs.length },
  { view: 'history', label: '히스토리', count: () => M.history.length },
  { view: 'wiki-v2', label: '위키 v2' },
  { view: 'copy', label: '문구 변경' },
  { view: 'ask-role', label: '질문 카드 목업' },
  { view: 's2s3', label: 'S2·S3 목업' },
];

export function Sidebar() {
  useStore();
  return (
    <aside className="sidebar" aria-label="사이드바">
      <button className="sb-search" aria-keyshortcuts="Control+K Meta+K" onClick={() => setView('history')}>
        검색<span className="kbd"><i>Ctrl</i><i>K</i></span>
      </button>
      <nav className="nav" role="tablist" aria-label="화면 전환">
        {NAV.map((n) => {
          // 보드 버튼은 보드 화면 ↔ 대화 화면 토글이다(M1: 대화 버튼 제거).
          const isBoard = n.view === 'board';
          const active = ui.view === n.view;
          const onClick = () => setView(isBoard && active ? 'chat' : (n.view as never));
          return (
            <button key={n.view} className={'nav-item' + (active ? ' is-active' : '')} role="tab"
              aria-selected={active} aria-label={n.label} tabIndex={active ? 0 : -1} data-nav={n.view} onClick={onClick}>
              {n.label}{n.count && <b>{n.count()}</b>}
            </button>
          );
        })}
      </nav>
      <div className="sb-head">
        <span>프로젝트</span>
        <button className="ibtn" aria-label="새 프로젝트" onClick={() => openDialog({ kind: 'project-create' })}>+</button>
      </div>
      <div className="tree"><Tree /></div>
    </aside>
  );
}

