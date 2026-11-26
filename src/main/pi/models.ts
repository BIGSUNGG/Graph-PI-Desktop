/**
 * 모델 선택지 — Pi 설정(`~/.pi/agent/models-store.json`)을 읽는다.
 * 고정 상수 대신 설정을 쓰는 이유: 실제로 실행 가능한 모델만 목록에 남기기 위해서다.
 * 파일이 없거나 형식이 다르면 빈 배열을 돌려주고 throw 하지 않는다(목록이 비면 선택 불가).
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { SelectOption } from '../../shared/contract/index.ts';

/** 기본 경로. 테스트에서 다른 파일을 넘길 수 있게 인자로 받는다. */
export function modelsStorePath(): string {
  return join(homedir(), '.pi', 'agent', 'models-store.json');
}

/** `providers.<provider>.models[]` 를 `provider/model-id` 목록으로 평탄화한다. */
export function readModelOptions(file: string = modelsStorePath()): SelectOption[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
  if (typeof raw !== 'object' || raw === null) return [];
  const out: SelectOption[] = [];
  for (const [provider, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof entry !== 'object' || entry === null) continue;
    const models = (entry as { models?: unknown }).models;
    if (!Array.isArray(models)) continue;
    for (const item of models) {
      if (typeof item !== 'object' || item === null) continue;
      const id = (item as { id?: unknown }).id;
      if (typeof id !== 'string' || id === '') continue;
      const name = (item as { name?: unknown }).name;
      const label = typeof name === 'string' && name !== '' && name !== id ? `${name} · ${provider}` : `${provider}/${id}`;
      out.push({ value: `${provider}/${id}`, label });
    }
  }
  return out;
}
