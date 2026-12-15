/**
 * ONNX Runtime + Hugging Face tokenizer 임베더. 네이티브 의존은 이 파일에만 둔다.
 * 사용법: `docs/10-architecture/llm-wiki-v2-design.md` §8·§9.3.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { InferenceSession, Tensor } from 'onnxruntime-node';
import { Tokenizer } from '@huggingface/tokenizers';
import type { Embedder } from './embed.ts';
import { modelId, type ModelSpec } from './model-spec.ts';

export interface PoolOutput {
  data: Float32Array;
  dims: readonly number[];
}

function normalize(values: ArrayLike<number>): Float32Array {
  const out = new Float32Array(values.length);
  let norm = 0;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i] ?? 0;
    out[i] = value;
    norm += value * value;
  }
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < out.length; i += 1) out[i] = (out[i] ?? 0) / norm;
  }
  return out;
}

/**
 * ONNX 출력에서 배치별 벡터를 꺼내 `cls` 또는 `mean` 풀링 후 L2 정규화한다.
 * 3차원 `[batch, seq, dim]`이면 마스크로 풀링하고, 2차원 `[batch, dim]`이면 그대로 정규화한다.
 */
export function pool(
  out: PoolOutput,
  mask: readonly (readonly number[])[],
  how: 'cls' | 'mean',
): Float32Array[] {
  const { data, dims } = out;
  if (dims.length === 2) {
    const batch = dims[0] ?? 0;
    const dim = dims[1] ?? 0;
    const result: Float32Array[] = [];
    for (let b = 0; b < batch; b += 1) {
      result.push(normalize(data.subarray(b * dim, (b + 1) * dim)));
    }
    return result;
  }
  if (dims.length !== 3) throw new Error(`지원하지 않는 임베딩 출력 차원입니다: ${dims.join('x')}`);
  const batch = dims[0] ?? 0;
  const seq = dims[1] ?? 0;
  const dim = dims[2] ?? 0;
  const result: Float32Array[] = [];
  for (let b = 0; b < batch; b += 1) {
    const base = b * seq * dim;
    if (how === 'cls') {
      result.push(normalize(data.subarray(base, base + dim)));
      continue;
    }
    const sum = new Float32Array(dim);
    let count = 0;
    const rowMask = mask[b] ?? [];
    for (let t = 0; t < seq; t += 1) {
      if ((rowMask[t] ?? 1) === 0) continue;
      count += 1;
      const offset = base + t * dim;
      for (let d = 0; d < dim; d += 1) sum[d] = (sum[d] ?? 0) + (data[offset + d] ?? 0);
    }
    if (count > 0) {
      for (let d = 0; d < dim; d += 1) sum[d] = (sum[d] ?? 0) / count;
    }
    result.push(normalize(sum));
  }
  return result;
}

export async function createOnnxEmbedder(modelDir: string, spec: ModelSpec): Promise<Embedder> {
  const tokenizerJson = JSON.parse(readFileSync(join(modelDir, spec.tokenizerFile), 'utf8')) as object;
  const tokenizer = new Tokenizer(tokenizerJson, {});
  const session = await InferenceSession.create(join(modelDir, spec.onnxFile), {
    executionProviders: ['cpu'],
  });

  return {
    model: modelId(spec),
    dim: spec.dim,
    async embed(texts: string[], kind: 'query' | 'doc'): Promise<Float32Array[]> {
      if (texts.length === 0) return [];
      const prefix = kind === 'query' ? spec.queryPrefix : spec.docPrefix;
      const encoded = texts.map((text) => {
        const encoding = tokenizer.encode(prefix + text);
        const limit = spec.maxTokens > 0 ? spec.maxTokens : encoding.ids.length;
        return encoding.ids.slice(0, limit);
      });
      const maxLen = Math.max(1, ...encoded.map((ids) => ids.length));
      const batch = encoded.length;
      const ids = new BigInt64Array(batch * maxLen);
      const attention = new BigInt64Array(batch * maxLen);
      const mask: number[][] = [];
      for (let b = 0; b < batch; b += 1) {
        const row = encoded[b] ?? [];
        const rowMask: number[] = [];
        for (let t = 0; t < maxLen; t += 1) {
          const id = row[t];
          if (id === undefined) {
            ids[b * maxLen + t] = 0n;
            attention[b * maxLen + t] = 0n;
            rowMask.push(0);
          } else {
            ids[b * maxLen + t] = BigInt(id);
            attention[b * maxLen + t] = 1n;
            rowMask.push(1);
          }
        }
        mask.push(rowMask);
      }
      const feeds: Record<string, Tensor> = {
        input_ids: new Tensor('int64', ids, [batch, maxLen]),
        attention_mask: new Tensor('int64', attention, [batch, maxLen]),
      };
      const output = await session.run(feeds);
      const name = session.outputNames.includes('token_embeddings')
        ? 'token_embeddings'
        : (session.outputNames[0] ?? '');
      const tensor = output[name];
      if (tensor === undefined) throw new Error('임베딩 모델 출력을 찾지 못했습니다');
      const data = tensor.data as Float32Array;
      return pool({ data, dims: tensor.dims }, mask, spec.pooling);
    },
    async close(): Promise<void> {
      await session.release();
    },
  };
}
