import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createEnv, flush, response } from './dom.mjs';

/**
 * Встроенный в kuzov/index.html обработчик кликов: раньше он всегда слал
 * POST на относительный /api/abs/v1/event — на статике это 404, а клик
 * считался отправленным. Тест берёт настоящий inline-скрипт из HTML и
 * проверяет, что без пригодного конфига запросов нет.
 */

const HTML = new URL('../../kuzov/index.html', import.meta.url);

function inlineAnalytics(html) {
  const blocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const found = blocks.find((src) => src.includes('const send = (type, el)'));
  assert.ok(found, 'inline-скрипт аналитики найден');
  return found;
}

async function runInline({ config, beacon = false }) {
  const source = inlineAnalytics(await readFile(HTML, 'utf8'));
  const env = createEnv({
    url: 'https://site.example/kuzov/index.html',
    fetchRoute: async (url) => {
      if (url.includes('site-config.json')) {
        return config === 'missing' ? response({}, 404) : response(config);
      }
      if (url.endsWith('/event')) return response({ ok: true }, 202);
      throw new Error(`неожиданный запрос: ${url}`);
    },
  });
  env.doc.getElementById('lead-card').dataset.config = '../site-config.json';

  const tg = env.doc.createElement('a');
  tg.dataset.tg = 'tg-kuzov';
  const tel = env.doc.createElement('a');
  tel.dataset.tel = 'kuzov-mobile';
  env.doc.registerAll('a[data-tg]', [tg]);
  env.doc.registerAll('a[data-tel]', [tel]);

  const beacons = [];
  const navigator = beacon
    ? { sendBeacon: (url, body) => (beacons.push({ url, body: String(body) }), true) }
    : {};

  const sandbox = {
    document: env.doc,
    location: env.win.location,
    fetch: env.win.fetch,
    navigator,
    URL,
    URLSearchParams,
    Blob,
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'kuzov-inline' });
  await flush();

  return { env, beacons, tg, tel };
}

const eventCalls = (calls) => calls.filter((call) => /\/event$/.test(call.url));

test('kuzov: без конфига клик не шлёт событие', async () => {
  const { env, tg, tel } = await runInline({ config: 'missing' });
  tg.emit('click', { preventDefault() {} });
  tel.emit('click', { preventDefault() {} });
  await flush();

  assert.deepEqual(env.calls.map((call) => call.url), ['../site-config.json']);
  assert.equal(eventCalls(env.calls).length, 0);
});

for (const [name, cfg] of [
  ['http вместо https', { lead_mode: 'api', api_base: 'http://api.example/api/abs/v1' }],
  ['без api_base', { lead_mode: 'api' }],
  ['lead_mode не api', { lead_mode: 'transfer', api_base: 'https://api.example/api/abs/v1' }],
]) {
  test(`kuzov: конфиг «${name}» — событий нет`, async () => {
    const { env, tg } = await runInline({ config: cfg });
    tg.emit('click', { preventDefault() {} });
    await flush();
    assert.equal(eventCalls(env.calls).length, 0);
  });
}

test('kuzov: пригодный конфиг — событие на абсолютный api_base', async () => {
  const { env, tg } = await runInline({
    config: { lead_mode: 'api', api_base: 'https://api.example/api/abs/v1' },
  });
  tg.emit('click', { preventDefault() {} });
  await flush();

  const events = eventCalls(env.calls);
  assert.equal(events.length, 1);
  assert.equal(events[0].url, 'https://api.example/api/abs/v1/event');
  assert.equal(events[0].redirect, 'error');
  assert.equal(events[0].body.type, 'messenger_click');
  assert.equal(events[0].body.page, 'kuzov');
});

test('kuzov: sendBeacon получает абсолютный адрес, а не относительный', async () => {
  const { beacons, tg } = await runInline({
    config: { lead_mode: 'api', api_base: 'https://api.example/api/abs/v1' },
    beacon: true,
  });
  tg.emit('click', { preventDefault() {} });
  await flush();
  assert.equal(beacons.length, 1);
  assert.match(beacons[0].url, /^https:\/\/api\.example\/api\/abs\/v1\/event$/);
});

test('kuzov: чужой относительный путь в конфиге — событий нет', async () => {
  const { env, tg } = await runInline({ config: { lead_mode: 'api', api_base: '/other' } });
  tg.emit('click', { preventDefault() {} });
  await flush();
  assert.equal(eventCalls(env.calls).length, 0);
});

test('kuzov: относительный прокси идёт fetch с запретом редиректа, не beacon', async () => {
  const { env, beacons, tg } = await runInline({
    config: { lead_mode: 'api', api_base: '/api/abs/v1' },
    beacon: true,
  });
  tg.emit('click', { preventDefault() {} });
  await flush();

  assert.equal(beacons.length, 0, 'beacon не умеет redirect:error — для прокси не используем');
  const events = eventCalls(env.calls);
  assert.equal(events.length, 1);
  assert.equal(events[0].url, '/api/abs/v1/event');
  assert.equal(events[0].redirect, 'error');
});
