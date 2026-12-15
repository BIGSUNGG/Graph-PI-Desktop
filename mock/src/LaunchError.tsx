// M5: 실행 파일 없음 상태. 세션 시작 대화상자 안 오류 문구와 상태 점검 토글.
import { ui, toggleLaunchFail, useStore } from './store';

export const LAUNCH_ERR = '세션을 시작하지 못했습니다: 실행 파일을 찾을 수 없습니다: pi';

export function LaunchError({ msg = LAUNCH_ERR }: { msg?: string }) {
  return <div className="err-txt" role="alert" data-launch-error>{msg}</div>;
}

export function LaunchFailToggle() {
  useStore();
  return (
    <button type="button" className={`btn sm${ui.launchFail ? ' primary' : ''}`} aria-pressed={ui.launchFail}
      data-act="toggle-launch-fail" onClick={toggleLaunchFail}>실행 파일 없음</button>
  );
}
