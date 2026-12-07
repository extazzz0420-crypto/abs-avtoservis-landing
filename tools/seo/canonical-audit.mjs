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
//      только индексируемые страницы, каждая один раз, без query/hash/чужого хоста,
//      без переездов и без адресов, которых в дереве нет.
//
//   node tools/seo/canonical-audit.mjs [--site=<путь>] [--sitemap=<файл>] [--live] [--json]
//     --sitemap=<файл>  проверить конкретный файл карты (например dist/sitemap.xml)
//     --live            взять карту с ${base}/sitemap.xml (нужна сеть, только чтение)
//   Без --sitemap берётся dist/sitemap.xml, затем sitemap.xml рядом с сайтом.
//   Код 1 — есть расхождения или карта не найдена: молча пропускать проверку нельзя.
//
// Аудит ничего не меняет: только читает файлы (и, с --live, сайт).

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectedCanonicalPath, canonicalIssue, canonicalProblemText, baseIssue } from '../lib/canonical.mjs';
import { sitemapProblems, duplicateCanonicals } from '../lib/sitemap.mjs';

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

// ── Страницы: canonical, переезды, robots ──────────────────────────────────
for (const page of pages) {
  const html = readFileSync(join(site, page), 'utf8');
  const tag = html.match(/<link[^>]+rel=["']canonical["'][^>]*>/i);
  const href = tag && (tag[0].match(/href=["']([^"']+)["']/i) || [])[1];
  const refresh = html.match(/<meta[^>]+http-equiv=["']refresh["'][^>]*>/i);
  const noindex = /<meta[^>]+name=["']robots["'][^>]+noindex/i.test(html);

  if (refresh) {
    // Переезд не индексируется: canonical ему не нужен, noindex обязателен,
    // а цель переезда — живая индексируемая страница. Раньше эти три вещи не проверялись.
    const content = (refresh[0].match(/content=["']([^"']+)["']/i) || [])[1] || '';
    const target = (content.match(/url=([^"']+)/i) || [])[1] || '';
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
if (live) {
  if (!base) {
    problems.push('--live без base_url: некуда идти за картой сайта');
  } else {
    const res = await fetch(`${base}/sitemap.xml`, { redirect: 'error' });
    sitemapSource = `${base}/sitemap.xml (${res.status})`;
    if (!res.ok) problems.push(`sitemap.xml по адресу ${base}/sitemap.xml отвечает ${res.status}`);
    else sitemapText = await res.text();
  }
} else if (sitemapFile) {
  sitemapSource = relative(site, sitemapFile) || sitemapFile;
  sitemapText = readFileSync(sitemapFile, 'utf8');
} else {
  problems.push('sitemap.xml не найден: нет ни dist/sitemap.xml, ни sitemap.xml рядом с сайтом. Передай --sitemap=<файл> или --live');
}

const sitemapUrls = [...sitemapText.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/gi)].map((m) => m[1].trim());
if (sitemapText) {
  problems.push(...sitemapProblems({
    xml: sitemapText,
    base,
    pages,
    indexPages,
    redirectPages: redirectRows.map((r) => r.page),
  }));
}

if (asJson) {
  console.log(JSON.stringify({
    site, base, baseIssue: brokenBase,
    sitemap: { source: sitemapSource, urls: sitemapUrls },
    rows, redirects: redirectRows, duplicates, problems,
  }, null, 2));
} else {
  const w = (s, n) => String(s).padEnd(n);
  console.log(`сайт: ${site}`);
  console.log(`base_url: ${base || '—'}${brokenBase ? ` (ошибка: ${brokenBase})` : ''}`);
  console.log(`sitemap: ${sitemapSource}${sitemapUrls.length ? `, ${sitemapUrls.length} адресов` : ''}\n`);
  console.log(`${w('страница', 26)} ${w('canonical', 47)} ${w('sitemap', 16)} итог`);
  for (const r of rows) {
    const verdict = r.issue === 'ok'
      ? 'ok'
      : r.issue === 'redirect'
        ? 'переезд, canonical не нужен'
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
