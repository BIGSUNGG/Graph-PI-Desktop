/**
 * 트레이 아이콘과 메뉴(결정 100). 창을 숨겨도 앱이 백그라운드에 남는다.
 * 메뉴: 창 열기 / (실행 중 세션이 있으면) 실행 중 세션 N개 / 종료.
 */
import { Menu, Tray, nativeImage } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';

/** 16x16 원형 아이콘(투명 배경, `#6ea8fe` 링). 외부 파일 의존을 없앤다. */
const TRAY_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAN0lEQVR4nGNgGJQgb8W//9gw2RqJNogiA9AVcfMKoWCChuDTjM2Q4W4AWYE48OmAGIMIahwQAACGCUAEZJ3VuQAAAABJRU5ErkJggg==';

export type TrayServiceDeps = {
  onShow(): void;
  onQuit(): void;
};

export type TrayService = {
  updateCount(count: number): void;
  dispose(): void;
};

export function createTrayService(deps: TrayServiceDeps): TrayService {
  const tray = new Tray(nativeImage.createFromDataURL(TRAY_ICON_DATA_URL));
  tray.setToolTip('Graph PI');
  let count = -1;

  const rebuild = (): void => {
    const items: MenuItemConstructorOptions[] = [{ label: '창 열기', click: () => deps.onShow() }];
    if (count > 0) {
      items.push({ type: 'separator' }, { label: `실행 중 세션 ${count}개`, enabled: false });
    }
    items.push({ type: 'separator' }, { label: '종료', click: () => deps.onQuit() });
    tray.setContextMenu(Menu.buildFromTemplate(items));
  };

  tray.on('click', () => deps.onShow());
  tray.on('double-click', () => deps.onShow());
  rebuild();

  return {
    updateCount(next) {
      if (next === count) return;
      count = next;
      rebuild();
    },
    dispose() {
      tray.destroy();
    },
  };
}
