/**
 * Минимальный DOM для регрессионных тестов form.js и chat.js.
 *
 * Зачем свой шим: у площадки нет npm-зависимостей, а проверять надо настоящие
 * файлы, а не переписанные копии логики. Шим поддерживает только то, что эти
 * два скрипта реально вызывают: id-реестр, dataset, classList, hidden/disabled,
 * append/replaceChildren, querySelector по data-key и заранее заданные списки.
 * Никакого HTML-парсинга: тесты сами описывают, какие элементы есть на странице.
 */

export class ClassList {
  constructor(el) {
    this.el = el;
  }
  _list() {
    return String(this.el.className || '').split(/\s+/).filter(Boolean);
  }
  _set(list) {
    this.el.className = list.join(' ');
  }
  add(...names) {
    const list = this._list();
    for (const name of names) if (!list.includes(name)) list.push(name);
    this._set(list);
  }
  remove(...names) {
    this._set(this._list().filter((name) => !names.includes(name)));
  }
  contains(name) {
    return this._list().includes(name);
  }
  toggle(name, force) {
    const on = force === undefined ? !this.contains(name) : Boolean(force);
    if (on) this.add(name);
    else this.remove(name);
    return on;
  }
}

export class FakeElement {
  constructor(tag = 'div', doc = null) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc;
    this.id = '';
    this.className = '';
    this.dataset = {};
    this.style = { setProperty() {}, removeProperty() {} };
    this.children = [];
    this.parentNode = null;
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = '';
    this.href = '';
    this.type = '';
    this.inert = false;
    this._text = '';
    this._attrs = new Map();
    this._listeners = new Map();
    this._qs = new Map();
    this._qsa = new Map();
    this.classList = new ClassList(this);
  }

  get offsetWidth() {
    return this.hidden ? 0 : 10;
  }
  get offsetParent() {
    return this.hidden ? null : this;
  }
  get isConnected() {
    return true;
  }
  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join('');
  }
  set textContent(value) {
    this._text = String(value ?? '');
    this.children = [];
  }
  get attributeText() {
    return this.textContent;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (node == null) continue;
      const item = typeof node === 'object' ? node : { textContent: String(node) };
      if (item.nodeType === 3) {
        this._text += item.textContent;
        continue;
      }
      item.parentNode = this;
      this.children.push(item);
    }
  }
  prepend(...nodes) {
    for (const node of nodes.reverse()) {
      node.parentNode = this;
      this.children.unshift(node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this._text = '';
    this.append(...nodes);
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }
  focus() {}
  blur() {}
  scrollIntoView() {}
  select() {}
  click() {
    this.emit('click', { target: this, preventDefault() {} });
  }
  closest(selector) {
    let node = this;
    while (node) {
      if (matches(node, selector)) return node;
      node = node.parentNode;
    }
    return null;
  }
  matches(selector) {
    return matches(this, selector);
  }

  setAttribute(name, value) {
    this._attrs.set(name, String(value));
    if (name === 'aria-expanded' || name === 'aria-pressed') this[name] = value;
  }
  getAttribute(name) {
    if (this._attrs.has(name)) return this._attrs.get(name);
    if (name === 'aria-expanded' || name === 'aria-pressed') return this[name] ?? null;
    return null;
  }
  removeAttribute(name) {
    this._attrs.delete(name);
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._listeners.get(type) || [];
    this._listeners.set(type, list.filter((item) => item !== fn));
  }
  emit(type, event = {}) {
    const base = { type, target: this, preventDefault() {}, stopPropagation() {}, ...event };
    for (const fn of this._listeners.get(type) || []) fn(base);
    return base;
  }

  setQuerySelector(selector, node) {
    this._qs.set(selector, node);
  }
  setQuerySelectorAll(selector, nodes) {
    this._qsa.set(selector, nodes);
  }
  querySelector(selector) {
    if (this._qs.has(selector)) return this._qs.get(selector);
    const key = /^\[data-key="(.+)"\]$/.exec(selector);
    if (key) return findDeep(this, (node) => node.dataset && node.dataset.key === key[1]);
    return null;
  }
  querySelectorAll(selector) {
    return this._qsa.get(selector) || [];
  }
  getBoundingClientRect() {
    return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
  }
}

function findDeep(root, predicate) {
  for (const child of root.children) {
    if (predicate(child)) return child;
    const hit = findDeep(child, predicate);
    if (hit) return hit;
  }
  return null;
}

function matches(node, selector) {
  const first = String(selector).split(',')[0].trim();
  if (first.startsWith('.')) return node.classList.contains(first.slice(1).split(/[.\s:[]/)[0]);
  if (first.startsWith('#')) return node.id === first.slice(1);
  if (first.startsWith('[')) {
    const attr = /^\[([\w-]+)(?:="([^"]*)")?\]/.exec(first);
    if (!attr) return false;
    const value = attr[1].startsWith('data-')
      ? node.dataset[attr[1].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())]
      : node.getAttribute(attr[1]);
    return attr[2] === undefined ? value !== undefined && value !== null : String(value) === attr[2];
  }
  return node.tagName === first.toUpperCase();
}

export class FakeStorage {
  constructor() {
    this.map = new Map();
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
}

export function response(data, status = 200, contentType = 'application/json') {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => contentType },
    json: async () => data,
    text: async () => (typeof data === 'string' ? data : JSON.stringify(data)),
  };
}

/**
 * Собирает окружение: document/window/fetch/storage. fetchRoute(url, init)
 * возвращает ответ или бросает — тест сам решает, что значит каждый адрес.
 * В calls попадает каждый вызов: url, method, body, redirect.
 */
export function createEnv({ url = 'https://abs.example/', fetchRoute } = {}) {
  const doc = new FakeElement('#document');
  doc.nodeType = 9;
  doc.documentElement = new FakeElement('html', doc);
  doc.documentElement.classList = new ClassList(doc.documentElement);
  doc.body = new FakeElement('body', doc);
  doc.createElement = (tag) => new FakeElement(tag, doc);
  doc.createTextNode = (text) => ({ nodeType: 3, textContent: String(text) });

  const ids = new Map();
  const registry = new Map();
  doc.getElementById = (id) => {
    if (!ids.has(id)) {
      const el = new FakeElement('div', doc);
      el.id = id;
      ids.set(id, el);
      doc.body.append(el);
    }
    return ids.get(id);
  };
  doc.querySelector = (selector) => registry.get(`q:${selector}`) || null;
  doc.querySelectorAll = (selector) => registry.get(`qa:${selector}`) || [];
  doc.register = (selector, node) => registry.set(`q:${selector}`, node);
  doc.registerAll = (selector, nodes) => registry.set(`qa:${selector}`, nodes);
  doc.ids = ids;
  doc.activeElement = doc.body;
  doc.visibilityState = 'visible';

  const calls = [];
  const fetchStub = async (target, init = {}) => {
    const call = {
      url: String(target),
      method: (init.method || 'GET').toUpperCase(),
      body: init.body ? JSON.parse(init.body) : null,
      redirect: init.redirect || 'follow',
      keepalive: Boolean(init.keepalive),
    };
    calls.push(call);
    if (!fetchRoute) return response({ ok: true });
    return fetchRoute(call.url, call);
  };

  const win = {
    location: new URL(url),
    document: doc,
    fetch: fetchStub,
    crypto: globalThis.crypto,
    localStorage: new FakeStorage(),
    sessionStorage: new FakeStorage(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    requestAnimationFrame: (fn) => setTimeout(() => fn(0), 0),
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ visibility: 'visible' }),
    navigator: { clipboard: null },
    innerHeight: 900,
    innerWidth: 1440,
    scrollY: 0,
    addEventListener() {},
  };
  win.window = win;
  win.self = win;
  win.parent = win;

  const apply = () => {
    globalThis.window = win;
    globalThis.document = doc;
    globalThis.location = win.location;
    globalThis.fetch = fetchStub;
    globalThis.localStorage = win.localStorage;
    globalThis.sessionStorage = win.sessionStorage;
    globalThis.requestAnimationFrame = win.requestAnimationFrame;
    globalThis.matchMedia = win.matchMedia;
    globalThis.getComputedStyle = win.getComputedStyle;
    globalThis.HTMLElement = FakeElement;
    globalThis.Node = FakeElement;
  };
  apply();

  return { doc, win, calls, ids, apply, response };
}

/** Дождаться цепочки промисов и нулевых таймеров (initMode, submit). */
export async function flush(times = 8) {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/**
 * Выполнить обычный (не модульный) скрипт площадки в свежем vm-контексте.
 *
 * Почему не import(): без package.json .js считается CommonJS, и динамический
 * import кэширует файл по пути — второй тест получал уже выполненный модуль и
 * новый документ не видел. vm даёт честный запуск исходника на каждый тест.
 */
export async function runClassicScript(file, env) {
  const { readFile } = await import('node:fs/promises');
  const vm = await import('node:vm');
  const source = await readFile(file, 'utf8');
  const sandbox = {
    document: env.doc,
    window: env.win,
    location: env.win.location,
    fetch: env.win.fetch,
    localStorage: env.win.localStorage,
    sessionStorage: env.win.sessionStorage,
    matchMedia: env.win.matchMedia,
    setTimeout,
    clearTimeout,
    AbortController,
    URL,
    URLSearchParams,
    crypto: globalThis.crypto,
    console,
    navigator: env.win.navigator,
    requestAnimationFrame: env.win.requestAnimationFrame,
    getComputedStyle: env.win.getComputedStyle,
    HTMLElement: FakeElement,
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: file });
  return sandbox;
}
