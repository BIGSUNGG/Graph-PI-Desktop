/** 모델 내려받기·해시 검증·ready.json. 설계 §6.6. */
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { APACHE_2_0_TEXT } from './apache-2.0.ts';
import type { Result } from './lock.ts';
import { modelFolder, type ModelFile, type ModelSpec } from './model-spec.ts';

const MAX_ATTEMPTS = 5;

export interface ModelDownloadProgress {
  downloadedBytes: number;
  totalBytes: number;
}

export interface DownloadModelOptions {
  modelsDir: string;
  spec: ModelSpec;
  fetch: typeof globalThis.fetch;
  onProgress?: (progress: ModelDownloadProgress) => void;
  /** 테스트에서 0 으로 줄인다. 기본 1초부터 지수 백오프. */
  retryDelayMs?: number;
}

function oneLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/\s+/g, ' ').trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function report(onProgress: DownloadModelOptions['onProgress'], downloadedBytes: number, totalBytes: number): void {
  if (onProgress === undefined) return;
  try {
    onProgress({ downloadedBytes, totalBytes });
  } catch {
    // 진행 콜백 오류로 다운로드를 실패시키지 않는다.
  }
}

function fileUrl(spec: ModelSpec, file: ModelFile): string {
  return `https://huggingface.co/${spec.repo}/resolve/${spec.revision}/${file.name}`;
}

async function downloadFile(
  url: string,
  dest: string,
  file: ModelFile,
  baseBytes: number,
  totalBytes: number,
  options: DownloadModelOptions,
): Promise<Result<void>> {
  const partial = `${dest}.partial`;
  const attempts = MAX_ATTEMPTS;
  const baseDelay = options.retryDelayMs ?? 1000;
  let lastError = '';

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await rm(partial, { force: true });
      const response = await options.fetch(url, { redirect: 'follow' });
      if (!response.ok) {
        lastError = `HTTP ${response.status}`;
        if (response.status !== 429 && response.status < 500) {
          return { ok: false, error: `모델 파일을 받지 못했습니다(${file.name}): ${lastError}` };
        }
        // 429·5xx 는 재시도한다.
      } else {
        if (response.body === null) throw new Error('응답 본문이 비어 있습니다');
        const hash = createHash('sha256');
        let received = 0;
        const meter = new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            hash.update(chunk);
            received += chunk.length;
            report(options.onProgress, baseBytes + received, totalBytes);
            callback(null, chunk);
          },
        });
        // SAFETY: Node 의 fetch Response.body 는 WHATWG ReadableStream 이고 fromWeb 이 그 타입을 받는다.
        const source = Readable.fromWeb(
          response.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>,
        );
        await pipeline(source, meter, createWriteStream(partial));
        const digest = hash.digest('hex');
        if (received !== file.bytes || digest !== file.sha256) {
          await rm(partial, { force: true });
          return { ok: false, error: `모델 파일 무결성 검사에 실패했습니다: ${file.name}` };
        }
        await rm(dest, { force: true });
        await rename(partial, dest);
        return { ok: true, value: undefined };
      }
    } catch (error) {
      lastError = oneLine(error);
      await rm(partial, { force: true }).catch(() => undefined);
    }
    if (attempt === attempts) break;
    await sleep(baseDelay * 2 ** (attempt - 1));
  }
  return { ok: false, error: `모델 파일을 받지 못했습니다(${file.name}): ${lastError}` };
}

function noticeText(spec: ModelSpec): string {
  return [
    `# ${spec.repo}`,
    '',
    `- 저작권: ${spec.copyright}`,
    `- 라이선스: ${spec.license}`,
    `- 출처: ${spec.sourceUrl}`,
    `- 고정 리비전: ${spec.revision}`,
    '',
  ].join('\n');
}

function readyText(spec: ModelSpec): string {
  return `${JSON.stringify(
    {
      model: spec.repo,
      revision: spec.revision,
      files: spec.files.map((file) => ({ name: file.name, bytes: file.bytes, sha256: file.sha256 })),
    },
    null,
    2,
  )}\n`;
}

export async function downloadModel(options: DownloadModelOptions): Promise<Result<void>> {
  const { spec, modelsDir } = options;
  const folder = modelFolder(modelsDir, spec);
  const readyPath = join(folder, 'ready.json');
  if (existsSync(readyPath) && spec.files.every((file) => existsSync(join(folder, file.name)))) {
    return { ok: true, value: undefined };
  }
  const totalBytes = spec.files.reduce((sum, file) => sum + file.bytes, 0);
  let completedBytes = 0;
  report(options.onProgress, 0, totalBytes);

  for (const file of spec.files) {
    const dest = join(folder, file.name);
    await mkdir(dirname(dest), { recursive: true });
    const result = await downloadFile(fileUrl(spec, file), dest, file, completedBytes, totalBytes, options);
    if (!result.ok) return result;
    completedBytes += file.bytes;
    report(options.onProgress, completedBytes, totalBytes);
  }

  await writeFile(join(folder, 'LICENSE'), APACHE_2_0_TEXT, 'utf8');
  await writeFile(join(folder, 'NOTICE.md'), noticeText(spec), 'utf8');
  const readyPartial = `${readyPath}.partial`;
  await writeFile(readyPartial, readyText(spec), 'utf8');
  await rm(readyPath, { force: true });
  await rename(readyPartial, readyPath);
  return { ok: true, value: undefined };
}
