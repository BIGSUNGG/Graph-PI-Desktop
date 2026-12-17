// 앱 셸: 제목·배너·화면 상단 줄·화면 전환. 화면 본문은 활성 화면 하나만 마운트한다.
import { useEffect } from 'react';
import { Titlebar, Sidebar } from './Sidebar';
import { Board } from './Board';
import { ChatWorkspace } from './Chat';
import { Orchestration, History } from './Views';
import { Dialogs } from './Dialogs';
import { WikiV2 } from './WikiV2';
import { CopyTable } from './CopyTable';
import { S2S3Mock } from './S2S3';
import { AskRole } from './AskRole';
import { RestoreDemo } from './RestoreDemo';
import { LaunchFailToggle } from './LaunchError';
import { Btn } from './ui';
import { M, ui, useStore, emit, setView, openDialog, setPlacement, setDockPos, toggleNoLogin } from './store';
import type { View } from './store';

const META: Record<View, [string, string]> = {
  board: ['상태 보드', '그룹 안 레포·워크트리와 관리 세션, 머지·루프 관계'],
  chat: ['대화', '세션 메시지 열람과 프롬프트 전송'],
  orchestration: ['오케스트레이션', 'run · task · worker 조회 (읽기 전용)'],
  history: ['히스토리', '로컬 세션 본문 검색 · 인덱싱 진행'],
  'wiki-v2': ['LLM 위키 v2', '모델 배너 · 삭제 경고 · Merge 흐름 · 역할별 모델 병합자'],
  copy: ['문구 변경(M14)', '외부 도구 정리 문구를 뺀 삭제·세션 대화상자 문구'],
  'ask-role': ['질문 카드 목업(D8)', '질문 카드 역할 헤더 · 무워크트리 세션 카드 · 삭제 문구 검토'],
  s2s3: ['설정·로그인·트레이·이어하기 목업', 'M7~M13 화면과 상태를 탭으로 점검'],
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
  return (
    <header className="topbar" id="topbar">
      <div><h1>{title}</h1><p className="sub">{sub}</p></div>
      <div className="actions">
        {ui.view === 'board' && (
          <>
            <Btn label="워크트리" onClick={() => openDialog({ kind: 'worktree' })} />
            <Btn label="새 세션" variant="primary" onClick={() => openDialog({ kind: 'session' })} />
          </>
        )}
      </div>
    </header>
  );
}

function Banners() {
  const auto = !ui.autoDismissed;
  return (
    <>
      {auto && (
        <div className="banner warn" role="status">
          <span>{`프로젝트가 없는 그룹 ${M.autoDeleteNotice.count}개(${M.autoDeleteNotice.names.join(', ')})를 자동 삭제했습니다.`}</span>
          <button className="btn sm ghost sp" aria-label="배너 닫기" onClick={() => { sessionStorage.setItem('mock.autoDismiss', '1'); ui.autoDismissed = true; emit(); }}>닫기</button>
        </div>
      )}
      {ui.launchFail && (
        <div className="banner warn" role="status" data-banner="launch-fail">
          실행 파일 없음 · 새 세션 시작만 실패합니다. 대화 창은 읽기 전용이 아닙니다 — 입력과 전송은 그대로 됩니다.
        </div>
      )}
      {ui.noLogin && (
        <div className="banner warn" role="status" data-banner="no-login">
          <span>로그인된 provider가 없습니다 — 설정에서 로그인</span>
          <button className="btn sm primary" onClick={() => openDialog({ kind: 'settings', tab: 'login' })}>설정에서 로그인</button>
        </div>
      )}
    </>
  );
}

// 목업 상태 점검용 토글 한 줄(M2~M5). 실제 앱에는 없는 화면이다.
function MockStateBar() {
  useStore();
  return (
    <div className="mock-state" role="group" aria-label="목업 상태 점검">
      <span className="lbl">배치</span>
      <button className={'btn sm' + (ui.placement === 'A' ? ' primary' : '')} aria-pressed={ui.placement === 'A'} onClick={() => setPlacement('A')}>A · 탭에 대화</button>
      <button className={'btn sm' + (ui.placement === 'B' ? ' primary' : '')} aria-pressed={ui.placement === 'B'} onClick={() => setPlacement('B')}>B · 대화 옆에 도크</button>
      <span className="sep" aria-hidden="true" />
      <span className="lbl">도크 위치</span>
      <button className={'btn sm' + (ui.dockPos === 'right' ? ' primary' : '')} aria-pressed={ui.dockPos === 'right'} onClick={() => setDockPos('right')}>오른쪽</button>
      <button className={'btn sm' + (ui.dockPos === 'bottom' ? ' primary' : '')} aria-pressed={ui.dockPos === 'bottom'} onClick={() => setDockPos('bottom')}>아래</button>
      <span className="sep" aria-hidden="true" />
      <LaunchFailToggle />
      <button className={'btn sm' + (ui.noLogin ? ' primary' : '')} aria-pressed={ui.noLogin} data-act="toggle-no-login" onClick={toggleNoLogin}>로그인 없음</button>
      <RestoreDemo />
    </div>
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
          <MockStateBar />
          <div className="views">
            {view === 'board' && (
              <section className="view" id="view-board">
                <Legend />
                <Board />
              </section>
            )}
            {view === 'chat' && (
              <section className="view" id="view-chat"><ChatWorkspace /></section>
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
            {view === 'copy' && (
              <section className="view" id="view-copy"><CopyTable /></section>
            )}
            {view === 'ask-role' && (
              <section className="view" id="view-ask-role"><AskRole /></section>
            )}
            {view === 's2s3' && (
              <section className="view" id="view-s2s3"><S2S3Mock /></section>
            )}
          </div>
        </main>
      </div>
      <Dialogs />
    </div>
  );
}
