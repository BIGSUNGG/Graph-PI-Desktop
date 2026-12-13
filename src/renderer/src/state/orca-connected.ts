import type { AppStatus } from '../../../shared/contract/app.ts';
import type { OrcaSnapshot } from '../../../shared/contract/orca.ts';

/**
 * 화면이 쓰는 Orca 연결 여부(후속-배너깜박임). main 의 연결 판정(`AppStatus.orca`, 성공한 뒤 2회 연속 실패해야 끊김)을 따른다.
 * 스냅샷 `reachable` 은 확인마다 흔들리므로 상태가 오기 전(첫 적재)에만 쓴다.
 */
export function orcaConnected(status: Pick<AppStatus, 'orca'> | null, orca: Pick<OrcaSnapshot, 'reachable'>): boolean {
  return status === null ? orca.reachable : status.orca === 'ok';
}
