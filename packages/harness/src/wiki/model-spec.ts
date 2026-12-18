/** 임베딩 모델 고정 값. 출처·검증 수치는 `docs/90-reference/llm-wiki-v2-embedding-spike.md`. */
import { join } from 'node:path';

export interface ModelFile {
  name: string;
  sha256: string;
  bytes: number;
}

export interface ModelSpec {
  repo: string;
  revision: string;
  files: ModelFile[];
  onnxFile: string;
  tokenizerFile: string;
  pooling: 'cls' | 'mean';
  dim: number;
  queryPrefix: string;
  docPrefix: string;
  maxTokens: number;
  license: string;
  copyright: string;
  sourceUrl: string;
}

export const MODEL_SPEC: ModelSpec = {
  repo: 'Snowflake/snowflake-arctic-embed-m-v2.0',
  revision: '95c2741480856aa9666782eb4afe11959938017f',
  files: [
    {
      name: 'onnx/model.onnx',
      sha256: 'c0c53d7f49a2db60761b92b7bbf5be87a7b3cf5d92dbbd7f1b5028bd5a40aa39',
      bytes: 1226099913,
    },
    {
      name: 'tokenizer.json',
      sha256: 'f1cc44ad7faaeec47241864835473fd5403f2da94673f3f764a77ebcb0a803ec',
      bytes: 17083009,
    },
  ],
  onnxFile: 'onnx/model.onnx',
  tokenizerFile: 'tokenizer.json',
  pooling: 'cls',
  dim: 768,
  queryPrefix: 'query: ',
  docPrefix: '',
  maxTokens: 8192,
  license: 'Apache-2.0',
  copyright: 'Snowflake, Inc.',
  sourceUrl: 'https://huggingface.co/Snowflake/snowflake-arctic-embed-m-v2.0',
};

/** `<modelsDir>/<repo 의 / 를 -->/<revision>`. 프로젝트가 공유한다. */
export function modelFolder(modelsRoot: string, spec: ModelSpec = MODEL_SPEC): string {
  return join(modelsRoot, spec.repo.replace(/\//g, '--'), spec.revision);
}

/** 벡터 행의 `model` 값. 리비전이 바뀌면 다시 임베딩한다. */
export function modelId(spec: ModelSpec = MODEL_SPEC): string {
  return `${spec.repo}@${spec.revision}`;
}
