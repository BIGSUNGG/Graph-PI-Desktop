// 터미널 도크 분할 트리 순수 함수. 상태를 인자로 받고 새 값을 돌려준다(실구현 layout-tree.ts 와 같은 시그니처).
export type TabRef = { sessionId: string };
export type LeafNode = { kind: 'leaf'; id: string; tabs: TabRef[]; active: string | null };
export type SplitNode = { kind: 'split'; id: string; dir: 'row' | 'col'; ratio: number; a: DockNode; b: DockNode };
export type DockNode = LeafNode | SplitNode;
export type DockLayout = { version: 1; root: DockNode | null; focusedLeaf: string | null; dockSize: number };

export const EMPTY_DOCK_LAYOUT: DockLayout = { version: 1, root: null, focusedLeaf: null, dockSize: 0.5 };
export const MIN_RATIO = 0.15;
export const MAX_RATIO = 0.85;
export type DropEdge = 'center' | 'top' | 'bottom' | 'left' | 'right';

let seq = 0;
const nextId = (prefix: string) => `${prefix}-${++seq}`;
const clampRatio = (r: number) => Math.max(MIN_RATIO, Math.min(MAX_RATIO, r));

export function findLeaf(node: DockNode | null, leafId: string): LeafNode | null {
  if (!node) return null;
  if (node.kind === 'leaf') return node.id === leafId ? node : null;
  return findLeaf(node.a, leafId) ?? findLeaf(node.b, leafId);
}

export function findTab(node: DockNode | null, sessionId: string): LeafNode | null {
  if (!node) return null;
  if (node.kind === 'leaf') return node.tabs.some((t) => t.sessionId === sessionId) ? node : null;
  return findTab(node.a, sessionId) ?? findTab(node.b, sessionId);
}

export function firstLeaf(node: DockNode | null): LeafNode | null {
  if (!node) return null;
  if (node.kind === 'leaf') return node;
  return firstLeaf(node.a) ?? firstLeaf(node.b);
}

export function allTabs(node: DockNode | null): TabRef[] {
  if (!node) return [];
  if (node.kind === 'leaf') return node.tabs;
  return [...allTabs(node.a), ...allTabs(node.b)];
}

// leaf 를 만나면 fn 결과로 바꾼다. null 이면 제거하고, 빈 split 은 형제로 축약한다.
function mapLeaves(node: DockNode, fn: (leaf: LeafNode) => DockNode | null): DockNode | null {
  if (node.kind === 'leaf') return fn(node);
  const a = mapLeaves(node.a, fn);
  const b = mapLeaves(node.b, fn);
  if (!a) return b;
  if (!b) return a;
  if (a === node.a && b === node.b) return node;
  return { ...node, a, b };
}

function replaceLeaf(node: DockNode, leafId: string, make: (leaf: LeafNode) => DockNode): DockNode {
  if (node.kind === 'leaf') return node.id === leafId ? make(node) : node;
  const a = replaceLeaf(node.a, leafId, make);
  const b = replaceLeaf(node.b, leafId, make);
  return a === node.a && b === node.b ? node : { ...node, a, b };
}

const newLeaf = (sessionId?: string): LeafNode => ({
  kind: 'leaf', id: nextId('leaf'), tabs: sessionId ? [{ sessionId }] : [], active: sessionId ?? null,
});

const focusAfter = (layout: DockLayout, root: DockNode | null): DockLayout => ({
  ...layout,
  root,
  focusedLeaf: root && findLeaf(root, layout.focusedLeaf ?? '') ? layout.focusedLeaf : (firstLeaf(root)?.id ?? null),
});

// 세션당 탭 하나. 이미 열려 있으면 그 탭을 활성화한다. 새 탭은 포커스된 leaf 에 붙는다.
export function openSession(layout: DockLayout, sessionId: string): DockLayout {
  const existing = findTab(layout.root, sessionId);
  if (existing) {
    return {
      ...layout,
      root: replaceLeaf(layout.root!, existing.id, (l) => ({ ...l, active: sessionId })),
      focusedLeaf: existing.id,
    };
  }
  const target = findLeaf(layout.root, layout.focusedLeaf ?? '') ?? firstLeaf(layout.root);
  if (!target) {
    const l = newLeaf(sessionId);
    return { ...layout, root: l, focusedLeaf: l.id };
  }
  const next: LeafNode = { ...target, tabs: [...target.tabs, { sessionId }], active: sessionId };
  return { ...layout, root: replaceLeaf(layout.root!, target.id, () => next), focusedLeaf: target.id };
}

// sessionId null 은 배치 A 첫 leaf 의 고정 대화 탭이다.
export function activateTab(layout: DockLayout, leafId: string, sessionId: string | null): DockLayout {
  const l = findLeaf(layout.root, leafId);
  if (!l) return layout;
  if (sessionId !== null && !l.tabs.some((t) => t.sessionId === sessionId)) return layout;
  return { ...layout, root: replaceLeaf(layout.root!, leafId, (x) => ({ ...x, active: sessionId })), focusedLeaf: leafId };
}

export function closeTab(layout: DockLayout, leafId: string, sessionId: string): DockLayout {
  if (!layout.root) return layout;
  const root = mapLeaves(layout.root, (l) => {
    if (l.id !== leafId) return l;
    const idx = l.tabs.findIndex((t) => t.sessionId === sessionId);
    if (idx < 0) return l;
    const tabs = l.tabs.filter((t) => t.sessionId !== sessionId);
    if (!tabs.length) return null;
    const active = l.active === sessionId ? tabs[Math.min(idx, tabs.length - 1)].sessionId : l.active;
    return { ...l, tabs, active };
  });
  return root === layout.root ? layout : focusAfter(layout, root);
}

export function closeOtherTabs(layout: DockLayout, leafId: string, sessionId: string): DockLayout {
  const l = findLeaf(layout.root, leafId);
  if (!l || !l.tabs.some((t) => t.sessionId === sessionId)) return layout;
  const next: LeafNode = { ...l, tabs: [{ sessionId }], active: sessionId };
  return { ...layout, root: replaceLeaf(layout.root!, leafId, () => next), focusedLeaf: leafId };
}

// leaf 안의 탭을 새 형제 leaf 로 옮겨 분할한다. 탭이 하나뿐이면 남길 것이 없으므로 바꾸지 않는다.
export function splitTab(layout: DockLayout, leafId: string, sessionId: string, dir: 'row' | 'col'): DockLayout {
  const l = findLeaf(layout.root, leafId);
  if (!l || l.tabs.length < 2) return layout;
  const idx = l.tabs.findIndex((t) => t.sessionId === sessionId);
  if (idx < 0) return layout;
  const restTabs = l.tabs.filter((t) => t.sessionId !== sessionId);
  const rest: LeafNode = {
    ...l,
    tabs: restTabs,
    active: l.active === sessionId ? restTabs[Math.min(idx, restTabs.length - 1)].sessionId : l.active,
  };
  const moved: LeafNode = { kind: 'leaf', id: nextId('leaf'), tabs: [{ sessionId }], active: sessionId };
  const split: SplitNode = { kind: 'split', id: nextId('split'), dir, ratio: 0.5, a: rest, b: moved };
  return { ...layout, root: replaceLeaf(layout.root!, leafId, () => split), focusedLeaf: moved.id };
}

export function moveTab(
  layout: DockLayout, fromLeafId: string, sessionId: string, toLeafId: string, edge: DropEdge,
): DockLayout {
  const from = findLeaf(layout.root, fromLeafId);
  if (!from || !from.tabs.some((t) => t.sessionId === sessionId)) return layout;
  if (fromLeafId === toLeafId && edge === 'center') return layout;
  const removed = closeTab(layout, fromLeafId, sessionId);
  const target = findLeaf(removed.root, toLeafId);
  if (!target) return layout;
  if (edge === 'center') {
    const next: LeafNode = { ...target, tabs: [...target.tabs, { sessionId }], active: sessionId };
    return { ...removed, root: replaceLeaf(removed.root!, toLeafId, () => next), focusedLeaf: toLeafId };
  }
  const dir = edge === 'left' || edge === 'right' ? 'row' : 'col';
  const moved: LeafNode = { kind: 'leaf', id: nextId('leaf'), tabs: [{ sessionId }], active: sessionId };
  const first = edge === 'left' || edge === 'top';
  const split: SplitNode = {
    kind: 'split', id: nextId('split'), dir, ratio: 0.5,
    a: first ? moved : target,
    b: first ? target : moved,
  };
  return { ...removed, root: replaceLeaf(removed.root!, toLeafId, () => split), focusedLeaf: moved.id };
}

export function setRatio(layout: DockLayout, splitId: string, ratio: number): DockLayout {
  if (!layout.root) return layout;
  const apply = (node: DockNode): DockNode => {
    if (node.kind === 'leaf') return node;
    if (node.id === splitId) return { ...node, ratio: clampRatio(ratio) };
    const a = apply(node.a);
    const b = apply(node.b);
    return a === node.a && b === node.b ? node : { ...node, a, b };
  };
  const root = apply(layout.root);
  return root === layout.root ? layout : { ...layout, root };
}

// 삭제된 세션의 탭을 조용히 없앤다.
export function pruneSessions(layout: DockLayout, exists: (sessionId: string) => boolean): DockLayout {
  if (!layout.root) return layout;
  let dropped = false;
  const root = mapLeaves(layout.root, (l) => {
    const tabs = l.tabs.filter((t) => exists(t.sessionId));
    if (tabs.length === l.tabs.length) return l;
    dropped = true;
    if (!tabs.length) return null;
    const active = l.active && tabs.some((t) => t.sessionId === l.active) ? l.active : tabs[0].sessionId;
    return { ...l, tabs, active };
  });
  if (!dropped) return layout;
  return focusAfter(layout, root);
}
