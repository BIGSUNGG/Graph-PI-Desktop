/**
 * 역할 세션 산출물 폴더(PRD·DESIGN·TASKS). 저장소 밖이라 병합·커밋에 섞이지 않고,
 * 허브는 파일을 읽지 못하므로 경로만 프롬프트에 적어 역할끼리 넘긴다.
 */
import { join } from 'node:path';

/** `<groupFolder>/.graph-pi/artifacts/<listItemId>`. item 이 없으면 그룹 산출물 루트. */
export function artifactDirOf(groupFolder: string, listItemId: string | null): string {
  return listItemId === null
    ? join(groupFolder, '.graph-pi', 'artifacts')
    : join(groupFolder, '.graph-pi', 'artifacts', listItemId);
}
