// 우클릭 메뉴(M3). 탭과 터미널 본문이 같은 항목을 쓴다.
export type ContextMenuItem = { label: string; disabled?: boolean; onSelect: () => void };

export function ContextMenu({ x, y, items, label }: { x: number; y: number; items: ContextMenuItem[]; label: string }) {
  return (
    <div className="dk-menu" role="menu" aria-label={label} style={{ left: x, top: y }} onMouseDown={(e) => e.stopPropagation()}>
      {items.map((it) => (
        <button key={it.label} type="button" role="menuitem" disabled={it.disabled} onClick={it.onSelect}>{it.label}</button>
      ))}
    </div>
  );
}
