// canonical.mjs — единственное место, где решается, какой путь страницы считается
// «своим» для rel=canonical, и совпадает ли конкретная ссылка с этим путём.
//
// Зачем отдельный модуль: раньше путь для плоской страницы считался как
// путь её каталога, то есть для zapis.html получался '/./'. Корректный
// canonical (/zapis.html) при этом считался ошибкой, а мусорный (/./) — верным.
// Ошибка жила в двух местах (site-gate и правки-копии), поэтому правило вынесено
// в один файл и покрыто тестом tools/demo-errors/site-gate-canonical.test.mjs.

/** Ожидаемый путь canonical для страницы сайта. */
export function expectedCanonicalPath(page) {
  const rel = String(page).replace(/\\/g, '/');
  if (rel === 'index.html') return '/';
  if (rel.endsWith('/index.html')) return '/' + rel.slice(0, -'index.html'.length);
  return '/' + rel;
}

/**
 * Что не так со ссылкой canonical.
 * @returns {null|'missing'|'relative'|'path'|'host'}
 *   null — всё верно; missing — ссылки нет; relative — не абсолютная;
 *   path — путь не тот; host — чужой хост при известном base.
 */
export function canonicalIssue(href, page, base) {
  if (!href) return 'missing';
  if (!/^https?:\/\//i.test(href)) return 'relative';
  const expected = expectedCanonicalPath(page);
  let url;
  try {
    url = new URL(href);
  } catch {
    return 'relative';
  }
  if (url.pathname !== expected) return 'path';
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
