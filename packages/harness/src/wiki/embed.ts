/**
 * 임베딩 인터페이스와 청크 나누기. 실제 ONNX 구현은 S11 에서 이 인터페이스 뒤에 붙는다.
 * 설계: `docs/10-architecture/llm-wiki-v2-design.md` §6.3·§8.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { sections, type WikiPage } from './page.ts';
import { MODEL_SPEC, modelFolder } from './model-spec.ts';

export interface Embedder {
  readonly model: string;
  readonly dim: number;
  embed(texts: string[], kind: 'query' | 'doc'): Promise<Float32Array[]>;
  close(): Promise<void>;
}

/** 페이지를 `## ` 절 단위 청크로 나눈다. 청크 텍스트는 `<title>\n<절 제목>\n<절 본문>`. */
export function chunkPage(page: WikiPage): string[] {
  const parts = sections(page.body);
  if (parts.length === 0) {
    return [`${page.title}\n${page.body}`.trim()];
  }
  return parts.map((section) => `${page.title}\n${section.title}\n${section.text}`.trim());
}

function hash(text: string): number {
  let value = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

function vectorize(text: string, dim: number): Float32Array {
  const vec = new Float32Array(dim);
  const chars = [...text.toLowerCase().replace(/\s+/g, '')];
  for (let i = 0; i < chars.length; i += 1) {
    const gram = chars.slice(i, i + 3).join('');
    if (gram.length < 2) continue;
    vec[hash(gram) % dim]! += 1;
  }
  let norm = 0;
  for (const value of vec) norm += value * value;
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < dim; i += 1) vec[i] = vec[i]! / norm;
  }
  return vec;
}

export type OpenEmbedderResult =
  | { ok: true; embedder: Embedder }
  | { ok: false; reason: 'model-missing' | 'model-error'; error: string };

/**
 * `ready.json` 이 있는 모델 폴더면 ONNX 임베더를 연다. 없으면 model-missing, 로드·추론 준비 실패는 model-error.
 * 네이티브 모듈은 동적 import 로 불러 실패를 이 결과로 바꾼다.
 */
export async function openEmbedder(modelsDir: string): Promise<OpenEmbedderResult> {
  const folder = modelFolder(modelsDir, MODEL_SPEC);
  if (!existsSync(join(folder, 'ready.json'))) {
    return { ok: false, reason: 'model-missing', error: '임베딩 모델을 내려받지 않았습니다' };
  }
  try {
    const module = await import('./onnx-embedder.ts');
    const embedder = await module.createOnnxEmbedder(folder, MODEL_SPEC);
    return { ok: true, embedder };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: 'model-error', error: message.replace(/\s+/g, ' ').trim() };
  }
}

/** S6 테스트·S7 store 용 결정적 가짜 임베더. 문자 3-gram 해시를 정규화한다. */
export function createFakeEmbedder(model = 'fake', dim = 16): Embedder {
  return {
    model,
    dim,
    async embed(texts: string[], _kind: 'query' | 'doc'): Promise<Float32Array[]> {
      return texts.map((text) => vectorize(text, dim));
    },
    async close(): Promise<void> {
      // 메모리만 쓰므로 정리할 자원이 없다.
    },
  };
}
