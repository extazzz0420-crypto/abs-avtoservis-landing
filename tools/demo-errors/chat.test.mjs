import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createEnv, flush, response, FakeElement } from './dom.mjs';

const CHAT = new URL('../../chat.js', import.meta.url).pathname;
const TOKEN = '6f1c8e2b7a4d4c1e9b3a5d7f0e2c4a68b1d3f5a7';
let caseId = 0;

/** chat.js — настоящий ES-модуль: копируем байт-в-байт в .mjs, чтобы Node
 *  загружал его как модуль и давал свежий экземпляр на каждый тест. */
async function loadChatModule() {
  caseId += 1;
  const dir = await mkdtemp(join(process.env.TMPDIR || tmpdir(), 'abs-chat-'));
  const file = join(dir, `chat-${caseId}.mjs`);
  await copyFile(CHAT, file);
  return import(pathToFileURL(file).href);
}

function ok(messages = [], extra = {}) {
  return response({
    ok: true,
    chat_token: TOKEN,
    messages,
    last_id: messages.length ? messages[messages.length - 1].id : 0,
    ask_phone: false,
    operator: false,
    working_now: true,
    ...extra,
  });
}

/** Разметка чата и страницы: только то, что ищет chat.js. */
function wireChat(doc) {
  const root = doc.getElementById('chat-widget');
  const panel = doc.getElementById('chat-panel');
  panel.hidden = true;
  const toggle = doc.getElementById('chat-toggle');
  toggle.textContent = 'Задать вопрос';
  toggle.setAttribute('aria-expanded', 'false');
  doc.getElementById('chat-form');
  doc.getElementById('chat-input').value = '';
  doc.getElementById('chat-ask-phone').hidden = true;
  doc.getElementById('chat-extra').hidden = true;
  doc.getElementById('chat-extra-note').hidden = true;
  doc.getElementById('chat-when-row').hidden = true;
  doc.register('.chat-extra-chan', doc.createElement('div'));
  doc.registerAll('[data-chat-open]', []);
  return { root, panel, toggle };
}

async function bootChat({
  config = { lead_mode: 'api', api_base: 'https://api.example/api/abs/v1' },
  chat,
  prices,
} = {}) {
  const env = createEnv({
    url: 'https://site.example/index.html',
    fetchRoute: async (url, call) => {
      if (url.includes('site-config.json')) {
        return config === 'missing' ? response({}, 404) : response(config);
      }
      if (url.endsWith('/prices')) return prices ? prices(call) : response({ ok: true });
      if (url.endsWith('/event')) return response({ ok: true }, 202);
      if (url.includes('/chat/updates')) return chat ? chat(url, call) : ok();
      if (url.endsWith('/chat')) return chat ? chat(url, call) : ok([]);
      throw new Error(`неожиданный запрос: ${url}`);
    },
  });
  const parts = wireChat(env.doc);
  const mod = await loadChatModule();
  await mod.initChat();
  await flush();
  return { env, doc: env.doc, mod, ...parts };
}

function findDeepByClass(root, className) {
  if (root.classList && root.classList.contains(className)) return root;
  for (const child of root.children || []) {
    const hit = findDeepByClass(child, className);
    if (hit) return hit;
  }
  return null;
}

function findByText(root, text) {
  if (root.textContent === text && root.tagName === 'BUTTON') return root;
  for (const child of root.children || []) {
    const hit = findByText(child, text);
    if (hit) return hit;
  }
  return null;
}

function sendText(doc, text) {
  const form = doc.getElementById('chat-form');
  doc.getElementById('chat-input').value = text;
  form.emit('submit', { preventDefault() {} });
}

const chatPosts = (calls) => calls.filter((call) => call.method === 'POST' && call.url.endsWith('/chat'));

test('chat: без конфига API — ни одного запроса, композер выключен', async () => {
  const { env, doc, mod, panel } = await bootChat({ config: 'missing' });
  assert.equal(env.calls.filter((call) => /\/api\/abs\/v1/.test(call.url)).length, 0);
  assert.deepEqual(env.calls.map((call) => call.url), ['site-config.json'], 'кроме конфига — ни одного запроса');

  assert.equal(doc.getElementById('chat-input').disabled, true);
  assert.equal(doc.getElementById('chat-send').disabled, true);
  assert.match(doc.getElementById('chat-log').textContent, /Чат временно недоступен/);

  mod.openChatEntry('hero');
  await flush();
  assert.equal(panel.hidden, false, 'панель открывается с телефоном');
  assert.equal(env.calls.length, 1, 'открытие панели не шлёт событий');
});

test('chat: контрактный ответ 200 — сообщение подтверждено', async () => {
  const { env, doc } = await bootChat({
    chat: () => ok([{ id: 4171, author: 'bot', text: 'Диагностика — от 1 200 руб.' }]),
  });
  sendText(doc, 'Стучит подвеска');
  await flush(12);

  const posts = chatPosts(env.calls);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].redirect, 'error');
  assert.equal(posts[0].url, 'https://api.example/api/abs/v1/chat');
  assert.match(doc.getElementById('chat-log').textContent, /Диагностика — от 1 200 руб\./);
  assert.equal(findDeepByClass(doc.getElementById('chat-log'), 'chat-msg--error'), null);
  assert.equal(doc.getElementById('chat-send').disabled, false, 'кнопка снова доступна');
});

for (const [name, body] of [
  ['нет messages', { ok: true, chat_token: TOKEN, last_id: 1 }],
  ['битый токен', { ok: true, chat_token: 'x', messages: [], last_id: 0 }],
  ['ok:false', { ok: false, chat_token: TOKEN, messages: [], last_id: 0 }],
  ['строковый курсор', { ok: true, chat_token: TOKEN, messages: [], last_id: '5' }],
]) {
  test(`chat: 200 «${name}» не считается принятым`, async () => {
    const { env, doc } = await bootChat({ chat: () => response(body) });
    sendText(doc, 'Вопрос');
    await flush(12);

    assert.equal(chatPosts(env.calls).length, 1);
    assert.equal(findDeepByClass(doc.getElementById('chat-log'), 'chat-msg--error') !== null, true);
    const user = findDeepByClass(doc.getElementById('chat-log'), 'chat-msg--user');
    assert.ok(
      user.classList.contains('is-failed') || user.classList.contains('is-unknown'),
      'пузырь не выдаёт себя за отправленный',
    );
  });
}

test('chat: сеть упала — черновик и ошибка, повтор тем же client_message_id', async () => {
  let attempt = 0;
  const { env, doc } = await bootChat({
    chat: () => {
      attempt += 1;
      if (attempt === 1) throw new Error('offline');
      return ok([{ id: 11, author: 'bot', text: 'Принято' }]);
    },
  });
  sendText(doc, 'Не заводится');
  await flush(12);

  assert.equal(doc.getElementById('chat-send').disabled, false, 'busy снят в finally');
  assert.equal(findDeepByClass(doc.getElementById('chat-log'), 'chat-typing'), null, '«печатает» убран');
  const first = chatPosts(env.calls)[0];

  const retry = findByText(doc.getElementById('chat-log'), 'Повторить');
  assert.ok(retry, 'кнопка повтора есть');
  retry.emit('click', { target: retry, preventDefault() {} });
  await flush(12);

  const posts = chatPosts(env.calls);
  assert.equal(posts.length, 2);
  assert.equal(posts[1].body.client_message_id, first.body.client_message_id);
  assert.deepEqual(posts[1].body, first.body, 'повтор уходит тем же телом');
  assert.equal(findDeepByClass(doc.getElementById('chat-log'), 'chat-typing'), null);
});

test('chat: повтор сохраняет wish_time из первого запроса', async () => {
  let attempt = 0;
  const { env, doc } = await bootChat({
    chat: () => {
      attempt += 1;
      if (attempt === 1) return response({ ok: false }, 500);
      return ok([{ id: 5, author: 'bot', text: 'Записали' }]);
    },
  });
  doc.getElementById('chat-when-input').value = 'завтра после 17:00';
  doc.getElementById('chat-when-save').emit('click', { preventDefault() {} });
  await flush(12);

  const retry = findByText(doc.getElementById('chat-log'), 'Повторить');
  retry.emit('click', { target: retry, preventDefault() {} });
  await flush(12);

  const [first, second] = chatPosts(env.calls);
  assert.equal(first.body.wish_time, 'завтра после 17:00');
  assert.equal(second.body.wish_time, 'завтра после 17:00');
  assert.equal(second.body.client_message_id, first.body.client_message_id);
});

test('chat: клик по Telegram не ставит linked и не обещает перенос', async () => {
  const { env, doc } = await bootChat({
    chat: (url, call) => {
      if (url.endsWith('/chat') && call.body && call.body.channel_choice) {
        return ok([], { channel_choice: call.body.channel_choice });
      }
      if (url.endsWith('/chat')) {
        return ok([{ id: 7, author: 'bot', text: 'Продолжим?' }], {
          ask_channel: true,
          continue: {
            telegram_url: `https://t.me/abs_auto34_bot?start=c_${TOKEN}`,
            max_url: null,
            max_ready: false,
          },
        });
      }
      return ok([]);
    },
  });
  sendText(doc, 'Хочу записаться');
  await flush(12);

  const tg = doc.getElementById('chat-chan-tg');
  assert.equal(tg.hidden, false, 'ссылка сервера показана');
  tg.emit('click', { preventDefault() {} });
  await flush(12);

  const channelPost = chatPosts(env.calls).find((call) => call.body && call.body.channel_choice);
  assert.ok(channelPost, 'выбор канала ушёл отдельным запросом');
  assert.equal(channelPost.body.channel_choice, 'telegram');
  assert.equal(doc.getElementById('chat-extra').hidden, false, 'linked не выставлен по клику');

  const log = doc.getElementById('chat-log').textContent;
  assert.ok(!/перенес|перенос/i.test(log), 'никакого «переписка переносится»');
  assert.match(doc.getElementById('chat-extra-note').textContent, /Выбор сохранён/);
});

test('chat: 200 без эха выбора канала не объявляет «сохранён»', async () => {
  const { doc } = await bootChat({
    chat: (url, call) => {
      if (url.endsWith('/chat') && call.body && call.body.channel_choice) return ok([]);
      if (url.endsWith('/chat')) {
        return ok([{ id: 8, author: 'bot', text: 'Продолжим?' }], {
          ask_channel: true,
          continue: { telegram_url: `https://t.me/abs_auto34_bot?start=c_${TOKEN}`, max_url: null, max_ready: false },
        });
      }
      return ok([]);
    },
  });
  sendText(doc, 'Хочу записаться');
  await flush(12);
  doc.getElementById('chat-chan-tg').emit('click', { preventDefault() {} });
  await flush(12);

  const note = doc.getElementById('chat-extra-note').textContent;
  assert.ok(!/Выбор сохранён/.test(note), 'без подтверждения сервера «сохранён» не пишем');
  assert.match(note, /не подтвердил/);
});

test('chat: 5xx — доставка неизвестна, не «не отправлено»', async () => {
  const { doc } = await bootChat({ chat: () => response({ ok: false }, 503) });
  sendText(doc, 'Вопрос');
  await flush(12);

  const user = findDeepByClass(doc.getElementById('chat-log'), 'chat-msg--user');
  assert.ok(user.classList.contains('is-unknown'), 'неизвестная доставка помечена как неизвестная');
  assert.ok(!user.classList.contains('is-failed'), 'не выдаём неизвестное за отказ');
  const meta = findDeepByClass(doc.getElementById('chat-log'), 'chat-msg-meta');
  assert.match(meta.textContent, /не подтверждено/);
});

test('chat: в истории сбойная отправка не становится «sent»', async () => {
  const { doc } = await bootChat({ chat: () => response({ ok: false }, 500) });
  sendText(doc, 'Вопрос');
  await flush(12);

  const stored = JSON.parse(globalThis.sessionStorage.getItem('abs_chat_history'));
  const user = stored.find((item) => item.author === 'user');
  assert.equal(user.status, 'unknown', 'перезагрузка не превратит черновик в отправленный');
});

test('chat: битое сообщение опроса не двигает курсор дальше показанного', async () => {
  const { doc } = await bootChat({
    chat: (url) => {
      if (url.includes('/chat/updates')) {
        return ok([{ id: 43, author: 'bot', text: 5 }], { last_id: 44 });
      }
      return ok([{ id: 42, author: 'bot', text: 'Ответ' }]);
    },
  });
  sendText(doc, 'Вопрос');
  await flush(12);

  doc.getElementById('chat-toggle').emit('click', { target: doc.getElementById('chat-toggle'), preventDefault() {} });
  await flush(12);

  assert.equal(globalThis.localStorage.getItem('abs_chat_last_id'), '42', 'курсор не перескочил неразобранное сообщение');
  doc.getElementById('chat-close').emit('click', { preventDefault() {} });
});

test('chat: произвольный относительный api_base не считается API', async () => {
  const { env, doc } = await bootChat({ config: { lead_mode: 'api', api_base: '/api' } });
  const apiCalls = env.calls.filter((call) => call.url.includes('/chat'));
  assert.equal(apiCalls.length, 0);
  assert.equal(doc.getElementById('chat-input').disabled, true);
});

test('chat: HTML вместо /prices — композер выключен', async () => {
  const { doc } = await bootChat({ prices: () => response('<html>maintenance</html>', 503, 'text/html') });
  assert.equal(doc.getElementById('chat-input').disabled, true);
});

test('chat: больной /prices (JSON maintenance) не отключает рабочий чат', async () => {
  const { doc } = await bootChat({ prices: () => response({ ok: false, error: 'maintenance' }, 503) });
  assert.equal(doc.getElementById('chat-input').disabled, false);
});

test('chat: согласованный прокси /api/abs/v1 включается после пробы', async () => {
  const { doc, env } = await bootChat({ config: { lead_mode: 'api', api_base: '/api/abs/v1' } });
  assert.equal(doc.getElementById('chat-input').disabled, false);
  assert.ok(env.calls.some((call) => call.url === '/api/abs/v1/prices'));
});

test('chat: чужая ссылка вместо t.me не показывается', async () => {
  const { doc } = await bootChat({
    chat: () =>
      ok([], {
        ask_channel: true,
        continue: { telegram_url: 'https://evil.example/steal', max_url: null, max_ready: false },
      }),
  });
  sendText(doc, 'Вопрос');
  await flush(12);
  assert.equal(doc.getElementById('chat-chan-tg').hidden, true);
});

test('chat: сбойный опрос не сбрасывает сессию и курсор', async () => {
  const { env, doc } = await bootChat({
    chat: (url) => {
      if (url.includes('/chat/updates')) return response({ ok: false, error: 'boom' }, 500);
      return ok([{ id: 42, author: 'bot', text: 'Ответ' }]);
    },
  });
  sendText(doc, 'Вопрос');
  await flush(12);
  const tokenBefore = globalThis.localStorage.getItem('abs_chat_token');

  doc.getElementById('chat-toggle').emit('click', { target: doc.getElementById('chat-toggle'), preventDefault() {} });
  await flush();
  await new Promise((resolve) => setTimeout(resolve, 5200));
  await flush(4);

  assert.equal(globalThis.localStorage.getItem('abs_chat_token'), tokenBefore, 'токен диалога сохранён');
  assert.equal(globalThis.localStorage.getItem('abs_chat_last_id'), '42', 'курсор не откатился');
  assert.ok(!/Сессия чата обновилась/.test(doc.getElementById('chat-log').textContent));
  doc.getElementById('chat-close').emit('click', { preventDefault() {} });
});

test('chat: 404 chat_not_found действительно сбрасывает сессию', async () => {
  const { doc, env } = await bootChat({
    chat: (url) => {
      if (url.includes('/chat/updates')) return response({ ok: false, error: 'chat_not_found' }, 404);
      return ok([{ id: 42, author: 'bot', text: 'Ответ' }]);
    },
  });
  sendText(doc, 'Вопрос');
  await flush(12);

  doc.getElementById('chat-toggle').emit('click', { target: doc.getElementById('chat-toggle'), preventDefault() {} });
  await flush();
  await new Promise((resolve) => setTimeout(resolve, 5200));
  await flush(4);

  assert.equal(globalThis.localStorage.getItem('abs_chat_token'), null);
  assert.match(doc.getElementById('chat-log').textContent, /Сессия чата обновилась/);
  doc.getElementById('chat-close').emit('click', { preventDefault() {} });
});
