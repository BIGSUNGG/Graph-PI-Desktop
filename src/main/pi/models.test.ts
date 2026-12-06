import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { PI_NOT_FOUND_MESSAGE, createPiModelLister, findPiCli, parseListModels } from './models.ts';

const HEADER = 'provider      model                               context  max-out  thinking  images';

test('parseListModels: 머리글은 건너뛰고 provider/model 로 잇는다', () => {
  const out = [
    HEADER,
    'anthropic     claude-haiku-5-5                    1M       128K     yes       yes   ',
    'opencode-go   deepseek-v4.1-flash                 128K     32K      yes       no    ',
  ].join('\n');
  assert.deepEqual(parseListModels(out), [{ id: 'anthropic/claude-haiku-5-5' }, { id: 'opencode-go/deepseek-v4.1-flash' }]);
});

test('parseListModels: :free 같은 접미사와 / 가 든 모델 칸을 그대로 둔다', () => {
  const out = `${HEADER}\nopenrouter    vendor/some-model:free    64K  8K  no  no\n`;
  assert.deepEqual(parseListModels(out), [{ id: 'openrouter/vendor/some-model:free' }]);
});

test('parseListModels: 빈 출력·머리글만 있는 출력은 빈 목록이다', () => {
  assert.deepEqual(parseListModels(''), []);
  assert.deepEqual(parseListModels('\n\n'), []);
  assert.deepEqual(parseListModels(`${HEADER}\n`), []);
});

test('parseListModels: 머리글이 없으면(오류 문구 등) 아무것도 읽지 않는다', () => {
  assert.deepEqual(parseListModels('No models available. Set an API key.\n'), []);
});

test('parseListModels: 머리글 뒤 표 밖 줄(칸 수가 다른 경고 등)은 모델로 읽지 않는다', () => {
  const out = [
    HEADER,
    'anthropic     claude-haiku-5-5   1M  128K  yes  yes',
    'warning: foo bar',
    'Update available: pi 1.7.0 (run pi update)',
    'google        gemini-x           1M  64K   yes  yes',
  ].join('\n');
  assert.deepEqual(parseListModels(out), [{ id: 'anthropic/claude-haiku-5-5' }, { id: 'google/gemini-x' }]);
});

test('parseListModels: 두 칸이 안 되는 깨진 줄과 중복 줄은 버리고 CRLF·앞뒤 공백을 받는다', () => {
  const out = [
    'warning: something before the table',
    `  ${HEADER}\r`,
    'anthropic\r',
    '   \r',
    'anthropic     claude-haiku-5-5    1M  128K  yes  yes\r',
    'anthropic     claude-haiku-5-5    1M  128K  yes  yes\r',
    'google        gemini-x            1M  64K   yes  yes',
  ].join('\n');
  assert.deepEqual(parseListModels(out), [{ id: 'anthropic/claude-haiku-5-5' }, { id: 'google/gemini-x' }]);
});

const CLI_TAIL = ['npm', 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'bundle', 'cli.js'];

test('findPiCli: GP_PI_BIN 이 있으면 먼저, 없으면 APPDATA 의 npm 전역 경로', () => {
  const appData = join('C:', 'Users', 'x', 'AppData', 'Roaming');
  const global = join(appData, ...CLI_TAIL);
  const custom = join('D:', 'tools', 'pi', 'cli.js');
  const both = (file: string): boolean => file === global || file === custom;
  assert.equal(findPiCli({ GP_PI_BIN: custom, APPDATA: appData }, both), custom);
  assert.equal(findPiCli({ APPDATA: appData }, both), global);
  assert.equal(findPiCli({ GP_PI_BIN: '  ', APPDATA: appData }, both), global);
});

test('findPiCli: GP_PI_BIN 파일이 없으면 APPDATA 로 넘어가고 둘 다 없으면 null', () => {
  const appData = join('C:', 'Users', 'x', 'AppData', 'Roaming');
  const global = join(appData, ...CLI_TAIL);
  assert.equal(findPiCli({ GP_PI_BIN: join('D:', 'missing.js'), APPDATA: appData }, (file) => file === global), global);
  assert.equal(findPiCli({ GP_PI_BIN: join('D:', 'missing.js'), APPDATA: appData }, () => false), null);
  assert.equal(findPiCli({}, () => true), null);
});

test('리스터: 경로를 못 찾으면 pi 실행 파일을 찾을 수 없다는 오류 결과', async () => {
  const list = createPiModelLister({ findCli: () => null, run: async () => '' });
  assert.deepEqual(await list(), { ok: false, error: PI_NOT_FOUND_MESSAGE });
  assert.equal(PI_NOT_FOUND_MESSAGE, 'pi 실행 파일을 찾을 수 없습니다');
});

test('리스터: 경로 찾기가 던져도 결과 객체로 돌려주고 다음 호출은 다시 시도한다', async () => {
  let calls = 0;
  const list = createPiModelLister({
    findCli: () => {
      calls += 1;
      if (calls === 1) throw new Error('boom');
      return 'cli.js';
    },
    run: async () => `${HEADER}\nanthropic  claude-haiku-5-5  1M  128K  yes  yes\n`,
  });
  assert.deepEqual(await list(), { ok: false, error: 'boom' });
  assert.deepEqual(await list(), { ok: true, models: [{ id: 'anthropic/claude-haiku-5-5' }] });
});

test('리스터: 실행 실패는 던지지 않고 결과 객체로 돌려주며 캐시하지 않는다', async () => {
  let calls = 0;
  const list = createPiModelLister({
    findCli: () => 'cli.js',
    run: async () => {
      calls += 1;
      if (calls === 1) throw new Error('timed out');
      return `${HEADER}\nanthropic  claude-haiku-5-5  1M  128K  yes  yes\n`;
    },
  });
  assert.deepEqual(await list(), { ok: false, error: 'timed out' });
  assert.deepEqual(await list(), { ok: true, models: [{ id: 'anthropic/claude-haiku-5-5' }] });
  assert.equal(calls, 2);
});

test('리스터: 첫 성공 결과를 캐시하고 동시에 부르면 한 번만 실행한다', async () => {
  let calls = 0;
  const list = createPiModelLister({
    findCli: () => 'cli.js',
    run: async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return `${HEADER}\nanthropic  claude-haiku-5-5  1M  128K  yes  yes\n`;
    },
  });
  const [a, b] = await Promise.all([list(), list()]);
  assert.deepEqual(a, b);
  await list();
  assert.equal(calls, 1);
});
