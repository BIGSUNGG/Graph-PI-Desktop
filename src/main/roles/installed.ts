/**
 * 에이전트 폴더(`<agentDir>`)에 설치된 스킬·확장·전역 MCP 의 **이름**과 실제 파일 경로를 찾는다.
 * 역할별 허용 목록의 선택지는 이름이고, 런처는 같은 스캔 결과에서 허용된 항목의 경로만 꺼낸다.
 * 프로젝트의 `.pi` 폴더는 읽지 않는다(역할 세션은 격리되며 프로젝트 MCP 는 신뢰하지 않는다).
 */
import { existsSync, readFileSync, readdirSync, statSync, type Dirent } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { LoadedMcpConfig, McpServerConfig, McpServerEntry } from '@earendil-works/pi-coding-agent';

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJson(path: string): JsonValue {
  const value: JsonValue = JSON.parse(readFileSync(path, 'utf8')) as JsonValue;
  return value;
}

export type ResourceCategory = 'skills' | 'extensions' | 'mcp';

export type ResourceNames = {
  skills: string[];
  extensions: string[];
  mcp: string[];
};

export type InstalledSkill = { name: string; filePath: string };
export type InstalledExtension = { name: string; filePath: string };
export type InstalledMcp = {
  path: string;
  servers: Array<{ name: string; config: JsonObject }>;
  errors: string[];
  autoEnableCodemode?: boolean;
};

export type InstalledResources = {
  names: ResourceNames;
  skills: InstalledSkill[];
  extensions: InstalledExtension[];
  mcp: InstalledMcp;
};

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

async function discoverSkills(agentDir: string): Promise<InstalledSkill[]> {
  const root = join(agentDir, 'skills');
  if (!isDirectory(root)) return [];
  try {
    // main 번들은 CJS라 ESM 전용 SDK 를 정적으로 require 할 수 없다.
    const { loadSkillsFromDir } = await import('@earendil-works/pi-coding-agent');
    const result = loadSkillsFromDir({ dir: root, source: 'installed' });
    const byName = new Map<string, string>();
    for (const skill of result.skills) {
      if (skill.name !== '' && !byName.has(skill.name)) byName.set(skill.name, skill.filePath);
    }
    return [...byName].sort(([a], [b]) => a.localeCompare(b)).map(([name, filePath]) => ({ name, filePath }));
  } catch {
    return [];
  }
}

function resolveExtensionEntries(dir: string): string[] | null {
  const manifestPath = join(dir, 'package.json');
  if (existsSync(manifestPath)) {
    try {
      const manifest = readJson(manifestPath);
      const pi = isJsonObject(manifest) ? manifest['pi'] : undefined;
      const entries = isJsonObject(pi) ? pi['extensions'] : undefined;
      if (Array.isArray(entries) && entries.length > 0) {
        const resolved: string[] = [];
        for (const entry of entries) {
          if (typeof entry !== 'string' || entry === '') continue;
          const path = join(dir, entry);
          if (existsSync(path)) resolved.push(path);
        }
        if (resolved.length > 0) return resolved;
      }
    } catch {
      // 손상된 매니페스트는 SDK 처럼 무시하고 index 를 본다.
    }
  }
  const indexTs = join(dir, 'index.ts');
  if (existsSync(indexTs)) return [indexTs];
  const indexJs = join(dir, 'index.js');
  if (existsSync(indexJs)) return [indexJs];
  return null;
}

function discoverExtensions(agentDir: string): InstalledExtension[] {
  const root = join(agentDir, 'extensions');
  if (!isDirectory(root)) return [];
  let entries: Dirent[];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const paths: Array<{ filePath: string; dir: string }> = [];
  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    const entryPath = join(root, entry.name);
    // SDK 규칙과 같다: 바로 아래 .ts/.js 파일, 또는 한 단계 아래 패키지의 manifest·index.
    if ((entry.isFile() || entry.isSymbolicLink()) && (entry.name.endsWith('.ts') || entry.name.endsWith('.js'))) {
      paths.push({ filePath: entryPath, dir: root });
      continue;
    }
    if (entry.isDirectory() || entry.isSymbolicLink()) {
      const resolved = resolveExtensionEntries(entryPath);
      if (resolved !== null) {
        for (const filePath of resolved) paths.push({ filePath, dir: entryPath });
      }
    }
  }

  const used = new Set<string>();
  return paths.map(({ filePath, dir }) => {
    let name = basename(filePath, extname(filePath));
    if (name === 'index') name = basename(dir);
    let candidate = name;
    if (used.has(candidate)) candidate = `${name} (${basename(dir)})`;
    let suffix = 2;
    while (used.has(candidate)) candidate = `${name} (${suffix++})`;
    used.add(candidate);
    return { name: candidate, filePath };
  });
}

/** 전역 `mcp.json` 만 읽는다. 형식 오류는 세션을 막지 않고 오류 목록으로 돌려준다. */
function readGlobalMcp(agentDir: string): InstalledMcp {
  const path = join(agentDir, 'mcp.json');
  const empty: InstalledMcp = { path, servers: [], errors: [] };
  if (!existsSync(path)) return empty;

  let parsed: JsonValue;
  try {
    parsed = readJson(path);
  } catch (error) {
    return {
      ...empty,
      errors: [`${path} 를 읽지 못했습니다: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
  if (!isJsonObject(parsed)) return { ...empty, errors: [`${path} 는 JSON 객체여야 합니다`] };

  const errors: string[] = [];
  const servers: InstalledMcp['servers'] = [];
  const rawServers = parsed['mcpServers'];
  if (rawServers !== undefined) {
    if (!isJsonObject(rawServers)) {
      errors.push(`${path} 의 mcpServers 는 객체여야 합니다`);
    } else {
      for (const [name, value] of Object.entries(rawServers)) {
        if (!isJsonObject(value)) {
          errors.push(`${path} 의 MCP 서버 "${name}" 는 객체여야 합니다`);
          continue;
        }
        const command = value['command'];
        const url = value['url'];
        const hasCommand = typeof command === 'string' && command.trim() !== '';
        const hasUrl = typeof url === 'string' && url.trim() !== '';
        if (!hasCommand && !hasUrl) {
          errors.push(`${path} 의 MCP 서버 "${name}" 에는 command 또는 url 이 있어야 합니다`);
          continue;
        }
        servers.push({ name, config: value });
      }
    }
  }
  const autoEnable = parsed['autoEnableCodemode'];
  return {
    path,
    servers,
    errors,
    ...(typeof autoEnable === 'boolean' ? { autoEnableCodemode: autoEnable } : {}),
  };
}

/** 설치 목록을 한 번에 스캔한다. 파일이 없으면 빈 목록이며 예외를 내지 않는다. */
export async function scanInstalledResources(agentDir: string): Promise<InstalledResources> {
  const skills = await discoverSkills(agentDir);
  const extensions = discoverExtensions(agentDir);
  const mcp = readGlobalMcp(agentDir);
  return {
    names: {
      skills: skills.map((skill) => skill.name),
      extensions: extensions.map((extension) => extension.name),
      mcp: mcp.servers.map((server) => server.name),
    },
    skills,
    extensions,
    mcp,
  };
}

/** IPC·UI 에 넘기는 설치 이름 목록. */
export async function listInstalledResources(agentDir: string): Promise<ResourceNames> {
  return (await scanInstalledResources(agentDir)).names;
}

/** 허용된 MCP 이름만 골라 SDK 로더 형식으로 만든다. 허용되지 않은 서버는 절대 연결하지 않는다. */
export function filterMcpConfig(installed: InstalledMcp, allow: readonly string[]): LoadedMcpConfig {
  const allowed = new Set(allow);
  const servers: McpServerEntry[] = installed.servers
    .filter((server) => allowed.has(server.name))
    .map((server) => ({
      name: server.name,
      // SAFETY: 전역 파서가 command 또는 url 이 있는 JSON 객체만 남겼다. SDK 의 설정 합집합과 필드가 같다.
      config: server.config as unknown as McpServerConfig,
      source: installed.path,
      scope: 'global',
    }));
  const selectedErrors = allow.length > 0 ? installed.errors : [];
  return {
    servers,
    errors: selectedErrors,
    ...(installed.autoEnableCodemode === undefined ? {} : { autoEnableCodemode: installed.autoEnableCodemode }),
  };
}
