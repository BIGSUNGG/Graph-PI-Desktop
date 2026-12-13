/**
 * Orca 연결 판정(후속-배너깜박임 D1~D4). 폴링이 발행한 스냅샷의 도달 여부를 한 번씩 세어 끊김을 판정한다.
 *
 * - 이번 실행에서 성공한 적이 없으면 첫 실패부터 끊긴 것이다(D2). 시작 화면은 이미 `offline` 이라 깜박일 것이 없다.
 * - 성공한 뒤에는 2회 연속 실패해야 끊긴다(D1). 성공이 실패 횟수를 0으로 되돌리고, 수동 `다시 시도` 도 같은 확인이라 함께 센다.
 * - 배너(`orca-off`)·상단 pill·실행 버튼이 이 판정 하나를 따른다(D3·D4). 화면의 데이터는 폴러가 마지막 성공 값을 유지한다(D5).
 */
import type { AppStatus } from '../../shared/contract/app.ts';

/** 성공한 뒤 끊김으로 볼 연속 실패 횟수. */
const DISCONNECT_AFTER_FAILURES = 2;

export type OrcaHealth = {
  /** 발행된 스냅샷의 도달 여부를 한 번씩 본다. 판정을 돌려준다. */
  observe(reachable: boolean): AppStatus['orca'];
  /** 지금 판정. 첫 관찰 전에는 빈 스냅샷 판정과 같은 `offline` 이다. */
  current(): AppStatus['orca'];
};

export function createOrcaHealth(): OrcaHealth {
  let reached = false;
  let failures = 0;
  let status: AppStatus['orca'] = 'offline';
  return {
    observe: (reachable) => {
      if (reachable) {
        reached = true;
        failures = 0;
        status = 'ok';
      } else {
        failures += 1;
        status = reached && failures < DISCONNECT_AFTER_FAILURES ? 'ok' : 'offline';
      }
      return status;
    },
    current: () => status,
  };
}
