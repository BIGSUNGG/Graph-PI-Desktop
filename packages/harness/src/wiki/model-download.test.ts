import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadModel } from './model-download.ts';
import { modelFolder, type ModelSpec } from './model-spec.ts';

function sha(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function tinySpec(content = 'model-bytes', tokenizer = '{"version":"1.0"}'): ModelSpec {
  return {
    repo: 'Test/tiny-embed',
    revision: 'rev-1',
    files: [
      { name: 'onnx/model.onnx', sha256: sha(content), bytes: Buffer.byteLength(content) },
      { name: 'tokenizer.json', sha256: sha(tokenizer), bytes: Buffer.byteLength(tokenizer) },
    ],
    onnxFile: 'onnx/model.onnx',
    tokenizerFile: 'tokenizer.json',
    pooling: 'cls',
    dim: 4,
    queryPrefix: 'query: ',
    docPrefix: '',
    maxTokens: 16,
    license: 'Apache-2.0',
    copyright: 'Test Corp',
    sourceUrl: 'https://example.test/model',
  };
}

type FetchCall = { url: string; attempt: number };

function makeFetch(
  files: Record<string, string>,
  options: { failFirst?: number[]; status?: number; failures?: Map<string, number> } = {},
): { fetch: typeof globalThis.fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const failures = options.failures ?? new Map<string, number>();
  const failFirst = [...(options.failFirst ?? [])];
  const fn = async (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    calls.push({ url, attempt: calls.length + 1 });
    const name = Object.keys(files).find((key) => url.endsWith(`/${key}`));
    const remaining = failures.get(name ?? '') ?? 0;
    if (remaining > 0) {
      failures.set(name ?? '', remaining - 1);
      return new Response('busy', { status: options.status ?? 429 });
    }
    const next = failFirst.shift();
    if (next !== undefined) return new Response('busy', { status: next });
    if (name === undefined) return new Response('missing', { status: 404 });
    return new Response(files[name], { status: 200 });
  };
  return { fetch: fn as unknown as typeof globalThis.fetch, calls };
}

test('downloadModel writes files, license, notice and ready.json', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wiki-dl-'));
  const spec = tinySpec();
  const files = { 'onnx/model.onnx': 'model-bytes', 'tokenizer.json': '{"version":"1.0"}' };
  const { fetch, calls } = makeFetch(files);
  const progress: { downloadedBytes: number; totalBytes: number }[] = [];
  const result = await downloadModel({
    modelsDir: root,
    spec,
    fetch,
    retryDelayMs: 0,
    onProgress: (value) => progress.push(value),
  });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 2);
  assert.ok(calls[0]!.url.includes(`/resolve/rev-1/onnx/model.onnx`));
  const folder = modelFolder(root, spec);
  assert.equal(readFileSync(join(folder, 'onnx/model.onnx'), 'utf8'), 'model-bytes');
  assert.equal(readFileSync(join(folder, 'tokenizer.json'), 'utf8'), '{"version":"1.0"}');
  const ready = JSON.parse(readFileSync(join(folder, 'ready.json'), 'utf8')) as {
    revision: string;
    files: { name: string; bytes: number; sha256: string }[];
  };
  assert.equal(ready.revision, 'rev-1');
  assert.equal(ready.files.length, 2);
  assert.match(readFileSync(join(folder, 'LICENSE'), 'utf8'), /Apache License/);
  assert.match(readFileSync(join(folder, 'NOTICE.md'), 'utf8'), /Test Corp/);
  assert.ok(progress.length >= 3);
  assert.equal(progress.at(-1)!.downloadedBytes, progress.at(-1)!.totalBytes);
  assert.equal(existsSync(join(folder, 'onnx/model.onnx.partial')), false);
});

test('downloadModel skips fetch when ready.json and files already exist', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wiki-dl-'));
  const spec = tinySpec();
  const { fetch } = makeFetch({ 'onnx/model.onnx': 'model-bytes', 'tokenizer.json': '{"version":"1.0"}' });
  assert.equal((await downloadModel({ modelsDir: root, spec, fetch, retryDelayMs: 0 })).ok, true);
  const again = makeFetch({});
  const result = await downloadModel({ modelsDir: root, spec, fetch: again.fetch, retryDelayMs: 0 });
  assert.equal(result.ok, true);
  assert.equal(again.calls.length, 0);
});

test('downloadModel rejects sha mismatch and removes partial file', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wiki-dl-'));
  const spec = tinySpec();
  const files = { 'onnx/model.onnx': 'wrong-bytes', 'tokenizer.json': '{"version":"1.0"}' };
  const { fetch } = makeFetch(files);
  const result = await downloadModel({ modelsDir: root, spec, fetch, retryDelayMs: 0 });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /무결성/);
  const folder = modelFolder(root, spec);
  assert.equal(existsSync(join(folder, 'onnx/model.onnx')), false);
  assert.equal(existsSync(join(folder, 'onnx/model.onnx.partial')), false);
  assert.equal(existsSync(join(folder, 'ready.json')), false);
});

test('downloadModel retries 429 up to success', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wiki-dl-'));
  const spec = tinySpec();
  const files = { 'onnx/model.onnx': 'model-bytes', 'tokenizer.json': '{"version":"1.0"}' };
  const failures = new Map([['onnx/model.onnx', 2]]);
  const { fetch, calls } = makeFetch(files, { failures });
  const result = await downloadModel({ modelsDir: root, spec, fetch, retryDelayMs: 0 });
  assert.equal(result.ok, true);
  assert.equal(calls.filter((call) => call.url.endsWith('onnx/model.onnx')).length, 3);
});

test('downloadModel does not retry 404 and reports failure', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wiki-dl-'));
  const spec = tinySpec();
  const { fetch, calls } = makeFetch({}, {});
  const result = await downloadModel({ modelsDir: root, spec, fetch, retryDelayMs: 0 });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /HTTP 404/);
  assert.equal(calls.length, 1);
  assert.equal(existsSync(join(modelFolder(root, spec), 'ready.json')), false);
});
