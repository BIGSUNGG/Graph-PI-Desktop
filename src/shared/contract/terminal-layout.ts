/** 터미널 도크 분할 트리. 탭은 세션 id 로만 참조한다. */
export type TabRef = { sessionId: string };

export type LeafNode = {
  kind: 'leaf';
  id: string;
  tabs: TabRef[];
  active: string | null;
};

export type SplitNode = {
  kind: 'split';
  id: string;
  dir: 'row' | 'col';
  ratio: number;
  a: DockNode;
  b: DockNode;
};

export type DockNode = LeafNode | SplitNode;

export type DockLayout = {
  version: 1;
  root: DockNode | null;
  focusedLeaf: string | null;
  dockSize: number;
};

export const EMPTY_DOCK_LAYOUT: DockLayout = { version: 1, root: null, focusedLeaf: null, dockSize: 0.5 };
export const MIN_RATIO = 0.15;
export const MAX_RATIO = 0.85;
export type DropEdge = 'center' | 'top' | 'bottom' | 'left' | 'right';
