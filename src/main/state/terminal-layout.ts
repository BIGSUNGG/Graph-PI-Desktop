import type { DockLayout, DockNode } from '../../shared/contract/terminal-layout.ts';
import { EMPTY_DOCK_LAYOUT } from '../../shared/contract/terminal-layout.ts';
import { terminalLayoutFile } from '../paths.ts';
import { brokenShape, createCommitter, createSerialWriter, loadJsonFile } from './json-file.ts';

export type TerminalLayoutStore = {
  get(): DockLayout;
  set(layout: DockLayout): Promise<void>;
  loadError(): string | null;
};

type LayoutRead = { layout: DockLayout; error: string | null };

function emptyLayout(): DockLayout {
  return { ...EMPTY_DOCK_LAYOUT, root: null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNode(value: unknown): value is DockNode {
  if (!isRecord(value) || typeof value['id'] !== 'string' || value['id'] === '') return false;
  if (value['kind'] === 'leaf') {
    if (!Array.isArray(value['tabs'])) return false;
    for (const tab of value['tabs']) {
      if (!isRecord(tab) || typeof tab['sessionId'] !== 'string' || tab['sessionId'] === '') return false;
    }
    const active = value['active'];
    return active === null || typeof active === 'string';
  }
  if (value['kind'] === 'split') {
    if (value['dir'] !== 'row' && value['dir'] !== 'col') return false;
    if (typeof value['ratio'] !== 'number' || !Number.isFinite(value['ratio'])) return false;
    return isNode(value['a']) && isNode(value['b']);
  }
  return false;
}

function isLayout(value: unknown): value is DockLayout {
  if (!isRecord(value) || value['version'] !== 1) return false;
  if (typeof value['dockSize'] !== 'number' || !Number.isFinite(value['dockSize'])) return false;
  const focused = value['focusedLeaf'];
  if (focused !== null && typeof focused !== 'string') return false;
  return value['root'] === null || isNode(value['root']);
}

function readLayout(filePath: string): LayoutRead {
  const loaded = loadJsonFile(filePath);
  if (loaded.kind === 'missing') return { layout: emptyLayout(), error: null };
  if (loaded.kind === 'broken') return { layout: emptyLayout(), error: loaded.error };
  if (!isLayout(loaded.value)) {
    const broken = brokenShape(filePath, 'terminal-layout.json 형식이 올바르지 않습니다');
    return { layout: emptyLayout(), error: broken.kind === 'broken' ? broken.error : 'terminal-layout.json 형식이 올바르지 않습니다' };
  }
  return { layout: loaded.value, error: null };
}

/** 배치 파일은 버려도 되는 UI 상태라 손상돼도 빈 배치로 시작하고 새로 쓰는 것을 허용한다. */
export function createTerminalLayoutStore(filePath: string = terminalLayoutFile()): TerminalLayoutStore {
  const read = readLayout(filePath);
  const write = createSerialWriter(filePath);
  const state = createCommitter<DockLayout>(read.layout, write);
  return {
    get: () => state.get(),
    set: (layout) => state.commit(layout),
    loadError: () => read.error,
  };
}
