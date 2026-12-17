/**
 * 앱 로컬 설정 저장소(JSON 한 파일).
 *
 * 근거
 * - `docs/30-specs/SPEC-graph-pi-ade.md` §데이터: 그룹·선택·패널 높이는 "앱 로컬 설정으로만 저장"한다.
 *   그래서 설정은 SQLite 인덱스가 아니라 이 JSON 파일이 소유한다(A12 기본값).
 * - `docs/30-specs/SPEC-graph-pi-ade.md` §데이터: `src/main/state/store.ts` 가 마지막 화면·그룹·패널 높이를 저장.
 *
 * 원칙
 * - 읽기 실패/깨진 JSON 은 기본값으로 떨어진다(throw 금지).
 * - 쓰기는 임시 파일 → rename 으로 원자적으로 바꾼다(부분 쓰기 방지).
 * - 쓰기가 실패하면 `set` 이 던지고 메모리 값은 바뀌지 않는다(메모리 = 마지막으로 저장에 성공한 값). 호출자가 사용자에게 알릴지 정한다(설정 대화상자는 알리고, 마지막 그룹 기억 같은 보조 저장은 무시한다).
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { InspectorTab, ListFilter, Settings, ViewId } from '../../shared/contract/app.ts';
import { CLOSE_ACTIONS, DEFAULT_SETTINGS } from '../../shared/contract/app.ts';
import type { RoleModels } from '../../shared/contract/bots.ts';
import { ROLE_SLOTS, THINKING_LEVELS, emptyRoleModels } from '../../shared/contract/bots.ts';

export type SettingsStore = {
  get(): Settings;
  /** 파일에 쓴 뒤 메모리 값을 바꾼다. 파일 쓰기가 실패하면 던지고 메모리 값은 그대로다. */
  set(patch: Partial<Settings>): Settings;
};

const VIEWS: readonly ViewId[] = ['board', 'chat'];
/** Bots 화면이 대화 화면의 `전체` 로 옮겨졌다(결정 11). 저장된 옛 화면은 대화로 읽는다. */
function legacyView(raw: unknown): ViewId | undefined {
  return raw === 'bots' ? 'chat' : undefined;
}
const LIST_FILTERS: readonly ListFilter[] = ['all', 'queued', 'active', 'blocked', 'done'];
const INSPECTOR_TABS: readonly InspectorTab[] = ['goal', 'list', 'loop', 'audit'];

export function createSettingsStore(filePath: string): SettingsStore {
  let current = readSettings(filePath);
  return {
    get(): Settings {
      return cloneSettings(current);
    },
    set(patch: Partial<Settings>): Settings {
      const next = mergeSettings(current, patch);
      writeSettings(filePath, next);
      current = next;
      return cloneSettings(current);
    },
  };
}

/** roleModels 는 중첩 객체라 얕은 복사로는 호출자와 저장소가 같은 객체를 공유한다. 기본값 객체도 공유하지 않는다. */
function cloneSettings(settings: Settings): Settings {
  return { ...settings, roleModels: sanitizeRoleModels(settings.roleModels), keptProjectIds: settings.keptProjectIds.slice() };
}

/** patch 의 정의된 키만 덮고 다시 검증한다. roleModels 는 통째로 바꾼다(슬롯 단위 병합 없음). `undefined` 를 넣어도 기본값을 지우지 않는다. */
function mergeSettings(base: Settings, patch: Partial<Settings>): Settings {
  const merged: Record<string, unknown> = { ...base };
  for (const key of Object.keys(patch) as Array<keyof Settings>) {
    const value = patch[key];
    if (value !== undefined) merged[key] = value;
  }
  return sanitizeSettings(merged);
}

function readSettings(filePath: string): Settings {
  try {
    const text = readFileSync(filePath, 'utf8');
    return sanitizeSettings(JSON.parse(text) as unknown);
  } catch {
    return cloneSettings(DEFAULT_SETTINGS);
  }
}

function writeSettings(filePath: string, settings: Settings): void {
  const temp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
    renameSync(temp, filePath);
  } catch (error) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // 임시 파일 정리 실패는 무시한다.
    }
    throw error;
  }
}

/** 외부 JSON 은 경계에서 좁힌다. 알 수 없는 필드는 버리고 기본값으로 채운다. */
function sanitizeSettings(input: unknown): Settings {
  const record = asRecord(input);
  if (record === null) return cloneSettings(DEFAULT_SETTINGS);
  const lastGroupId = asString(record['lastGroupId']);
  const lastProjectId = asString(record['lastProjectId']);
  return {
    lastGroupId: lastGroupId !== null && lastGroupId.length > 0 ? lastGroupId : null,
    lastProjectId: lastProjectId !== null && lastProjectId.length > 0 ? lastProjectId : null,
    view: oneOf(record['view'], VIEWS) ?? legacyView(record['view']) ?? DEFAULT_SETTINGS.view,
    listFilter: oneOf(record['listFilter'], LIST_FILTERS) ?? DEFAULT_SETTINGS.listFilter,
    inspectorTab: oneOf(record['inspectorTab'], INSPECTOR_TABS) ?? DEFAULT_SETTINGS.inspectorTab,
    inspectorHeight: heightOf(record['inspectorHeight']),
    background:
      typeof record['background'] === 'boolean' ? record['background'] : DEFAULT_SETTINGS.background,
    roleModels: sanitizeRoleModels(record['roleModels']),
    keptProjectIds: sanitizeIds(record['keptProjectIds']),
    closeAction: oneOf(record['closeAction'], CLOSE_ACTIONS) ?? DEFAULT_SETTINGS.closeAction,
    trayNoticeShown:
      typeof record['trayNoticeShown'] === 'boolean' ? record['trayNoticeShown'] : DEFAULT_SETTINGS.trayNoticeShown,
  };
}

/** 문자열 id 목록. 빈 문자열·문자열이 아닌 값·중복은 버린다. */
function sanitizeIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return [...new Set(input.filter((id): id is string => typeof id === 'string' && id.length > 0))];
}

/** 실행 인자로 못 쓰는 값(`"`·제어 문자). 저장해 두면 그 역할의 실행이 계속 실패하므로 경계에서 pi 기본값(null)으로 좁힌다(검토 04a L7). */
const MODEL_UNSAFE = /[\p{Cc}"]/u;

/** 역할 5칸 모두 채운다. 모르는 슬롯은 버리고, 빈 문자열·알 수 없는 사고 수준은 null(= pi 기본값)로 둔다. */
function sanitizeRoleModels(input: unknown): RoleModels {
  const record = asRecord(input);
  const out = emptyRoleModels();
  if (record === null) return out;
  for (const slot of ROLE_SLOTS) {
    const entry = asRecord(record[slot]);
    if (entry === null) continue;
    const model = asString(entry['model'])?.trim() ?? '';
    out[slot] = {
      model: model === '' || MODEL_UNSAFE.test(model) ? null : model,
      thinking: oneOf(entry['thinking'], THINKING_LEVELS),
    };
  }
  return out;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  if (typeof value !== 'string') return null;
  for (const candidate of allowed) {
    if (candidate === value) return candidate;
  }
  return null;
}

function heightOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SETTINGS.inspectorHeight;
  return Math.max(0, Math.round(value));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}
