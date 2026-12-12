/**
 * 역할 세션 산출물 폴더(PRD·DESIGN·TASKS). 저장소 밖이라 병합·커밋에 섞이지 않고,
 * 허브는 파일을 읽지 못하므로 경로만 프롬프트에 적어 역할끼리 넘긴다.
 */
import { join } from 'node:path';

/** `<dataDir>/groups/<groupId>/artifacts/<listItemId>`. item 이 없으면 그룹 산출물 루트. */
export function artifactDirOf(dataDir: string, groupId: string, listItemId: string | null): string {
  return listItemId === null
    ? join(dataDir, 'groups', groupId, 'artifacts')
    : join(dataDir, 'groups', groupId, 'artifacts', listItemId);
}
