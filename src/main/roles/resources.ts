/**
 * 역할별 리소스 허용 목록(S3). 사용자가 고른 이름은 `<dataDir>/role-resources.json` 에 두고,
 * 역할 고정 리소스는 정의(`ROLE_DEFINITIONS`)에서 읽어 항상 켠다. 모두 비어 있는 기본값에서는
 * 기존처럼 스킬·확장·MCP 없이 역할 세션이 시작한다.
 */
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROLE_SLOTS } from '../../shared/contract/bots.ts';
import { ROLE_DEFINITIONS, type FixedResources, type Role } from './definitions.ts';
import type { InstalledResources, ResourceNames } from './installed.ts';

export const ROLE_RESOURCES_FILE = 'role-resources.json';
export const ROLE_RESOURCES_VERSION = 1;
export const ROLE_RESOURCE_CATEGORIES = ['skills', 'extensions', 'mcp'] as const;

export type ResourceList = { skills: string[]; extensions: string[]; mcp: string[] };
export type RoleResources = Record<Role, ResourceList>;

export type ResolvedRoleResources = {
  /** 고정 리소스와 사용자 허용을 합친 실제 적용 목록(고정 먼저, 중복 제거). */
  effective: FixedResources;
  fixed: FixedResources;
  /** 역할에 고정됐지만 설치되어 있지 않은 이름. 시작 시 오류로 알린다. */
  missingFixed: string[];
};

export function roleResourcesFile(dataDir: string): string {
  return join(dataDir, ROLE_RESOURCES_FILE);
}

export function emptyRoleResources(): RoleResources {
  const roles = {} as RoleResources;
  for (const role of ROLE_SLOTS as readonly Role[]) roles[role] = { skills: [], extensions: [], mcp: [] };
  return roles;
}

function uniqueNames(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${label}는 문자열 배열이어야 합니다`);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') throw new Error(`${label}는 문자열 배열이어야 합니다`);
    const name = item.trim();
    if (name === '' || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

function normalizeResourceList(value: unknown, role: Role): ResourceList {
  const record = value as Record<string, unknown> | null;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`역할 "${role}"의 리소스 설정은 객체여야 합니다`);
  }
  const source = record as Record<string, unknown>;
  return {
    skills: uniqueNames(source['skills'] ?? [], `${role}.skills`),
    extensions: uniqueNames(source['extensions'] ?? [], `${role}.extensions`),
    mcp: uniqueNames(source['mcp'] ?? [], `${role}.mcp`),
  };
}

/** IPC 로 들어온 `{roles}` 또는 파일의 roles 본문을 검증·정규화한다. 모르는 역할은 버린다. */
export function normalizeRoleResources(raw: unknown): RoleResources {
  const root = raw as Record<string, unknown> | null;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('역할 리소스 설정은 객체여야 합니다');
  }
  const roles = root?.['roles'] ?? raw;
  if (typeof roles !== 'object' || roles === null || Array.isArray(roles)) {
    throw new Error('roles 는 객체여야 합니다');
  }
  const source = roles as Record<string, unknown>;
  const out = emptyRoleResources();
  for (const role of ROLE_SLOTS as readonly Role[]) {
    if (source[role] !== undefined) out[role] = normalizeResourceList(source[role], role);
  }
  return out;
}

function parseFile(text: string): RoleResources {
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`role-resources.json 형식이 잘못되었습니다: ${error instanceof Error ? error.message : String(error)}`);
  }
  const record = raw as Record<string, unknown> | null;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('role-resources.json 은 JSON 객체여야 합니다');
  }
  if (record?.['version'] !== ROLE_RESOURCES_VERSION) {
    throw new Error(`role-resources.json version 은 ${ROLE_RESOURCES_VERSION} 이어야 합니다`);
  }
  return normalizeRoleResources(record);
}

/** 저장 파일을 읽는다. 파일이 없으면 모두 꺼진 기본값, 손상됐으면 오류를 던진다. */
export async function loadRoleResources(dataDir: string): Promise<RoleResources> {
  const path = roleResourcesFile(dataDir);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyRoleResources();
    throw error;
  }
  return parseFile(text);
}

/** 임시 파일에 쓴 뒤 바꿔 끼운다. Windows 에서 기존 파일이 열려 있으면 바꾸지 못할 수 있다. */
export async function saveRoleResources(dataDir: string, raw: unknown): Promise<RoleResources> {
  const roles = normalizeRoleResources(raw);
  const path = roleResourcesFile(dataDir);
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, `${JSON.stringify({ version: ROLE_RESOURCES_VERSION, roles }, null, 2)}\n`, 'utf8');
  try {
    await rename(temp, path);
  } catch (error) {
    // Windows 에서 기존 파일이 열려 있으면 바꾸지 못할 수 있다. 실패를 숨기지 않는다.
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
  return roles;
}

function mergeUnique(first: readonly string[], second: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const name of [...first, ...second]) {
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

function fixedCopy(value: FixedResources): FixedResources {
  return { skills: [...value.skills], extensions: [...value.extensions], mcp: [...value.mcp] };
}

/**
 * 한 역할의 실제 적용 목록을 합성한다. 고정 리소스는 순서를 앞에 두고 항상 포함하며,
 * 사용자 허용에 같은 이름이 있어도 한 번만 넣는다(끌 수 없음). 설치는 `installed` 로 판정한다.
 */
export function resolveRoleResources(
  role: Role,
  userAllow: ResourceList,
  installed: ResourceNames | InstalledResources,
): ResolvedRoleResources {
  const fixed = fixedCopy(ROLE_DEFINITIONS[role].fixedResources);
  const installedNames = 'names' in installed ? installed.names : installed;
  const effective: FixedResources = {
    skills: mergeUnique(fixed.skills, userAllow.skills),
    extensions: mergeUnique(fixed.extensions, userAllow.extensions),
    mcp: mergeUnique(fixed.mcp, userAllow.mcp),
  };
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const category of ROLE_RESOURCE_CATEGORIES) {
    const available = new Set(installedNames[category]);
    for (const name of fixed[category]) {
      const key = `${category}:${name}`;
      if (available.has(name) || seen.has(key)) continue;
      seen.add(key);
      missing.push(name);
    }
  }
  return { effective, fixed, missingFixed: missing };
}
