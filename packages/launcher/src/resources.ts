/**
 * 역할 세션에 허용된 리소스만 넘긴다. 허용 이름은 앱이 만든 launch.json 의 `resources` 이고,
 * 실제 파일 경로·전역 MCP 설정은 여기서 에이전트 폴더를 스캔해 찾는다(앱 설정을 다시 읽지 않는다).
 */
import type { LoadedMcpConfig } from '@earendil-works/pi-coding-agent';
import { filterMcpConfig, scanInstalledResources } from '../../../src/main/roles/installed.ts';

export type LaunchResourceNames = {
  skills: readonly string[];
  extensions: readonly string[];
  mcp: readonly string[];
};

export type LauncherRoleResources = {
  skillPaths: string[];
  extensionPaths: string[];
  /** 허용된 MCP 가 없으면 null — 런처는 MCP 확장을 붙이지 않는다. */
  mcp: LoadedMcpConfig | null;
};

export async function resolveLauncherResources(
  agentDir: string,
  names: LaunchResourceNames,
): Promise<LauncherRoleResources> {
  const installed = await scanInstalledResources(agentDir);
  const skills = new Set(names.skills);
  const extensions = new Set(names.extensions);
  return {
    skillPaths: installed.skills.filter((skill) => skills.has(skill.name)).map((skill) => skill.filePath),
    extensionPaths: installed.extensions
      .filter((extension) => extensions.has(extension.name))
      .map((extension) => extension.filePath),
    mcp: names.mcp.length > 0 ? filterMcpConfig(installed.mcp, names.mcp) : null,
  };
}
