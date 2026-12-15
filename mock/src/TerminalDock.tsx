// 터미널 도크(M2~M4). 배치 A 는 대화를 첫 leaf 의 고정 탭으로, B 는 대화 옆/아래에 둔다.
import { useEffect, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { TerminalView } from './FakeTerm';
import { ContextMenu } from './ContextMenu';
import {
  M, ui, useStore, find, dockActivate, dockClose, dockCloseOthers, dockSplit, dockMoveTab, dockSetRatio,
  dockFocus, dockOpen, isDockOpen,
} from './store';
import { firstLeaf } from './layout-tree';
import type { DockNode, DropEdge, LeafNode, SplitNode } from './layout-tree';

const CHAT_TAB = '__chat__';
// 같은 화면 안 drag 라 module 변수로 옮길 탭을 기억한다(dragover 중에는 dataTransfer 를 읽을 수 없다).
let dragging: { fromLeaf: string; sessionId: string } | null = null;

function edgeAt(e: ReactDragEvent<HTMLDivElement>): DropEdge {
  const r = e.currentTarget.getBoundingClientRect();
  const d = {
    left: (e.clientX - r.left) / r.width,
    right: (r.right - e.clientX) / r.width,
    top: (e.clientY - r.top) / r.height,
    bottom: (r.bottom - e.clientY) / r.height,
  };
  const min = Math.min(d.left, d.right, d.top, d.bottom);
  if (min >= 0.25) return 'center';
  if (min === d.left) return 'left';
  if (min === d.right) return 'right';
  if (min === d.top) return 'top';
  return 'bottom';
}

function LeafView({ leaf, firstLeafId, chat }: { leaf: LeafNode; firstLeafId: string; chat?: ReactNode }) {
  const [edge, setEdge] = useState<DropEdge | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; sessionId: string } | null>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const [tabHover, setTabHover] = useState(false);

  useEffect(() => {
    if (!ctx && !plusOpen) return;
    const close = () => { setCtx(null); setPlusOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', onKey); };
  }, [ctx, plusOpen]);

  const showChatTab = !!chat && leaf.id === firstLeafId;
  const hasActive = leaf.active !== null && leaf.tabs.some((t) => t.sessionId === leaf.active);
  const showingChat = showChatTab && leaf.active === null;
  const activeSid = hasActive ? leaf.active : (showingChat ? null : (leaf.tabs[0]?.sessionId ?? null));
  const candidates = M.sessions.filter((s) => !isDockOpen(s.id));
  const focused = ui.dock.focusedLeaf === leaf.id;

  const openCtx = (x: number, y: number, sessionId: string) => { setPlusOpen(false); setCtx({ x, y, sessionId }); };
  const act = (fn: () => void) => { setCtx(null); fn(); };

  return (
    <div className={'dk-leaf' + (focused ? ' is-focused' : '')} data-leaf={leaf.id} onClick={() => dockFocus(leaf.id)}>
      <div className={'dk-tabs' + (tabHover ? ' is-drop' : '')} role="tablist" aria-label="터미널 탭"
        onDragOver={(e) => {
          if (!dragging) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (!tabHover) setTabHover(true);
        }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setTabHover(false); }}
        onDrop={(e) => {
          if (!dragging) return;
          e.preventDefault();
          const payload = dragging;
          dragging = null;
          setTabHover(false);
          dockMoveTab(payload.fromLeaf, payload.sessionId, leaf.id, 'center');
        }}>
        {showChatTab && (
          <button className={'dk-tab dk-chat-tab' + (showingChat ? ' is-active' : '')} role="tab"
            aria-selected={showingChat} data-act="chat-tab" onClick={() => dockActivate(leaf.id, null)}>대화</button>
        )}
        {leaf.tabs.map((t) => {
          const s = find(M.sessions, t.sessionId);
          const on = !showingChat && activeSid === t.sessionId;
          return (
            <div key={t.sessionId} className={'dk-tab' + (on ? ' is-active' : '')} role="tab" aria-selected={on}
              tabIndex={0} data-tab={t.sessionId} draggable
              onDragStart={(e) => {
                dragging = { fromLeaf: leaf.id, sessionId: t.sessionId };
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', t.sessionId);
              }}
              onDragEnd={() => { dragging = null; setEdge(null); }}
              onClick={() => dockActivate(leaf.id, t.sessionId)}
              onContextMenu={(e) => { e.preventDefault(); openCtx(e.clientX, e.clientY, t.sessionId); }}>
              <i className={'dot ' + (s?.status ?? '')} />
              <span className="dk-tab-title">{s?.title ?? '(삭제된 세션)'}</span>
              <button className="dk-x" aria-label={`${s?.title ?? t.sessionId} 탭 닫기`}
                onClick={(e) => { e.stopPropagation(); dockClose(leaf.id, t.sessionId); }}>×</button>
            </div>
          );
        })}
        <button className="dk-plus" aria-label="새 터미널 탭" onClick={(e) => { e.stopPropagation(); setCtx(null); setPlusOpen((v) => !v); }}>+</button>
      </div>
      <div
        className="dk-leaf-body" data-leaf-body={leaf.id}
        onDragOver={(e) => {
          if (!dragging) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          const next = edgeAt(e);
          if (next !== edge) setEdge(next);
        }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setEdge(null); }}
        onDrop={(e) => {
          if (!dragging) return;
          e.preventDefault();
          const payload = dragging;
          dragging = null;
          setEdge(null);
          dockMoveTab(payload.fromLeaf, payload.sessionId, leaf.id, edgeAt(e));
        }}
        onContextMenu={(e) => {
          if (!activeSid) return;
          e.preventDefault();
          openCtx(e.clientX, e.clientY, activeSid);
        }}
      >
        {showingChat
          ? <div className="dk-chat-slot">{chat}</div>
          : activeSid
            ? <TerminalView key={activeSid} sessionId={activeSid} />
            : <div className="empty-note">열린 탭이 없습니다. + 로 터미널 탭을 여세요.</div>}
        {edge && <div className={'dk-drop-hint edge-' + edge} aria-hidden="true" />}
      </div>

      {ctx && (
        <ContextMenu x={ctx.x} y={ctx.y} label="터미널 탭 메뉴" items={[
          { label: '오른쪽으로 분할', disabled: leaf.tabs.length < 2, onSelect: () => act(() => dockSplit(leaf.id, ctx.sessionId, 'row')) },
          { label: '아래로 분할', disabled: leaf.tabs.length < 2, onSelect: () => act(() => dockSplit(leaf.id, ctx.sessionId, 'col')) },
          { label: '닫기', onSelect: () => act(() => dockClose(leaf.id, ctx.sessionId)) },
          { label: '다른 탭 닫기', onSelect: () => act(() => dockCloseOthers(leaf.id, ctx.sessionId)) },
        ]} />
      )}
      {plusOpen && (
        <div className="dk-picker" role="menu" aria-label="새 터미널 탭" onMouseDown={(e) => e.stopPropagation()}>
          <div className="dim" style={{ fontSize: 11 }}>터미널 탭으로 열 세션</div>
          {candidates.length === 0 && <div className="dim" style={{ fontSize: 12, padding: 6 }}>열 수 있는 세션이 없습니다.</div>}
          {candidates.map((s) => (
            <button key={s.id} role="menuitem" onClick={() => { setPlusOpen(false); dockOpen(s.id); }}>
              <i className={'dot ' + s.status} />{s.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SplitView({ node, firstLeafId, chat }: { node: SplitNode; firstLeafId: string; chat?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const box = ref.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const ratio = node.dir === 'row' ? (ev.clientX - box.left) / box.width : (ev.clientY - box.top) / box.height;
      dockSetRatio(node.id, ratio);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div className={'dk-split ' + node.dir} ref={ref}>
      <div className="dk-pane" style={{ flexGrow: node.ratio }}><NodeView node={node.a} firstLeafId={firstLeafId} chat={chat} /></div>
      <div className="dk-grip" role="separator" aria-orientation={node.dir === 'row' ? 'vertical' : 'horizontal'} onPointerDown={onDown} />
      <div className="dk-pane" style={{ flexGrow: 1 - node.ratio }}><NodeView node={node.b} firstLeafId={firstLeafId} chat={chat} /></div>
    </div>
  );
}

function NodeView({ node, firstLeafId, chat }: { node: DockNode; firstLeafId: string; chat?: ReactNode }) {
  return node.kind === 'split'
    ? <SplitView node={node} firstLeafId={firstLeafId} chat={chat} />
    : <LeafView leaf={node} firstLeafId={firstLeafId} chat={chat} />;
}

export function TerminalDock({ chat }: { chat?: ReactNode }) {
  useStore();
  const layout = ui.dock;
  if (!chat && !layout.root) return null;
  const synthetic: LeafNode = { kind: 'leaf', id: CHAT_TAB, tabs: [], active: null };
  const root: DockNode | null = layout.root ?? (chat ? synthetic : null);
  if (!root) return null;
  const firstId = firstLeaf(root)?.id ?? CHAT_TAB;
  return (
    <aside className="dock" aria-label="터미널 도크" data-dock-pos={ui.dockPos} data-placement={ui.placement}>
      {ui.restoring && <div className="dock-restoring" role="status">복원 중…</div>}
      <NodeView node={root} firstLeafId={firstId} chat={chat} />
    </aside>
  );
}
