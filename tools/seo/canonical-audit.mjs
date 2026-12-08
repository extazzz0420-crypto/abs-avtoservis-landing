#!/usr/bin/env node
// canonical-audit.mjs — сверка rel=canonical со страницами сайта и с настоящим sitemap.xml.
//
// Что проверяет:
//   1) canonical есть, абсолютный, ведёт на сам файл, без ?…, #… и логина в адресе
//      (правило — tools/lib/canonical.mjs, одно на гейт и на аудит);
//   2) хост совпадает с base_url из site-config.json, а сам base_url — корректный
//      адрес сайта (без пути, query, фрагмента и логина);
//   3) две разные страницы не заявляют один canonical (иначе одна выпадет из индекса);
//   4) страница-переезд (meta refresh) не несёт canonical, закрыта от индекса и ведёт
//      на существующую индексируемую страницу;
//   5) файл sitemap.xml (настоящий, а не «ожидаемый список») сходится с деревом:
//      только индексируемые страницы, каждая один раз, без query/hash (включая пустые
//      «?» и «#»), без чужого хоста, без переездов и без адресов, которых в дереве нет;
//      структура XML проверяется отдельно — обрезанный файл, ложные <loc> в комментариях
//      и «карта в карте» не проходят;
//   6) в режиме --live помимо кода ответа и X-Robots-Tag читается сам HTML: meta robots
//      noindex и canonical индексируемых страниц. Запросы выполняются только на хост
//      base_url — посторонние адреса из карты не запрашиваются;
//   7) состав сборки сверяется с DEPLOY-MANIFEST.txt плюс страницами, которые генерирует
//      сборщик (404.html по tools/seo/404.template.html), а не с тем, что случайно
//      нашлось в dist. Рекурсивный обход dist: пропавшая страница в подкаталоге и лишний
//      HTML в публикации — провал, а не тишина;
//   8) проверяется каждый опубликованный HTML по назначению: страницы index_pages открыты,
//      служебные экраны, демо, презентации и страница ошибки закрыты. canonical требуется
//      там, где его ставит сборщик; 404 и страница-переезд его намеренно не несут.
//
//   node tools/seo/canonical-audit.mjs [--site=<путь>] [--sitemap=<файл>] [--live] [--dist] [--json]
//     --sitemap=<файл>  проверить конкретный файл карты (например dist/sitemap.xml);
//                       в режиме сборки допустима только фактическая dist/sitemap.xml
//     --live            взять карту с ${base}/sitemap.xml (нужна сеть, только чтение)
//     --dist            проверить сборку: canonical, meta robots и meta refresh читаются
//                       только из dist/, отсутствующий файл сборки — провал
//   Без --sitemap берётся dist/sitemap.xml, а вне режима сборки — sitemap.xml рядом
//   с сайтом: в режиме сборки карта из исходников сборку не подменяет. Путь сверяется
//   по realpath: символическая ссылка вместо карты сборки и «альтернативная карта»
//   рядом — провал, а не тихий PASS.
//   Код 1 — есть расхождения или карта не найдена: молча пропускать проверку нельзя.
//
// Режим проверки выбирается по наличию dist/: если сборка есть (или задан --dist),
// всё, что попадёт в поиск, читается из dist/. Каталог сборки без страницы — ошибка,
// а не повод взять исходник: исходник держится закрытым по умолчанию.
//
// Аудит ничего не меняет: только читает файлы (и, с --live, сайт).

import { readFileSync, readdirSync, statSync, existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectedCanonicalPath, canonicalIssue, canonicalProblemText, baseIssue, hasNoindex, canonicalHrefs, readRefresh } from '../lib/canonical.mjs';
import { sitemapProblems, duplicateCanonicals, parseSitemap } from '../lib/sitemap.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const siteArg = (argv.find((a) => a.startsWith('--site=')) || '').slice(7);
const sitemapArg = (argv.find((a) => a.startsWith('--sitemap=')) || '').slice(10);
const live = argv.includes('--live');
const asJson = argv.includes('--json');
const site = siteArg ? resolve(siteArg) : resolve(here, '../..');

const cfg = JSON.parse(readFileSync(join(site, 'site-config.json'), 'utf8'));
const base = (cfg.base_url || '').replace(/\/$/, '') || null;
const indexPages = cfg.index_pages || [];
const indexSet = new Set(indexPages);
const indexAllowed = cfg.index_allowed === true;
// Legacy-переезды заданы явно: назначение страницы не выводится из того, что в ней
// случайно нашлось. Иначе обычная noindex-страница с self-canonical на месте переезда
// проходила как «ok» — дефект ревью раунда 6.
//
// Контракт обязан быть явным: отсутствие ключа, опечатка верхнего ключа или неверный
// тип не должны молча выключать проверку переездов (дефект ревью раунда 7).
const configProblems = [];
for (const key of Object.keys(cfg)) {
  if (key !== 'redirect_pages' && /^redirect[_-]?pages?$/i.test(key)) {
    configProblems.push(`site-config.json: ключ «${key}» похож на redirect_pages — опечатка контракта переездов, нужен ровно redirect_pages`);
  }
}
let redirectPages = {};
if (!Object.prototype.hasOwnProperty.call(cfg, 'redirect_pages')) {
  configProblems.push('site-config.json: нет redirect_pages — контракт legacy-переездов должен быть явным (пустой объект {}, если переездов нет)');
} else if (cfg.redirect_pages === null || typeof cfg.redirect_pages !== 'object' || Array.isArray(cfg.redirect_pages)) {
  configProblems.push(`site-config.json: redirect_pages должен быть объектом {страница: цель}, а не ${Array.isArray(cfg.redirect_pages) ? 'массив' : cfg.redirect_pages === null ? 'null' : typeof cfg.redirect_pages}`);
} else {
  redirectPages = cfg.redirect_pages;
  for (const [key, value] of Object.entries(redirectPages)) {
    if (key !== key.trim() || !key) configProblems.push(`site-config.json: ключ redirect_pages «${key}» содержит пробелы по краям`);
    if (typeof value !== 'string' || !value.trim()) configProblems.push(`site-config.json: redirect_pages["${key}"] должен быть непустой строкой-целью`);
  }
}

const brokenBase = baseIssue(base);

const SKIP = /^(tools|demo|dist|design|reports|qa|presentation|node_modules)\//;
const walk = (dir, root, out = []) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, root, out);
    else if (name.endsWith('.html')) out.push(relative(root, full).split('\\').join('/'));
  }
  return out;
};
// Исходники: тот же набор, что и раньше, — служебные каталоги студии в проверку не входят.
const sourcePages = walk(site, site).filter((p) => !SKIP.test(p)).sort();

const problems = [...configProblems];
const rows = [];
const redirectRows = [];

// Первый проход: текст и состояние каждой страницы (индексируется / переезд).
// Нужен заранее, потому что переезд обязан проверять цель, которая может идти
// в обходе позже него.
//
// Режим проверки. Если сборка есть (dist/ или --dist), canonical, meta robots и
// meta refresh читаются ТОЛЬКО из dist/: публикуется именно сборка, а исходник
// держится закрытым по умолчанию и canonical в него подставляет та же сборка.
// Отсутствующая страница сборки — провал, а не повод прочитать исходник: иначе
// аудит подтверждал бы индексируемость файла, которого на сайте нет.
const distDir = join(site, 'dist');
const distFlag = argv.includes('--dist');
const distMode = distFlag || existsSync(distDir);
const distRel = relative(site, distDir).split('\\').join('/') || 'dist';
const distExists = existsSync(distDir);
if (distFlag && !distExists) {
  problems.push(`${distRel}/ не найден: проверять сборку нечего, а исходником она не подменяется — сначала node tools/site-build.mjs`);
}

// ── Полнота сборки: состав берётся из манифеста, а не из того, что нашлось ────
// DEPLOY-MANIFEST.txt — список того, что уезжает на сервер; site-gate уже сверяет его
// с деревом исходников. Здесь он сверяется с dist: страница из манифеста, которой в
// сборке нет, и HTML в сборке, которого нет в манифесте, — одинаковый провал. Обход
// рекурсивный: иначе страница из подкаталога (демо, презентация, служебный экран)
// выпадала из проверки, и аудит молчал.
// 404.html в манифесте не лежит: его генерирует site-build из tools/seo/404.template.html,
// поэтому он добавляется к ожидаемому составу только когда шаблон есть.
const tpl404 = join(site, 'tools', 'seo', '404.template.html');
const distHtml = distMode && distExists ? walk(distDir, distDir).sort() : [];
const manifestFile = join(site, 'DEPLOY-MANIFEST.txt');
if (distMode && distExists) {
  if (!existsSync(manifestFile)) {
    problems.push('нет DEPLOY-MANIFEST.txt — состав сборки не с чем сверять: перечисли файлы или пересобери node tools/site-gate.mjs --write-manifest');
  } else {
    const expectedHtml = readFileSync(manifestFile, 'utf8')
      .split('\n').map((x) => x.trim())
      .filter((f) => f && f.endsWith('.html'));
    if (existsSync(tpl404)) expectedHtml.push('404.html');
    const expectedSet = new Set(expectedHtml);
    for (const page of expectedHtml) {
      if (!distHtml.includes(page)) {
        problems.push(`${page}: нет файла сборки ${distRel}/${page} — в режиме проверки сборки исходник её не заменяет`);
      }
    }
    for (const page of distHtml) {
      if (!expectedSet.has(page)) {
        problems.push(`${distRel}/${page}: HTML есть в сборке, но его нет ни в DEPLOY-MANIFEST.txt, ни среди страниц, которые генерирует сборщик (404.html) — лишняя страница в публикации`);
      }
    }
  }
}

// В режиме сборки проверяется ровно то, что лежит в dist, — каждая страница.
// В режиме исходников (сборки нет) — дерево источника без служебных каталогов.
const pages = distMode ? distHtml : sourcePages;

// Объявленный переезд обязан существовать в проверяемом наборе. Иначе ключ
// redirect_pages, которого в сборке нет (страницу убрали из dist и манифеста, или
// опечатка в имени), молча отключал бы проверку: переезда нет — и аудит молчит.
for (const key of Object.keys(redirectPages)) {
  if (!pages.includes(key)) {
    problems.push(`${key}: объявлен legacy-переездом в site-config.json, но ${distMode ? `в сборке ${distRel}/ такой страницы нет` : 'такой страницы нет среди страниц сайта'}`);
  }
}

const htmlByPage = new Map();
const stateByPage = new Map();
for (const page of pages) {
  const served = readFileSync(join(distMode ? distDir : site, page), 'utf8');
  htmlByPage.set(page, served);
  stateByPage.set(page, {
    noindex: hasNoindex(served),
    redirect: Boolean(readRefresh(served)),
  });
}

// Разбор адреса переезда по стандарту URL: `//host/…` — другой хост, `./` и `../`
// нормализуются, `?…` и `#…` отбрасываются. Строковая склейка принимала
// `//kuzov/index.html` за свой путь и пропускала чужой хост (дефект ревью раунда 7).
const baseOrigin = (() => {
  try {
    return base && !brokenBase ? new URL(base).origin : null;
  } catch {
    return null;
  }
})();
const resolveUrlPage = (raw, selfPage) => {
  const text = String(raw ?? '').trim();
  if (!text) return { page: null, url: null, hostOk: true, invalid: true };
  if (baseOrigin) {
    try {
      const u = new URL(text, `${base}${expectedCanonicalPath(selfPage)}`);
      let path = u.pathname.replace(/^\/+/, '');
      if (path === '' || path.endsWith('/')) path += 'index.html';
      return { page: path, url: u.href, hostOk: u.origin === baseOrigin, invalid: false };
    } catch {
      return { page: null, url: text, hostOk: false, invalid: true };
    }
  }
  // base_url нет или он битый: origin сверять не с чем, путь считаем прежним способом.
  const clean = text.split('#')[0].split('?')[0].trim().replace(/^\/+/, '');
  const asPage = clean === '' || clean.endsWith('/') ? `${clean}index.html` : clean;
  const fromDir = dirname(selfPage) === '.' ? '' : dirname(selfPage);
  const page = (fromDir && !clean.includes('/') ? `${fromDir}/${asPage}` : asPage).replace(/\/+/g, '/');
  return { page, url: text, hostOk: true, invalid: false };
};

// Сеть: отказ соединения, таймаут и нечитаемый ответ — FAIL с префиксом --live:,
// но не исключение, которое обрывает отчёт вместе с локальным диагнозом.
const FETCH_TIMEOUT_MS = 15000;
const fetchText = async (url) => {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error(`таймаут ${FETCH_TIMEOUT_MS / 1000} с`)), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { redirect: 'error', signal: ac.signal });
    let text;
    try {
      text = await res.text();
    } catch (e) {
      throw new Error(`ответ не читается (${e.message})`);
    }
    return { res, text };
  } catch (e) {
    throw ac.signal.aborted ? new Error(`таймаут ${FETCH_TIMEOUT_MS / 1000} с`) : e;
  } finally {
    clearTimeout(timer);
  }
};


// Страница ошибки: сборщик намеренно не ставит ей canonical — такой файл не должен
// попадать в индекс как обычный адрес. Требовать canonical здесь нельзя.
const NO_CANONICAL = new Set(['404.html']);

for (const page of pages) {
  const html = htmlByPage.get(page);
  const state = stateByPage.get(page);
  const hrefs = canonicalHrefs(html);
  const href = hrefs.length ? hrefs[0] : null;
  const refresh = readRefresh(html);
  const noindex = state.noindex;

  // Два разных canonical на одной странице — поиск не выбирает ни один из них:
  // это не «второй победил», а отсутствие сигнала. Ловим до остальных проверок.
  if (new Set(hrefs).size > 1) {
    problems.push(`${page}: ${hrefs.length} разных rel=canonical (${hrefs.join(', ')}) — при конфликте поиск не выбирает ни один`);
  }

  // Политика индексации задаётся назначением страницы: открыты только index_pages
  // при index_allowed, всё остальное — служебные экраны (order, zapis), демо,
  // презентации, legacy-переезд и страница ошибки — закрыто. Проверяются обе стороны:
  // раньше ловился только noindex на индексируемой странице, а демо или презентация,
  // уехавшие в публикацию открытыми, проходили молча. Проверяется только сборка:
  // в исходнике robots закрыт по умолчанию (демо-состояние), а открывает его site-build.
  const published = indexAllowed && indexSet.has(page);
  if (distMode) {
    if (published && noindex) {
      problems.push(`${page}: в сборке мета robots «noindex», хотя страница в index_pages — поиск её не увидит`);
    }
    if (!published && !noindex && !refresh) {
      problems.push(`${page}: страницы нет в index_pages, но в сборке она открыта от индекса — служебная, демо и презентация едут с noindex`);
    }
  }

  // Назначение из конфига: страница обязана быть переездом, а не просто закрытой.
  const expectedRedirect = Object.prototype.hasOwnProperty.call(redirectPages, page)
    ? String(redirectPages[page])
    : null;
  if (expectedRedirect !== null && !refresh) {
    problems.push(`${page}: по site-config.json это legacy-переезд на ${expectedRedirect}, а в сборке обычная страница без meta refresh`);
  }

  if (refresh) {
    // Переезд не индексируется: canonical ему не нужен, noindex обязателен,
    // а цель переезда — живая индексируемая страница. Адрес разрешается по стандарту
    // URL и сверяется с origin: protocol-relative `//host/…` — чужой хост, а не свой путь.
    const target = refresh.target;
    const resolvedByUrl = resolveUrlPage(target, page);
    const resolved = resolvedByUrl.page;

    if (href) problems.push(`${page}: страница-переезд не должна нести canonical (${href})`);
    if (!noindex) problems.push(`${page}: страница-переезд без noindex — попадёт в индекс сама`);
    if (!target) problems.push(`${page}: во meta refresh нет адреса переезда`);
    else if (resolvedByUrl.invalid) problems.push(`${page}: адрес переезда «${target}» не разбирается как URL`);
    else if (!resolvedByUrl.hostOk) problems.push(`${page}: переезд ведёт на ${resolvedByUrl.url} — чужой хост; цель переезда обязана быть на ${base}`);

    if (resolved && resolvedByUrl.hostOk) {
      if (!pages.includes(resolved)) {
        problems.push(`${page}: переезд ведёт на ${resolved}, а такой страницы нет`);
      } else if (!indexSet.has(resolved)) {
        problems.push(`${page}: переезд ведёт на ${resolved}, но эта страница не индексируется`);
      } else if (stateByPage.get(resolved)?.redirect) {
        problems.push(`${page}: переезд ведёт на ${resolved}, а это ещё один переезд`);
      } else if (distMode && stateByPage.get(resolved)?.noindex) {
        // noindex исходника — демо-состояние: сборка его снимает, поэтому судить по
        // исходнику здесь нельзя (дефект ревью раунда 7). В сборке проверка строгая.
        problems.push(`${page}: переезд ведёт на ${resolved}, а там noindex — цель закрыта от индекса`);
      }
    }

    if (expectedRedirect !== null) {
      const want = resolveUrlPage(expectedRedirect, page);
      if (!want.hostOk) {
        problems.push(`${page}: site-config.json redirect_pages ведёт на ${want.url} — чужой хост`);
      } else if (!want.page) {
        problems.push(`${page}: site-config.json redirect_pages["${page}"] не разбирается как адрес`);
      } else if (resolved !== want.page) {
        problems.push(`${page}: переезд ведёт на ${resolved}, а по site-config.json должен на ${want.page}`);
      }
    }

    redirectRows.push({ page, target: resolved || target || null, href: href || null });
    rows.push({ page, href: href || '—', expected: '—', issue: 'redirect', sitemap: 'нет (переезд)' });
    continue;
  }

  // Страница ошибки не индексируется и canonical не несёт намеренно: сборщик её
  // генерирует из 404.template.html без canonical. Требовать его здесь — ложный провал,
  // а noindex у неё уже проверен выше строкой политики.
  if (NO_CANONICAL.has(page)) {
    rows.push({ page, href: href || '—', expected: '—', issue: 'no-canonical', sitemap: 'нет (страница ошибки)' });
    continue;
  }

  const issue = canonicalIssue(href, page, base);
  if (issue) problems.push(canonicalProblemText(issue, { page, href, base }));
  rows.push({
    page,
    href: href || '—',
    expected: (base || '') + expectedCanonicalPath(page),
    issue: issue || 'ok',
    sitemap: indexSet.has(page) ? 'да' : 'нет (служебная)',
  });
}

// ── Дубли canonical ────────────────────────────────────────────────────────
const duplicates = duplicateCanonicals(rows);
for (const dup of duplicates) {
  problems.push(`canonical ${dup.href} заявлен ${dup.pages.length} страницами (${dup.pages.join(', ')}) — одна выпадет из индекса`);
}

// ── Настоящий sitemap.xml ──────────────────────────────────────────────────
// В режиме сборки карта берётся только из dist/. Подменять отсутствующий
// dist/sitemap.xml картой из исходников нельзя: проверили бы файл, которого на
// сервере нет, и «молча зелёный» аудит подтвердил бы несуществующую публикацию.
// Явный --sitemap правило не отменяет: путь обязан указывать на фактическую карту
// сборки, иначе флаг возвращает ровно ту подмену, которую запрещает режим
// (--sitemap=sitemap.xml, --sitemap=dist/sitemap-alt.xml, --sitemap=dist/link.xml).
// Вне режима сборки порядок прежний: dist/ (если есть), затем корень сайта.
//
// Проверяется реальный путь, а не имя: dist/sitemap.xml может оказаться
// символической ссылкой на карту из исходников или на другой файл — при публикации
// уедет не тот файл, который проверен. Поэтому в режиме сборки карта обязана быть
// обычным файлом ровно по адресу dist/sitemap.xml (lstat — не ссылка, realpath —
// внутри dist и совпадает с ожидаемым путём).
const distMap = join(distDir, 'sitemap.xml');
const safeLstat = (p) => { try { return lstatSync(p); } catch { return null; } };
const safeReal = (p) => { try { return realpathSync(p); } catch { return null; } };
const distReal = distExists ? safeReal(distDir) : null;
const distMapExists = safeReal(distMap) !== null;
const distMapIsLink = distMapExists && Boolean(safeLstat(distMap)?.isSymbolicLink());
const distMapReal = distMapExists ? safeReal(distMap) : null;
const escape = (root, p) => {
  if (!root || !p) return true;
  const rel = relative(root, p);
  return rel === '' || rel.startsWith('..') || isAbsolute(rel);
};
let sitemapRejected = false;
if (distExists && distMapIsLink) {
  problems.push(`${distRel}/sitemap.xml — символическая ссылка на ${relative(site, distMapReal) || distMapReal}: публикуется не тот файл, который проверен, — карту сборки надо пересобрать обычным файлом`);
  sitemapRejected = true;
} else if (distExists && distMapReal && escape(distReal, distMapReal)) {
  problems.push(`${distRel}/sitemap.xml ведёт за пределы ${distRel}/ (${distMapReal}): карта сборки должна лежать в сборке`);
  sitemapRejected = true;
}

const sitemapFile = (() => {
  if (sitemapArg) {
    const explicit = resolve(sitemapArg);
    if (distMode && distExists) {
      const inside = relative(distDir, explicit);
      if (!inside || inside.startsWith('..') || isAbsolute(inside)) {
        problems.push(`--sitemap=${sitemapArg} вне ${distRel}/: в режиме сборки карта берётся только из сборки, исходник её не подменяет`);
        sitemapRejected = true;
        return null;
      }
      // Внутри dist разрешена ровно фактическая карта сборки: копия под другим
      // именем и путь через ссылку после realpath дают другой файл — это подмена.
      const explicitReal = safeReal(explicit);
      if (explicitReal === null) {
        problems.push(`--sitemap=${sitemapArg}: файла нет — в режиме сборки проверяется ${distRel}/sitemap.xml`);
        sitemapRejected = true;
        return null;
      }
      if (sitemapRejected) return null;
      if (distMapReal === null || explicitReal !== distMapReal) {
        problems.push(`--sitemap=${sitemapArg} — не ${distRel}/sitemap.xml (реальный путь ${relative(site, explicitReal) || explicitReal}): в режиме сборки проверяется только фактическая карта сборки`);
        sitemapRejected = true;
        return null;
      }
      return explicit;
    }
    return explicit;
  }
  if (sitemapRejected) return null;
  if (distMapReal !== null) return distMap;
  if (distMode) return null;
  const rootMap = join(site, 'sitemap.xml');
  if (existsSync(rootMap)) return rootMap;
  return null;
})();

let sitemapSource = '—';
let sitemapText = '';
const sitemapChecks = [];

// Локальная карта проверяется всегда, а в режиме сборки она ещё и обязательна:
// --live добавляет сетевую проверку, а не заменяет локальную. Иначе публикация
// без карты проходила бы по карте из сети — дефект ревью раунда 6.
if (sitemapFile) {
  sitemapSource = relative(site, sitemapFile) || sitemapFile;
  sitemapText = readFileSync(sitemapFile, 'utf8');
  sitemapChecks.push({ label: '', xml: sitemapText });
} else if (sitemapArg) {
  // Путь вне dist/ или не фактическая карта сборки уже назван провалом выше;
  // второй, более общий текст не добавляем.
} else if (distMode && !sitemapRejected) {
  problems.push(`в режиме сборки ${distRel}/sitemap.xml не найден: карта из исходников сборку не заменяет — пересобери (node tools/site-build.mjs) или передай --sitemap=<файл>`);
} else if (!sitemapRejected && !live) {
  // --live без локальной карты — не провал сам по себе: карту даёт сервер. Ветка
  // выше (режим сборки) остаётся провалом и с --live: публикация без карты — дефект.
  problems.push('sitemap.xml не найден: нет ни dist/sitemap.xml, ни sitemap.xml рядом с сайтом. Передай --sitemap=<файл> или --live');
}

if (live) {
  if (!base) {
    problems.push('--live без base_url: некуда идти за картой сайта');
  } else {
    // Сеть — внешняя причина: отказ соединения, таймаут и нечитаемый ответ обязаны
    // стать FAIL с префиксом --live:, но не обрывать отчёт — локальный диагноз уже
    // собран выше и должен быть виден (дефект ревью раунда 7).
    const url = `${base}/sitemap.xml`;
    try {
      const { res, text: xml } = await fetchText(url);
      const liveSource = `${url} (${res.status})`;
      sitemapSource = sitemapSource === '—' ? liveSource : `${sitemapSource} + ${liveSource}`;
      // Карта считается здоровой только при ровно 200: 203 и любой другой 2xx —
      // не тот ответ, по которому можно подтверждать публикацию (дефект раунда 8).
      if (res.status !== 200) problems.push(`--live: sitemap.xml по адресу ${url} отвечает ${res.status}`);
      else sitemapChecks.push({ label: '--live: ', xml });
    } catch (e) {
      const liveSource = `${url} (ошибка)`;
      sitemapSource = sitemapSource === '—' ? liveSource : `${sitemapSource} + ${liveSource}`;
      problems.push(`--live: ${url} не открывается (${e.message})`);
    }
  }
}

// Живую проверку ведём по адресам той карты, что отдаёт сервер; без --live — по локальной.
const sitemapUrls = parseSitemap(live
  ? (sitemapChecks.find((c) => c.label)?.xml ?? '')
  : sitemapText);
// Проверяем содержимое каждой карты, даже если файл пустой: пустая карта — это
// провал, а не «проверять нечего». Сетевая карта помечается префиксом --live.
for (const check of sitemapChecks) {
  problems.push(...sitemapProblems({
    xml: check.xml,
    base,
    pages,
    indexPages,
    redirectPages: redirectRows.map((r) => r.page),
  }).map((p) => (check.label ? check.label + p : p)));
}

// ── Живая проверка: карта ведёт на реально доступные индексируемые страницы ──
// Файл может быть безупречен, а сервер — отдавать 404, X-Robots-Tag или HTML с
// meta robots noindex и чужим canonical. Поэтому смотрим не только код ответа.
// На посторонние хосты не ходим: чужой адрес в карте уже отдельная ошибка, а
// запросы по чужим адресам из чужого файла — это уже чужой трафик.
if (live && base && sitemapUrls.length) {
  let baseOrigin = null;
  try {
    baseOrigin = new URL(base).origin;
  } catch {
    baseOrigin = null;
  }
  const pageByPath = new Map(pages.map((p) => [expectedCanonicalPath(p), p]));
  const targets = new Set(sitemapUrls);
  for (const r of redirectRows) {
    targets.add(`${base}${expectedCanonicalPath(r.target)}`);
  }
  for (const url of targets) {
    let target;
    try {
      target = new URL(url);
    } catch {
      continue;
    }
    if (!baseOrigin || target.origin !== baseOrigin) continue;

    let res;
    let body;
    try {
      ({ res, text: body } = await fetchText(url));
    } catch (e) {
      problems.push(`--live: ${url} не открывается (${e.message})`);
      continue;
    }
    if (res.status !== 200) {
      problems.push(`--live: ${url} отвечает ${res.status}`);
      continue;
    }
    const robots = String(res.headers.get('x-robots-tag') || '').toLowerCase();
    if (robots.includes('noindex')) {
      problems.push(`--live: ${url} отдаёт X-Robots-Tag: noindex`);
      continue;
    }
    const ctype = String(res.headers.get('content-type') || '').toLowerCase();
    if (!ctype.includes('text/html') && !ctype.includes('application/xhtml')) {
      problems.push(`--live: ${url} отдаёт «${ctype || 'без content-type'}» — индексируемая страница должна быть HTML`);
      continue;
    }
    const html = body;
    if (hasNoindex(html)) {
      problems.push(`--live: ${url} — в HTML meta robots noindex, страница закрыта от индекса`);
      continue;
    }

    // Цель переезда canonical не несёт — у неё проверяются только indices выше.
    const page = pageByPath.get(target.pathname);
    if (!page || !indexSet.has(page)) continue;
    const liveHrefs = canonicalHrefs(html);
    if (new Set(liveHrefs).size > 1) {
      problems.push(`--live: ${url} — ${liveHrefs.length} разных rel=canonical (${liveHrefs.join(', ')}) — при конфликте поиск не выбирает ни один`);
    }
    const href = liveHrefs.length ? liveHrefs[0] : null;
    const issue = canonicalIssue(href, page, base);
    if (issue) problems.push(`--live: ${url} — ${canonicalProblemText(issue, { page, href, base })}`);
  }
}

if (asJson) {
  console.log(JSON.stringify({
    site, base, baseIssue: brokenBase,
    mode: distMode ? `dist:${distRel}` : 'source',
    sitemap: { source: sitemapSource, urls: sitemapUrls },
    rows, redirects: redirectRows, duplicates, problems,
  }, null, 2));
} else {
  const w = (s, n) => String(s).padEnd(n);
  console.log(`сайт: ${site}`);
  console.log(`base_url: ${base || '—'}${brokenBase ? ` (ошибка: ${brokenBase})` : ''}`);
  console.log(`проверка: ${distMode ? `сборка ${distRel}/` : 'исходники (сборки нет)'}`);
  if (distMode) {
    console.log(`состав: ${distHtml.length} HTML в ${distRel}/, сверено с DEPLOY-MANIFEST.txt${existsSync(tpl404) ? ' + 404.html' : ''}`);
  }
  console.log(`sitemap: ${sitemapSource}${sitemapUrls.length ? `, ${sitemapUrls.length} адресов` : ''}\n`);
  console.log(`${w('страница', 26)} ${w('canonical', 47)} ${w('sitemap', 16)} итог`);
  for (const r of rows) {
    const verdict = r.issue === 'ok'
      ? 'ok'
      : r.issue === 'redirect'
        ? 'переезд, canonical не нужен'
        : r.issue === 'no-canonical'
          ? 'страница ошибки, canonical не нужен'
          : 'ОШИБКА: ' + r.issue;
    console.log(`${w(r.page, 26)} ${w(r.href, 47)} ${w(r.sitemap, 16)} ${verdict}`);
  }
  const missing = indexPages.filter((p) => !pages.includes(p));
  if (missing.length) console.log(`\nв index_pages нет файла: ${missing.join(', ')}`);
  if (problems.length) {
    console.log(`\nРАСХОЖДЕНИЯ (${problems.length}):`);
    for (const p of problems) console.log(`  · ${p}`);
  }
  console.log(problems.length ? `\nИТОГ: FAIL — ${problems.length} расхождений` : '\nИТОГ: PASS — canonical и sitemap сходятся с деревом сайта');
}

process.exit(problems.length ? 1 : 0);
