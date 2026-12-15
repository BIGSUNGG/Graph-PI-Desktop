// M4: 앱 재시작 시뮬레이션 버튼(복원 중 → 탭·분할 유지, 삭제 세션 탭은 조용히 사라짐).
import { ui, useStore, simulateRestart, addDeletedDemoTab } from './store';

export function RestoreDemo() {
  useStore();
  return (
    <>
      <button type="button" className="btn sm" data-act="simulate-restart" disabled={ui.restoring} onClick={simulateRestart}>
        {ui.restoring ? '복원 중…' : '앱 재시작 시뮬레이션'}
      </button>
      <button type="button" className="btn sm ghost" data-act="demo-deleted-tab" onClick={addDeletedDemoTab}>
        삭제 세션 탭 추가 (시연)
      </button>
    </>
  );
}
