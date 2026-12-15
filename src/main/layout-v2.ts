import { access, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * 폴더 기반 레이아웃(v2)으로 한 번만 초기화한다.
 * 마커(`<dataDir>/layout-v2`)가 없으면 앱 데이터 폴더의 옛 고정 경로(projects.json, groups.json, projects/, groups/, launch/)를 지우고 마커를 쓴다.
 * `~/orca/workspaces` 와 Orca 등록은 건드리지 않는다.
 */
export async function applyLayoutV2Once(dataDir: string): Promise<boolean> {
  const marker = join(dataDir, 'layout-v2');
  try {
    await access(marker);
    return false;
  } catch {
    // 마커 없음 → 초기화
  }
  for (const name of ['projects.json', 'groups.json', 'projects', 'groups', 'launch']) {
    await rm(join(dataDir, name), { recursive: true, force: true });
  }
  await mkdir(dataDir, { recursive: true });
  await writeFile(marker, `${new Date().toISOString()}\n`, 'utf8');
  return true;
}
