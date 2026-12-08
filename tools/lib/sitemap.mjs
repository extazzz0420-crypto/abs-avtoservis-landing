// sitemap.mjs — сверка настоящего sitemap.xml с тем, что сайт реально публикует.
//
// Зачем: аудит раньше сверял canonical только со списком index_pages из конфига.
// То есть проверял намерение, а не файл, который уходит в поиск. Ошибки самого
// sitemap.xml (чужой хост, ?utm=, дубль адреса, страница-переезд, адрес которого
// нет в дереве) при этом не видел никто.
//
// Здесь четыре вещи:
//   1) структурная проверка XML: обрезанный файл, нарушенная вложенность,
//      незакрытый комментарий, второй корень, мусор внутри <url>, <url> без <loc>;
//   2) разбор карты БЕЗ внешних зависимостей и без ложных адресов: <loc> внутри
//      <!-- … --> не считается адресом карты;
//   3) правила адресов: только индексируемые страницы сайта, ровно один раз, без
//      query/hash (в том числе пустых «?» и «#»), без логина, на своём хосте,
//      каждая ссылка ведёт на существующую страницу;
//   4) поиск дублей canonical между страницами — две страницы с одним canonical
//      означают, что одна из них выпадет из индекса.
//
// Контракт АБС (см. docs/SITEMAP-CONTRACT.md): сайт публикует РОВНО ОДНУ карту
// вида <urlset>. <sitemapindex> стандартом Sitemap допускается, но проект его
// сознательно не поддерживает: страниц мало, вторая карта ничего не даёт, а
// лишний уровень вложенности — лишний способ сломать обход. Это ограничение
// контракта проекта, а не ограничение стандарта.

import { expectedCanonicalPath } from './canonical.mjs';

/** Элементы, которые по контракту АБС допустимы внутри <url>. */
const URL_CHILDREN = new Set(['loc', 'lastmod', 'changefreq', 'priority']);

/** Убрать XML-комментарии: <loc> внутри комментария — не адрес карты. */
export function stripXmlComments(xml) {
  return String(xml ?? '').replace(/<!--[\s\S]*?-->/g, '');
}

/** Имя элемента без namespace-префикса, в нижнем регистре. */
const bare = (name) => String(name).split(':').pop().toLowerCase();

/**
 * Разбор в дерево с проверкой вложенности. Возвращает корневые узлы и проблемы.
 * Своя реализация вместо XML-парсера: ноль зависимостей и предсказуемые сообщения.
 */
function parseTree(raw) {
  const problems = [];
  const text = raw.replace(/^\uFEFF/, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const roots = [];
  const stack = [];
  const tagRe = /<(\/?)([A-Za-z_][\w.:-]*)([^>]*?)(\/?)>/g;
  let last = 0;
  let m;

  const addText = (chunk) => {
    if (!chunk) return;
    if (chunk.includes('<')) {
      problems.push('sitemap.xml: незакрытая «<» в тексте — XML повреждён');
      return;
    }
    const top = stack[stack.length - 1];
    if (top) top.text += chunk;
    else if (chunk.trim()) problems.push(`sitemap.xml: текст вне элементов («${chunk.trim().slice(0, 30)}») — XML повреждён`);
  };

  while ((m = tagRe.exec(text))) {
    addText(text.slice(last, m.index));
    last = tagRe.lastIndex;
    const [, closing, name, attrs, selfClose] = m;

    if (!closing) {
      if (attrs.trim() && !/^\s/.test(attrs)) {
        problems.push(`sitemap.xml: <${name}> — атрибуты без пробела после имени тега`);
      }
      for (const q of ['"', "'"]) {
        const n = attrs.split(q).length - 1;
        if (n % 2 !== 0) problems.push(`sitemap.xml: <${name}> — кавычка в атрибутах не закрыта`);
      }
      const node = { name, children: [], text: '' };
      if (stack.length) stack[stack.length - 1].children.push(node);
      else roots.push(node);
      if (selfClose !== '/') stack.push(node);
      continue;
    }

    // Закрывающий тег не может нести атрибуты: `</urlset invalid>` — синтаксическая
    // ошибка, её надо назвать до проверки адресов, а не глотать.
    if (attrs.trim()) {
      problems.push(`sitemap.xml: закрывающий тег </${name}${attrs}> с лишними символами — XML некорректен`);
    }
    // Закрывающий тег: либо закрывает верхний элемент, либо (при расхождении)
    // закрывает ближайший одноимённый — с явной ошибкой. Молча глотать нельзя.
    const names = stack.map((n) => n.name);
    const idx = names.lastIndexOf(name);
    if (idx === -1) {
      problems.push(`sitemap.xml: лишний закрывающий тег </${name}>`);
    } else {
      if (idx !== stack.length - 1) {
        problems.push(`sitemap.xml: ожидался </${stack[stack.length - 1].name}>, а встретился </${name}> — нарушена вложенность`);
      }
      stack.length = idx;
    }
  }
  addText(text.slice(last));
  for (const node of stack) {
    if (bare(node.name) === 'urlset') problems.push('sitemap.xml: нет закрывающего </urlset> — XML обрезан');
    else problems.push(`sitemap.xml: не закрыт <${node.name}> — XML обрезан или повреждён`);
  }
  return { roots, problems };
}

/**
 * Структурные проблемы sitemap.xml и проверка контракта «одна карта <urlset>».
 * Пустой список — файл разбирается и соответствует контракту.
 */
export function sitemapXmlProblems(xml) {
  const raw = String(xml ?? '');
  const problems = [];

  const commentOpens = (raw.match(/<!--/g) || []).length;
  const commentCloses = (raw.match(/-->/g) || []).length;
  if (commentOpens !== commentCloses) problems.push('sitemap.xml: комментарий <!-- не закрыт — XML повреждён');

  // Комментарии вырезаем до разбора: <loc> в комментарии — не адрес карты.
  const { roots, problems: treeProblems } = parseTree(stripXmlComments(raw));
  problems.push(...treeProblems);

  if (!roots.length) {
    problems.push('sitemap.xml: нет корневого элемента — это не карта сайта');
    return problems;
  }
  if (roots.length > 1) problems.push(`sitemap.xml: корневых элементов ${roots.length}, а карта должна быть одна`);

  const root = roots[0];
  if (bare(root.name) !== 'urlset') {
    problems.push(
      `sitemap.xml: корень — <${root.name}>, а нужен <urlset> (контракт АБС: сайт публикует одну карту адресов; <sitemapindex> стандарт Sitemap допускает, но проект его сознательно не поддерживает — см. docs/SITEMAP-CONTRACT.md)`,
    );
    return problems;
  }
  if (root.text.trim()) problems.push(`sitemap.xml: текст внутри <urlset> («${root.text.trim().slice(0, 30)}») — так карта не выглядит`);

  for (const child of root.children) {
    if (bare(child.name) !== 'url') {
      problems.push(`sitemap.xml: внутри <urlset> элемент <${child.name}> — допускаются только <url>`);
      continue;
    }
    const locs = child.children.filter((c) => bare(c.name) === 'loc');
    if (locs.length === 0) problems.push('sitemap.xml: <url> без <loc> — адрес не указан');
    if (locs.length > 1) problems.push(`sitemap.xml: в одном <url> ${locs.length} элемента <loc> — адрес должен быть один`);
    for (const loc of locs) {
      if (!loc.text.trim()) problems.push('sitemap.xml: пустой <loc> — адрес не указан');
      if (loc.children.length) problems.push('sitemap.xml: внутри <loc> есть элементы — адрес должен быть текстом');
    }
    for (const c of child.children) {
      const n = bare(c.name);
      if (n === 'loc') continue;
      // Расширения вида image:image / xhtml:link оставляем: это не мусор.
      if (!c.name.includes(':') && !URL_CHILDREN.has(n)) {
        problems.push(`sitemap.xml: в <url> неизвестный элемент <${c.name}> — контракт АБС его не допускает`);
      }
    }
  }
  return problems;
}

/**
 * Достать адреса карты: только <loc> внутри <url>, без комментариев.
 * Возвращает список адресов как есть (в порядке файла).
 */
export function parseSitemap(xml) {
  const text = stripXmlComments(xml);
  const locs = [];
  for (const url of text.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url>/gi)) {
    for (const m of url[1].matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc>/gi)) {
      const value = m[1].trim();
      if (value) locs.push(value);
    }
  }
  return locs;
}

/**
 * Что не так с sitemap.xml относительно дерева сайта и конфига.
 * @param {object} o
 * @param {string} o.xml            — содержимое sitemap.xml
 * @param {string|null} o.base      — адрес сайта (https://домен)
 * @param {string[]} o.pages        — все HTML-страницы сайта (пути от корня)
 * @param {string[]} o.indexPages   — страницы, которые должны индексироваться
 * @param {string[]} o.redirectPages— страницы-переезды (meta refresh)
 * @returns {string[]} список проблем человеческим языком; пусто — всё сходится.
 */
export function sitemapProblems({ xml, base, pages, indexPages, redirectPages = [] }) {
  const raw = String(xml ?? '');
  // Пустой файл — не «нечего проверять», а провал: поиск получит пустую карту.
  if (!raw.trim()) return ['sitemap.xml пуст (0 байт) — поиску нечего обходить, а файл опубликован'];

  // Если структура битая, выводы по отдельным адресам недостоверны: сначала XML.
  const structural = sitemapXmlProblems(raw);
  if (structural.length) return structural;

  const locs = parseSitemap(raw);
  if (!locs.length) return ['sitemap.xml: ни одного <loc> — карта пустая'];

  const problems = [];
  // путь → страница сайта, чтобы понимать, куда ведёт адрес карты
  const pageByPath = new Map(pages.map((p) => [expectedCanonicalPath(p), p]));
  const indexSet = new Set(indexPages);
  const redirectSet = new Set(redirectPages);
  const seen = new Map();

  for (const loc of locs) {
    const text = String(loc);
    let url;
    try {
      url = new URL(text);
    } catch {
      problems.push(`sitemap.xml: адрес не разбирается (${text.slice(0, 80)})`);
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) problems.push(`sitemap.xml: ${text} — не http(s)`);
    if (url.username || url.password) problems.push(`sitemap.xml: ${text} — логин/пароль в адресе`);
    // Разделители смотрим по исходной строке: new URL('…/?') даёт search='',
    // то есть пустой «?» и пустой «#» разбор молча съедает.
    if (text.includes('?')) {
      problems.push(url.search
        ? `sitemap.xml: ${text} — параметры запроса (?…) в карте сайта не нужны`
        : `sitemap.xml: ${text} — пустой «?» в адресе: параметров запроса нет, разделитель лишний`);
    }
    if (text.includes('#')) {
      problems.push(url.hash
        ? `sitemap.xml: ${text} — фрагмент #… в карте сайта не нужен`
        : `sitemap.xml: ${text} — пустой «#» в адресе: фрагмента нет, разделитель лишний`);
    }
    if (base) {
      let baseOrigin = null;
      try {
        baseOrigin = new URL(base).origin;
      } catch {
        baseOrigin = null;
      }
      if (baseOrigin && url.origin !== baseOrigin) {
        problems.push(`sitemap.xml: ${text} — чужой хост, ожидался ${base}`);
      }
    }
    const norm = `${url.origin}${url.pathname}`;
    if (seen.has(norm)) problems.push(`sitemap.xml: адрес ${url.pathname} повторяется — дубль в карте`);
    seen.set(norm, text);

    const page = pageByPath.get(url.pathname);
    if (!page) {
      problems.push(`sitemap.xml: ${url.pathname} — такой страницы в дереве нет (битая ссылка в карте)`);
      continue;
    }
    if (redirectSet.has(page)) {
      problems.push(`sitemap.xml: ${page} — страница-переезд (meta refresh), в карте ей места нет`);
      continue;
    }
    if (!indexSet.has(page)) {
      problems.push(`sitemap.xml: ${page} — служебная страница вне index_pages, в карту не входит`);
    }
  }

  for (const page of indexPages) {
    const path = expectedCanonicalPath(page);
    const hit = locs.some((loc) => {
      try {
        return new URL(loc).pathname === path;
      } catch {
        return false;
      }
    });
    if (!hit) problems.push(`sitemap.xml: нет индексируемой страницы ${page} (${path})`);
  }
  return problems;
}

/**
 * Дубли canonical: один и тот же адрес заявлен двумя разными страницами.
 * @param {{page: string, href?: string, issue?: string, redirect?: boolean}[]} rows
 * @returns {{href: string, pages: string[]}[]}
 */
export function duplicateCanonicals(rows) {
  const byHref = new Map();
  for (const r of rows) {
    // Переезд canonical не несёт, поэтому в дублях он не участвует.
    // Ошибку пути страницы не фильтруем: если две страницы заявили один адрес,
    // поиск увидит именно дубль, и это нужно сказать отдельной строкой.
    if (r.redirect || !r.href || r.href === '—') continue;
    let norm;
    try {
      const url = new URL(r.href);
      norm = `${url.origin}${url.pathname}`;
    } catch {
      continue;
    }
    if (!byHref.has(norm)) byHref.set(norm, []);
    byHref.get(norm).push(r.page);
  }
  return [...byHref.entries()]
    .filter(([, pages]) => pages.length > 1)
    .map(([href, pages]) => ({ href, pages }));
}
