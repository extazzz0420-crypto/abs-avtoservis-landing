// Аудит canonical и sitemap на синтетическом сайте-фикстуре.
//
// Зачем отдельный файл: правило пути уже покрыто тестом гейта, а здесь проверяются
// вещи, которых гейт не видит вовсе — настоящий sitemap.xml, дубли canonical между
// страницами и корректность страницы-переезда. Фикстура строится в tmp и удаляется,
// внешняя папка клиента не нужна: тест проходит в чистом клоне.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const audit = resolve(here, 'canonical-audit.mjs');
const BASE = 'https://abs.example';

const pageHtml = (path, { canonical = true, noindex = false } = {}) => `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8">
<title>t</title>
${noindex ? '<meta name="robots" content="noindex, nofollow">' : '<meta name="robots" content="index, follow">'}
${canonical ? `<link rel="canonical" href="${BASE}${path}">` : ''}
</head><body><h1>t</h1></body></html>`;

const redirectHtml = ({ target = 'kuzov/', noindex = true, canonical = null } = {}) => `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8">
<title>переезд</title>
${noindex ? '<meta name="robots" content="noindex, nofollow">' : ''}
${canonical ? `<link rel="canonical" href="${canonical}">` : ''}
<meta http-equiv="refresh" content="0; url=${target}">
</head><body><a href="${target}">перейти</a></body></html>`;

const sitemapXml = (urls) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc></url>`).join('\n')}
</urlset>
`;

/** Собрать сайт-фикстуру. files — карта «путь → содержимое». */
function makeSite(files, cfgOver = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'abs-audit-'));
  const site = join(dir, 'site');
  mkdirSync(site, { recursive: true });
  const cfg = {
    base_url: BASE,
    // kuzov/index.html — цель переезда kuzov.html: переезд обязан вести на индексируемую страницу
    index_pages: ['index.html', 'ceny/index.html', 'kuzov/index.html'],
    ...cfgOver,
  };
  writeFileSync(join(site, 'site-config.json'), JSON.stringify(cfg, null, 2));
  for (const [rel, body] of Object.entries(files)) {
    const full = join(site, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return { dir, site };
}

const runAudit = (site, extra = []) =>
  spawnSync(process.execPath, [audit, `--site=${site}`, ...extra], { encoding: 'utf8' });

/** Базовый здоровый набор: две индексируемые страницы, служебная и переезд. */
const healthy = (over = {}) => ({
  'index.html': pageHtml('/'),
  'ceny/index.html': pageHtml('/ceny/'),
  'zapis.html': pageHtml('/zapis.html', { noindex: true }),
  'kuzov.html': redirectHtml(),
  'kuzov/index.html': pageHtml('/kuzov/'),
  'sitemap.xml': sitemapXml([`${BASE}/`, `${BASE}/ceny/`, `${BASE}/kuzov/`]),
  ...over,
});

test('здоровый сайт с настоящим sitemap.xml проходит аудит', () => {
  const { dir, site } = makeSite(healthy(), { index_pages: ['index.html', 'ceny/index.html', 'kuzov/index.html'] });
  try {
    const res = runAudit(site);
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.match(res.stdout, /ИТОГ: PASS/);
    assert.match(res.stdout, /sitemap.xml, 3 адресов/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('без sitemap.xml аудит падает, а не молчит', () => {
  const files = healthy();
  delete files['sitemap.xml'];
  const { dir, site } = makeSite(files, { index_pages: ['index.html', 'ceny/index.html', 'kuzov/index.html'] });
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /sitemap\.xml не найден/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('дубль адреса в карте сайта — провал', () => {
  const { dir, site } = makeSite(healthy({
    'sitemap.xml': sitemapXml([`${BASE}/`, `${BASE}/ceny/`, `${BASE}/kuzov/`, `${BASE}/`]),
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /адрес \/ повторяется/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('переезд в карте сайта — провал', () => {
  const { dir, site } = makeSite(healthy({
    'sitemap.xml': sitemapXml([`${BASE}/`, `${BASE}/ceny/`, `${BASE}/kuzov/`, `${BASE}/kuzov.html`]),
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /kuzov\.html — страница-переезд/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('служебная страница в карте сайта — провал', () => {
  const { dir, site } = makeSite(healthy({
    'sitemap.xml': sitemapXml([`${BASE}/`, `${BASE}/ceny/`, `${BASE}/kuzov/`, `${BASE}/zapis.html`]),
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /zapis\.html — служебная страница вне index_pages/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('query, чужой хост и мёртвый адрес в карте — провал', () => {
  const { dir, site } = makeSite(healthy({
    'sitemap.xml': sitemapXml([
      `${BASE}/`,
      `${BASE}/ceny/`,
      `${BASE}/kuzov/`,
      `${BASE}/ceny/?utm_source=yandex`,
      'https://other.example/',
      `${BASE}/net-takoy-stranicy/`,
    ]),
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /параметры запроса/);
    assert.match(res.stdout, /чужой хост/);
    assert.match(res.stdout, /такой страницы в дереве нет/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('индексируемая страница забыта в карте сайта — провал', () => {
  const { dir, site } = makeSite(healthy({
    'sitemap.xml': sitemapXml([`${BASE}/`, `${BASE}/kuzov/`]),
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /нет индексируемой страницы ceny\/index\.html/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('две страницы с одним canonical — провал', () => {
  const { dir, site } = makeSite(healthy({
    'ceny/index.html': pageHtml('/'),      // та же ссылка, что у главной
    'sitemap.xml': sitemapXml([`${BASE}/`, `${BASE}/kuzov/`]),
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /заявлен 2 страницами/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('переезд с canonical и без noindex — провал', () => {
  const { dir, site } = makeSite(healthy({
    'kuzov.html': redirectHtml({ noindex: false, canonical: `${BASE}/kuzov.html` }),
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /страница-переезд не должна нести canonical/);
    assert.match(res.stdout, /страница-переезд без noindex/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('переезд в никуда — провал', () => {
  const { dir, site } = makeSite(healthy({
    'kuzov.html': redirectHtml({ target: 'kuzov-new/' }),
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /переезд ведёт на kuzov-new\/index\.html, а такой страницы нет/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('битый base_url в конфиге — провал с объяснением', () => {
  const { dir, site } = makeSite(healthy(), { index_pages: ['index.html', 'ceny/index.html', 'kuzov/index.html'] });
  try {
    writeFileSync(join(site, 'site-config.json'), JSON.stringify({
      base_url: 'https://abs.example/abs',
      index_pages: ['index.html', 'ceny/index.html'],
    }, null, 2));
    const res = runAudit(site);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /base_url «https:\/\/abs\.example\/abs» некорректен/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('canonical с query прямо на странице — провал', () => {
  const { dir, site } = makeSite(healthy({
    'ceny/index.html': `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<title>t</title><meta name="robots" content="index, follow">
<link rel="canonical" href="${BASE}/ceny/?utm_source=tg">
</head><body><h1>t</h1></body></html>`,
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /лишние параметры запроса/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
