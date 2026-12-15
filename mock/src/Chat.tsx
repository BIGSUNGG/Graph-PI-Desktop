// 대화 화면: 왼쪽은 프로젝트 방(전체)과 세션 목록, 오른쪽은 방 로그 또는 세션 메시지.
import { useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Pill, QCard, Dot } from './ui';
import { Turns, SessComposer } from './Session';
import { TerminalDock } from './TerminalDock';
import {
  M, ui, useStore, emit, sess, grp, projOf, groupsOf, sessOfGroup, groupTree, roomQs, groupQsOf,
  find, selectSession, setView, setDraft, updateRefMenu, refList, pickRef, sendFrom, dockOpen,
} from './store';
import type { Session } from './types';

const sp = (x: string) => x.replace(/ /g, '-');

function ChatList() {
  const p = projOf(ui.projectId);
  const rq = roomQs().length;
  return (
    <div className="chat-list" aria-label="세션 목록">
      <div className={'chat-item' + (ui.chat.kind === 'room' ? ' is-sel' : '')} role="button" tabIndex={0}
        onClick={() => { ui.chat = { kind: 'room', id: p.id }; setView('chat'); }}>
        <b>전체</b>
        {rq > 0 && <span className="q-count" data-question-count={rq}>{`질문 ${rq}`}</span>}
      </div>
      {groupsOf(p.id).map((g) => (
        <div key={g.id}>
          <div className="dim" style={{ fontSize: 11, margin: '8px 6px 2px' }}>{g.name}</div>
          {groupTree(g.id).map((x) => (
            <div key={x.s.id} className={'chat-item' + (ui.chat.kind === 'session' && ui.chat.id === x.s.id ? ' is-sel' : '')}
              role="button" tabIndex={0} style={{ paddingLeft: 8 + x.depth * 14 }}
              onClick={() => { selectSession(x.s.id, true); setView('chat'); }}>
              <Dot status={x.s.status} />
              <span>{x.s.title}</span>
              {x.s.external && <Badge label="외부" variant="neutral" />}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

// 방 입력창. @ 후보 메뉴를 열고, ↑↓로 고르고, Enter·Tab으로 넣고, Esc로 닫는다.
function RoomComposer({ pid }: { pid: string }) {
  const key = 'room:' + pid;
  const value = ui.drafts[key] || '';
  const ta = useRef<HTMLTextAreaElement>(null);
  const list = ui.refOpen && ui.refOpen.key === key ? refList() : [];
  const active = list.length ? ui.refIndex % list.length : 0;

  const choose = (label: string) => {
    const el = ta.current!;
    const caret = pickRef(key, el.value, el.selectionStart, label);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(caret, caret); });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (list.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        ui.refIndex += e.key === 'ArrowDown' ? 1 : -1;
        emit();
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        choose(list[active].label);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        ui.refOpen = null;
        emit();
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      sendFrom(key);
    }
  };
  return (
    <div className="composer" data-key={key}>
      <textarea ref={ta} data-input={key} aria-label="프롬프트 입력" placeholder="무엇을 할까요?" value={value}
        onChange={(e) => { setDraft(key, e.target.value); updateRefMenu(key, e.target.value, e.target.selectionStart); }}
        onKeyDown={onKey} />
      <div className="dim" style={{ fontSize: 11, marginTop: 4 }}>@로 받는 이름을 고르세요. Enter 전송 · Shift+Enter 줄바꿈</div>
      <div className="row2">
        <span className="status" role="status" data-status={key}>{ui.status[key] || ''}</span>
        <button className="btn primary" data-act="send" data-key={key} disabled={!value.trim()} onClick={() => sendFrom(key)}>보내기</button>
      </div>
      {list.length > 0 && (
        <div id="ref-menu" className="ref-menu" role="listbox" aria-label="참가자 후보">
          {list.map((c, i) => (
            <button key={c.label} role="option" aria-selected={i === active} className={i === active ? 'is-active' : undefined}
              data-act="pick-ref" data-ref={c.label} onMouseDown={(e) => { e.preventDefault(); choose(c.label); }}>
              {c.label}<small>{c.kind}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function RoomView() {
  const p = projOf(ui.projectId);
  const gs = groupsOf(p.id);
  const bot = sess(p.bot);
  const members = gs.reduce((n, g) => n + sessOfGroup(g.id).filter((s) => ['기획자', '구현자', '리뷰어'].includes(s.role)).length, 0);
  const lines = M.room[p.id] || [];
  return (
    <>
      <div className="chat-head"><b>{p.name}</b>{' '}<Pill status={bot.status} />{' '}<span className="hint">{`그룹 ${gs.length} · 세션 ${members}`}</span></div>
      <div className="log">
        {lines.map((l, i) => (
          <div key={i}>
            <div className="room-line">{`${l.t}  `}<span className="who">{sp(l.from)}</span>{` : @${sp(l.to)} ${l.text}`}</div>
            {l.qid && !ui.answered[l.qid] && find(M.questions, l.qid) && <QCard q={find(M.questions, l.qid)!} />}
          </div>
        ))}
      </div>
      <RoomComposer pid={p.id} />
    </>
  );
}

function SessionView({ s }: { s: Session }) {
  return (
    <>
      <div className="chat-head">
        <b>{s.title}</b>{' '}<Pill status={s.status} />{' '}<span className="hint">{`${s.role} · ${grp(s.groupId!).name}`}</span>
        <button type="button" className="btn sm" data-act="open-terminal" style={{ marginLeft: 'auto' }} onClick={() => dockOpen(s.id)}>터미널로 보기</button>
      </div>
      <div className="log">
        <Turns sid={s.id} />
        {groupQsOf(s.id).filter((q) => !ui.answered[q.id]).map((q) => <QCard key={q.id} q={q} />)}
      </div>
      <div style={{ padding: '0 12px' }}><SessComposer s={s} /></div>
    </>
  );
}

function ChatBody() {
  useStore();
  const s = ui.chat.kind === 'session' ? sess(ui.chat.id) : null;
  return (
    <div className="chat">
      <ChatList />
      <div className="chat-main" aria-label="대화">
        {ui.chat.kind === 'room' || !s ? <RoomView /> : <SessionView s={s} />}
      </div>
    </div>
  );
}

// 배치 B 는 대화 옆(또는 아래)에 도크를 두고, 배치 A 는 대화를 첫 leaf 의 고정 탭으로 렌더한다.
export function ChatWorkspace() {
  useStore();
  return (
    <div className="chat-ws" data-placement={ui.placement} data-dock-pos={ui.dockPos}>
      {ui.placement === 'A'
        ? <TerminalDock chat={<ChatBody />} />
        : <><ChatBody /><TerminalDock /></>}
    </div>
  );
}
