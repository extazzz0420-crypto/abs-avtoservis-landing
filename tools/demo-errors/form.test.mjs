import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, flush, response, runClassicScript } from './dom.mjs';
import { fileURLToPath } from 'node:url';

const FORM = fileURLToPath(new URL('../../form.js', import.meta.url));
let caseId = 0;

/** Разметка формы: только те элементы, которые form.js реально ищет. */
function wirePage(doc) {
  const F = doc.getElementById('lead-form');
  F.hidden = false;
  const chip = doc.createElement('button');
  chip.dataset.service = 'Диагностика и ходовая';
  chip.dataset.serviceCode = 'diag_suspension';
  F.setQuerySelectorAll('[data-step-indicator]', []);
  F.setQuerySelectorAll('.lead__pane', []);
  F.setQuerySelectorAll('.chip[data-service]', [chip]);
  F.setQuerySelectorAll('input[name="reply_channel"]', []);
  F.setQuerySelector('.chip', chip);
  F.setQuerySelector('[data-send-api]', doc.createElement('span'));
  F.setQuerySelector('[data-send-transfer]', doc.createElement('span'));
  F.setQuerySelector('input[name="reply_channel"]:checked', null);
  doc.getElementById('lead-card').dataset.preselect = 'Диагностика и ходовая';
  doc.getElementById('lead-card').dataset.preselectCode = 'diag_suspension';
  doc.getElementById('lead-copy').setQuerySelector('span', doc.createElement('span'));
  doc.getElementById('lead-send').setQuerySelector('[data-send-api]', doc.createElement('span'));
  doc.getElementById('lead-done-transfer').setQuerySelector('a[data-tg]', null);
  doc.getElementById('lead-done').hidden = true;
  doc.getElementById('lead-done-api').hidden = true;
  doc.getElementById('lead-done-transfer').hidden = true;
  return { F, chip };
}

async function boot({ config = { lead_mode: 'api', api_base: 'https://api.example/api/abs/v1' }, lead, prices } = {}) {
  const env = createEnv({
    url: 'https://site.example/index.html',
    fetchRoute: async (url, call) => {
      if (url.includes('site-config.json')) {
        return config === 'missing' ? response({ error: 'not_found' }, 404) : response(config);
      }
      if (url.endsWith('/prices')) return typeof prices === 'function' ? prices(call) : prices || response({ ok: true });
      if (url.endsWith('/lead')) {
        return typeof lead === 'function'
          ? lead(call)
          : lead || response({ ok: true, status: 'accepted', lead_no: 'A-1001' });
      }
      if (url.endsWith('/event')) return response({ ok: true }, 202);
      throw new Error(`неожиданный запрос: ${url}`);
    },
  });
  const { F } = wirePage(env.doc);
  caseId += 1;
  await runClassicScript(FORM, env);
  await flush();
  return { env, doc: env.doc, F };
}

function fillContacts(doc) {
  doc.getElementById('lead-phone').value = '+7 900 000-00-00';
  doc.getElementById('lead-consent').checked = true;
}

async function submitTwice(F) {
  F.emit('submit', { preventDefault() {} });
  await flush(2);
  F.emit('submit', { preventDefault() {} });
  await flush();
}

const events = (calls) => calls.filter((call) => call.url.endsWith('/event')).map((call) => call.body);
const leads = (calls) => calls.filter((call) => call.url.endsWith('/lead'));
const acceptedEvents = (calls) => events(calls).filter((body) => body && body.type === 'lead_accepted');

test('form: accepted с номером — единственный путь к экрану успеха', async () => {
  const { doc, F, env } = await boot({
    lead: response({
      ok: true,
      status: 'accepted',
      lead_no: 'A-1042',
      messenger: { telegram_url: 'https://t.me/abs_auto34_bot?start=site_abc', max_url: null },
    }),
  });
  fillContacts(doc);
  await submitTwice(F);

  assert.equal(doc.getElementById('lead-form').hidden, true);
  assert.equal(doc.getElementById('lead-done').hidden, false);
  assert.equal(doc.getElementById('lead-done-title').textContent, 'Заявка у нас');
  assert.match(doc.getElementById('lead-no').textContent, /A-1042/);

  const sent = leads(env.calls);
  assert.equal(sent.length, 1, 'ровно один POST /lead на отправку');
  assert.equal(sent[0].redirect, 'error', 'редирект на POST запрещён');

  const accepted = acceptedEvents(env.calls);
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].status, 'accepted', 'событие несёт фактический статус сервера');

  const links = doc.getElementById('lead-messengers').children;
  assert.equal(links.length, 1);
  assert.equal(links[0].href, 'https://t.me/abs_auto34_bot?start=site_abc');
});

test('form: duplicate остаётся подтверждением и не создаёт второй заявки', async () => {
  const { doc, F, env } = await boot({ lead: response({ ok: true, status: 'duplicate', lead_no: 'A-1042' }) });
  fillContacts(doc);
  await submitTwice(F);

  assert.equal(doc.getElementById('lead-done-title').textContent, 'Заявка уже у нас');
  assert.equal(acceptedEvents(env.calls)[0].status, 'duplicate');
});

for (const [name, body] of [
  ['пустой номер (ловушка)', { ok: true, status: 'accepted', lead_no: null }],
  ['неизвестный статус', { ok: true, status: 'queued', lead_no: 'A-1042' }],
  ['номер не по формату', { ok: true, status: 'accepted', lead_no: '1042' }],
  ['ok:false при 200', { ok: false, status: 'accepted', lead_no: 'A-1042' }],
]) {
  test(`form: ${name} — успех не рисуется и lead_accepted не уходит`, async () => {
    const { doc, F, env } = await boot({ lead: response(body) });
    fillContacts(doc);
    await submitTwice(F);

    assert.equal(doc.getElementById('lead-done').hidden, true, 'экран успеха закрыт');
    assert.equal(doc.getElementById('lead-form').hidden, false, 'форма остаётся на месте');
    assert.match(doc.getElementById('lead-status').textContent, /Не удалось подтвердить приём заявки/);
    assert.equal(acceptedEvents(env.calls).length, 0);

    const errors = events(env.calls).filter((item) => item.type === 'form_error');
    assert.ok(errors.some((item) => item.reason === 'unconfirmed' || item.reason === 'server'));
  });
}

test('form: 201 с валидным телом — не успех, только контрактный 200', async () => {
  const { doc, F, env } = await boot({
    lead: response({ ok: true, status: 'accepted', lead_no: 'A-1042' }, 201),
  });
  fillContacts(doc);
  await submitTwice(F);

  assert.equal(doc.getElementById('lead-done').hidden, true, 'экран успеха закрыт');
  assert.equal(doc.getElementById('lead-form').hidden, false);
  assert.match(doc.getElementById('lead-status').textContent, /Не удалось подтвердить приём заявки/);
  assert.equal(acceptedEvents(env.calls).length, 0);
});

test('form: HTML-ответ вместо JSON не считается успехом', async () => {
  const { doc, F, env } = await boot({ lead: response('<html>404</html>', 200, 'text/html') });
  fillContacts(doc);
  await submitTwice(F);

  assert.equal(doc.getElementById('lead-done').hidden, true);
  assert.equal(acceptedEvents(env.calls).length, 0);
});

test('form: 5xx — «приём не подтверждён», без автоперевода в transfer', async () => {
  const { doc, F } = await boot({ lead: response({ ok: false, error: 'internal_error' }, 502) });
  fillContacts(doc);
  await submitTwice(F);

  assert.match(doc.getElementById('lead-status').textContent, /Не удалось подтвердить получение заявки/);
  assert.equal(doc.getElementById('lead-form').hidden, false);
  assert.equal(doc.getElementById('lead-done').hidden, true);
});

test('form: таймаут/обрыв — не «отправлено», повтор с тем же client_request_id', async () => {
  let attempts = 0;
  const { doc, F, env } = await boot({
    lead: () => {
      attempts += 1;
      if (attempts === 1) throw new Error('network down');
      return response({ ok: true, status: 'accepted', lead_no: 'A-2001' });
    },
  });
  fillContacts(doc);
  await submitTwice(F);

  assert.match(doc.getElementById('lead-status').textContent, /Не удалось подтвердить получение заявки/);
  assert.equal(doc.getElementById('lead-form').hidden, false, 'без автоперевода в ручную передачу');

  const first = leads(env.calls)[0];
  await submitTwice(F);
  const second = leads(env.calls)[1];
  assert.equal(second.body.client_request_id, first.body.client_request_id, 'повтор идёт с тем же ключом');
  assert.deepEqual(second.body, first.body, 'тело повтора не меняется');

  assert.equal(doc.getElementById('lead-done-title').textContent, 'Заявка у нас');
});

test('form: правка полей после ошибки — новое намерение и новый ключ', async () => {
  let attempts = 0;
  const { doc, F, env } = await boot({
    lead: () => {
      attempts += 1;
      return attempts === 1
        ? response({ ok: false, error: 'internal_error' }, 500)
        : response({ ok: true, status: 'accepted', lead_no: 'A-3001' });
    },
  });
  fillContacts(doc);
  await submitTwice(F);
  doc.getElementById('lead-car').value = 'Kia Rio, 2016';
  await submitTwice(F);

  const [first, second] = leads(env.calls);
  assert.notEqual(second.body.client_request_id, first.body.client_request_id);
  assert.equal(second.body.car, 'Kia Rio, 2016');
});

test('form: нет конфига — ни одного POST, только ручная передача', async () => {
  const { doc, F, env } = await boot({ config: 'missing' });
  fillContacts(doc);
  await submitTwice(F);

  assert.equal(leads(env.calls).length, 0);
  assert.equal(env.calls.filter((call) => call.url.endsWith('/event')).length, 0);
  assert.equal(doc.getElementById('lead-done').hidden, false);
  assert.ok(doc.getElementById('lead-text').value.includes('Заявка с сайта'));
});

for (const [name, cfg] of [
  ['без api_base', { lead_mode: 'api' }],
  ['http вместо https', { lead_mode: 'api', api_base: 'http://api.example/api/abs/v1' }],
  ['с логином в URL', { lead_mode: 'api', api_base: 'https://user:pass@api.example/api' }],
  ['lead_mode не api', { lead_mode: 'transfer', api_base: 'https://api.example/api' }],
]) {
  test(`form: конфиг «${name}» — API не используется, POST запрещён`, async () => {
    const { doc, env } = await boot({ config: cfg });
    assert.equal(leads(env.calls).length, 0);
    assert.equal(doc.getElementById('lead-card').dataset.mode, 'transfer');
  });
}

test('form: pending-проба блокирует POST до ответа', async () => {
  const { doc, F, env } = await boot({ prices: () => new Promise(() => {}) });
  fillContacts(doc);
  F.emit('submit', { preventDefault() {} });
  await flush(2);
  F.emit('submit', { preventDefault() {} });
  await flush(4);

  assert.equal(leads(env.calls).length, 0);
  assert.equal(doc.getElementById('lead-done').hidden, true);
  assert.match(doc.getElementById('lead-status').textContent, /Проверяем канал отправки/);
});

test('form: произвольный относительный api_base — не прокси, ручная передача', async () => {
  const { doc, env } = await boot({ config: { lead_mode: 'api', api_base: '/lead' } });
  assert.equal(doc.getElementById('lead-card').dataset.mode, 'transfer');
  assert.equal(env.calls.filter((call) => call.url.endsWith('/prices')).length, 0, 'пробу на чужой путь не шлём');
});

test('form: HTML вместо /prices — API нет, ручная передача', async () => {
  const { doc } = await boot({ prices: () => response('<html>maintenance</html>', 503, 'text/html') });
  assert.equal(doc.getElementById('lead-card').dataset.mode, 'transfer');
});

test('form: больной /prices (JSON maintenance) не блокирует отправку заявки', async () => {
  const { doc } = await boot({ prices: () => response({ ok: false, error: 'maintenance' }, 503) });
  assert.equal(doc.getElementById('lead-card').dataset.mode, 'api', 'живой /lead не должен зависеть от прайса');
});

for (const [name, res, expected] of [
  ['408 без тела', response({}, 408), /Не удалось подтвердить получение заявки/],
  ['404 HTML прокси', response('<html>not found</html>', 404, 'text/html'), /Не удалось подтвердить получение заявки/],
  ['400 с явным отказом API', response({ ok: false, error: 'bad_request' }, 400), /Заявка не отправлена/],
]) {
  test(`form: ${name} — честный статус`, async () => {
    const { doc, F } = await boot({ lead: res });
    fillContacts(doc);
    await submitTwice(F);

    assert.equal(doc.getElementById('lead-done').hidden, true, 'успех не рисуется');
    assert.match(doc.getElementById('lead-status').textContent, expected);
  });
}
