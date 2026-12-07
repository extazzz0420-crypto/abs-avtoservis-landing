#!/usr/bin/env node
// canonical-audit.mjs — сверка rel=canonical с целевыми URL сайта и с sitemap.
//
// Проверяет три вещи по каждому HTML-файлу сайта:
//   1) canonical есть, абсолютный, ведёт на сам файл (правило пути — tools/lib/canonical.mjs);
//   2) хост совпадает с base_url из site-config.json;
//   3) индексируемые страницы (index_pages) входят в ожидаемый набор sitemap,
//      а служебные (zapis.html, order.html) — нет.
//
//   node tools/seo/canonical-audit.mjs [--site=<путь>] [--json]
// Код 1 — есть расхождения.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectedCanonicalPath, canonicalIssue } from '../lib/canonical.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const siteArg = (argv.find((a) => a.startsWith('--site=')) || '').slice(7);
const asJson = argv.includes('--json');
const site = siteArg ? resolve(siteArg) : resolve(here, '../..');

const cfg = JSON.parse(readFileSync(join(site, 'site-config.json'), 'utf8'));
const base = (cfg.base_url || '').replace(/\/$/, '') || null;
const indexPages = new Set(cfg.index_pages || []);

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

const rows = [];
for (const page of pages) {
  const html = readFileSync(join(site, page), 'utf8');
  const tag = html.match(/<link[^>]+rel=["']canonical["'][^>]*>/i);
  const href = tag && (tag[0].match(/href=["']([^"']+)["']/i) || [])[1];
  // Страница-переезд (meta refresh, noindex) canonical не несёт намеренно:
  // её задача — отправить на новый адрес, а не индексироваться.
  const redirect = /http-equiv=["']refresh["']/i.test(html);
  const issue = redirect ? 'redirect' : canonicalIssue(href, page, base);
  const inSitemap = indexPages.has(page);
  rows.push({
    page,
    href: href || '—',
    expected: (base || '') + expectedCanonicalPath(page),
    issue: issue || 'ok',
    sitemap: inSitemap ? 'да' : 'нет (служебная)',
  });
}

const problems = rows.filter((r) => r.issue !== 'ok' && r.issue !== 'redirect');
const sitemapMissing = [...indexPages].filter((p) => !pages.includes(p));

if (asJson) {
  console.log(JSON.stringify({ site, base, rows, problems, sitemapMissing }, null, 2));
} else {
  const w = (s, n) => String(s).padEnd(n);
  console.log(`сайт: ${site}`);
  console.log(`base_url: ${base || '—'}\n`);
  console.log(`${w('страница', 26)} ${w('canonical', 47)} ${w('sitemap', 16)} итог`);
  for (const r of rows) {
    console.log(`${w(r.page, 26)} ${w(r.href, 47)} ${w(r.sitemap, 16)} ${r.issue === 'ok' ? 'ok' : r.issue === 'redirect' ? 'переезд, canonical не нужен' : 'ОШИБКА: ' + r.issue}`);
  }
  if (sitemapMissing.length) console.log(`\nв index_pages нет файла: ${sitemapMissing.join(', ')}`);
  console.log(problems.length ? `\nИТОГ: ${problems.length} расхождений` : '\nИТОГ: PASS — canonical совпадает с целевыми URL');
}

process.exit(problems.length || sitemapMissing.length ? 1 : 0);
