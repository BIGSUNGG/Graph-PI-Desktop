/**
 * 프로젝트별 검증 명령 허용 목록(설계 §1-5).
 * 저장 위치: `<dataDir>/projects/<projectId>/verify-allowlist.json`.
 * 매 호출 시 파일을 다시 읽으므로 설정 화면의 삭제가 즉시 반영된다.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export type VerifyKind = 'exact' | 'prefix';
export type VerifyAddedBy = 'bot' | 'user';

export type VerifyEntry = {
  command: string;
  kind: VerifyKind;
  addedAt: string;
  addedBy: VerifyAddedBy;
  reason: string;
};

export type VerifyAllowlist = { version: 1; entries: VerifyEntry[] };

export type VerifyAllowlistErrorCode = 'verify_meta' | 'verify_dup';

export class VerifyAllowlistError extends Error {
  readonly code: VerifyAllowlistErrorCode;
  constructor(code: VerifyAllowlistErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.code = code;
  }
}

const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** 셸 메타 문자 — exact 항목도 포함하면 등록할 수 없다(셸을 거치지 않으므로 의미가 없다). */
const SHELL_META = /[\r\n]|&&|[;|>`]|\$\(/;

export function hasShellMeta(command: string): boolean {
  return SHELL_META.test(command);
}

export function allowlistFile(dataDir: string, projectId: string): string {
  if (!PROJECT_ID.test(projectId)) throw new VerifyAllowlistError('verify_meta', `프로젝트 id 형식이 맞지 않습니다: ${projectId}`);
  return join(dataDir, 'projects', projectId, 'verify-allowlist.json');
}

function isEntry(value: unknown): value is VerifyEntry {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry['command'] === 'string' &&
    entry['command'].trim() !== '' &&
    (entry['kind'] === 'exact' || entry['kind'] === 'prefix') &&
    typeof entry['addedAt'] === 'string' &&
    (entry['addedBy'] === 'bot' || entry['addedBy'] === 'user') &&
    typeof entry['reason'] === 'string'
  );
}

/** 파일이 없거나 깨졌으면 빈 목록(모두 거부)으로 본다. */
export async function loadAllowlist(dataDir: string, projectId: string): Promise<VerifyAllowlist> {
  let raw: string;
  try {
    raw = await readFile(allowlistFile(dataDir, projectId), 'utf8');
  } catch {
    return { version: 1, entries: [] };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { version: 1, entries: [] };
    const record = parsed as Record<string, unknown>;
    if (record['version'] !== 1 || !Array.isArray(record['entries'])) return { version: 1, entries: [] };
    return { version: 1, entries: record['entries'].filter(isEntry) };
  } catch {
    return { version: 1, entries: [] };
  }
}

export function isAllowedIn(list: VerifyAllowlist, command: string): boolean {
  const normalized = command.trim();
  if (normalized === '' || hasShellMeta(normalized)) return false;
  return list.entries.some((entry) =>
    entry.kind === 'exact' ? normalized === entry.command : normalized === entry.command || normalized.startsWith(entry.command),
  );
}

export async function isAllowed(dataDir: string, projectId: string, command: string): Promise<boolean> {
  return isAllowedIn(await loadAllowlist(dataDir, projectId), command);
}

export async function listEntries(dataDir: string, projectId: string): Promise<VerifyEntry[]> {
  return (await loadAllowlist(dataDir, projectId)).entries;
}

export async function addEntry(
  dataDir: string,
  projectId: string,
  input: { command: string; kind: VerifyKind; addedBy: VerifyAddedBy; reason: string },
): Promise<VerifyEntry> {
  const command = input.command.trim();
  if (command === '') throw new VerifyAllowlistError('verify_meta', '명령이 비어 있습니다');
  if (hasShellMeta(command)) {
    throw new VerifyAllowlistError('verify_meta', '셸 메타 문자(개행·&&·;·|·>·백틱·$() 포함 명령은 등록할 수 없습니다');
  }
  if (input.kind !== 'exact' && input.kind !== 'prefix') {
    throw new VerifyAllowlistError('verify_meta', `kind 는 exact 또는 prefix 여야 합니다: ${String(input.kind)}`);
  }
  const list = await loadAllowlist(dataDir, projectId);
  if (list.entries.some((entry) => entry.command === command)) {
    throw new VerifyAllowlistError('verify_dup', `이미 등록된 검증 명령입니다: ${command}`);
  }
  const entry: VerifyEntry = {
    command,
    kind: input.kind,
    addedAt: new Date().toISOString(),
    addedBy: input.addedBy,
    reason: input.reason.trim(),
  };
  const file = allowlistFile(dataDir, projectId);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify({ version: 1, entries: [...list.entries, entry] }, null, 2)}\n`, 'utf8');
  return entry;
}

export async function removeEntry(dataDir: string, projectId: string, command: string): Promise<boolean> {
  const list = await loadAllowlist(dataDir, projectId);
  const next = list.entries.filter((entry) => entry.command !== command);
  if (next.length === list.entries.length) return false;
  const file = allowlistFile(dataDir, projectId);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify({ version: 1, entries: next }, null, 2)}\n`, 'utf8');
  return true;
}
