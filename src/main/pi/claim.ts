/**
 * 앱이 띄운 사용자 세션과 그 실행의 PTY 를 짝짓는다(UX-11 후속: 같은 워크트리에서 두 번째 세션을 띄우면
 * 이전 세션 글이 새 터미널로 갔다).
 *
 * 실행 직후에는 세션 id 를 모른다. 그래서 "이 폴더에서 이 요청 시각 이후 처음 생긴, 아직 터미널이 없는 세션"을
 * 그 실행의 세션으로 본다. 판정만 순수 함수로 두고 그룹 파일 기록은 IPC 핸들러가 맡는다.
 */
import type { PiSession } from '../../shared/contract/pi.ts';
import { samePath } from './hub.ts';

/** 앱이 띄운 실행 하나. `terminalId` 는 그 실행이 만든 PTY 다. */
export type UserLaunch = { groupId: string; cwd: string; requestedAt: string; terminalId: string };

/** 짝짓기에 쓰는 세션 필드만 본다. */
export type ClaimableSession = Pick<
  PiSession,
  'id' | 'worktreeId' | 'startedAt' | 'isHub' | 'filePath' | 'pendingLaunch'
>;

/** 이 시간이 지난 실행은 세션을 못 만들었다고 본다(앱이 그 전에 꺼졌거나 실행이 실패). */
export const LAUNCH_CLAIM_WINDOW_MS = 10 * 60_000;

export function isLaunchExpired(launch: UserLaunch, nowMs: number): boolean {
  const at = Date.parse(launch.requestedAt);
  return !Number.isFinite(at) || nowMs - at > LAUNCH_CLAIM_WINDOW_MS;
}

/**
 * 실행과 세션을 1:1 로 짝짓는다.
 * - 요청 시각 오름차순으로 본다(먼저 띄운 실행이 먼저 고른다).
 * - 후보: 같은 폴더(`samePath`), 시작 시각이 요청 시각 이상, 터미널 기록 없음, 허브 세션 아님, 기록 파일이 있는 세션.
 * - 후보 중 시작 시각이 가장 이른 세션을 가져간다. 한 세션은 한 실행만 가져간다.
 */
export function claimLaunchedSessions(
  launches: readonly UserLaunch[],
  sessions: readonly ClaimableSession[],
  isBound: (sessionId: string) => boolean
): Array<{ launch: UserLaunch; sessionId: string }> {
  const claims: Array<{ launch: UserLaunch; sessionId: string }> = [];
  const taken = new Set<string>();
  const ordered = [...launches].sort((left, right) => Date.parse(left.requestedAt) - Date.parse(right.requestedAt));
  for (const launch of ordered) {
    const requestedAt = Date.parse(launch.requestedAt);
    let picked: ClaimableSession | null = null;
    let pickedAt = Number.POSITIVE_INFINITY;
    for (const session of sessions) {
      if (taken.has(session.id) || isBound(session.id)) continue;
      // 허브 세션과 아직 파일이 없는 대기 노드는 사용자 실행의 결과가 아니다.
      if (session.isHub || session.pendingLaunch || session.filePath === null) continue;
      if (!samePath(session.worktreeId ?? '', launch.cwd)) continue;
      const startedAt = Date.parse(session.startedAt);
      // 같은 ms 는 짝이 된다(>=). 같은 시각이 여럿이면 먼저 나온 세션을 남긴다.
      if (!(startedAt >= requestedAt) || startedAt >= pickedAt) continue;
      picked = session;
      pickedAt = startedAt;
    }
    if (picked === null) continue;
    taken.add(picked.id);
    claims.push({ launch, sessionId: picked.id });
  }
  return claims;
}
