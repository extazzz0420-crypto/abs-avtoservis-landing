/**
 * АБС-Автосервис — чат с онлайн-администратором.
 *
 * Обычный ES-модуль без внешних зависимостей. Работает с публичным API:
 *   POST /api/abs/v1/chat            — сообщение клиента и ответы после него;
 *   GET  /api/abs/v1/chat/updates    — новые сообщения после last_id.
 *
 * chat_token и last_id живут в localStorage, история сообщений — в sessionStorage.
 * Опрос идёт только пока панель открыта и вкладка видима.
 */

/* База API: только из успешно прочитанного site-config.json (тот же файл, что у
   формы заявки). Молчаливого относительного /api/abs/v1 больше нет: на статическом
   хостинге он отдаёт HTML 404, и чат выглядел рабочим, хотя отправить не мог.
   Относительный путь допустим, только если он явно записан в конфиге как прокси. */
let API_BASE = '';
let apiReady = false;
const CONSENT_VERSION = 'site-chat-notice-v1';
const PHONE_DISPLAY = '8-937-085-48-88';
const PHONE_PLACEHOLDER = '+7 9__ ___-__-__';
const INPUT_PLACEHOLDER = 'Напишите сообщение…';
const POLL_INTERVAL_MS = 5000;
const HISTORY_LIMIT = 200;
const REQUEST_TIMEOUT_MS = 15000;
const PROBE_TIMEOUT_MS = 2500;

/* Единственный допустимый относительный адрес API — явно согласованный
   same-origin прокси. Любой другой путь '/…' не принимаем: иначе конфиг может
   увести POST на произвольный маршрут сайта и выдать это за рабочий API. */
const PROXY_BASE = '/api/abs/v1';

/* Приветствие дословно совпадает с блоком «разговор» на главной: человек
   прочитал его на странице и в панели видит тот же текст, без второго тона. */
const GREETING =
  'Здравствуйте! Опишите, что происходит с машиной — можно одним предложением, без терминов. Скажу, что бывает чаще всего и с чего начать.';

/* Примеры из блока «разговор»: клик по чипу не подставляет текст в поле, а
   сразу отправляет вопрос. Ключ — data-chat-preset в разметке, значение —
   дословный текст кнопки. Разошедшийся текст чипа и карты виден клиенту как
   «я нажал одно, а ушло другое», поэтому пары держим рядом. */
const PRESETS = {
  'hum-speed': 'Гудит на скорости — чем быстрее, тем громче',
  'smell-after-wash': 'После мойки в салоне появился запах',
  'susp-or-steer': 'Не пойму: стучит подвеска или руль',
};

/* События воронки разговора: тот же приёмник, что у кликов страницы
   (app.js → POST /api/abs/v1/event), поэтому типы должны быть в белом списке
   site_event_types (миграция 086). ПДн в теле нет: только тип, страница, метка
   входа и idem. */
let EVENT_URL = '';
const SUBTITLE_STAFF = 'На связи сотрудник';
const SUBTITLE_ASSISTANT = 'Отвечает по услугам и ценам «от», сложные вопросы передаёт сотруднику';
const SUBTITLE_CLOSED = 'Сервис откроется в 8:00, ответим утром';
const SEND_ERROR = `Не удалось отправить. Позвоните: ${PHONE_DISPLAY}`;
const CHAT_UNAVAILABLE = `Чат временно недоступен. Позвоните: ${PHONE_DISPLAY}`;
const CHAT_RESET_NOTICE =
  'Сессия чата обновилась. Следующее сообщение начнёт новый диалог.';

const KEYS = {
  token: 'abs_chat_token',
  lastId: 'abs_chat_last_id',
  history: 'abs_chat_history',
  flags: 'abs_chat_flags',
};

/** Элементы виджета; заполняется в initChat. */
let ui = null;

const state = {
  open: false,
  openSource: '', // вход, которым панель открыли: hero, block, launcher, slug чипа
  opener: null, // элемент, на который вернуть фокус после закрытия
  prevInert: [], // что было inert до открытия: восстановить ровно как было
  sentPresets: new Set(), // какой чип уже отправил сообщение — второй раз не шлём
  token: '',
  lastId: '',
  messages: [],
  seen: new Set(),
  sending: false,
  pollTimer: 0,
  flags: {
    askPhone: false,
    operator: false,
    workingNow: null, // null — состояние ещё неизвестно
    askChannel: false,
    linked: false,
    wishTime: '',
    wishPending: '',
  },
  continue: null, // {telegram_url, max_url, max_ready} — ссылки из ответа сервера
  phoneSent: false,
  vvBase: 0, // высота visualViewport без клавиатуры: по ней видно сжатие layout
};

const systemSeq = { value: 0 };

/** Замороженные тела неудавшихся сообщений: client_message_id → body.
 *  Нужны, чтобы явный повтор после ошибки ушёл байт-в-байт тем же запросом. */
const drafts = new Map();

// ---------------------------------------------------------------------------
// утилиты
// ---------------------------------------------------------------------------

function byId(id) {
  return document.getElementById(id);
}

function storageGet(storage, key) {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(storage, key, value) {
  try {
    if (value === null || value === undefined) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // приватный режим или переполнение — чат продолжает работать без сохранения
  }
}

function makeClientMessageId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID().replace(/-/g, '');
  }
  let id = '';
  while (id.length < 32) {
    id += Math.random().toString(36).slice(2);
  }
  return id.slice(0, 32);
}

/** Похоже ли сообщение на номер телефона. */
function looksLikePhone(text) {
  const digits = text.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15 && /^[+\d\s()\-–—]+$/.test(text);
}

function buildNode(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Ссылка на Telegram — только https и только настоящий t.me; иначе пусто. */
function safeTelegram(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    if (url.hostname !== 't.me' && url.hostname !== 'telegram.me') return '';
    return url.pathname.length > 1 ? url.href : '';
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// события воронки разговора
// ---------------------------------------------------------------------------

let eventSeq = 0;

/** Ключ страницы как в app.js: '/' → 'index', '/kuzov/' → 'kuzov'. */
function pageKey() {
  const p = window.location.pathname.replace(/\/+$/, '').replace(/^\//, '');
  if (!p || p === 'index.html') return 'index';
  const clean = p.replace(/\/index\.html$/, '').replace(/\.html?$/, '').replace(/\/+/g, '-');
  return (clean.replace(/[^a-z0-9-]/gi, '') || 'index').slice(0, 16).toLowerCase();
}

/**
 * Отправить событие в POST /api/abs/v1/event.
 *
 * idem уникален на каждый вызов: приёмник дедуплицирует по нему, поэтому
 * повтор того же действия другим кликом не должен склеиваться с прошлым.
 * Тело — только тип, страница, метка и idem (тот же алфавит, что чистит
 * abs.site_event). Ошибка сети или 4xx не влияет на чат: сообщение уже
 * отправлено, панель уже открыта.
 */
function sendEvent(type, src) {
  if (!apiReady || !EVENT_URL) return;
  try {
    const page = pageKey();
    const label = String(src || '')
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '')
      .slice(0, 24) || 'unknown';
    eventSeq += 1;
    const idem = `${page}-${label}-${Date.now().toString(36)}-${eventSeq.toString(36)}${Math.random()
      .toString(36)
      .slice(2, 6)}`.replace(/[^a-z0-9._-]/gi, '').slice(0, 64);
    const payload = JSON.stringify({ type, page, src: label, idem });
    // keepalive вместо sendBeacon: клик по чипу не уводит со страницы, а ответ
    // приёмника (202/422) виден в консоли при разборе воронки.
    void fetch(EVENT_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // событие не должно ломать чат
  }
}

// ---------------------------------------------------------------------------
// рендер ленты
// ---------------------------------------------------------------------------

/* «₽» есть не в каждом шрифте: на телефоне владельца он рисовался пустым
   квадратом. Сайт пишет цены словом, ответы бота приводим к тому же виду. */
const rubleText = (s) => String(s == null ? '' : s)
  .replace(/\u00a0?₽(?=\.)/g, '\u00a0руб')   // «900 ₽.» → «900 руб.», без двойной точки
  .replace(/\u00a0?₽/g, '\u00a0руб.');

function buildMessageNode(item) {
  const wrap = buildNode('div', `chat-msg chat-msg--${item.author}`);
  wrap.dataset.key = item.key;
  if (item.author === 'user') {
    if (item.status === 'failed') wrap.classList.add('is-failed');
    if (item.status === 'unknown') wrap.classList.add('is-unknown');
    if (item.status === 'sending') wrap.classList.add('is-sending');
  }

  // Только textContent: сервер присылает простой текст, а не HTML.
  // Знак рубля в ответах бота не зависит от шрифта страницы: словами (04.12).
  wrap.append(buildNode('div', 'chat-bubble', rubleText(item.text)));

  if (item.author === 'user') {
    const meta = buildNode('p', 'chat-msg-meta', metaText(item.status));
    meta.hidden = item.status !== 'failed' && item.status !== 'unknown';
    wrap.append(meta);
  }

  return wrap;
}

/** Подпись под пузырём честно различает отказ и неизвестную доставку. */
function metaText(status) {
  return status === 'failed'
    ? 'не отправлено'
    : 'не подтверждено — проверьте связь или позвоните';
}

function scrollLogToEnd() {
  if (!ui) return;
  ui.log.scrollTop = ui.log.scrollHeight;
}

/* Ниже этой разницы layout и visual viewport считаем, что открыта клавиатура:
   панель инструментов Gboard — 250–420 px, случайное сжатие от адресной
   строки даёт десятки, и его не трогаем. */
const KEYBOARD_MIN_INSET = 100;
let viewportSyncRaf = 0;

function scheduleViewportSync() {
  if (viewportSyncRaf) return;
  viewportSyncRaf = window.requestAnimationFrame(() => {
    viewportSyncRaf = 0;
    syncChatViewport();
  });
}

/**
 * Клавиатура на телефоне уменьшает visualViewport, но не layout viewport:
 * `100dvh` остаётся высотой всего экрана, а fixed-панель — прижатой к его низу,
 * то есть под клавиатурой. Держим панель в границах visualViewport двумя
 * переменными: --chat-kb-inset (сколько пикселей снизу закрыто клавиатурой с
 * учётом сдвига offsetTop) и --chat-vv-h (фактическая высота видимой области).
 *
 * Работает в двух режимах:
 *  • браузер сам сжимает layout (`interactive-widget=resizes-content`): inset=0,
 *    высоту панели уже задаёт 100dvh, а класс убирает лишний отступ мобильной
 *    панели действий, которая тоже ушла под клавиатуру;
 *  • layout не сжимается (iOS/Safari и старые Android): inset — высота
 *    клавиатуры, панель поднимается и ужимается по visualViewport.
 */
function syncChatViewport() {
  if (!ui || !ui.root) return;
  const root = ui.root;
  const vv = window.visualViewport;
  const mobile = window.matchMedia('(max-width: 900px)').matches;

  // Desktop и браузеры без visualViewport живут по прежней геометрии.
  if (!vv || !mobile) {
    root.classList.remove('is-kb');
    return;
  }

  const active = document.activeElement;
  const fieldFocused = !!active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT');
  const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));

  // Базовая высота запоминается только без клавиатуры: иначе после первого
  // открытия она навсегда останется «сжатой».
  if (!fieldFocused && inset < 2 && vv.height > state.vvBase) {
    state.vvBase = Math.round(vv.height);
  }

  const resized = state.vvBase > 0 && state.vvBase - vv.height >= KEYBOARD_MIN_INSET;
  const keyboard = state.open && (inset >= KEYBOARD_MIN_INSET || (fieldFocused && resized));

  if (!keyboard) {
    if (!root.classList.contains('is-kb')) return;
    root.classList.remove('is-kb');
    scrollLogToEnd();
    return;
  }

  root.style.setProperty('--chat-kb-inset', `${inset}px`);
  root.style.setProperty('--chat-vv-h', `${Math.round(vv.height)}px`);
  if (!root.classList.contains('is-kb')) root.classList.add('is-kb');
  // Панель стала уже/ниже — пересчитываем высоту поля: иначе placeholder или
  // набранная строка обрезаются старым значением.
  resizeInput();
  // Лента должна остаться на последнем сообщении: её окно только что сузилось.
  scrollLogToEnd();
}

function saveHistory() {
  const items = state.messages.slice(-HISTORY_LIMIT).map((item) => {
    const plain = { key: item.key, author: item.author, text: item.text };
    if (item.author === 'user') {
      // После перезагрузки достоверно известно только «отправлено» (сервер
      // подтвердил). Черновик и незавершённая отправка — «не подтверждено»,
      // а не «отправлено»: иначе история выдаёт неизвестное за факт.
      plain.status = item.status === 'sent' ? 'sent' : item.status === 'failed' ? 'failed' : 'unknown';
    }
    return plain;
  });
  storageSet(sessionStorage, KEYS.history, JSON.stringify(items));
}

function addMessage(item) {
  state.seen.add(item.key);
  state.messages.push(item);
  ui.log.append(buildMessageNode(item));
  saveHistory();
  scrollLogToEnd();
}

function addGreeting() {
  addMessage({ key: 'local:greeting', author: 'bot', text: GREETING });
}

function addSystemNotice(text) {
  systemSeq.value += 1;
  addMessage({
    key: `local:sys:${Date.now()}:${systemSeq.value}`,
    author: 'system',
    text,
  });
}

function setUserStatus(clientId, status) {
  const key = `local:${clientId}`;
  const item = state.messages.find((entry) => entry.key === key);
  if (item && item.author === 'user') item.status = status;

  const node = ui.log.querySelector(`[data-key="${key}"]`);
  if (node) {
    node.classList.toggle('is-failed', status === 'failed');
    node.classList.toggle('is-unknown', status === 'unknown');
    node.classList.toggle('is-sending', status === 'sending');
    const meta = node.querySelector('.chat-msg-meta');
    if (meta) {
      meta.textContent = metaText(status);
      meta.hidden = status !== 'failed' && status !== 'unknown';
    }
  }
  saveHistory();
}

/**
 * Добавляет сообщения сервера, пропуская уже показанные (по id).
 * Возвращает {invalid, lastId}: сколько членов ответа не разобрано и
 * наибольший реально показанный id. Курсор можно двигать дальше только до
 * этого id — иначе пропущенное сообщение останется за курсором навсегда.
 */
function applyMessages(list) {
  if (!Array.isArray(list)) return { invalid: 1, lastId: null };

  let added = 0;
  let invalid = 0;
  let lastId = null;
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') { invalid += 1; continue; }
    if (!Number.isInteger(raw.id) || raw.id <= 0) { invalid += 1; continue; }
    if (typeof raw.text !== 'string') { invalid += 1; continue; }
    if (raw.author !== 'staff' && raw.author !== 'bot' && raw.author !== 'user') { invalid += 1; continue; }
    if (lastId === null || raw.id > lastId) lastId = raw.id;

    const key = `srv:${String(raw.id)}`;
    if (state.seen.has(key)) continue;

    const author = raw.author === 'staff' ? 'staff' : 'bot';
    const item = { key, author, text: raw.text };
    state.seen.add(key);
    state.messages.push(item);
    ui.log.append(buildMessageNode(item));
    if (author === 'staff' && !state.flags.operator) {
      state.flags.operator = true;
      storageSet(sessionStorage, KEYS.flags, JSON.stringify(state.flags));
    }
    added += 1;
  }

  if (added > 0) {
    saveHistory();
    updateSubtitle();
    updateAskPhone();
    if (state.open) scrollLogToEnd();
  }
  return { invalid, lastId };
}

function applyFlags(data) {
  let changed = false;

  if (typeof data.ask_phone === 'boolean' && data.ask_phone !== state.flags.askPhone) {
    state.flags.askPhone = data.ask_phone;
    changed = true;
  }
  if (typeof data.operator === 'boolean' && data.operator !== state.flags.operator) {
    state.flags.operator = data.operator;
    changed = true;
  }
  if (typeof data.working_now === 'boolean' && data.working_now !== state.flags.workingNow) {
    state.flags.workingNow = data.working_now;
    changed = true;
  }
  if (typeof data.ask_channel === 'boolean' && data.ask_channel !== state.flags.askChannel) {
    state.flags.askChannel = data.ask_channel;
    changed = true;
  }
  if (typeof data.linked === 'boolean' && data.linked !== state.flags.linked) {
    state.flags.linked = data.linked;
    changed = true;
  }
  if (typeof data.channel_choice === 'string') state.flags.channelChoice = data.channel_choice;
  if (typeof data.wish_time === 'string' && data.wish_time !== state.flags.wishTime) {
    state.flags.wishTime = data.wish_time;
    changed = true;
  }
  if (data.continue && typeof data.continue === 'object') {
    state.continue = data.continue;
    changed = true;
  }

  if (changed) {
    storageSet(sessionStorage, KEYS.flags, JSON.stringify(state.flags));
    updateSubtitle();
    updateAskPhone();
  }
}

function updateSubtitle() {
  const { operator, workingNow } = state.flags;
  let text = SUBTITLE_ASSISTANT;
  if (workingNow === false) text = SUBTITLE_CLOSED;
  else if (operator) text = SUBTITLE_STAFF;
  ui.subtitle.textContent = text;
}

function updateAskPhone() {
  ui.askPhone.hidden = !(state.flags.askPhone && !state.phoneSent);
  updateExtra();
}

/** Блок «как удобнее продолжить»: мессенджеры и необязательное время. */
function updateExtra() {
  if (!ui || !ui.extra) return;
  const canContinue = Boolean(
    state.continue && (state.continue.telegram_url || state.continue.max_ready),
  );
  const show =
    state.token !== '' &&
    state.flags.askChannel &&
    !state.flags.linked &&
    (!state.flags.askPhone || state.phoneSent) &&
    canContinue;
  ui.extra.hidden = !show;
  if (!show) return;

  const tgUrl = safeTelegram(state.continue.telegram_url);
  ui.chanTg.hidden = tgUrl === '';
  if (tgUrl) ui.chanTg.href = tgUrl;
  if (ui.chanBox) ui.chanBox.classList.toggle('is-single', tgUrl === '');
  const maxReady = Boolean(state.continue.max_ready && state.continue.max_url);
  ui.chanMax.classList.toggle('is-ready', maxReady);
  ui.chanSoon.hidden = maxReady;

  if (state.flags.wishTime) {
    ui.whenSaved.textContent = `🕒 Удобно: ${state.flags.wishTime}`;
    ui.whenSaved.hidden = false;
    ui.whenOpen.textContent = 'Изменить';
  } else if (state.flags.wishPending) {
    ui.whenSaved.textContent = `🕒 Удобно: ${state.flags.wishPending} — отправляем…`;
    ui.whenSaved.hidden = false;
    ui.whenOpen.textContent = 'Изменить';
  } else {
    ui.whenSaved.hidden = true;
    ui.whenOpen.textContent = 'Указать удобное время';
  }
}

function showExtraNote(text) {
  if (!ui || !ui.extraNote) return;
  ui.extraNote.textContent = text;
  ui.extraNote.hidden = false;
}

/** 'confirmed' — сервер вернул контрактный 200 и подтвердил именно этот канал;
 *  'unconfirmed' — 200 без подтверждения выбора; 'error' — запрос не удался. */
async function recordChannel(choice) {
  if (!apiReady || !state.token) return 'error';
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS) : null;
  try {
    const init = {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      keepalive: true,
      body: JSON.stringify({ chat_token: state.token, channel_choice: choice }),
    };
    if (ctrl) init.signal = ctrl.signal;
    const res = await fetch(`${API_BASE}/chat`, init);
    if (res.status !== 200) return 'error';
    const data = await res.json().catch(() => null);
    if (!validChatResponse(data)) return 'error';
    const echoed =
      typeof data.channel_choice === 'string'
        ? data.channel_choice
        : data.flags && typeof data.flags.channel_choice === 'string'
          ? data.flags.channel_choice
          : '';
    return echoed === choice ? 'confirmed' : 'unconfirmed';
  } catch {
    return 'error';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Текст после клика по каналу: обещаем только то, что подтверждено. */
function channelNote(status, app) {
  if (status === 'confirmed') {
    return `Выбор сохранён. Откройте ${app} и нажмите Start, чтобы продолжить там.`;
  }
  if (status === 'unconfirmed') {
    return `Выбор отправлен, но сервер его не подтвердил. Продолжим здесь — или позвоните: ${PHONE_DISPLAY}`;
  }
  return `Не удалось сохранить выбор канала. Продолжим здесь или позвоните: ${PHONE_DISPLAY}`;
}

function openWishTime() {
  ui.whenRow.hidden = false;
  ui.whenOpen.hidden = true;
  ui.whenInput.focus({ preventScroll: true });
}

function closeWishTime() {
  ui.whenRow.hidden = true;
  ui.whenOpen.hidden = false;
}

function submitWishTime() {
  const value = ui.whenInput.value.replace(/\r\n/g, ' ').trim().slice(0, 80);
  if (value === '') return;
  if (state.sending) return;

  closeWishTime();
  // Время показываем как отправляемое, а не сохранённое: сервер ещё не ответил.
  state.flags.wishPending = value;
  updateExtra();

  const clientId = makeClientMessageId();
  appendUserMessage(`Удобное время: ${value}`, clientId);
  void sendMessage(`Удобное время: ${value}`, clientId, value);
}

function updateComposer() {
  ui.send.disabled = state.sending || !apiReady;
  ui.form.setAttribute('aria-busy', state.sending ? 'true' : 'false');
}

function showTyping() {
  if (!ui || ui.typing) return;

  const wrap = buildNode('div', 'chat-msg chat-msg--bot chat-typing');
  const bubble = buildNode('div', 'chat-bubble chat-bubble--typing');

  const dots = buildNode('span', 'chat-typing-dots');
  dots.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 3; i += 1) dots.append(buildNode('span', 'chat-typing-dot'));

  bubble.append(dots, buildNode('span', 'chat-typing-label', 'печатает…'));
  wrap.append(bubble);
  ui.log.append(wrap);
  ui.typing = wrap;
  scrollLogToEnd();
}

function hideTyping() {
  if (!ui || !ui.typing) return;
  ui.typing.remove();
  ui.typing = null;
}

// ---------------------------------------------------------------------------
// ошибки отправки
// ---------------------------------------------------------------------------

function errorDetail(response, data) {
  if (!response) return 'Проверьте соединение и попробуйте ещё раз.';

  if (response.status === 422) {
    return (data && typeof data.message === 'string' && data.message) || 'Проверьте сообщение.';
  }
  if (response.status === 429) {
    const retryAfter = data && Number.isFinite(Number(data.retry_after)) ? Number(data.retry_after) : 0;
    const wait = retryAfter > 0 ? ` Повторить можно через ${retryAfter} с.` : '';
    const message =
      (data && typeof data.message === 'string' && data.message) ||
      'Слишком много сообщений. Попробуйте позже.';
    return `${message}${wait}`;
  }
  if (response.status >= 500) {
    return (
      (data && typeof data.message === 'string' && data.message) ||
      'Сервис временно недоступен. Попробуйте ещё раз чуть позже.'
    );
  }
  return null;
}

function addSendError(clientId, text, response, data) {
  const wrap = buildNode('div', 'chat-msg chat-msg--error');
  const bubble = buildNode('div', 'chat-bubble chat-bubble--error');

  bubble.append(buildNode('p', 'chat-error-title', apiReady ? SEND_ERROR : CHAT_UNAVAILABLE));
  const detail = errorDetail(response, data);
  if (detail) bubble.append(buildNode('p', 'chat-error-detail', detail));

  const retry = buildNode('button', 'btn btn-secondary chat-retry', 'Повторить');
  retry.type = 'button';
  retry.addEventListener('click', () => {
    wrap.remove();
    retrySend(clientId, text);
  });
  bubble.append(retry);
  wrap.append(bubble);
  ui.log.append(wrap);
  scrollLogToEnd();
}

/** Тот же текст с тем же client_message_id — сервер не создаст дубль. */
function retrySend(clientId, text) {
  if (state.sending) return;
  setUserStatus(clientId, 'sending');
  void sendMessage(text, clientId);
}

// ---------------------------------------------------------------------------
// отправка
// ---------------------------------------------------------------------------

/** Контракт 200 у /chat: ok, валидный токен, массив сообщений и целочисленный
 *  курсор. Всё остальное — не подтверждение, даже если HTTP 200. */
const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;

function validChatResponse(data) {
  if (!data || typeof data !== 'object' || data.ok !== true) return false;
  if (typeof data.chat_token !== 'string' || !TOKEN_RE.test(data.chat_token)) return false;
  if (!Array.isArray(data.messages)) return false;
  if (!(data.last_id === null || (typeof data.last_id === 'number' && Number.isInteger(data.last_id)))) {
    return false;
  }
  return true;
}

function appendUserMessage(text, clientId) {
  addMessage({ key: `local:${clientId}`, author: 'user', text, status: 'sending' });
}

/** Один запрос без автоматических повторов: повтор — только явный, той же
 *  кнопкой «Повторить» с тем же client_message_id и тем же телом. */
async function postChat(body) {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS) : null;
  let response = null;
  let data = null;
  try {
    const init = {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    };
    if (ctrl) init.signal = ctrl.signal;
    response = await fetch(`${API_BASE}/chat`, init);
    data = await response.json().catch(() => null);
  } catch {
    response = null;
    data = null;
  } finally {
    if (timer) clearTimeout(timer);
  }
  return { response, data };
}

/** Отказ сервера — только когда он явно его назвал. Всё остальное (сеть,
 *  таймаут, 5xx, 2xx без контракта) — неизвестная доставка. */
function failureStatus(response, data) {
  if (!response) return 'unknown';
  if (response.status === 422 && data && typeof data === 'object' && data.fields && typeof data.fields === 'object') {
    return 'failed';
  }
  if (response.status === 400 || response.status === 403 || response.status === 429) return 'failed';
  return 'unknown';
}

async function sendMessage(text, clientId, wishTime) {
  if (state.sending) return;

  if (!apiReady) {
    // Конфиг не прочитан — ни запроса, ни фальшивого «отправлено».
    setUserStatus(clientId, 'failed');
    addSendError(clientId, text, null, null);
    return;
  }

  state.sending = true;
  updateComposer();
  showTyping();

  // Тело замораживается на первый заход: явный повтор после ошибки обязан уйти
  // с тем же client_message_id, текстом, страницей, токеном и wish_time.
  let body = drafts.get(clientId);
  if (!body) {
    body = {
      message: text,
      client_message_id: clientId,
      page: window.location.pathname.slice(0, 300),
      consent_version: CONSENT_VERSION,
    };
    if (state.token) body.chat_token = state.token;
    if (typeof wishTime === 'string' && wishTime !== '') body.wish_time = wishTime;
    drafts.set(clientId, body);
  }
  const sentToken = state.token;

  let response = null;
  let data = null;
  try {
    ({ response, data } = await postChat(body));
  } finally {
    // Висящий «печатает…» и заблокированная кнопка — дефект, а не состояние.
    state.sending = false;
    updateComposer();
    hideTyping();
  }

  // Поздний ответ прошлой сессии не должен трогать новый диалог.
  if (sentToken && state.token && sentToken !== state.token) return;

  if (response && response.status === 200 && validChatResponse(data)) {
    drafts.delete(clientId);
    applyServerData(data);
    setUserStatus(clientId, 'sent');
    if (typeof wishTime === 'string' && wishTime !== '') {
      state.flags.wishTime = wishTime;
      state.flags.wishPending = '';
      storageSet(sessionStorage, KEYS.flags, JSON.stringify(state.flags));
      updateExtra();
    }
    if (looksLikePhone(text)) {
      state.phoneSent = true;
      updateAskPhone();
      ui.input.placeholder = INPUT_PLACEHOLDER;
    }
    return;
  }

  // Неизвестный чат: сервер обычно сам начинает новый, но если токен
  // забракован валидацией — забываем его, чтобы повтор создал новый диалог.
  if (response && response.status === 422 && data && data.fields && data.fields.chat_token) {
    forgetChatSession();
  }

  // Черновик и исходный пузырь остаются: повтор отправит ровно то же самое.
  setUserStatus(clientId, failureStatus(response, data));
  if (typeof wishTime === 'string' && wishTime !== '') {
    // Сервер время не подтвердил — не показываем его как сохранённое.
    state.flags.wishPending = '';
    updateExtra();
  }
  addSendError(clientId, text, response, data);
}

/**
 * last_id только растёт: запоздавший ответ опроса не должен откатить его назад.
 */
function updateLastId(value) {
  if (value === null || value === undefined) return;
  const next = String(value);
  if (!/^\d+$/.test(next)) return;

  const current = /^\d+$/.test(state.lastId) ? BigInt(state.lastId) : -1n;
  if (BigInt(next) <= current) return;

  state.lastId = next;
  storageSet(localStorage, KEYS.lastId, next);
}

function applyServerData(data) {
  if (typeof data.chat_token === 'string' && data.chat_token) {
    state.token = data.chat_token;
    storageSet(localStorage, KEYS.token, state.token);
  }
  applyFlags(data);
  const { invalid, lastId } = applyMessages(data.messages);
  // Курсор — только после разбора: непоказанное сообщение не должно остаться
  // позади курсора.
  updateLastId(invalid > 0 ? lastId : data.last_id);
  schedulePoll();
}

// ---------------------------------------------------------------------------
// опрос обновлений
// ---------------------------------------------------------------------------

function isPollingAllowed() {
  return state.open && document.visibilityState === 'visible' && state.token !== '';
}

function stopPolling() {
  if (state.pollTimer) {
    clearTimeout(state.pollTimer);
    state.pollTimer = 0;
  }
}

function schedulePoll() {
  stopPolling();
  if (!isPollingAllowed()) return;
  state.pollTimer = window.setTimeout(pollTick, POLL_INTERVAL_MS);
}

async function pollUpdates() {
  const token = state.token;
  const after = state.lastId || '0';
  if (!token || !apiReady) return;

  const url = `${API_BASE}/chat/updates?chat_token=${encodeURIComponent(token)}&after=${encodeURIComponent(after)}`;

  let response = null;
  let data = null;
  try {
    response = await fetch(url, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
    });
    data = await response.json().catch(() => null);
  } catch {
    return; // сеть пропала — следующий тик попробует снова, сессия не меняется
  }

  // Ответ устарел: пока он шёл, диалог сменился или курсор уехал вперёд.
  if (token !== state.token) return;

  // Сброс сессии — только по настоящему контрактному 404 chat_not_found.
  if (response.status === 404 && data && data.error === 'chat_not_found') {
    forgetChatSession();
    addSystemNotice(CHAT_RESET_NOTICE);
    return;
  }

  // Контракт опроса — ровно 200: прочие 2xx подтверждением не считаются.
  if (response.status !== 200 || !validChatResponse(data)) return;

  if (data.chat_token !== state.token) {
    state.token = data.chat_token;
    storageSet(localStorage, KEYS.token, state.token);
  }
  applyFlags(data);
  const { invalid, lastId } = applyMessages(data.messages);
  updateLastId(invalid > 0 ? lastId : data.last_id);
}

async function pollTick() {
  state.pollTimer = 0;
  if (!isPollingAllowed()) return;
  if (!state.sending) await pollUpdates();
  // Пока шёл запрос, панель могли закрыть — schedulePoll это проверит.
  schedulePoll();
}

function forgetChatSession() {
  state.token = '';
  state.lastId = '';
  storageSet(localStorage, KEYS.token, null);
  storageSet(localStorage, KEYS.lastId, null);
  schedulePoll(); // токена нет — опрос остановится
}

// ---------------------------------------------------------------------------
// панель
// ---------------------------------------------------------------------------

/** Всё, что можно нажать в открытой панели, — для ловушки Tab. */
function focusableInPanel() {
  if (!ui || !ui.panel) return [];
  const selector =
    'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), ' +
    'select:not([disabled]), [tabindex]:not([tabindex="-1"])';
  return [...ui.panel.querySelectorAll(selector)].filter(
    (el) => !el.hidden && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden',
  );
}

function trapFocus(event) {
  if (event.key !== 'Tab') return;
  const items = focusableInPanel();
  if (items.length < 2) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus({ preventScroll: true });
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus({ preventScroll: true });
  }
}

/**
 * Фокус на переписке: фон гаснет и размывается, страница становится inert,
 * Tab ходит только по панели. На закрытии возвращаем ровно прежнее состояние.
 */
function setFocusMode(on) {
  if (!ui || !ui.backdrop) return;
  const { backdrop, panel } = ui;

  if (on) {
    state.prevInert = [];
    for (const el of document.body.children) {
      if (el === ui.root || el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'LINK') continue;
      state.prevInert.push([el, el.inert]);
      el.inert = true;
    }
    panel.setAttribute('aria-modal', 'true');
    document.documentElement.classList.add('chat-focus');
    backdrop.hidden = false;
    requestAnimationFrame(() => {
      if (state.open) backdrop.classList.add('is-on');
    });
    return;
  }

  backdrop.classList.remove('is-on');
  window.setTimeout(() => {
    if (!state.open) backdrop.hidden = true;
  }, 240);
  panel.removeAttribute('aria-modal');
  document.documentElement.classList.remove('chat-focus');
  for (const [el, prev] of state.prevInert) {
    if (el.isConnected) el.inert = prev;
  }
  state.prevInert = [];
}

function openPanel() {
  if (state.open) return;
  state.open = true;
  state.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  ui.panel.hidden = false;
  ui.root.classList.add('is-open');
  ui.toggle.setAttribute('aria-expanded', 'true');
  syncDoors(true);
  setFocusMode(true);
  updateSubtitle();
  updateAskPhone();
  resizeInput();
  scrollLogToEnd();
  // Открытие считается один раз за открытие: openPanel выходит на повторе,
  // поэтому chat_open не дублируется ни вторым кликом, ни другим входом.
  sendEvent('chat_open', state.openSource || 'launcher');
  // Свежие флаги (телефон, привязка, ссылки) — сразу, а не через 5 секунд.
  if (state.token) void pollUpdates();
  schedulePoll();
  ui.input.focus({ preventScroll: true });
  scheduleViewportSync();
}

function closePanel() {
  if (!state.open) return;
  state.open = false;
  ui.panel.hidden = true;
  ui.root.classList.remove('is-open');
  ui.toggle.setAttribute('aria-expanded', 'false');
  syncDoors(false);
  setFocusMode(false);
  stopPolling();
  const target =
    state.opener && state.opener.isConnected && state.opener.offsetParent !== null ? state.opener : ui.toggle;
  target.focus({ preventScroll: true });
  state.opener = null;
  syncChatViewport();
}

/** Все входы в чат (hero, блок, кнопка) говорят скринридеру одно состояние. */
function syncDoors(expanded) {
  const doors = document.querySelectorAll('[data-chat-open]');
  for (const door of doors) door.setAttribute('aria-expanded', String(expanded));
}

/**
 * Открыть чат из конкретного входа. Вызывается из chat-mount.js после первого
 * клика по hero/блоку/чипу и из своей кнопки при обычном открытии.
 *
 * source — метка входа (hero, block, launcher) или slug чипа;
 * presetSlug — ключ PRESETS, если открыли чипом.
 *
 * Повторный клик по тому же входу при уже открытой панели не отправляет ни
 * события, ни сообщения: человек не должен видеть два одинаковых вопроса в
 * ленте из-за двойного нажатия.
 */
export function openChatEntry(source, presetSlug) {
  if (!ui) return;

  const slug = String(presetSlug || '').trim();
  const presetText = Object.prototype.hasOwnProperty.call(PRESETS, slug) ? PRESETS[slug] : '';
  const src = String(source || '').split('?')[0].trim() || (presetText ? slug : 'block');

  if (!state.open) {
    state.openSource = src;
    sendEvent('chat_entry_click', src);
    openPanel(); // сам отправит chat_open с этим источником
  } else if (state.openSource === src) {
    return; // тот же вход, панель уже открыта — ничего не считаем и не шлём
  } else {
    // Другой вход при открытой панели: клик считаем, chat_open не повторяем.
    sendEvent('chat_entry_click', src);
  }

  if (presetText) sendPresetOnce(slug, presetText);
}

/** Сообщение чипа уходит один раз за сессию страницы и без второго «пузыря». */
function sendPresetOnce(slug, text) {
  if (state.sentPresets.has(slug)) return;
  if (!ui || !ui.input) return;
  if (!apiReady) return; // чат без API: панель уже показывает телефон, пузырь не рисуем

  // Пока не ушёл прошлый ответ — не блокируем кнопку молча: кладём текст в поле.
  if (state.sending) {
    ui.input.value = text;
    resizeInput();
    ui.input.focus({ preventScroll: true });
    return;
  }

  state.sentPresets.add(slug);
  // Ситуация считается тогда, когда вопрос реально ушёл: клик по чипу при
  // открытой панели (повтор) не должен раздувать метрику.
  sendEvent('chat_situation', slug);
  const clientId = makeClientMessageId();
  appendUserMessage(text, clientId);
  void sendMessage(text, clientId);
}

function resizeInput() {
  if (!ui) return;
  if (!state.open) {
    // Панель скрыта: высоту посчитаем при открытии.
    ui.input.style.height = '';
    return;
  }
  ui.input.style.height = 'auto';
  ui.input.style.height = `${Math.min(ui.input.scrollHeight || 0, 132)}px`;
}

// ---------------------------------------------------------------------------
// ввод
// ---------------------------------------------------------------------------

function submitComposer() {
  if (state.sending || !apiReady) return;

  const text = ui.input.value.replace(/\r\n/g, '\n').trim();
  if (text === '') return;

  const message = text.slice(0, 1000);
  const clientId = makeClientMessageId();

  ui.input.value = '';
  resizeInput();
  appendUserMessage(message, clientId);
  void sendMessage(message, clientId);
}

// ---------------------------------------------------------------------------
// инициализация
// ---------------------------------------------------------------------------

function restoreHistory() {
  const raw = storageGet(sessionStorage, KEYS.history);
  let items = [];
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      items = [];
    }
  }

  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue;
    if (!['bot', 'staff', 'user', 'system'].includes(entry.author)) continue;
    if (typeof entry.text !== 'string' || typeof entry.key !== 'string') continue;
    if (state.seen.has(entry.key)) continue;

    const item = { key: entry.key, author: entry.author, text: entry.text };
    if (entry.author === 'user') {
      item.status = entry.status === 'sent' ? 'sent' : entry.status === 'failed' ? 'failed' : 'unknown';
    }
    state.seen.add(item.key);
    state.messages.push(item);
    ui.log.append(buildMessageNode(item));
  }

  if (state.messages.length === 0) addGreeting();
  state.phoneSent = state.messages.some(
    // Только серверно подтверждённый номер: иначе баннер «телефон отправлен»
    // врёт после перезагрузки.
    (item) => item.author === 'user' && item.status === 'sent' && looksLikePhone(item.text),
  );
}

function loadFlags() {
  const raw = storageGet(sessionStorage, KEYS.flags);
  if (!raw) return;
  try {
    const flags = JSON.parse(raw);
    if (!flags || typeof flags !== 'object') return;
    if (typeof flags.askPhone === 'boolean') state.flags.askPhone = flags.askPhone;
    if (typeof flags.operator === 'boolean') state.flags.operator = flags.operator;
    if (typeof flags.workingNow === 'boolean') state.flags.workingNow = flags.workingNow;
  } catch {
    // битое значение — начинаем с состояния по умолчанию
  }
}

function wireEvents() {
  ui.toggle.addEventListener('click', () => {
    if (state.open) closePanel();
    else openChatEntry('launcher');
  });

  ui.panel.addEventListener('keydown', trapFocus);

  // Клавиатура меняет visualViewport (resize) и может подскроллить его (scroll);
  // focusin/focusout ловят сжатие layout при interactive-widget=resizes-content,
  // где сам visualViewport меняется не всегда.
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', scheduleViewportSync);
    window.visualViewport.addEventListener('scroll', scheduleViewportSync);
  }
  window.addEventListener('resize', scheduleViewportSync);
  ui.panel.addEventListener('focusin', scheduleViewportSync);
  ui.panel.addEventListener('focusout', scheduleViewportSync);

  ui.close.addEventListener('click', () => {
    closePanel();
  });

  ui.form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitComposer();
  });

  ui.input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (state.sending) return;
    submitComposer();
  });

  ui.input.addEventListener('input', () => {
    resizeInput();
  });

  ui.askPhoneBtn.addEventListener('click', () => {
    ui.input.placeholder = PHONE_PLACEHOLDER;
    ui.input.focus({ preventScroll: true });
  });

  // Telegram: обычная ссылка открывает бота в новой вкладке. Выбор канала уходит
  // на сервер отдельным запросом; привязка (linked) остаётся серверным фактом —
  // по клику мы её не выставляем и «переписка перенесена» не обещаем.
  if (ui.chanTg && ui.chanMax) {
  ui.chanTg.addEventListener('click', () => {
    if (!state.continue || !state.continue.telegram_url) return;
    addSystemNotice('Открываю Telegram. Нажмите Start в боте, чтобы продолжить там.');
    void recordChannel('telegram').then((status) => {
      showExtraNote(channelNote(status, 'Telegram'));
    });
  });

  ui.chanMax.addEventListener('click', () => {
    const url = state.continue && state.continue.max_url;
    if (url) {
      window.open(url, '_blank', 'noopener');
      addSystemNotice('Открываю MAX. Нажмите Start в боте, чтобы продолжить там.');
      void recordChannel('max').then((status) => {
        showExtraNote(channelNote(status, 'MAX'));
      });
      return;
    }
    showExtraNote('MAX пока подключаем. Ответим здесь — или продолжим в Telegram.');
  });

  ui.whenOpen.addEventListener('click', openWishTime);
  ui.whenSave.addEventListener('click', submitWishTime);
  ui.whenInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    submitWishTime();
  });
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.open) {
      event.stopPropagation();
      closePanel();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!state.open) return;
    if (document.visibilityState === 'visible') schedulePoll();
    else stopPolling();
  });
}

/**
 * Адрес API из site-config.json: на статическом хостинге (домен клиента)
 * относительный /api/abs/v1 уходит в 404 GitHub Pages — чат показывал
 * «не отправлено» и просил позвонить. Конфиг обязан дать пригодный адрес;
 * если нет — чат честно недоступен, а не шлёт в пустоту.
 */
function trustedBase(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return '';
  // Относительный путь — только явно согласованный same-origin прокси.
  if (/^\//.test(value)) {
    const clean = value.replace(/\/+$/, '');
    return clean === PROXY_BASE ? clean : '';
  }
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return '';
    return url.href.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

async function resolveApiBase() {
  const card = document.getElementById('lead-card');
  const cfgUrl = (card && card.dataset.config) || 'site-config.json';
  let cfg = null;
  try {
    const res = await fetch(cfgUrl, { cache: 'no-store', redirect: 'error' });
    if (!res.ok) return false;
    cfg = await res.json();
  } catch {
    return false;
  }
  if (!cfg || cfg.lead_mode !== 'api') return false;
  const base = trustedBase(cfg.api_base);
  if (!base) return false;
  // Конфиг обещает API — но шлём POST только после пробы публичного read-only
  // GET /prices. JSON-ответ слоя (даже 4xx/5xx maintenance) значит «API есть»:
  // чат сам честно покажет ошибку доставки. Полное отключение чата из-за
  // больного прайса отнимало бы рабочий канал у живого /chat.
  if (!(await probeApi(base))) return false;
  API_BASE = base;
  EVENT_URL = `${base}/event`;
  apiReady = true;
  return true;
}

async function probeApi(base) {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS) : null;
  try {
    const init = {
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      headers: { accept: 'application/json' },
    };
    if (ctrl) init.signal = ctrl.signal;
    const res = await fetch(`${base}/prices`, init);
    const ct = (res.headers && res.headers.get('content-type')) || '';
    if (!/application\/json/i.test(ct)) return false;
    const data = await res.json().catch(() => null);
    return Boolean(data && typeof data === 'object');
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Подключает виджет к разметке страницы. Вызывается один раз из app.js.
 */
export async function initChat() {
  const root = byId('chat-widget');
  if (!root) return;

  // Пока конфиг не прочитан, чат не открываем на отправку: адрес API уточняется
  // один раз за загрузку страницы (тот же site-config.json, что у формы заявки).
  apiReady = await resolveApiBase();

  ui = {
    root,
    panel: byId('chat-panel'),
    toggle: byId('chat-toggle'),
    close: byId('chat-close'),
    log: byId('chat-log'),
    subtitle: byId('chat-subtitle'),
    askPhone: byId('chat-ask-phone'),
    askPhoneBtn: byId('chat-ask-phone-btn'),
    extra: byId('chat-extra'),
    chanBox: document.querySelector('.chat-extra-chan'),
    chanTg: byId('chat-chan-tg'),
    chanMax: byId('chat-chan-max'),
    chanSoon: byId('chat-chan-soon'),
    whenOpen: byId('chat-when-open'),
    whenSaved: byId('chat-when-saved'),
    whenRow: byId('chat-when-row'),
    whenInput: byId('chat-when-input'),
    whenSave: byId('chat-when-save'),
    extraNote: byId('chat-extra-note'),
    form: byId('chat-form'),
    input: byId('chat-input'),
    send: byId('chat-send'),
    typing: null,
  };
  if (!ui.panel || !ui.toggle || !ui.log || !ui.form || !ui.input || !ui.send) return;

  // Завеса создаётся здесь, а не в разметке: чат остаётся самодостаточным
  // компонентом, страницу можно менять без правки HTML.
  const backdrop = document.createElement('div');
  backdrop.className = 'chat-backdrop';
  backdrop.hidden = true;
  backdrop.setAttribute('aria-hidden', 'true');
  backdrop.addEventListener('click', closePanel);
  root.prepend(backdrop);
  ui.backdrop = backdrop;

  // Битые значения из прошлых версий не должны ломать первый запрос.
  const storedToken = storageGet(localStorage, KEYS.token) || '';
  state.token = /^[A-Za-z0-9_-]{20,64}$/.test(storedToken) ? storedToken : '';
  const storedLastId = storageGet(localStorage, KEYS.lastId) || '';
  state.lastId = /^\d+$/.test(storedLastId) ? storedLastId : '';

  if (!state.token) {
    // Токен негодный — диалога нет, его last_id тоже не нужен.
    state.lastId = '';
    if (storedToken) storageSet(localStorage, KEYS.token, null);
    if (storedLastId) storageSet(localStorage, KEYS.lastId, null);
  } else if (!state.lastId && storedLastId) {
    storageSet(localStorage, KEYS.lastId, null);
  }

  loadFlags();
  restoreHistory();
  updateSubtitle();
  updateAskPhone();
  updateComposer();
  resizeInput();

  wireEvents();
  if (!apiReady) markUnavailable();
}

/** API не настроен: панель открывается, но отправки нет — только телефон. */
function markUnavailable() {
  if (!ui) return;
  ui.input.disabled = true;
  ui.input.placeholder = 'Чат недоступен — позвоните';
  ui.send.disabled = true;
  ui.form.setAttribute('aria-disabled', 'true');
  addSystemNotice(CHAT_UNAVAILABLE);
}
