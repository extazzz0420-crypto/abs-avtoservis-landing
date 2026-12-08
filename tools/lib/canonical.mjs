// canonical.mjs — единственное место, где решается, какой путь страницы считается
// «своим» для rel=canonical и совпадает ли конкретная ссылка с этим путём.
//
// Зачем отдельный модуль: раньше путь для плоской страницы считался как
// путь её каталога, то есть для zapis.html получался '/./'. Корректный
// canonical (/zapis.html) при этом считался ошибкой, а мусорный (/./) — верным.
// Ошибка жила в двух местах (site-gate и правки-копии), поэтому правило вынесено
// в один файл и покрыто тестом tools/demo-errors/site-gate-canonical.test.mjs.
//
// Правило целиком: canonical — это абсолютный https-адрес ровно той страницы,
// без логина/пароля в адресе, без query и без фрагмента. Ссылка с ?utm=… или #top
// склеивает в поиске разные адреса одной страницы, а https://user:pass@host/
// вообще не должен попадать в разметку.
//
// Базовый домен (site-config.base_url) тоже проверяется: если в нём путь, query,
// фрагмент или логин, сверка хоста молча пропускалась — то есть гейт «проходил»
// на битом конфиге. Теперь это отдельная ошибка base_invalid.

/** Ожидаемый путь canonical для страницы сайта. */
export function expectedCanonicalPath(page) {
  const rel = String(page).replace(/\\/g, '/');
  if (rel === 'index.html') return '/';
  if (rel.endsWith('/index.html')) return '/' + rel.slice(0, -'index.html'.length);
  return '/' + rel;
}

/**
 * Что не так с базовым адресом сайта (site-config.base_url).
 * @returns {null|'base_unparsable'|'base_scheme'|'base_credentials'|'base_query'|'base_hash'|'base_path'}
 *   null — адрес пустой или это чистый origin; иначе причина, по которой сверять нельзя.
 */
export function baseIssue(base) {
  if (base === null || base === undefined || String(base).trim() === '') return null;
  const raw = String(base).trim();
  // Разделители проверяем по исходной строке: `new URL('https://x/?').search` равен '',
  // то есть пустой «?» и пустой «#» разбор молча съедает.
  if (raw.includes('?')) return 'base_query';
  if (raw.includes('#')) return 'base_hash';
  let url;
  try {
    url = new URL(raw);
  } catch {
    return 'base_unparsable';
  }
  if (!/^https?:$/.test(url.protocol)) return 'base_scheme';
  if (url.username || url.password) return 'base_credentials';
  // base_url — origin сайта. Путь в конце («/abs») означает раздел, а не сайт:
  // canonical тогда считался бы с префиксом, которого в конфиге нет.
  if (url.pathname !== '/') return 'base_path';
  return null;
}

/**
 * Что не так со ссылкой canonical.
 * @returns {null|'base_invalid'|'missing'|'relative'|'credentials'|'query'|'hash'|'path'|'host'}
 *   null — всё верно; base_invalid — битый base_url (сверять не с чем);
 *   missing — ссылки нет; relative — не абсолютная; credentials — логин/пароль в адресе;
 *   query/hash — лишние ?… или #…; path — путь не тот; host — чужой хост при известном base.
 */
export function canonicalIssue(href, page, base) {
  if (baseIssue(base)) return 'base_invalid';
  if (!href) return 'missing';
  if (!/^https?:\/\//i.test(href)) return 'relative';
  let url;
  try {
    url = new URL(href);
  } catch {
    return 'relative';
  }
  if (url.username || url.password) return 'credentials';
  // Пустые «?» и «#» разбор съедает (search/hash становятся ''), поэтому смотрим
  // исходную строку: разделитель без значения — всё равно лишний символ в адресе.
  if (String(href).includes('?')) return 'query';
  if (String(href).includes('#')) return 'hash';
  if (url.pathname !== expectedCanonicalPath(page)) return 'path';
  if (base) {
    let baseUrl;
    try {
      baseUrl = new URL(base);
    } catch {
      baseUrl = null;
    }
    if (baseUrl && url.origin !== baseUrl.origin) return 'host';
  }
  return null;
}

/**
 * Человеческая причина для кодов выше — одна формулировка на гейт и на аудит,
 * чтобы отчёт приёмки и отчёт аудита не расходились словами.
 */
export function canonicalProblemText(issue, { page, href, base } = {}) {
  const expected = page ? expectedCanonicalPath(page) : null;
  switch (issue) {
    case 'base_invalid':
      return `base_url «${base}» некорректен: нужен только адрес сайта вида https://домен (без пути, ?…, #… и логина)`;
    case 'missing':
      return `${page}: нет canonical`;
    case 'relative':
      return `${page}: canonical не абсолютный (${href})`;
    case 'credentials':
      return `${page}: в canonical логин или пароль (${href}) — адрес с учётными данными в разметку не попадает`;
    case 'query':
      return `${page}: в canonical лишние параметры запроса (${href}) — поиск склеит ?utm=… с чистой страницей`;
    case 'hash':
      return `${page}: в canonical фрагмент #… (${href}) — это ссылка на другой адрес`;
    case 'path':
      return `${page}: canonical ${href} не совпадает с путём ${expected}`;
    case 'host':
      return `${page}: canonical на чужом хосте (${href}), ожидался ${base}`;
    default:
      return `${page}: canonical в порядке`;
  }
}

/**
 * Есть ли у страницы meta robots noindex.
 * Порядок атрибутов не важен: `<meta content="noindex" name="robots">` — тот же
 * запрет, что `<meta name="robots" content="noindex">`. Раньше проверка требовала
 * name перед noindex и такой тег пропускала.
 */
export function stripComments(html) {
  return String(html ?? '').replace(/<!--[\s\S]*?-->/g, '');
}

/**
 * Есть ли у страницы meta robots noindex.
 * Порядок атрибутов не важен, кавычки не обязательны: `<meta content="noindex" name="robots">`
 * и `<meta name=robots content=noindex>` — тот же запрет. Комментарии отбрасываются:
 * «canonical только в комментарии» — это отсутствие canonical, а не разметка.
 */
export function hasNoindex(html) {
  for (const m of stripComments(html).matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\bname\s*=\s*["']?robots["']?/i.test(tag)) continue;
    if (/\bnoindex\b/i.test(tag)) return true;
  }
  return false;
}

/** rel=canonical из настоящей разметки (последний, если тегов несколько). */
export function readCanonical(html) {
  const clean = stripComments(html);
  let href = null;
  for (const m of clean.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\brel\s*=\s*["']?canonical["']?/i.test(tag)) continue;
    const h = tag.match(/\bhref\s*=\s*["']?([^"'\s>]+)/i);
    if (h) href = h[1];
  }
  return href;
}
