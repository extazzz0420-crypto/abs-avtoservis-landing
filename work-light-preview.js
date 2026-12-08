/* Browser-only fixture for this homepage. No fetch falls through to the network. */
(() => {
  'use strict';
  const card = document.getElementById('lead-card');
  if (!card || card.dataset.config !== '/work-light-fixture/config') return;

  const prefix = '/work-light-fixture';
  const telegram = document.querySelector('#chat-chan-tg')?.href;
  const json = (data, status = 200) => new Response(JSON.stringify(data), {
    status, headers: { 'content-type': 'application/json' },
  });
  let messageId = 0;
  window.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    const method = String(options?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const route = url.origin === location.origin && url.pathname.startsWith(`${prefix}/`)
      ? `${method} ${url.pathname.slice(prefix.length)}` : '';
    switch (route) {
      case 'GET /config': return json({ lead_mode: 'api', api_base: prefix });
      case 'GET /prices': return json({ ok: true, draft: true, categories: [] });
      case 'POST /event': return new Response(null, { status: 204 });
      case 'POST /lead': return json({ ok: true, ...(telegram ? { messenger: { telegram_url: telegram } } : {}) });
      case 'POST /chat': return json({
        ok: true,
        messages: [{ id: ++messageId, author: 'bot', text: 'Тестовый ответ: сообщение осталось в прототипе.' }],
      });
      case 'GET /chat/updates': return json({ ok: true, messages: [] });
      default: return json({ ok: false, error: 'network_disabled_in_prototype' }, 403);
    }
  };

  // Keep the existing chat UI but neither restore nor persist its local transcripts.
  // Changes are limited to the four keys of the widget in this document's JS realm.
  const chatKeys = new Set(['abs_chat_token', 'abs_chat_last_id', 'abs_chat_history', 'abs_chat_flags']);
  for (const [name, fallback] of [['getItem', null], ['setItem', undefined], ['removeItem', undefined]]) {
    const original = Storage.prototype[name];
    Storage.prototype[name] = function (key, ...args) {
      return chatKeys.has(key) ? fallback : original.call(this, key, ...args);
    };
  }

  const subtitle = document.getElementById('chat-subtitle');
  const doneTitle = document.getElementById('lead-done-title');
  const setText = (node, text) => {
    if (node.textContent !== text) node.textContent = text;
  };
  const describePreview = () => {
    setText(subtitle, 'Демонстрация чата. Ответы тестовые.');
    setText(doneTitle, 'Тестовый шаг завершён');
  };
  const observer = new MutationObserver(describePreview);
  observer.observe(subtitle, { childList: true });
  observer.observe(doneTitle, { childList: true });
  describePreview();
  document.getElementById('lead-done-message').hidden = true;

  // Demo entries should never pull autofill records from the tester's browser.
  const form = document.getElementById('lead-form');
  for (const input of form.querySelectorAll('input')) input.autocomplete = 'off';
  const demoNotice = document.createElement('p');
  demoNotice.className = 'lead__demo';
  demoNotice.textContent = 'Для проверки используй вымышленные данные.';
  form.querySelector('.lead__top').after(demoNotice);

  // Do not leave a blank list when opening the raw HTML without the preview renderer.
  const prices = document.querySelector('.prices');
  if (prices.querySelector('li')) {
    document.querySelector('.kz__price').hidden = false;
  } else {
    prices.hidden = true;
    document.querySelector('#prices .plate').textContent = 'Прайс обновляется. Ориентир по вашей задаче уточним в ответ на заявку.';
  }

  // Keep the trigger icon on the first lazy chat load (legacy mount resets textContent).
  const toggle = document.getElementById('chat-toggle');
  const originalLabel = toggle.innerHTML;
  new MutationObserver(() => {
    if (toggle.getAttribute('aria-busy') !== 'true' && !toggle.querySelector('svg') && toggle.textContent.trim() === 'Задать вопрос') {
      toggle.innerHTML = originalLabel;
    }
  }).observe(toggle, { childList: true });
})();
