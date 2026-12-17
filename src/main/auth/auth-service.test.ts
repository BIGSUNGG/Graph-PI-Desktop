import assert from 'node:assert/strict';
import test from 'node:test';
import type { AuthEventPayload, AuthProvider, AuthSource } from '../../shared/contract/auth.ts';
import { createAuthService, type AuthRuntime } from './auth-service.ts';

type FakeProvider = { id: string; name: string; apiKey?: boolean; oauth?: boolean };

function makeRuntime(providers: FakeProvider[], status: Record<string, { configured: boolean; source?: AuthSource; label?: string }> = {}) {
  const calls: { logins: Array<{ id: string; type: string }>; logouts: string[]; settled: number } = {
    logins: [],
    logouts: [],
    settled: 0,
  };
  const config = new Map<string, { configured: boolean; source?: AuthSource; label?: string }>(Object.entries(status));
  let loginImpl: (id: string, type: string, interaction: { prompt: (p: any) => Promise<string>; notify: (e: any) => void }, signal?: AbortSignal) => Promise<unknown> = async () => undefined;
  const runtime: AuthRuntime = {
    getProviders: () =>
      providers.map((provider) => ({
        id: provider.id,
        name: provider.name,
        auth: {
          ...(provider.apiKey === false ? {} : { apiKey: {} }),
          ...(provider.oauth === true ? { oauth: {} } : {}),
        },
      })),
    getProviderAuthStatus: (id) => config.get(id) ?? { configured: false },
    login: async (id, type, interaction, options) => {
      calls.logins.push({ id, type });
      return loginImpl(id, type, interaction, options?.signal);
    },
    logout: async (id) => {
      calls.logouts.push(id);
      config.set(id, { configured: false });
    },
    settleCredentialWrites: async () => {
      calls.settled += 1;
    },
  };
  return {
    runtime,
    calls,
    config,
    setLogin: (fn: typeof loginImpl) => {
      loginImpl = fn;
    },
  };
}

const providerIds = (providers: AuthProvider[]): string[] => providers.map((provider) => provider.id);

test('listProviders: 로그인 여부·방식·출처를 ModelRuntime 상태에서 읽는다', () => {
  const fake = makeRuntime(
    [
      { id: 'anthropic', name: 'Anthropic', apiKey: true },
      { id: 'openai-codex', name: 'OpenAI Codex', apiKey: false, oauth: true },
    ],
    { anthropic: { configured: true, source: 'stored', label: 'API 키' } },
  );
  const service = createAuthService({ runtime: fake.runtime });
  assert.deepEqual(service.listProviders(), [
    { id: 'anthropic', name: 'Anthropic', methods: ['api_key'], loggedIn: true, source: 'stored', label: 'API 키' },
    { id: 'openai-codex', name: 'OpenAI Codex', methods: ['oauth'], loggedIn: false, source: null, label: null },
  ]);
  assert.equal(service.hasAnyLoggedIn(), true);
  fake.config.set('anthropic', { configured: false });
  assert.equal(service.hasAnyLoggedIn(), false);
});

test('searchProviders: 로그인 안 된 제공자 중에서만 이름·id 로 찾고 빈 검색어는 빈 배열이다', () => {
  const fake = makeRuntime(
    [
      { id: 'anthropic', name: 'Anthropic' },
      { id: 'openai', name: 'OpenAI' },
    ],
    { anthropic: { configured: true } },
  );
  const service = createAuthService({ runtime: fake.runtime });
  assert.deepEqual(providerIds(service.searchProviders('open')), ['openai']);
  assert.deepEqual(providerIds(service.searchProviders('ANTHROPIC')), []);
  assert.deepEqual(service.searchProviders('   '), []);
});

test('loginApiKey: 빈 키는 거절하고, 키를 interaction.prompt 응답으로 넘기며 성공하면 최신 목록을 돌려준다', async () => {
  const fake = makeRuntime([{ id: 'anthropic', name: 'Anthropic' }]);
  const seen: Array<{ type: string; message: string }> = [];
  fake.setLogin(async (id, _type, interaction) => {
    const prompt = { type: 'secret', message: 'API 키' } as const;
    const key = await interaction.prompt(prompt);
    seen.push({ type: prompt.type, message: key });
    fake.config.set(id, { configured: true, source: 'stored' });
  });
  const service = createAuthService({ runtime: fake.runtime });
  assert.deepEqual(await service.loginApiKey('anthropic', '   '), { ok: false, error: 'API 키를 입력하세요.' });
  const result = await service.loginApiKey('anthropic', ' sk-test ');
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.providers[0]?.loggedIn, true);
  assert.deepEqual(seen, [{ type: 'secret', message: 'sk-test' }]);
  assert.deepEqual(fake.calls.logins, [{ id: 'anthropic', type: 'api_key' }]);
  assert.equal((await service.loginApiKey('ghost', 'k')).ok, false);
  fake.config.set('anthropic', { configured: false });
  const noOauth = createAuthService({ runtime: makeRuntime([{ id: 'ambient', name: 'Ambient', apiKey: false }]).runtime });
  assert.equal((await noOauth.loginApiKey('ambient', 'k')).ok, false);
});

test('loginApiKey: 런타임 오류는 error 문자열로 돌려준다', async () => {
  const fake = makeRuntime([{ id: 'anthropic', name: 'Anthropic' }]);
  fake.setLogin(async () => {
    throw new Error('invalid key');
  });
  const service = createAuthService({ runtime: fake.runtime });
  assert.deepEqual(await service.loginApiKey('anthropic', 'bad'), { ok: false, error: 'invalid key' });
});

test('loginOAuth: prompt 이벤트에 답하면 로그인이 끝나고, auth_url 은 브라우저를 연다', async () => {
  const fake = makeRuntime([{ id: 'openai-codex', name: 'OpenAI Codex', apiKey: false, oauth: true }]);
  const opened: string[] = [];
  fake.setLogin(async (id, type, interaction) => {
    const mode = await interaction.prompt({
      type: 'select',
      message: '로그인 방식',
      options: [
        { id: 'browser', label: '브라우저' },
        { id: 'device_code', label: '장치 코드' },
      ],
    });
    interaction.notify({ type: 'auth_url', url: 'https://auth.example/login', instructions: '브라우저에서 로그인' });
    interaction.notify({ type: 'progress', message: `${mode} 진행 중` });
    fake.config.set(id, { configured: true, source: 'stored' });
  });
  const service = createAuthService({ runtime: fake.runtime, openExternal: (url) => void opened.push(url) });
  const events: AuthEventPayload[] = [];
  const resultPromise = service.loginOAuth('openai-codex', (event) => events.push(event));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const promptEvent = events.find((event) => event.kind === 'prompt');
  assert.ok(promptEvent !== undefined && promptEvent.kind === 'prompt');
  assert.equal(promptEvent.prompt.type, 'select');
  assert.deepEqual(promptEvent.prompt.options?.map((option) => option.id), ['browser', 'device_code']);
  assert.deepEqual(service.reply(promptEvent.prompt.promptId, 'browser'), { ok: true, error: null });
  assert.deepEqual(service.reply(promptEvent.prompt.promptId, 'browser'), { ok: false, error: '응답을 기다리는 질문이 없습니다.' });
  const result = await resultPromise;
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.providers[0]?.loggedIn, true);
  assert.deepEqual(opened, ['https://auth.example/login']);
  assert.equal(events.some((event) => event.kind === 'notify' && event.notification.type === 'progress'), true);
  assert.equal(events.some((event) => event.kind === 'notify' && event.notification.type === 'info'), false);
});

test('loginOAuth: cancel 은 대기 중인 질문을 거절하고 취소 오류로 끝난다', async () => {
  const fake = makeRuntime([{ id: 'openai-codex', name: 'OpenAI Codex', apiKey: false, oauth: true }]);
  fake.setLogin(async (_id, _type, interaction, signal) => {
    await interaction.prompt({ type: 'manual_code', message: '코드를 붙여넣으세요' });
    if (signal?.aborted) return;
  });
  const service = createAuthService({ runtime: fake.runtime });
  let promptId = '';
  const resultPromise = service.loginOAuth('openai-codex', (event) => {
    if (event.kind === 'prompt') promptId = event.prompt.promptId;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.notEqual(promptId, '');
  assert.deepEqual(service.cancel('openai-codex'), { ok: true });
  assert.deepEqual(await resultPromise, { ok: false, error: '로그인을 취소했습니다.' });
  assert.equal(service.reply(promptId, 'code').ok, false);
});

test('loginOAuth: 같은 제공자의 동시 시도는 거절하고, aborted 신호를 무시한 런타임도 취소로 판정한다', async () => {
  const fake = makeRuntime([{ id: 'openai-codex', name: 'OpenAI Codex', apiKey: false, oauth: true }]);
  let release: () => void = () => undefined;
  fake.setLogin(async (_id, _type, interaction) => {
    await interaction.prompt({ type: 'text', message: '코드' });
    await new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  const service = createAuthService({ runtime: fake.runtime });
  const first = service.loginOAuth('openai-codex', () => undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(await service.loginOAuth('openai-codex', () => undefined), { ok: false, error: '이미 로그인을 진행하고 있습니다.' });
  // 취소 뒤 런타임이 reject 없이 resolve 해도 취소로 본다.
  service.cancel('openai-codex');
  // 질문이 abort 되면 fake 런타임의 prompt 가 reject 되므로 첫 시도는 바로 끝난다.
  assert.equal((await first).ok, false);
  release();
  const noOauth = createAuthService({ runtime: makeRuntime([{ id: 'only-key', name: 'Only Key' }]).runtime });
  assert.equal((await noOauth.loginOAuth('only-key', () => undefined)).ok, false);
});

test('logout: stored 만 허용하고 환경 변수·models.json 출처는 거절한다', async () => {
  const fake = makeRuntime(
    [
      { id: 'env-key', name: 'Env' },
      { id: 'stored-key', name: 'Stored' },
    ],
    {
      'env-key': { configured: true, source: 'environment', label: 'ANTHROPIC_API_KEY' },
      'stored-key': { configured: true, source: 'stored', label: 'API 키' },
    },
  );
  const service = createAuthService({ runtime: fake.runtime });
  const refused = await service.logout('env-key');
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.match(refused.error, /로그아웃할 수 없습니다/);
  assert.deepEqual(fake.calls.logouts, []);
  const done = await service.logout('stored-key');
  assert.equal(done.ok, true);
  if (done.ok) assert.equal(done.providers.find((provider) => provider.id === 'stored-key')?.loggedIn, false);
  assert.deepEqual(fake.calls.logouts, ['stored-key']);
  assert.equal((await service.logout('ghost')).ok, false);
});

test('settle: settleCredentialWrites 를 부른다', async () => {
  const fake = makeRuntime([]);
  const service = createAuthService({ runtime: fake.runtime });
  await service.settle();
  assert.equal(fake.calls.settled, 1);
});
