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
//   2) разбор карты строгим XML-парсером: <loc> внутри <!-- … --> не считается
//      адресом карты, DTD и внешние сущности не разбираются вовсе, а любой DOCTYPE
//      отклоняется по событию парсера — даже без объявленных сущностей;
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
//
// Разбор — saxes (строгий XML, ISC): проверяет корректность документа по
// стандарту и не поддерживает DTD-сущности. Своя проверка по шаблонам этого не
// даёт: например `</urlset/>` и `</urlset invalid>` для шаблона неотличимы от
// нормального закрывающего тега, а для парсера это ошибка.

import { SaxesParser } from 'saxes';
import { expectedCanonicalPath } from './canonical.mjs';

/** Элементы, которые по контракту АБС допустимы внутри <url>. */
const URL_CHILDREN = new Set(['loc', 'lastmod', 'changefreq', 'priority']);

/** Имя элемента без namespace-префикса, в нижнем регистре. */
const bare = (name) => String(name).split(':').pop().toLowerCase();

// Сообщения saxes, которые переводит наш собственный разбор дерева: незакрытые
// элементы и второй корень называются по именам после разбора, а парсер знает
// только позицию в строке. «unexpected end» здесь СОЗНАТЕЛЬНО нет: парсер говорит
// им об оборванном комментарии, теге или объявлении, а дерево такой случай не
// видит вовсе (оборванная конструкция не даёт ни открытого, ни закрытого узла).
// Подавлять его — значит пропустить битый файл как корректный.
const HANDLED_BY_TREE = /documents may contain only one root|unclosed tag/i;

/** Позиция из сообщения парсера («3:47: …») и имя закрывающего тега в этой точке. */
function closingNameAt(raw, message) {
  const m = String(message).match(/^(\d+):(\d+)/);
  if (!m) return null;
  const line = String(raw).split(/\r\n|\r|\n/)[Number(m[1]) - 1];
  if (!line) return null;
  const before = line.slice(0, Number(m[2]) - 1);
  const open = before.lastIndexOf('<');
  if (open < 0) return null;
  const tag = line.slice(open).match(/^<\/\s*([A-Za-z_][\w.:-]*)/);
  return tag ? tag[1] : null;
}

/** Сообщение парсера → понятная причина на русском. */
function xmlProblemText(message) {
  if (/disallowed character in closing tag/i.test(message)) {
    return 'sitemap.xml: закрывающий тег с лишними символами («</urlset/>» или «</urlset invalid>») — XML некорректен';
  }
  if (/undefined entity/i.test(message)) {
    return 'sitemap.xml: сущность объявлена, но не определена — карте не нужны DTD и внешние сущности';
  }
  if (/unexpected end/i.test(message)) {
    return 'sitemap.xml: файл обрывается на незавершённой конструкции (комментарий, тег или объявление) — XML некорректен';
  }
  return `sitemap.xml: XML некорректен (${message.replace(/\s+/g, ' ')})`;
}

/**
 * Разбор в дерево строгим XML-парсером. Возвращает корневые узлы и проблемы.
 * Парсер сам сообщает о нарушении синтаксиса; вложенность, лишние закрывающие и
 * незакрытые элементы называются по именам из нашего стека.
 * @returns {{roots: {name: string, children: any[], text: string}[], problems: string[]}}
 */
function parseTree(raw) {
  const problems = [];
  const seen = new Set();
  const add = (text) => {
    if (!seen.has(text)) {
      seen.add(text);
      problems.push(text);
    }
  };

  const roots = [];
  const stack = [];
  // Имя последнего закрытого элемента: парсер закрывает «лишние» вложенные теги
  // сам и только потом сообщает об ошибке, поэтому «ожидался» — это последний
  // закрытый, а не текущая вершина стека.
  let lastClosed = null;
  const parser = new SaxesParser({ xmlns: false });

  const addText = (chunk) => {
    if (!chunk) return;
    const top = stack[stack.length - 1];
    if (top) top.text += chunk;
    else if (chunk.trim()) add(`sitemap.xml: текст вне элементов («${chunk.trim().slice(0, 30)}») — XML повреждён`);
  };

  parser.on('error', (e) => {
    if (HANDLED_BY_TREE.test(e.message)) return;
    // Парсер сообщает позицию, а не имя: закрывающий тег не на своём месте и
    // лишний закрывающий тег называем по имени из этой позиции.
    if (/unexpected close tag/i.test(e.message)) {
      const name = closingNameAt(raw, e.message);
      const expected = lastClosed || stack[stack.length - 1]?.name;
      add(name && expected
        ? `sitemap.xml: ожидался </${expected}>, а встретился </${name}> — нарушена вложенность`
        : `sitemap.xml: закрывающий тег не на месте — нарушена вложенность (${e.message.replace(/\s+/g, ' ')})`);
      return;
    }
    if (/unmatched closing tag/i.test(e.message)) {
      const name = (e.message.match(/unmatched closing tag:\s*([\w.:-]+?)\.?\s*$/i) || [])[1];
      add(`sitemap.xml: лишний закрывающий тег${name ? ` </${name}>` : ''}`);
      return;
    }
    add(xmlProblemText(e.message));
  });
  parser.on('doctype', () => {
    // DOCTYPE — не «лишний байт»: это вход в мир DTD и объявлений сущностей.
    // Ни карте адресов, ни нашему разбору он не нужен, поэтому отклоняем сам факт
    // объявления, даже если сущностей в нём нет и файл разбирается без ошибок.
    add('sitemap.xml: DOCTYPE не допускается — карта публикуется без DTD и объявлений сущностей');
  });
  parser.on('opentag', (tag) => {
    const node = { name: tag.name, children: [], text: '' };
    if (stack.length) stack[stack.length - 1].children.push(node);
    else roots.push(node);
    stack.push(node);
  });
  parser.on('closetag', (tag) => {
    lastClosed = tag.name;
    const names = stack.map((n) => n.name);
    const idx = names.lastIndexOf(tag.name);
    if (idx === -1) {
      add(`sitemap.xml: лишний закрывающий тег </${tag.name}>`);
      return;
    }
    if (idx !== stack.length - 1) {
      add(`sitemap.xml: ожидался </${stack[stack.length - 1].name}>, а встретился </${tag.name}> — нарушена вложенность`);
    }
    stack.length = idx;
  });
  parser.on('text', addText);
  parser.on('cdata', addText);

  try {
    parser.write(String(raw ?? '')).close();
  } catch (e) {
    add(`sitemap.xml: XML не разбирается (${String(e.message).replace(/\s+/g, ' ')})`);
  }

  for (const node of stack) {
    if (bare(node.name) === 'urlset') add('sitemap.xml: нет закрывающего </urlset> — XML обрезан');
    else add(`sitemap.xml: не закрыт <${node.name}> — XML обрезан или повреждён`);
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

  // Незакрытый комментарий парсер «доедает» до конца файла и сообщает только о
  // незакрытом корне. Причину надо назвать прямо, иначе чинить будут не то.
  const commentOpens = (raw.match(/<!--/g) || []).length;
  const commentCloses = (raw.match(/-->/g) || []).length;
  if (commentOpens !== commentCloses) problems.push('sitemap.xml: комментарий <!-- не закрыт — XML повреждён');

  const { roots, problems: treeProblems } = parseTree(raw);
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
  const { roots } = parseTree(xml);
  const locs = [];
  for (const root of roots) {
    if (bare(root.name) !== 'urlset') continue;
    for (const url of root.children) {
      if (bare(url.name) !== 'url') continue;
      for (const loc of url.children) {
        if (bare(loc.name) !== 'loc') continue;
        const value = loc.text.trim();
        if (value) locs.push(value);
      }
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
