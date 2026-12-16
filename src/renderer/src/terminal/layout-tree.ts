import {
  MAX_RATIO,
  MIN_RATIO,
  type DockLayout,
  type DockNode,
  type DropEdge,
  type LeafNode,
  type SplitNode,
  type TabRef,
} from '../../../shared/contract/index.ts';

export {
  EMPTY_DOCK_LAYOUT,
  MAX_RATIO,
  MIN_RATIO,
  type DockLayout,
  type DockNode,
  type DropEdge,
  type LeafNode,
  type SplitNode,
  type TabRef,
} from '../../../shared/contract/index.ts';

const nextId = (prefix: string): string => `${prefix}-${globalThis.crypto.randomUUID()}`;
const clampRatio = (ratio: number): number => Math.max(MIN_RATIO, Math.min(MAX_RATIO, ratio));
const tabAt = (tabs: readonly TabRef[], index: number): string | null => tabs[Math.min(index, tabs.length - 1)]?.sessionId ?? null;

export function findLeaf(node: DockNode | null, leafId: string): LeafNode | null {
  if (node === null) return null;
  if (node.kind === 'leaf') return node.id === leafId ? node : null;
  return findLeaf(node.a, leafId) ?? findLeaf(node.b, leafId);
}

export function findTab(node: DockNode | null, sessionId: string): LeafNode | null {
  if (node === null) return null;
  if (node.kind === 'leaf') return node.tabs.some((tab) => tab.sessionId === sessionId) ? node : null;
  return findTab(node.a, sessionId) ?? findTab(node.b, sessionId);
}

export function firstLeaf(node: DockNode | null): LeafNode | null {
  if (node === null) return null;
  if (node.kind === 'leaf') return node;
  return firstLeaf(node.a) ?? firstLeaf(node.b);
}

export function allTabs(node: DockNode | null): TabRef[] {
  if (node === null) return [];
  if (node.kind === 'leaf') return node.tabs;
  return [...allTabs(node.a), ...allTabs(node.b)];
}

function mapLeaves(node: DockNode, fn: (leaf: LeafNode) => DockNode | null): DockNode | null {
  if (node.kind === 'leaf') return fn(node);
  const a = mapLeaves(node.a, fn);
  const b = mapLeaves(node.b, fn);
  if (a === null) return b;
  if (b === null) return a;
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
  kind: 'leaf',
  id: nextId('leaf'),
  tabs: sessionId === undefined ? [] : [{ sessionId }],
  active: sessionId ?? null,
});

function focusAfter(layout: DockLayout, root: DockNode | null): DockLayout {
  const focused = root !== null && layout.focusedLeaf !== null ? findLeaf(root, layout.focusedLeaf) : null;
  return { ...layout, root, focusedLeaf: focused?.id ?? firstLeaf(root)?.id ?? null };
}

/** 같은 세션은 탭 하나만 둔다. 이미 열려 있으면 그 탭을 활성화하고, 아니면 포커스 leaf 끝에 붙인다. */
export function openSession(layout: DockLayout, sessionId: string): DockLayout {
  const existing = findTab(layout.root, sessionId);
  if (existing !== null) {
    if (existing.active === sessionId && layout.focusedLeaf === existing.id) return layout;
    const root = replaceLeaf(layout.root!, existing.id, (leaf) => ({ ...leaf, active: sessionId }));
    return { ...layout, root, focusedLeaf: existing.id };
  }
  const target = (layout.focusedLeaf === null ? null : findLeaf(layout.root, layout.focusedLeaf)) ?? firstLeaf(layout.root);
  if (target === null) {
    const leaf = newLeaf(sessionId);
    return { ...layout, root: leaf, focusedLeaf: leaf.id };
  }
  const next: LeafNode = { ...target, tabs: [...target.tabs, { sessionId }], active: sessionId };
  return { ...layout, root: replaceLeaf(layout.root!, target.id, () => next), focusedLeaf: target.id };
}

export function activateTab(layout: DockLayout, leafId: string, sessionId: string | null): DockLayout {
  const leaf = findLeaf(layout.root, leafId);
  if (leaf === null) return layout;
  if (sessionId !== null && !leaf.tabs.some((tab) => tab.sessionId === sessionId)) return layout;
  return {
    ...layout,
    root: replaceLeaf(layout.root!, leafId, (current) => ({ ...current, active: sessionId })),
    focusedLeaf: leafId,
  };
}

export function closeTab(layout: DockLayout, leafId: string, sessionId: string): DockLayout {
  if (layout.root === null) return layout;
  const root = mapLeaves(layout.root, (leaf) => {
    if (leaf.id !== leafId) return leaf;
    const index = leaf.tabs.findIndex((tab) => tab.sessionId === sessionId);
    if (index < 0) return leaf;
    const tabs = leaf.tabs.filter((tab) => tab.sessionId !== sessionId);
    if (tabs.length === 0) return null;
    const active = leaf.active === sessionId ? tabAt(tabs, index) : leaf.active;
    return { ...leaf, tabs, active };
  });
  return root === layout.root ? layout : focusAfter(layout, root);
}

export function closeOtherTabs(layout: DockLayout, leafId: string, sessionId: string): DockLayout {
  const leaf = findLeaf(layout.root, leafId);
  if (leaf === null || !leaf.tabs.some((tab) => tab.sessionId === sessionId)) return layout;
  const next: LeafNode = { ...leaf, tabs: [{ sessionId }], active: sessionId };
  return { ...layout, root: replaceLeaf(layout.root!, leafId, () => next), focusedLeaf: leafId };
}

/** 우클릭한 탭을 옆 leaf 로 옮겨 분할한다. leaf 에 탭이 하나뿐이면 분할할 것이 없다. */
export function splitTab(layout: DockLayout, leafId: string, sessionId: string, dir: 'row' | 'col'): DockLayout {
  const leaf = findLeaf(layout.root, leafId);
  if (leaf === null || leaf.tabs.length < 2) return layout;
  const index = leaf.tabs.findIndex((tab) => tab.sessionId === sessionId);
  if (index < 0) return layout;
  const restTabs = leaf.tabs.filter((tab) => tab.sessionId !== sessionId);
  const rest: LeafNode = {
    ...leaf,
    tabs: restTabs,
    active: leaf.active === sessionId ? tabAt(restTabs, index) : leaf.active,
  };
  const moved: LeafNode = { kind: 'leaf', id: nextId('leaf'), tabs: [{ sessionId }], active: sessionId };
  const split: SplitNode = { kind: 'split', id: nextId('split'), dir, ratio: 0.5, a: rest, b: moved };
  return { ...layout, root: replaceLeaf(layout.root!, leafId, () => split), focusedLeaf: moved.id };
}

export function moveTab(
  layout: DockLayout,
  fromLeafId: string,
  sessionId: string,
  toLeafId: string,
  edge: DropEdge,
): DockLayout {
  const from = findLeaf(layout.root, fromLeafId);
  if (from === null || !from.tabs.some((tab) => tab.sessionId === sessionId)) return layout;
  if (fromLeafId === toLeafId && edge === 'center') return layout;
  const removed = closeTab(layout, fromLeafId, sessionId);
  const target = findLeaf(removed.root, toLeafId);
  if (target === null) return layout;
  if (edge === 'center') {
    const next: LeafNode = { ...target, tabs: [...target.tabs, { sessionId }], active: sessionId };
    return {
      ...removed,
      root: replaceLeaf(removed.root!, toLeafId, () => next),
      focusedLeaf: toLeafId,
    };
  }
  const dir = edge === 'left' || edge === 'right' ? 'row' : 'col';
  const moved: LeafNode = { kind: 'leaf', id: nextId('leaf'), tabs: [{ sessionId }], active: sessionId };
  const first = edge === 'left' || edge === 'top';
  const split: SplitNode = {
    kind: 'split',
    id: nextId('split'),
    dir,
    ratio: 0.5,
    a: first ? moved : target,
    b: first ? target : moved,
  };
  return {
    ...removed,
    root: replaceLeaf(removed.root!, toLeafId, () => split),
    focusedLeaf: moved.id,
  };
}

export function setRatio(layout: DockLayout, splitId: string, ratio: number): DockLayout {
  if (layout.root === null) return layout;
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

/** 목록에 없는(삭제된) 세션의 탭을 조용히 없앤다. */
export function pruneSessions(layout: DockLayout, exists: (sessionId: string) => boolean): DockLayout {
  if (layout.root === null) return layout;
  let dropped = false;
  const root = mapLeaves(layout.root, (leaf) => {
    const tabs = leaf.tabs.filter((tab) => exists(tab.sessionId));
    if (tabs.length === leaf.tabs.length) return leaf;
    dropped = true;
    if (tabs.length === 0) return null;
    const active = leaf.active !== null && tabs.some((tab) => tab.sessionId === leaf.active) ? leaf.active : (tabs[0]?.sessionId ?? null);
    return { ...leaf, tabs, active };
  });
  return dropped ? focusAfter(layout, root) : layout;
}
