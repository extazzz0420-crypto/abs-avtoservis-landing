// sitemap.mjs — сверка настоящего sitemap.xml с тем, что сайт реально публикует.
//
// Зачем: аудит раньше сверял canonical только со списком index_pages из конфига.
// То есть проверял намерение, а не файл, который уходит в поиск. Ошибки самого
// sitemap.xml (чужой хост, ?utm=, дубль адреса, страница-переезд, адрес которого
// нет в дереве) при этом не видел никто.
//
// Здесь три вещи:
//   1) разбор sitemap.xml без внешних зависимостей;
//   2) правила: только индексируемые страницы сайта, ровно один раз, без query/hash,
//      без логина в адресе, на своём хосте, каждая ссылка ведёт на существующую страницу;
//   3) поиск дублей canonical между страницами — две страницы с одним canonical
//      означают, что одна из них из индекса выпадет.

import { expectedCanonicalPath } from './canonical.mjs';

/** Достать <loc>…</loc> из sitemap.xml. Возвращает список адресов как есть. */
export function parseSitemap(xml) {
  const text = String(xml || '');
  const locs = [...text.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/gi)].map((m) => m[1].trim());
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
  const problems = [];
  const raw = String(xml ?? '');
  const locs = parseSitemap(raw);
  // Пустой файл — не «нечего проверять», а провал: поиск получит пустую карту,
  // а аудит раньше молчал, потому что пустая строка считалась «карты нет».
  if (!raw.trim()) {
    problems.push('sitemap.xml пуст (0 байт) — поиску нечего обходить, а файл опубликован');
    return problems;
  }
  // Корень проверяем разбором, а не подстрокой: `<document><urlset>…</urlset></document>`
  // содержит все нужные <loc>, но картой сайта не является.
  const rootName = (() => {
    const cleaned = raw.replace(/^\uFEFF/, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '').trim();
    const m = cleaned.match(/^<\s*([A-Za-z_][\w:.-]*)/);
    return m ? m[1].split(':').pop().toLowerCase() : '';
  })();
  if (rootName !== 'urlset') {
    problems.push(`sitemap.xml: корень — <${rootName || 'нет'}>, а нужен <urlset> — файл не является картой сайта`);
  } else if (!/<\/urlset>/i.test(raw)) {
    problems.push('sitemap.xml: нет закрывающего </urlset> — XML обрезан');
  }
  if (!locs.length) problems.push('sitemap.xml: ни одного <loc> — карта пустая');

  // путь → страница сайта, чтобы понимать, куда ведёт адрес карты
  const pageByPath = new Map(pages.map((p) => [expectedCanonicalPath(p), p]));
  const indexSet = new Set(indexPages);
  const redirectSet = new Set(redirectPages);
  const seen = new Map();

  for (const loc of locs) {
    let url;
    try {
      url = new URL(loc);
    } catch {
      problems.push(`sitemap.xml: адрес не разбирается (${loc.slice(0, 80)})`);
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) problems.push(`sitemap.xml: ${loc} — не http(s)`);
    if (url.username || url.password) problems.push(`sitemap.xml: ${loc} — логин/пароль в адресе`);
    if (url.search) problems.push(`sitemap.xml: ${loc} — параметры запроса (?…) в карте сайта не нужны`);
    if (url.hash) problems.push(`sitemap.xml: ${loc} — фрагмент #… в карте сайта не нужен`);
    if (base) {
      let baseOrigin = null;
      try {
        baseOrigin = new URL(base).origin;
      } catch {
        baseOrigin = null;
      }
      if (baseOrigin && url.origin !== baseOrigin) {
        problems.push(`sitemap.xml: ${loc} — чужой хост, ожидался ${base}`);
      }
    }
    const norm = `${url.origin}${url.pathname}`;
    if (seen.has(norm)) problems.push(`sitemap.xml: адрес ${url.pathname} повторяется — дубль в карте`);
    seen.set(norm, loc);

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
