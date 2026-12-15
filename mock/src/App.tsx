// 앱 셸: 제목·배너·화면 상단 줄·화면 전환. 화면 본문은 활성 화면 하나만 마운트한다.
import { useEffect } from 'react';
import { Titlebar, Sidebar } from './Sidebar';
import { Board } from './Board';
import { Chat } from './Chat';
import { Orchestration, History } from './Views';
import { Dialogs } from './Dialogs';
import { WikiV2 } from './WikiV2';
import { Btn } from './ui';
import { M, ui, useStore, emit, orcaDown, setView, openDialog } from './store';
import type { View } from './store';

const META: Record<View, [string, string]> = {
  board: ['상태 보드', '그룹 안 레포·워크트리와 관리 세션, 머지·루프 관계'],
  chat: ['대화', '세션 메시지 열람과 프롬프트 전송'],
  orchestration: ['오케스트레이션', 'run · task · worker 조회 (읽기 전용)'],
  history: ['히스토리', '로컬 세션 본문 검색 · 인덱싱 진행'],
  'wiki-v2': ['LLM 위키 v2', '모델 배너 · 삭제 경고 · Merge 흐름 · 역할별 모델 병합자'],
};

// 히스토리 검색창으로 포커스를 옮긴다. 화면이 그려진 뒤에 실행한다.
export function focusHistorySearch() {
  setView('history');
  setTimeout(() => {
    const q = document.getElementById('hist-q') as HTMLInputElement | null;
    if (q) { q.focus(); q.select(); }
  }, 0);
}

function Topbar() {
  const [title, sub] = META[ui.view];
  const off = orcaDown();
  return (
    <header className="topbar" id="topbar">
      <div><h1>{title}</h1><p className="sub">{sub}</p></div>
      <div className="actions">
        {ui.view === 'board' && (
          <>
            <Btn label="워크트리" disabled={off} onClick={() => openDialog({ kind: 'worktree' })} />
            <Btn label="새 세션" variant="primary" disabled={off} onClick={() => openDialog({ kind: 'session' })} />
          </>
        )}
      </div>
    </header>
  );
}

function Banners() {
  const off = orcaDown();
  const auto = !ui.autoDismissed && !off;
  return (
    <>
      {auto && (
        <div className="banner warn" role="status">
          <span>{`프로젝트가 없는 그룹 ${M.autoDeleteNotice.count}개(${M.autoDeleteNotice.names.join(', ')})를 자동 삭제했습니다.`}</span>
          <button className="btn sm ghost sp" aria-label="배너 닫기" onClick={() => { sessionStorage.setItem('mock.autoDismiss', '1'); ui.autoDismissed = true; emit(); }}>닫기</button>
        </div>
      )}
      {off && <div className="banner err" role="alert">Orca CLI 응답이 없어 세션·워크트리를 만들 수 없습니다.</div>}
    </>
  );
}

function Legend() {
  return (
    <div className="legend">
      <b>배지</b>
      <span><i className="slot good" /> Goal</span>
      <span><i className="slot active" /> List</span>
      <span><i className="slot wait" /> Loop</span>
      <span><i className="slot bad" /> Audit</span>
      <span className="dim">강조: 감사 문제 &gt; 차단·정지 &gt; 질문 &gt; 진행 &gt; 완료</span>
    </div>
  );
}

export function App() {
  useStore();

  // 검색 단축키(Ctrl/⌘+K). 입력 중에는 가로채지 않되 히스토리 검색창에서는 허용한다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K'))) return;
      const t = e.target as HTMLElement;
      const inText = t.matches('textarea, input[type="text"], input:not([type])');
      if (inText && t.id !== 'hist-q') return;
      e.preventDefault();
      focusHistorySearch();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const view = ui.view;
  return (
    <div className="app" id="app">
      <Titlebar />
      <div className="workspace">
        <Sidebar />
        <main className="main" id="view-panel">
          <Banners />
          <Topbar />
          <div className="views">
            {view === 'board' && (
              <section className="view" id="view-board">
                <Legend />
                <Board />
              </section>
            )}
            {view === 'chat' && (
              <section className="view" id="view-chat"><Chat /></section>
            )}
            {view === 'orchestration' && (
              <section className="view" id="view-orchestration"><Orchestration /></section>
            )}
            {view === 'history' && (
              <section className="view" id="view-history"><History /></section>
            )}
            {view === 'wiki-v2' && (
              <section className="view" id="view-wiki-v2"><WikiV2 /></section>
            )}
          </div>
        </main>
      </div>
      <Dialogs />
    </div>
  );
}
