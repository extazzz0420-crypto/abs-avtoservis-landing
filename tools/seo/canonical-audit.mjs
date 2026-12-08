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
//      base_url — посторонние адреса из карты не запрашиваются.
//
//   node tools/seo/canonical-audit.mjs [--site=<путь>] [--sitemap=<файл>] [--live] [--dist] [--json]
//     --sitemap=<файл>  проверить конкретный файл карты (например dist/sitemap.xml)
//     --live            взять карту с ${base}/sitemap.xml (нужна сеть, только чтение)
//     --dist            проверить сборку: canonical, meta robots и meta refresh читаются
//                       только из dist/, отсутствующий файл сборки — провал
//   Без --sitemap берётся dist/sitemap.xml, затем sitemap.xml рядом с сайтом.
//   Код 1 — есть расхождения или карта не найдена: молча пропускать проверку нельзя.
//
// Режим проверки выбирается по наличию dist/: если сборка есть (или задан --dist),
// всё, что попадёт в поиск, читается из dist/. Каталог сборки без страницы — ошибка,
// а не повод взять исходник: исходник держится закрытым по умолчанию.
//
// Аудит ничего не меняет: только читает файлы (и, с --live, сайт).

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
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

const brokenBase = baseIssue(base);

const SKIP = /^(tools|demo|dist|design|reports|qa|presentation|node_modules)\//;
const walk = (dir, out = []) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith('.html')) out.push(relative(site, full).split('\\').join('/'));
  }
  return out;
};
const pages = walk(site).filter((p) => !SKIP.test(p)).sort();

const problems = [];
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
if (distFlag && !existsSync(distDir)) {
  problems.push(`${distRel}/ не найден: проверять сборку нечего, а исходником она не подменяется — сначала node tools/site-build.mjs`);
}

const htmlByPage = new Map();
const stateByPage = new Map();
for (const page of pages) {
  let served = readFileSync(join(site, page), 'utf8');
  if (distMode) {
    const distPage = join(distDir, page);
    if (existsSync(distPage)) {
      served = readFileSync(distPage, 'utf8');
    } else {
      served = null;
      problems.push(`${page}: нет файла сборки ${distRel}/${page} — в режиме проверки сборки исходник её не заменяет`);
    }
  }
  htmlByPage.set(page, served);
  stateByPage.set(page, {
    noindex: served === null ? false : hasNoindex(served),
    redirect: served === null ? false : Boolean(readRefresh(served)),
  });
}

// ── Страницы: canonical, переезды, robots ──────────────────────────────────
for (const page of pages) {
  const html = htmlByPage.get(page);
  // Страницы сборки нет — провал уже записан; дальше по ней судить нечего.
  if (html === null) {
    rows.push({
      page,
      href: '—',
      expected: (base || '') + expectedCanonicalPath(page),
      issue: 'нет в сборке',
      sitemap: indexSet.has(page) ? 'да' : 'нет (служебная)',
    });
    continue;
  }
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

  // Индексируемая страница не должна быть закрыта: иначе сайт сам публикует
  // noindex на странице, которую объявил индексируемой и обещал в карте.
  // Проверяется только сборка: в исходнике robots закрыт по умолчанию
  // (демо-состояние), а открывает страницы site-build по index_pages.
  if (distMode && indexSet.has(page) && noindex) {
    problems.push(`${page}: в сборке мета robots «noindex», хотя страница в index_pages — поиск её не увидит`);
  }

  if (refresh) {
    // Переезд не индексируется: canonical ему не нужен, noindex обязателен,
    // а цель переезда — живая индексируемая страница. Раньше эти три вещи не проверялись.
    const content = refresh.content;
    const target = refresh.target;
    const cleanTarget = target.split('#')[0].split('?')[0].trim().replace(/^\/+/, '');
    const asPage = cleanTarget === '' || cleanTarget.endsWith('/')
      ? `${cleanTarget}index.html`
      : cleanTarget;
    const fromDir = dirname(page) === '.' ? '' : dirname(page);
    const resolved = (fromDir && !cleanTarget.includes('/')
      ? `${fromDir}/${asPage}`
      : asPage).replace(/\/+/g, '/');

    if (href) problems.push(`${page}: страница-переезд не должна нести canonical (${href})`);
    if (!noindex) problems.push(`${page}: страница-переезд без noindex — попадёт в индекс сама`);
    if (!target) problems.push(`${page}: во meta refresh нет адреса переезда`);
    else if (!pages.includes(resolved)) problems.push(`${page}: переезд ведёт на ${resolved}, а такой страницы нет`);
    else if (!indexSet.has(resolved)) problems.push(`${page}: переезд ведёт на ${resolved}, но эта страница не индексируется`);
    else if (stateByPage.get(resolved)?.redirect) problems.push(`${page}: переезд ведёт на ${resolved}, а это ещё один переезд`);
    else if (stateByPage.get(resolved)?.noindex) problems.push(`${page}: переезд ведёт на ${resolved}, а там noindex — цель закрыта от индекса`);

    redirectRows.push({ page, target: resolved, href: href || null });
    rows.push({ page, href: href || '—', expected: '—', issue: 'redirect', sitemap: 'нет (переезд)' });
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
const sitemapFile = (() => {
  if (sitemapArg) return resolve(sitemapArg);
  const distMap = join(site, 'dist', 'sitemap.xml');
  if (existsSync(distMap)) return distMap;
  const rootMap = join(site, 'sitemap.xml');
  if (existsSync(rootMap)) return rootMap;
  return null;
})();

let sitemapSource = '—';
let sitemapText = '';
let sitemapChecked = false;
if (live) {
  if (!base) {
    problems.push('--live без base_url: некуда идти за картой сайта');
  } else {
    const res = await fetch(`${base}/sitemap.xml`, { redirect: 'error' });
    sitemapSource = `${base}/sitemap.xml (${res.status})`;
    sitemapChecked = true;
    if (!res.ok) problems.push(`sitemap.xml по адресу ${base}/sitemap.xml отвечает ${res.status}`);
    else sitemapText = await res.text();
  }
} else if (sitemapFile) {
  sitemapSource = relative(site, sitemapFile) || sitemapFile;
  sitemapText = readFileSync(sitemapFile, 'utf8');
  sitemapChecked = true;
} else {
  problems.push('sitemap.xml не найден: нет ни dist/sitemap.xml, ни sitemap.xml рядом с сайтом. Передай --sitemap=<файл> или --live');
}

const sitemapUrls = parseSitemap(sitemapText);
// Проверяем содержимое, даже если файл пустой: пустая карта — это провал, а не «проверять нечего».
if (sitemapChecked) {
  problems.push(...sitemapProblems({
    xml: sitemapText,
    base,
    pages,
    indexPages,
    redirectPages: redirectRows.map((r) => r.page),
  }));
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
    try {
      res = await fetch(url, { redirect: 'error' });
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
    const html = await res.text();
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
  console.log(`sitemap: ${sitemapSource}${sitemapUrls.length ? `, ${sitemapUrls.length} адресов` : ''}\n`);
  console.log(`${w('страница', 26)} ${w('canonical', 47)} ${w('sitemap', 16)} итог`);
  for (const r of rows) {
    const verdict = r.issue === 'ok'
      ? 'ok'
      : r.issue === 'redirect'
        ? 'переезд, canonical не нужен'
        : r.issue === 'нет в сборке'
          ? 'ОШИБКА: нет файла сборки'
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
