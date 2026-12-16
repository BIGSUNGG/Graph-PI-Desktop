/**
 * 그룹 삭제 확인(UX-10)이 열릴 때 묻는 미리보기: 그룹의 실행 중 세션 수. 사용자 상태를 바꾸지 않는다(세션 스캔 캐시는 갱신될 수 있다).
 * 세션 목록을 렌더러에 밀지 않고 허브·메시지·명령에 손대지 않는다 — 그래서 의존이 "그룹이 있는가"와 "세션을 읽는다" 둘뿐이다.
 * (`pi:sessions` 는 `ensureHub` 로 허브를 되살리고 `sessions` 푸시로 지운 그룹의 목록을 렌더러에 남긴다.)
 */
import type { GroupDeletePreviewResult, SessionState } from '../../shared/contract/index.ts';
import { GROUP_MISSING_MESSAGE } from './group-edit.ts';

export type GroupDeletePreviewDeps = {
  hasGroup(groupId: string): boolean;
  /** 그룹의 세션을 지금 디스크에서 읽는다(캐시한 스캔을 쓰지 않는다). */
  readSessions(groupId: string): Promise<readonly { state: SessionState }[]>;
  /** Group Wiki 에 활성 페이지가 있고 아직 Root 에 반영되지 않았는지 본다. */
  isUnreflectedWiki(groupId: string): Promise<boolean>;
};

export async function previewGroupDelete(deps: GroupDeletePreviewDeps, groupId: string): Promise<GroupDeletePreviewResult> {
  if (!deps.hasGroup(groupId)) return { ok: false, error: GROUP_MISSING_MESSAGE };
  try {
    const sessions = await deps.readSessions(groupId);
    const unreflectedWiki = await deps.isUnreflectedWiki(groupId).catch(() => false);
    return { ok: true, runningSessions: sessions.filter((session) => session.state === 'running').length, totalSessions: sessions.length, unreflectedWiki };
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.message !== '' ? error.message : '세션을 읽지 못했습니다' };
  }
}
