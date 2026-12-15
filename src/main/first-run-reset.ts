import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const RESET_TARGETS = ['projects.json', 'groups.json', 'projects', 'groups', 'launch', 'terminal-layout.json'];

async function resetSettingsView(dataDir: string): Promise<void> {
  const path = join(dataDir, 'app-settings.json');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    parsed = {};
  }
  const record =
    typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  const next = { ...record, view: 'chat' };
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  await rename(temp, path);
}

/**
 * 새 버전 첫 실행 때 앱 기록을 한 번만 초기화한다.
 * 표식(`<dataDir>/layout-v3`)이 있으면 아무것도 하지 않는다. 실패는 호출자가 로그로 남긴다.
 */
export async function applyFirstRunResetOnce(dataDir: string): Promise<boolean> {
  const marker = join(dataDir, 'layout-v3');
  try {
    await access(marker);
    return false;
  } catch {
    // 표식 없음 → 초기화
  }
  for (const name of RESET_TARGETS) {
    await rm(join(dataDir, name), { recursive: true, force: true });
  }
  await resetSettingsView(dataDir);
  await mkdir(dataDir, { recursive: true });
  await writeFile(marker, `${new Date().toISOString()}\n`, 'utf8');
  return true;
}
