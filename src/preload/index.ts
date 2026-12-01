import { contextBridge, ipcRenderer, webFrame } from 'electron';
import { EVT_CHANNEL } from '../shared/contract/index.ts';
import { OVERLAY_ZOOM_CHANNEL } from '../shared/window-chrome.ts';
import type { GraphPiApi, IpcChannel, IpcRequest, IpcResult, PushEvent } from '../shared/contract/index.ts';

const api: GraphPiApi = {
  invoke: <K extends IpcChannel>(channel: K, request: IpcRequest<K>): Promise<IpcResult<K>> =>
    ipcRenderer.invoke(channel, request) as Promise<IpcResult<K>>,
  subscribe: (listener: (event: PushEvent) => void): (() => void) => {
    const handler = (_event: unknown, payload: PushEvent): void => listener(payload);
    ipcRenderer.on(EVT_CHANNEL, handler);
    return () => {
      ipcRenderer.off(EVT_CHANNEL, handler);
    };
  },
};

contextBridge.exposeInMainWorld('api', api);

// UX-01: `.titlebar` 는 CSS px(36)라 페이지 확대를 따라 커지지만, titleBarOverlay.height 는 DIP 고정이라
// 확대가 100% 가 아니면 OS 창 버튼 띠가 타이틀바 밖(본문 위)까지 내려온다. 확대율이 바뀔 때만 메인에
// 알려 오버레이 높이를 다시 계산하게 한다. 확대 수준 자체는 막지 않는다(접근성 기능).
// 렌더러에는 아무것도 노출하지 않는다 — window.api 는 그대로다.
let reportedZoom = 0;

/** tsconfig.node.json 은 preload 에 DOM lib 을 넣지 않는다(메인과 같은 설정). 필요한 표면만 좁힌다. */
type ResizeTarget = {
  addEventListener(type: 'resize', listener: () => void, options?: { passive?: boolean }): void;
};

/**
 * SAFETY: preload 는 렌더러 프레임 안에서 돌기 때문에 globalThis 는 실제 브라우저 window 이고,
 * resize 리스너 시그니처는 DOM 표준 EventTarget.addEventListener 와 같다. DOM lib 이 없어 직접 캐스팅한다.
 */
const pageWindow = globalThis as unknown as ResizeTarget;

function reportZoom(): void {
  // 확대가 바뀌면 CSS 뷰포트가 바뀌어 resize 가 발생한다. 그 밖의 resize 는 값이 같아 걸러진다.
  const factor = webFrame.getZoomFactor();
  if (factor === reportedZoom) return;
  reportedZoom = factor;
  ipcRenderer.send(OVERLAY_ZOOM_CHANNEL, factor);
}
reportZoom();
pageWindow.addEventListener('resize', reportZoom, { passive: true });
