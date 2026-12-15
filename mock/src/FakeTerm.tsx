// 가짜 터미널 화면. 세션 메시지에서 TUI 처럼 그려 세션·탭 전환이 실제처럼 보이게 한다.
import { Btn } from './ui';
import { M, find, resumeSession, useStore } from './store';

export function TerminalView({ sessionId }: { sessionId: string }) {
  useStore();
  const s = find(M.sessions, sessionId);
  if (!s) return null;
  const lines = M.messages[sessionId] || [];
  if (s.terminal !== 'live') {
    return (
      <div className="term term-empty" data-term={sessionId} data-term-state="no-terminal">
        <div className="term-last" aria-hidden="true">
          {lines.length === 0 && <div className="term-dim">마지막 화면이 없습니다.</div>}
          {lines.slice(-6).map((m, i) => (
            <div key={i} className="term-root">{m.who === 'user' ? `› ${m.text}` : m.text}</div>
          ))}
        </div>
        <div className="term-pick">
          <div className="term-pick-msg">세션 터미널이 없습니다</div>
          <div className="dim" style={{ fontSize: 11 }}>재개하면 같은 세션을 새 터미널에서 이어 갑니다.</div>
          <Btn label="재개" variant="primary" onClick={() => resumeSession(s.id)} />
        </div>
      </div>
    );
  }
  return (
    <div className="term" data-term={sessionId} data-term-state="connected">
      <div className="term-bar">{`──── pi · ${s.title} · ${s.model} ────`}</div>
      <div className="term-body">
        {lines.length === 0 && <div className="term-dim">{`pi 세션 · ${s.role}`}</div>}
        {lines.map((m, i) => (
          m.who === 'user'
            ? <div key={i} className="term-user">{`› ${m.text}`}</div>
            : (
              <div key={i} className="term-turn">
                {(m.tools || []).map((t, j) => <div key={j} className="term-tool">{`⏺ ${t.name}·${t.arg} → ${t.result}`}</div>)}
                <div>{m.text}</div>
              </div>
            )
        ))}
        {s.status === 'running' && <div className="term-run">● 작업 중…</div>}
        {s.status === 'waiting' && <div className="term-wait">? 질문 대기 중</div>}
      </div>
      <div className="term-prompt"><span className="term-caret">›</span> <span className="term-blink">_</span></div>
    </div>
  );
}
