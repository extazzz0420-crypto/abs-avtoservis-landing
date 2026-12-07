#!/usr/bin/env node
// seo-gate — машинная приёмка SEO-слоя собранного сайта (dist), а не вёрстки.
//
// Зачем отдельный гейт: site-gate проверяет страницы в рабочем дереве, но не умеет
// смотреть то, что появляется только на сервере и только при сборке — robots.txt,
// sitemap.xml, canonical, абсолютные og:image, JSON-LD, 301, сжатие, MIME и кэш.
// Этот гейт идёт по HTTP, как краулер, и падает на первом же расхождении.
//
// Использование:
//   node tools/seo-gate.mjs --base=http://127.0.0.1:10001 --mode=prod --site-config=worktrees/site-v12-flow/site-config.json
//   node tools/seo-gate.mjs --base=https://hub.tail0bf343.ts.net:10000 --mode=demo
//
// Режимы:
//   prod — сайт готов к публикации: index,follow на индексируемых, robots с Allow/Sitemap,
//          sitemap.xml ровно из index_pages конфига, canonical на каждой индексируемой странице.
//   demo — стенд/предпросмотр: noindex на всём, robots Disallow: /, sitemap не обязателен.
//
// Без --site-config проверяются три базовые страницы (обратная совместимость).
//
// Код возврата 1 — приёмка не пройдена.

import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';

const argv = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const base = (arg('base', '') || '').replace(/\/$/, '');
const mode = arg('mode', 'demo');
if (!base) {
  console.error('seo-gate: нужен --base=http(s)://host[:port]');
  process.exit(2);
}
if (!['prod', 'demo'].includes(mode)) {
  console.error('seo-gate: --mode=prod|demo');
  process.exit(2);
}

const fail = [];
const warn = [];
let checks = 0;

const ok = (name, cond, detail = '') => {
  checks++;
  if (!cond) fail.push(detail ? `${name} — ${detail}` : name);
};
const soft = (name, cond, detail = '') => {
  checks++;
  if (!cond) warn.push(detail ? `${name} — ${detail}` : name);
};

function request(path, opts = {}) {
  const url = new URL(base + path);
  const lib = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(url, {
      method: opts.method || 'GET',
      headers: opts.headers || {},
      timeout: 20000,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        buf: Buffer.concat(chunks),
        text: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('timeout', () => req.destroy(new Error(`timeout ${path}`)));
    req.on('error', reject);
    req.end();
  });
}

const tag = (html, re) => {
  const m = html.match(re);
  return m ? m[1].trim() : null;
};
const metaContent = (html, key) => {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>`, 'i');
  const tagHtml = (html.match(re) || [])[0];
  return tagHtml ? (tagHtml.match(/content=["']([^"']*)["']/i) || [])[1] || null : null;
};
const visibleText = (html) => html
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();
const jsonLdBlocks = (html) => {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) out.push(m[1]);
  return out;
};
const collectTypes = (node, acc = []) => {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) { for (const x of node) collectTypes(x, acc); return acc; }
  if (typeof node['@type'] === 'string') acc.push(node['@type']);
  if (Array.isArray(node['@type'])) acc.push(...node['@type']);
  for (const v of Object.values(node)) collectTypes(v, acc);
  return acc;
};

const DEFAULT_INDEX_PAGES = [
  { path: '/', label: 'главная', schema: ['AutoRepair'] },
  { path: '/kuzov/', label: 'кузовной', schema: ['Service', 'BreadcrumbList'] },
  { path: '/privacy/', label: 'политика', schema: [] },
];
// Один источник списка — site-config.json (index_pages). Иначе новая страница
// попадает в sitemap, но гейт продолжает ждать старые три URL и «падает» на своей копии списка.
const publicPath = (rel) => {
  if (rel === 'index.html') return '/';
  const dir = dirname(rel).replace(/\\/g, '/');
  if (rel.endsWith('/index.html')) return `/${dir}/`;
  return `/${rel.replace(/\\/g, '/')}`;
};
const schemaFor = (path) => {
  if (path === '/') return ['AutoRepair'];
  if (path === '/privacy/') return [];
  if (path === '/ceny/') return ['BreadcrumbList'];
  return ['Service', 'BreadcrumbList'];
};
const siteConfigArg = arg('site-config');
let configuredPages = null;
if (siteConfigArg) {
  try {
    const cfg = JSON.parse(readFileSync(siteConfigArg, 'utf8'));
    configuredPages = cfg.index_pages;
  } catch (e) {
    console.error(`seo-gate: не читается ${siteConfigArg} — ${e.message}`);
    process.exit(2);
  }
  if (!Array.isArray(configuredPages) || configuredPages.length === 0) {
    console.error(`seo-gate: в ${siteConfigArg} нет index_pages`);
    process.exit(2);
  }
}
const INDEX_PAGES = configuredPages
  ? configuredPages.map((rel) => ({ path: publicPath(rel), label: rel, schema: schemaFor(publicPath(rel)) }))
  : DEFAULT_INDEX_PAGES;
// Эти экраны не для поиска ни при каком режиме: заказ по токену, форма записи,
// пульт встречи и презентация. В демо они тоже noindex.
const SERVICE_PAGES = ['/order.html', '/zapis.html', '/demo/', '/presentation/'];

const titles = new Map();
const descriptions = new Map();

for (const page of INDEX_PAGES) {
  const r = await request(page.path);
  ok(`${page.path}: HTTP 200`, r.status === 200, `получено ${r.status}`);
  const html = r.text;
  ok(`${page.path}: content-type html`, /text\/html/i.test(r.headers['content-type'] || ''), r.headers['content-type'] || '—');
  ok(`${page.path}: lang=ru`, /<html[^>]+lang=["']ru["']/i.test(html));

  const robots = metaContent(html, 'robots');
  if (mode === 'prod') {
    ok(`${page.path}: index, follow`, robots && /index/i.test(robots) && !/noindex/i.test(robots), `robots=${robots}`);
  } else {
    ok(`${page.path}: noindex на демо`, robots && /noindex/i.test(robots), `robots=${robots}`);
  }

  const title = tag(html, /<title[^>]*>([\s\S]*?)<\/title>/i);
  ok(`${page.path}: title есть`, Boolean(title));
  if (title) {
    const len = [...title].length;
    ok(`${page.path}: title 30–65 знаков`, len >= 30 && len <= 65, `${len} знаков`);
    ok(`${page.path}: title уникален`, !titles.has(title), `дубль с ${titles.get(title) || ''}`);
    titles.set(title, page.path);
  }

  const desc = metaContent(html, 'description');
  ok(`${page.path}: description есть`, Boolean(desc));
  if (desc) {
    const len = [...desc].length;
    ok(`${page.path}: description 70–160 знаков`, len >= 70 && len <= 160, `${len} знаков`);
    ok(`${page.path}: description уникален`, !descriptions.has(desc), `дубль с ${descriptions.get(desc) || ''}`);
    descriptions.set(desc, page.path);
  }

  const canonical = (html.match(/<link[^>]+rel=["']canonical["'][^>]*>/i) || [])[0];
  const canonicalHref = canonical ? (canonical.match(/href=["']([^"']+)["']/i) || [])[1] : null;
  ok(`${page.path}: canonical есть`, Boolean(canonicalHref));
  if (canonicalHref) {
    ok(`${page.path}: canonical абсолютный`, /^https?:\/\//.test(canonicalHref), canonicalHref);
    ok(`${page.path}: canonical на этот URL`, canonicalHref === base + page.path, `${canonicalHref} ≠ ${base + page.path}`);
  }

  const ogUrl = metaContent(html, 'og:url');
  ok(`${page.path}: og:url есть`, Boolean(ogUrl));
  if (ogUrl) ok(`${page.path}: og:url = canonical`, ogUrl === canonicalHref, `${ogUrl} ≠ ${canonicalHref}`);
  ok(`${page.path}: og:site_name есть`, Boolean(metaContent(html, 'og:site_name')));
  ok(`${page.path}: og:type есть`, Boolean(metaContent(html, 'og:type')));
  ok(`${page.path}: og:title есть`, Boolean(metaContent(html, 'og:title')));
  ok(`${page.path}: og:description есть`, Boolean(metaContent(html, 'og:description')));
  ok(`${page.path}: og:image:alt есть`, Boolean(metaContent(html, 'og:image:alt')));

  const ogImage = metaContent(html, 'og:image');
  ok(`${page.path}: og:image есть`, Boolean(ogImage));
  if (ogImage) {
    ok(`${page.path}: og:image абсолютный`, /^https?:\/\//.test(ogImage), ogImage);
    try {
      const img = await request(new URL(ogImage).pathname + (new URL(ogImage).search || ''));
      ok(`${page.path}: og:image отдаётся 200`, img.status === 200, `получено ${img.status}`);
      ok(`${page.path}: og:image — картинка`, /^image\//i.test(img.headers['content-type'] || ''), img.headers['content-type'] || '—');
    } catch (e) {
      ok(`${page.path}: og:image отдаётся`, false, e.message);
    }
  }
  const twImage = metaContent(html, 'twitter:image');
  ok(`${page.path}: twitter:image абсолютный`, Boolean(twImage) && /^https?:\/\//.test(twImage), twImage || '—');

  const h1 = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)];
  ok(`${page.path}: ровно один H1`, h1.length === 1, `${h1.length} H1`);

  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const noAlt = imgs.filter((t) => !/\balt=["']/i.test(t));
  ok(`${page.path}: alt у всех img`, noAlt.length === 0, `${noAlt.length} без alt`);

  const hrefs = [...html.matchAll(/<a\b[^>]+href=["']([^"']+)["']/gi)].map((m) => m[1]);
  const internal = hrefs.filter((h) => !/^([a-z]+:|#|\/\/)/i.test(h) || h.startsWith('/'));
  ok(`${page.path}: минимум 2 внутренние ссылки`, internal.length >= 2, `${internal.length}`);
  if (page.path === '/') {
    ok('главная: ссылка на /kuzov/', hrefs.some((h) => h === '/kuzov/' || h === 'kuzov/' || h === '/kuzov'));
  }
  if (page.path === '/kuzov/') {
    ok('кузовной: ссылка на главную', hrefs.some((h) => h === '/' || h === '../' || h === '../index.html'));
  }

  if (page.schema.length) {
    const blocks = jsonLdBlocks(html);
    ok(`${page.path}: JSON-LD есть`, blocks.length >= 1, `${blocks.length} блоков`);
    const types = [];
    let parsedAll = true;
    for (const raw of blocks) {
      try {
        const data = JSON.parse(raw);
        collectTypes(data, types);
      } catch (e) {
        parsedAll = false;
        fail.push(`${page.path}: JSON-LD не парсится — ${e.message}`);
        checks++;
      }
    }
    ok(`${page.path}: JSON-LD валидный`, parsedAll);
    for (const t of page.schema) {
      ok(`${page.path}: schema ${t}`, types.includes(t), `есть: ${types.join(', ') || '—'}`);
    }
    ok(`${page.path}: без aggregateRating (self-serving отзывы)`, !types.includes('AggregateRating'));
    ok(`${page.path}: без paymentAccepted (способ оплаты не подтверждён)`, !/"paymentAccepted"\s*:/.test(html));

    if (page.path === '/') {
      const org = blocks.map((b) => { try { return JSON.parse(b); } catch { return null; } })
        .find((b) => b && collectTypes(b).includes('AutoRepair'));
      ok('главная: AutoRepair.name', Boolean(org && org.name));
      ok('главная: AutoRepair.address', Boolean(org && org.address && org.address.streetAddress));
      ok('главная: AutoRepair.telephone', Boolean(org && org.telephone));
      ok('главная: AutoRepair.openingHoursSpecification', Boolean(org && org.openingHoursSpecification));
      ok('главная: AutoRepair.url', Boolean(org && org.url));
      ok('главная: AutoRepair.image', Boolean(org && org.image));
    }
    if (page.path === '/kuzov/') {
      const crumbs = blocks.map((b) => { try { return JSON.parse(b); } catch { return null; } })
        .find((b) => b && collectTypes(b).includes('BreadcrumbList'));
      const items = crumbs && crumbs.itemListElement;
      ok('кузовной: крошки ≥2', Array.isArray(items) && items.length >= 2, `${Array.isArray(items) ? items.length : 0}`);
      const visible = visibleText(html);
      ok('кузовной: крошки видны на странице', /Главная/i.test(visible) && /Кузовной/i.test(visible));
    }
  }
}

for (const path of SERVICE_PAGES) {
  const r = await request(path);
  ok(`${path}: HTTP 200`, r.status === 200, `получено ${r.status}`);
  const robots = metaContent(r.text, 'robots');
  ok(`${path}: noindex всегда`, robots && /noindex/i.test(robots), `robots=${robots}`);
  ok(`${path}: не в sitemap (проверяется ниже)`, true);
}

// ── robots.txt ───────────────────────────────────────────────────────────────
const robotsTxt = await request('/robots.txt');
ok('robots.txt: 200', robotsTxt.status === 200, `получено ${robotsTxt.status}`);
if (robotsTxt.status === 200) {
  ok('robots.txt: text/plain', /text\/plain/i.test(robotsTxt.headers['content-type'] || ''), robotsTxt.headers['content-type'] || '—');
  if (mode === 'demo') {
    ok('robots.txt: Disallow: / на демо', /Disallow:\s*\/\s*$/mi.test(robotsTxt.text));
  } else {
    ok('robots.txt: User-agent: *', /User-agent:\s*\*/i.test(robotsTxt.text));
    ok('robots.txt: Allow: /', /Allow:\s*\/\s*$/mi.test(robotsTxt.text));
    ok('robots.txt: Sitemap абсолютный', /Sitemap:\s*https?:\/\/\S+/i.test(robotsTxt.text), robotsTxt.text.slice(0, 200));
    for (const p of ['/order.html', '/zapis.html', '/demo/', '/presentation/']) {
      ok(`robots.txt: закрыт ${p}`, new RegExp(`Disallow:\\s*${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(robotsTxt.text));
    }
  }
}

// ── sitemap.xml ──────────────────────────────────────────────────────────────
const sitemap = await request('/sitemap.xml');
if (mode === 'prod') {
  ok('sitemap.xml: 200', sitemap.status === 200, `получено ${sitemap.status}`);
  if (sitemap.status === 200) {
    ok('sitemap.xml: XML', /xml/i.test(sitemap.headers['content-type'] || ''), sitemap.headers['content-type'] || '—');
    const locs = [...sitemap.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]);
    const expected = INDEX_PAGES.map((p) => base + p.path).sort();
    const got = [...new Set(locs)].sort();
    ok('sitemap.xml: ровно индексируемые URL', JSON.stringify(got) === JSON.stringify(expected), `есть ${got.join(', ')}`);
    ok('sitemap.xml: lastmod есть', /<lastmod>/i.test(sitemap.text));
    for (const loc of locs) {
      const path = new URL(loc).pathname;
      const r = await request(path);
      ok(`sitemap: ${path} отдаётся 200`, r.status === 200, `получено ${r.status}`);
      const robots = metaContent(r.text, 'robots');
      ok(`sitemap: ${path} без noindex`, !/noindex/i.test(robots || ''), `robots=${robots}`);
    }
  }
} else {
  soft('sitemap.xml: на демо не обязателен', sitemap.status === 404 || sitemap.status === 200, `получено ${sitemap.status}`);
}

// ── 301 и 404 ────────────────────────────────────────────────────────────────
for (const [from, to] of [['/kuzov', '/kuzov/'], ['/kuzov.html', '/kuzov/'], ['/privacy', '/privacy/']]) {
  const r = await request(from);
  ok(`${from}: 301`, r.status === 301, `получено ${r.status}`);
  const loc = r.headers.location || '';
  ok(`${from}: redirect на ${to}`, loc === to || loc === base + to, `location=${loc || '—'}`);
}
const missing = `/definitely-missing-${Date.now()}`;
const nf = await request(missing);
ok('404: статус 404', nf.status === 404, `получено ${nf.status}`);
ok('404: HTML, а не JSON', /text\/html/i.test(nf.headers['content-type'] || ''), nf.headers['content-type'] || '—');
ok('404: человеческий текст', /404|не найдена|не существует/i.test(visibleText(nf.text)));

// ── сжатие, MIME, кэш ────────────────────────────────────────────────────────
const htmlGz = await request('/', { headers: { 'Accept-Encoding': 'gzip, br' } });
ok('сжатие HTML: gzip/br', /gzip|br/i.test(htmlGz.headers['content-encoding'] || ''), htmlGz.headers['content-encoding'] || 'нет');
const cssGz = await request('/styles/v10.css', { headers: { 'Accept-Encoding': 'gzip, br' } });
ok('сжатие CSS: gzip/br', /gzip|br/i.test(cssGz.headers['content-encoding'] || ''), cssGz.headers['content-encoding'] || 'нет');
const avif = await request('/assets/img/abs-facade-480.avif');
ok('AVIF: image/avif', /image\/avif/i.test(avif.headers['content-type'] || ''), avif.headers['content-type'] || '—');
const webp = await request('/assets/img/abs-facade-480.webp');
ok('WebP: image/webp', /image\/webp/i.test(webp.headers['content-type'] || ''), webp.headers['content-type'] || '—');
const cache = await request('/assets/img/abs-facade-480.webp');
const cc = cache.headers['cache-control'] || '';
const maxAge = Number((cc.match(/max-age=(\d+)/i) || [])[1] || 0);
ok('кэш статики: max-age ≥ 86400', maxAge >= 86400, cc || 'нет cache-control');
ok('cache: immutable или public', /public|immutable/i.test(cc), cc || '—');

// ── llms.txt (подсказка, не блокер) ──────────────────────────────────────────
const llms = await request('/llms.txt');
soft('llms.txt: есть (для AI-поиска)', llms.status === 200 && /^#\s+/m.test(llms.text), `получено ${llms.status}`);

// ── отчёт ────────────────────────────────────────────────────────────────────
console.log(`seo-gate: режим ${mode}, база ${base}`);
console.log(`проверок ${checks}, провалов ${fail.length}, предупреждений ${warn.length}`);
if (warn.length) {
  console.log('\nпредупреждения:');
  for (const w of warn) console.log(`  · ${w}`);
}
if (fail.length) {
  console.log('\nНЕ ПРОЙДЕНО:');
  for (const f of fail) console.log(`  ✗ ${f}`);
  process.exit(1);
}
console.log('\nSEO-приёмка пройдена');
