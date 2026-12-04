#!/usr/bin/env node
// site-build.mjs — сборка сайта АБС к публикации: домен, robots, sitemap, JSON-LD, 404.
//
// Зачем: OG, canonical, robots.txt и sitemap.xml требуют абсолютных URL и появляются
// только при сборке. Состояние запуска живёт в site-config.json (одно поле вместо флагов
// в четырёх местах), а не в правках HTML руками.
//
// Корень сайта — каталог над tools/, поэтому сборщик работает и в 05-site, и в worktree.
//
// Что делает:
//   1) читает site-config.json и DEPLOY-MANIFEST.txt;
//   2) копирует файлы манифеста в dist/;
//   3) в HTML: og:url / og:image / og:image:secure_url / twitter:image → абсолютные
//      (с учётом пути страницы), og:site_name, canonical, политика индекса;
//   4) генерирует robots.txt, sitemap.xml (prod), llms.txt, 404.html;
//   5) в prod вставляет JSON-LD из tools/seo/*.json с подстановкой {{BASE}};
//   6) пишет dist/DEPLOY-MANIFEST.txt по фактическому содержимому dist.
//
// Запуск:
//   node tools/site-build.mjs                                  # как в site-config.json
//   node tools/site-build.mjs --base-url=http://127.0.0.1:10001 --index   # прод-проба
//   node tools/site-build.mjs --base-url=http://127.0.0.1:10002           # демо-проба
//
// Код возврата 1 — конфигурация несобираемая (--index без base, index_allowed без base).

import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, copyFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname, join, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderPrices } from './prices-render.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const seoTemplates = join(root, 'tools', 'seo');

const argv = process.argv.slice(2);
const argVal = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};

const cfg = JSON.parse(readFileSync(join(root, 'site-config.json'), 'utf8'));

// CLI переопределяет конфиг только на один запуск и не пишет в него.
const baseArg = argVal('base-url');
const indexFlag = argv.includes('--index');
const base = (baseArg ?? cfg.base_url ?? '').replace(/\/$/, '');
const indexAllowed = indexFlag || cfg.index_allowed === true;

if (indexFlag && !base) {
  console.error('site-build: --index без base — canonical, OG и sitemap будут битыми; передай --base-url=<url>');
  process.exit(1);
}
if (indexAllowed && !base) {
  console.error('site-build: index_allowed=true, но base_url пуст — canonical и OG будут битыми');
  process.exit(1);
}

const siteName = cfg.site_name || 'АБС-Автосервис';
const indexPages = Array.isArray(cfg.index_pages) && cfg.index_pages.length
  ? cfg.index_pages
  : ['index.html'];
const defaultOgImage = cfg.default_og_image || '/assets/img/og-index-1200.jpg';

const manifest = readFileSync(join(root, 'DEPLOY-MANIFEST.txt'), 'utf8')
  .split('\n').map((x) => x.trim()).filter(Boolean);

// ── Хэш содержимого для CSS/JS ────────────────────────────────────────────────
// ?v=N правился руками, и правка стилей без смены версии оставляла на телефоне
// старую таблицу (кэш неделя): клиент видел смесь старых и новых слоёв.
// Содержимое изменилось → изменился URL, кэш промахивается сам.
const assetHashes = new Map();
for (const rel of manifest) {
  if (!/\.(?:css|js)$/i.test(rel)) continue;
  const hash = createHash('sha256').update(readFileSync(join(root, rel))).digest('hex').slice(0, 10);
  assetHashes.set(rel.split('\\').join('/'), hash);
}

// Локальную ссылку приводим к пути от корня и подменяем ?v= на хэш файла.
const versionAssets = (html, pageRel) => html.replace(
  /\b(href|src)=(["'])([^"']+?\.(?:css|js))(?:\?[^"']*)?\2/gi,
  (m, attr, q, url) => {
    if (/^(?:[a-z]+:)?\/\//i.test(url) || url.startsWith('data:')) return m;
    const clean = url.split('?')[0].split('#')[0];
    if (clean.startsWith('/')) return m; // корневые адреса dist не описывает
    const abs = resolve(root, dirname(pageRel), clean);
    const target = relative(root, abs).split('\\').join('/');
    const hash = assetHashes.get(target);
    return hash ? `${attr}=${q}${clean}?v=${hash}${q}` : m;
  },
);

// ── Путь страницы и абсолютные адреса ────────────────────────────────────────
// index.html → /, kuzov/index.html → /kuzov/, zapis.html → /zapis.html.
// Файл в корне живёт по своему имени: /zapis/, которого нет на диске, дал бы canonical в 404.
const publicPath = (rel) => {
  if (rel === 'index.html') return '/';
  const dir = dirname(rel).replace(/\\/g, '/');
  if (basename(rel) === 'index.html') return `/${dir}/`;
  return `/${rel.replace(/\\/g, '/')}`;
};

// Значение картинки в исходнике бывает корневым (/assets/…), относительным (assets/…)
// и относительным вверх (../assets/… на /kuzov/). Все три приводятся к корню сайта.
const toRootPath = (value, rel) => {
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith('//')) return `https:${value}`;
  if (value.startsWith('/')) return value;
  const dir = dirname(rel).replace(/\\/g, '/');
  const joined = dir === '.' ? value : `${dir}/${value}`;
  const parts = [];
  for (const seg of joined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return `/${parts.join('/')}`;
};
const toAbs = (value, rel) => {
  const p = toRootPath(value, rel);
  return /^https?:\/\//i.test(p) ? p : base + p;
};

const setMetaContent = (html, key, value) => {
  const re = new RegExp(`<meta\\b[^>]*(?:property|name)=["']${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>`, 'i');
  const tag = (html.match(re) || [])[0];
  if (!tag) return html;
  const next = tag.replace(/content=["'][^"']*["']/i, `content="${value}"`);
  return html.replace(tag, next);
};

// ── robots-политика ──────────────────────────────────────────────────────────
// Индексируются только index_pages и только при index_allowed=true. Служебные экраны
// (order, zapis, demo, presentation, legacy kuzov.html, 404) остаются noindex всегда.
const robotsContent = (rel) => {
  const listed = indexPages.includes(rel);
  return indexAllowed && listed ? 'index, follow' : 'noindex, nofollow';
};
const applyRobots = (html, rel) => {
  const want = robotsContent(rel);
  const re = /<meta\b[^>]*name=["']robots["'][^>]*>/i;
  const tag = (html.match(re) || [])[0];
  if (tag) {
    return html.replace(tag, tag.replace(/content=["'][^"']*["']/i, `content="${want}"`));
  }
  return html.replace(/<\/head>/i, `<meta name="robots" content="${want}">\n</head>`);
};

// ── JSON-LD: только при известном base, только страницы с шаблоном ───────────
// seo-gate проверяет разметку в обоих режимах, поэтому условие — base, а не index:
// без домена (боевая демо-сборка) URL/@id заполнить нечем, и блок не вставляется.
const JSONLD = {
  'index.html': ['auto-repair.json'],
  'ceny/index.html': ['breadcrumbs-ceny.json'],
  'kuzov/index.html': ['service-kuzov.json', 'breadcrumbs-kuzov.json'],
  'remont-hodovoy/index.html': ['service-hodovaya.json', 'breadcrumbs-hodovaya.json'],
  'diagnostika/index.html': ['service-diagnostika.json', 'breadcrumbs-diagnostika.json'],
};
const jsonLdFor = (rel) => {
  if (!base) return '';
  const files = JSONLD[rel];
  if (!files) return '';
  return files.map((f) => {
    const raw = readFileSync(join(seoTemplates, f), 'utf8').replaceAll('{{BASE}}', base);
    JSON.parse(raw); // шаблон с битым JSON должен падать на сборке, а не в индексе
    return `<script type="application/ld+json">\n${raw.trim()}\n</script>\n`;
  }).join('');
};

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

let rewritten = 0;
for (const rel of manifest) {
  const src = join(root, rel);
  if (!existsSync(src)) {
    console.error(`site-build: ${rel} из манифеста отсутствует`);
    process.exit(1);
  }
  const out = join(dist, rel);
  mkdirSync(dirname(out), { recursive: true });

  if (!rel.endsWith('.html')) {
    copyFileSync(src, out);
    // Динамические импорты внутри JS писали версию руками (`chat.js?v=9`):
    // правка chat.js не доезжала до телефона, где файл закэширован. Ставим хэш.
    if (rel.endsWith('.js')) {
      const js = readFileSync(out, 'utf8');
      const versioned = js.replace(
        /(['"])(\.{1,2}\/[\w./-]+\.js)\?[^'"]*\1/g,
        (m, q, url) => {
          const target = relative(root, resolve(root, dirname(rel), url)).split('\\').join('/');
          const hash = assetHashes.get(target);
          return hash ? `${q}${url}?v=${hash}${q}` : m;
        },
      );
      if (versioned !== js) writeFileSync(out, versioned);
    }
    continue;
  }

  let html = readFileSync(src, 'utf8');
  html = renderPrices(html);
  html = versionAssets(html, rel);
  const pagePath = publicPath(rel);
  const absPage = base ? base + pagePath : null;

  if (base) {
    // OG и twitter: абсолютный URL обязателен, иначе превью в Telegram не собирается
    html = html.replace(
      /<meta\b[^>]*(?:property|name)=["'](og:image|og:image:secure_url|twitter:image)["'][^>]*>/gi,
      (tag, key) => {
        const m = tag.match(/content=["']([^"']*)["']/i);
        if (!m) return tag;
        return tag.replace(m[0], `content="${toAbs(m[1], rel)}"`);
      },
    );

    // og:url — на саму страницу; og:site_name — если разметка его ещё не знает
    if (!/property=["']og:url["']/i.test(html)) {
      const anchor = /<meta\b[^>]*property=["']og:type["'][^>]*>/i;
      const line = `<meta property="og:url" content="${absPage}">`;
      html = anchor.test(html)
        ? html.replace(anchor, (t) => `${t}\n${line}`)
        : html.replace(/<\/head>/i, `${line}\n</head>`);
    } else {
      html = setMetaContent(html, 'og:url', absPage);
    }
    if (!/property=["']og:site_name["']/i.test(html)) {
      const anchor = /<meta\b[^>]*property=["']og:title["'][^>]*>/i;
      const line = `<meta property="og:site_name" content="${siteName}">`;
      html = anchor.test(html)
        ? html.replace(anchor, (t) => `${t}\n${line}`)
        : html.replace(/<\/head>/i, `${line}\n</head>`);
    }

    // og:image:secure_url — только на https: под http-превью такой URL был бы ложью
    if (/^https:/i.test(base) && /property=["']og:image["']/i.test(html)) {
      const img = (html.match(/<meta\b[^>]*property=["']og:image["'][^>]*content=["']([^"']*)["']/i) || [])[1];
      if (img && !/property=["']og:image:secure_url["']/i.test(html)) {
        html = html.replace(/(<meta\b[^>]*property=["']og:image["'][^>]*>)/i, `$1\n<meta property="og:image:secure_url" content="${img}">`);
      }
    }

    // canonical: всем HTML, кроме legacy-редиректа kuzov.html и сгенерированного 404
    if (rel !== 'kuzov.html' && rel !== '404.html') {
      if (/<link[^>]+rel=["']canonical["']/i.test(html)) {
        html = html.replace(/(<link[^>]+rel=["']canonical["'][^>]*href=["'])([^"']*)(["'])/i, (m, a, _p, z) => a + absPage + z);
      } else {
        html = html.replace(/<\/head>/i, `<link rel="canonical" href="${absPage}">\n</head>`);
      }
    }
  }

  html = applyRobots(html, rel);

  // og:image:alt без картинки — мусор; на страницах без своего снимка берём дефолтный
  if (base && !/property=["']og:image["']/i.test(html) && rel !== '404.html') {
    const line = `<meta property="og:image" content="${toAbs(defaultOgImage, 'index.html')}">\n` +
      `<meta property="og:image:alt" content="${siteName}">`;
    html = html.replace(/<\/head>/i, `${line}\n</head>`);
  }

  const ld = jsonLdFor(rel);
  if (ld) html = html.replace(/<\/head>/i, `${ld}</head>`);

  writeFileSync(out, html);
  rewritten++;
}

// ── robots.txt: демо закрыто целиком, прод открывает только страницы сайта ────
const robotsTxt = indexAllowed
  ? [
    '# АБС-Автосервис — боевой домен',
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /order.html',
    'Disallow: /zapis.html',
    'Disallow: /demo/',
    'Disallow: /presentation/',
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n')
  : [
    '# АБС-Автосервис — предпросмотр: индексация закрыта до боевого домена',
    'User-agent: *',
    'Disallow: /',
    '',
  ].join('\n');
writeFileSync(join(dist, 'robots.txt'), robotsTxt);

// ── sitemap.xml: только prod и ровно индексируемые страницы ───────────────────
const today = new Date().toISOString().slice(0, 10);
if (indexAllowed && base) {
  const urls = indexPages.map((rel) => `  <url>\n    <loc>${base}${publicPath(rel)}</loc>\n    <lastmod>${today}</lastmod>\n  </url>`).join('\n');
  writeFileSync(join(dist, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
}

// ── llms.txt: одна фраза из описания страницы, без новых обещаний ─────────────
if (base) {
  const indexHtml = readFileSync(join(root, 'index.html'), 'utf8');
  const desc = (indexHtml.match(/<meta\b[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i) || [])[1] || '';
  const links = indexPages.map((rel) => {
    const label = rel === 'index.html' ? 'Главная' : basename(dirname(rel));
    const name = {
      kuzov: 'Кузовной ремонт',
      ceny: 'Цены на ремонт и ТО',
      'remont-hodovoy': 'Ремонт ходовой и тормозов',
      diagnostika: 'Диагностика автомобиля',
      privacy: 'Обработка персональных данных',
    }[label] || label;
    return `- [${name}](${base}${publicPath(rel)})`;
  }).join('\n');
  writeFileSync(join(dist, 'llms.txt'),
    `# ${siteName}\n\n> ${desc}\n\n${links}\n`);
}

// ── 404.html: своя страница вместо JSON-заглушки сервера ──────────────────────
const tpl404 = join(seoTemplates, '404.template.html');
if (existsSync(tpl404)) {
  writeFileSync(join(dist, '404.html'), versionAssets(readFileSync(tpl404, 'utf8'), '404.html'));
}

// ── Манифест dist: по фактическому содержимому, чтобы site-gate не расходился ─
const SHIP_EXCLUDE = ['qa/', 'reports/', 'design/', 'dist/', '.git/', '.git', 'tools/', 'content/', 'assets/docs/',
  '.hermes.md', 'abs-prototype.zip', 'README.md', 'DEPLOY-MANIFEST.txt'];
const walk = (dir, out = []) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(relative(dist, full).split('\\').join('/'));
  }
  return out;
};
const distFiles = walk(dist)
  .filter((f) => !SHIP_EXCLUDE.some((x) => (x.endsWith('/') ? f.startsWith(x) : f === x)))
  .sort();
writeFileSync(join(dist, 'DEPLOY-MANIFEST.txt'), distFiles.join('\n') + '\n');

console.log(`site-build: ${manifest.length} файлов из манифеста, HTML обработано ${rewritten}, в dist/ ${distFiles.length + 1}`);
console.log(`  base_url=${base || '—'}, index=${indexAllowed ? 'да' : 'нет'}, site_name=${siteName}`);
console.log(`  robots.txt=${indexAllowed ? 'Allow + Sitemap' : 'Disallow: /'}, sitemap.xml=${indexAllowed && base ? 'есть' : 'нет'}, ` +
  `llms.txt=${base ? 'есть' : 'нет'}, 404.html=${existsSync(tpl404) ? 'есть' : 'нет'}, ` +
  `JSON-LD=${base ? Object.keys(JSONLD).join(', ') : 'нет (base не задан)'}`);
