/**
 * 터미널 도크(배치 B: 대화 오른쪽 고정, 열린 탭이 없으면 숨김).
 * 탭 닫기는 화면만 닫는다 — PTY 는 메인이 소유하므로 다시 열면 attach 로 이어진다.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react';
import type { DockNode, DropEdge, LeafNode, PiSession, SplitNode } from '../../../shared/contract/index.ts';
import { useApp, useDispatch } from '../state/hooks.ts';
import { cx } from '../styles/cx.ts';
import { terminalStyles } from './terminal.stylex.ts';
import { TerminalView } from './TerminalView.tsx';

// 같은 화면 안 drag 는 module 값으로 옮길 탭을 기억한다(dragover 중 dataTransfer 를 읽을 수 없다).
let dragging: { fromLeaf: string; sessionId: string } | null = null;

function edgeAt(event: ReactDragEvent<HTMLDivElement>): DropEdge {
  const box = event.currentTarget.getBoundingClientRect();
  const distances = {
    left: (event.clientX - box.left) / box.width,
    right: (box.right - event.clientX) / box.width,
    top: (event.clientY - box.top) / box.height,
    bottom: (box.bottom - event.clientY) / box.height,
  };
  const min = Math.min(distances.left, distances.right, distances.top, distances.bottom);
  if (min >= 0.25) return 'center';
  if (min === distances.left) return 'left';
  if (min === distances.right) return 'right';
  if (min === distances.top) return 'top';
  return 'bottom';
}

function dotStyle(session: PiSession | undefined): object[] {
  if (session === undefined) return [];
  if (session.state === 'running') return [terminalStyles.tabDotRunning];
  if (session.state === 'done') return [terminalStyles.tabDotDone];
  if (session.state === 'failed') return [terminalStyles.tabDotFailed];
  return [];
}

type MenuState = { x: number; y: number; sessionId: string };

type LeafProps = {
  leaf: LeafNode;
  sessions: Map<string, PiSession>;
  allSessions: PiSession[];
  openIds: Set<string>;
};

function LeafView(props: LeafProps): ReactElement {
  const actions = useDispatch();
  const [ctx, setCtx] = useState<MenuState | null>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const [tabHover, setTabHover] = useState(false);
  const [edge, setEdge] = useState<DropEdge | null>(null);
  const { leaf } = props;
  const activeId = leaf.active !== null && leaf.tabs.some((tab) => tab.sessionId === leaf.active)
    ? leaf.active
    : (leaf.tabs[0]?.sessionId ?? null);
  const candidates = props.allSessions.filter((session) => !props.openIds.has(session.id));

  useEffect(() => {
    if (ctx === null && !plusOpen) return;
    const close = (): void => {
      setCtx(null);
      setPlusOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctx, plusOpen]);

  const openMenu = (x: number, y: number, sessionId: string): void => {
    setPlusOpen(false);
    setCtx({ x, y, sessionId });
  };
  const act = (fn: () => void): void => {
    setCtx(null);
    fn();
  };
  const dropOnTabs = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (dragging === null) return;
    event.preventDefault();
    const payload = dragging;
    dragging = null;
    setTabHover(false);
    actions.moveTerminalTab(payload.fromLeaf, payload.sessionId, leaf.id, 'center');
  };
  const dropOnBody = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (dragging === null) return;
    event.preventDefault();
    const payload = dragging;
    dragging = null;
    const dropEdge = edgeAt(event);
    setEdge(null);
    actions.moveTerminalTab(payload.fromLeaf, payload.sessionId, leaf.id, dropEdge);
  };

  return (
    <div
      className={cx('dk-leaf', terminalStyles.leaf)}
      data-leaf={leaf.id}
      onPointerDown={() => {
        actions.focusTerminalLeaf(leaf.id);
      }}
    >
      <div
        className={cx('dk-tabs', terminalStyles.tabs, tabHover && terminalStyles.tabsDrop)}
        role="tablist"
        aria-label="터미널 탭"
        onDragOver={(event) => {
          if (dragging === null) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          if (!tabHover) setTabHover(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTabHover(false);
        }}
        onDrop={dropOnTabs}
      >
        {leaf.tabs.map((tab) => {
          const session = props.sessions.get(tab.sessionId);
          const active = activeId === tab.sessionId;
          return (
            <div
              key={tab.sessionId}
              className={cx('dk-tab', terminalStyles.tab, active && terminalStyles.tabActive)}
              role="tab"
              aria-selected={active}
              tabIndex={0}
              data-tab={tab.sessionId}
              draggable
              onDragStart={(event) => {
                dragging = { fromLeaf: leaf.id, sessionId: tab.sessionId };
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', tab.sessionId);
              }}
              onDragEnd={() => {
                dragging = null;
                setEdge(null);
              }}
              onClick={() => {
                actions.activateTerminalTab(leaf.id, tab.sessionId);
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                actions.activateTerminalTab(leaf.id, tab.sessionId);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                openMenu(event.clientX, event.clientY, tab.sessionId);
              }}
            >
              <i className={cx('dot', terminalStyles.tabDot, ...dotStyle(session))} />
              <span className={cx('dk-tab-title', terminalStyles.tabTitle)}>{session?.title ?? '(삭제된 세션)'}</span>
              <button
                type="button"
                className={cx('dk-x', terminalStyles.tabClose)}
                aria-label={`${session?.title ?? tab.sessionId} 탭 닫기`}
                onClick={(event) => {
                  event.stopPropagation();
                  actions.closeTerminalTab(leaf.id, tab.sessionId);
                }}
              >
                ×
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className={cx('dk-plus', terminalStyles.tabPlus)}
          aria-label="새 터미널 탭"
          onClick={(event) => {
            event.stopPropagation();
            setCtx(null);
            setPlusOpen((value) => !value);
          }}
          onMouseDown={(event) => {
            // 바깥 mousedown 닫기보다 먼저 토글해야 열린 picker 를 + 로 닫을 수 있다.
            event.stopPropagation();
          }}
        >
          +
        </button>
      </div>

      <div
        className={cx('dk-leaf-body', terminalStyles.leafBody)}
        data-leaf-body={leaf.id}
        onDragOver={(event) => {
          if (dragging === null) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          const next = edgeAt(event);
          if (next !== edge) setEdge(next);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setEdge(null);
        }}
        onDrop={dropOnBody}
        onContextMenu={(event) => {
          if (activeId === null) return;
          event.preventDefault();
          openMenu(event.clientX, event.clientY, activeId);
        }}
      >
        {activeId === null ? (
          <div className={cx('empty-note', terminalStyles.emptyNote)}>열린 탭이 없습니다. + 로 터미널 탭을 여세요.</div>
        ) : (
          <TerminalView key={activeId} sessionId={activeId} leafId={leaf.id} />
        )}
        {edge === null ? null : (
          <div
            className={cx(
              'dk-drop-hint',
              terminalStyles.dropHint,
              edge === 'left' && terminalStyles.dropLeft,
              edge === 'right' && terminalStyles.dropRight,
              edge === 'top' && terminalStyles.dropTop,
              edge === 'bottom' && terminalStyles.dropBottom,
            )}
            aria-hidden="true"
          />
        )}
      </div>

      {ctx === null ? null : (
        <div
          className={cx('dk-menu', terminalStyles.menu)}
          role="menu"
          aria-label="터미널 탭 메뉴"
          style={{ left: ctx.x, top: ctx.y }}
          onMouseDown={(event) => {
            event.stopPropagation();
          }}
        >
          <button
            type="button"
            role="menuitem"
            className={cx('dk-menu-item', terminalStyles.menuItem)}
            disabled={leaf.tabs.length < 2}
            onClick={() => {
              act(() => {
                actions.splitTerminalTab(leaf.id, ctx.sessionId, 'row');
              });
            }}
          >
            오른쪽으로 분할
          </button>
          <button
            type="button"
            role="menuitem"
            className={cx('dk-menu-item', terminalStyles.menuItem)}
            disabled={leaf.tabs.length < 2}
            onClick={() => {
              act(() => {
                actions.splitTerminalTab(leaf.id, ctx.sessionId, 'col');
              });
            }}
          >
            아래로 분할
          </button>
          <button
            type="button"
            role="menuitem"
            className={cx('dk-menu-item', terminalStyles.menuItem)}
            onClick={() => {
              act(() => {
                actions.closeTerminalTab(leaf.id, ctx.sessionId);
              });
            }}
          >
            닫기
          </button>
          <button
            type="button"
            role="menuitem"
            className={cx('dk-menu-item', terminalStyles.menuItem)}
            disabled={leaf.tabs.length < 2}
            onClick={() => {
              act(() => {
                actions.closeOtherTerminalTabs(leaf.id, ctx.sessionId);
              });
            }}
          >
            다른 탭 닫기
          </button>
        </div>
      )}

      {plusOpen ? (
        <div
          className={cx('dk-picker', terminalStyles.picker)}
          role="menu"
          aria-label="새 터미널 탭"
          onMouseDown={(event) => {
            event.stopPropagation();
          }}
        >
          <div className={cx('dim', terminalStyles.pickerTitle)}>터미널 탭으로 열 세션</div>
          {candidates.length === 0 ? <div className={cx('dim', terminalStyles.pickerEmpty)}>열 수 있는 세션이 없습니다.</div> : null}
          {candidates.map((session) => (
            <button
              key={session.id}
              type="button"
              role="menuitem"
              className={cx('dk-picker-item', terminalStyles.pickerItem)}
              onClick={() => {
                setPlusOpen(false);
                actions.openTerminalTab(session.id);
              }}
            >
              <i className={cx('dot', terminalStyles.tabDot, ...dotStyle(session))} />
              {session.title}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

type SplitProps = {
  node: DockNode;
  sessions: Map<string, PiSession>;
  allSessions: PiSession[];
  openIds: Set<string>;
};

function SplitView(props: SplitProps & { node: SplitNode }): ReactElement {
  const actions = useDispatch();
  const boxRef = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);
  const { node } = props;

  const ratioAt = (event: ReactPointerEvent<HTMLDivElement>): number | null => {
    const box = boxRef.current?.getBoundingClientRect();
    if (box === undefined || box.width === 0 || box.height === 0) return null;
    return node.dir === 'row' ? (event.clientX - box.left) / box.width : (event.clientY - box.top) / box.height;
  };
  const onDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    pointer.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (pointer.current !== event.pointerId) return;
    const ratio = ratioAt(event);
    if (ratio !== null) actions.setTerminalRatio(node.id, ratio);
  };
  const onUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  return (
    <div
      className={cx('dk-split', terminalStyles.split, node.dir === 'row' ? terminalStyles.splitRow : terminalStyles.splitCol)}
      ref={boxRef}
    >
      <div className={cx('dk-pane', terminalStyles.pane)} style={{ flexGrow: node.ratio, flexBasis: 0 }}>
        <NodeView {...props} node={node.a} />
      </div>
      <div
        className={cx('dk-grip', terminalStyles.grip, node.dir === 'row' ? terminalStyles.gripRow : terminalStyles.gripCol)}
        role="separator"
        aria-orientation={node.dir === 'row' ? 'vertical' : 'horizontal'}
        aria-label="분할 경계"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      />
      <div className={cx('dk-pane', terminalStyles.pane)} style={{ flexGrow: 1 - node.ratio, flexBasis: 0 }}>
        <NodeView {...props} node={node.b} />
      </div>
    </div>
  );
}

function NodeView(props: SplitProps): ReactElement {
  if (props.node.kind === 'split') return <SplitView {...props} node={props.node} />;
  const leaf = props.node;
  return (
    <LeafView
      leaf={leaf}
      sessions={props.sessions}
      allSessions={props.allSessions}
      openIds={props.openIds}
    />
  );
}

export function TerminalDock(): ReactElement | null {
  const { dock, sessionsByGroup, projectSessions } = useApp();
  const allSessions = useMemo(() => {
    const byId = new Map<string, PiSession>();
    for (const list of Object.values(sessionsByGroup)) {
      for (const session of list) byId.set(session.id, session);
    }
    for (const list of Object.values(projectSessions)) {
      for (const session of list) byId.set(session.id, session);
    }
    return [...byId.values()];
  }, [projectSessions, sessionsByGroup]);
  if (dock.root === null) return null;
  const sessions = new Map(allSessions.map((session) => [session.id, session]));
  const openIds = new Set<string>();
  const collect = (node: DockNode): void => {
    if (node.kind === 'leaf') {
      for (const tab of node.tabs) openIds.add(tab.sessionId);
      return;
    }
    collect(node.a);
    collect(node.b);
  };
  collect(dock.root);

  return (
    <aside
      className={cx('dock', terminalStyles.dock)}
      aria-label="터미널 도크"
      data-dock-pos="right"
      data-placement="B"
    >
      <NodeView
        node={dock.root}
        sessions={sessions}
        allSessions={allSessions}
        openIds={openIds}
      />
    </aside>
  );
}
