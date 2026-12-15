// 세션 메시지 열람과 세션 입력창(보드 인스펙터·대화 화면이 같이 쓴다).
import { Btn, Empty } from './ui';
import { M, ui, sendFrom, setDraft, useStore } from './store';
import type { Session } from './types';

// 한 턴은 user 메시지 또는 assistant 턴(생각·도구·답변)이다. limit 이 있으면 마지막 N개만 본다.
export function Turns({ sid, limit }: { sid: string; limit?: number }) {
  useStore();
  const all = M.messages[sid] || [];
  const list = limit ? all.slice(-limit) : all;
  if (!list.length) return <Empty>메시지가 없습니다.</Empty>;
  return (
    <>
      {list.map((m, i) => {
        const last = i === list.length - 1;
        if (m.who === 'user') {
          return (
            <div key={i} className="msg user">
              <div className="time">{m.t}</div>
              <div className="bubble">{m.text}</div>
            </div>
          );
        }
        return (
          <div key={i} className="msg turn">
            <div className="time">{m.tm || m.t}</div>
            {m.think && <details open={last}><summary>Thought for 4s</summary>{m.think}</details>}
            {(m.tools || []).map((t, j) => <div key={j} className="tool-row">{`${t.name} · ${t.arg} → ${t.result}`}</div>)}
            <div>{m.text}</div>
          </div>
        );
      })}
    </>
  );
}

// 세션 입력창. 외부 세션(앱 밖에서 띄운 pi)에는 보낼 수 없다.
export function SessComposer({ s, compact }: { s: Session; compact?: boolean }) {
  useStore();
  const key = 'sess:' + s.id;
  const draft = ui.drafts[key] || '';
  const ext = s.external;
  return (
    <div className="composer" data-key={key} style={compact ? { padding: '8px 0 0', border: 0 } : undefined}>
      <textarea data-input={key} aria-label="프롬프트 입력" disabled={ext}
        placeholder={ext ? '외부 세션에는 보낼 수 없습니다' : '무엇을 할까요?'}
        value={draft} onChange={(e) => setDraft(key, e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            sendFrom(key);
          }
        }} />
      <div className="row2">
        <span className="status" role="status" data-status={key}>{ui.status[key] || ''}</span>
        <Btn label="보내기" variant="primary" disabled={ext || !draft.trim()} onClick={() => sendFrom(key)} />
      </div>
    </div>
  );
}
