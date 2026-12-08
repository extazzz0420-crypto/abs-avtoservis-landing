// Аудит canonical и sitemap на синтетическом сайте-фикстуре.
//
// Зачем отдельный файл: правило пути уже покрыто тестом гейта, а здесь проверяются
// вещи, которых гейт не видит вовсе — настоящий sitemap.xml, дубли canonical между
// страницами и корректность страницы-переезда. Фикстура строится в tmp и удаляется,
// внешняя папка клиента не нужна: тест проходит в чистом клоне.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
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

/**
 * Собрать dist/ из файлов фикстуры — так, как его делает site-build: страницы есть,
 * содержимое можно подменить (override) или не выпускать вовсе (omit).
 */
function writeDist(site, files, { override = {}, omit = [] } = {}) {
  const dist = join(site, 'dist');
  for (const [rel, body] of Object.entries({ ...files, ...override })) {
    if (omit.includes(rel)) continue;
    const full = join(dist, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dist;
}

// Живой прогон нельзя запускать через spawnSync: он блокирует цикл событий, и
// локальный сервер в этом же процессе не успевает ответить (аудит висит).
const runAuditAsync = (site, extra = []) => new Promise((resolve) => {
  const child = spawn(process.execPath, [audit, `--site=${site}`, ...extra]);
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.on('close', (status) => resolve({ status, stdout, stderr }));
});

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

test('пустой sitemap.xml и файл без корня — провал, а не «проверять нечего»', () => {
  for (const [name, body, expect] of [
    ['пустой файл', '', /sitemap\.xml пуст/],
    ['не карта сайта', '<html><body>oops</body></html>', /корень — <html>, а нужен <urlset>/],
    ['обрезанный XML', '<?xml version="1.0"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://abs.example/</loc></url>', /нет закрывающего/],
  ]) {
    const { dir, site } = makeSite(healthy({ 'sitemap.xml': body }));
    try {
      const res = runAudit(site);
      assert.equal(res.status, 1, `${name}: ожидался провал\n${res.stdout}`);
      assert.match(res.stdout, expect, name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('карта с чужим корнем отклоняется, даже если адреса внутри верные', () => {
  const inner = sitemapXml([`${BASE}/`, `${BASE}/ceny/`, `${BASE}/kuzov/`]);
  const wrapped = inner.replace(/^<\?xml[^>]*\?>\s*/, '');
  const { dir, site } = makeSite(healthy({
    'sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>\n<document>\n${wrapped}\n</document>\n`,
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /корень — <document>, а нужен <urlset>/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('noindex ловится при любом порядке атрибутов meta robots', () => {
  // Sol: `<meta content="noindex, follow" name="robots">` проходил, потому что
  // проверка требовала name перед noindex.
  const { dir, site } = makeSite(healthy({
    'kuzov/index.html': `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<title>t</title><meta content="noindex, follow" name="robots">
<link rel="canonical" href="${BASE}/kuzov/">
</head><body><h1>t</h1></body></html>`,
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /а там noindex/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('цель переезда с noindex или второй переезд — провал', () => {
  const noindexTarget = makeSite(healthy({
    'kuzov/index.html': pageHtml('/kuzov/', { noindex: true }),
  }));
  try {
    const res = runAudit(noindexTarget.site);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /переезд ведёт на kuzov\/index\.html, а там noindex/);
  } finally {
    rmSync(noindexTarget.dir, { recursive: true, force: true });
  }

  const chained = makeSite(healthy({
    'kuzov/index.html': redirectHtml({ target: 'kuzov-new/' }),
    'kuzov-new/index.html': pageHtml('/kuzov-new/'),
  }));
  try {
    const res = runAudit(chained.site);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /а это ещё один переезд/);
  } finally {
    rmSync(chained.dir, { recursive: true, force: true });
  }
});

test('устаревший noindex в исходнике не валит аудит, если сборка его снимает', () => {
  // site-build переписывает meta robots из site-config: в исходнике /kuzov/ лежит
  // старый noindex, а на сайте страница индексируется. Судим по сборке.
  const files = healthy({ 'kuzov/index.html': pageHtml('/kuzov/', { noindex: true }) });
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files, { override: { 'kuzov/index.html': pageHtml('/kuzov/') } });
    const res = runAudit(site);
    assert.equal(res.status, 0, res.stdout);
    assert.match(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--live: 404 и X-Robots-Tag: noindex на цели валят аудит', async () => {
  const { createServer } = await import('node:http');
  const port = 18000 + Math.floor(Math.random() * 900);
  const base = `http://127.0.0.1:${port}`;
  const xml = sitemapXml([`${base}/`, `${base}/ceny/`]);
  const server = createServer((req, res) => {
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(xml);
    } else if (req.url === '/ceny/') {
      res.writeHead(200, { 'x-robots-tag': 'noindex' });
      res.end('<html><body>ceny</body></html>');
    } else if (req.url === '/kuzov/') {
      res.writeHead(404);
      res.end('нет');
    } else {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<!DOCTYPE html><html><head><meta name="robots" content="index, follow"><link rel="canonical" href="${base}${req.url}"></head><body>ok</body></html>`);
    }
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const { dir, site } = makeSite(healthy(), { base_url: base });
  try {
    const res = await runAuditAsync(site, ['--live']);
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stdout, /отдаёт X-Robots-Tag: noindex/);
    assert.match(res.stdout, /отвечает 404/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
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

// ── Раунд 3: структура карты, ложные <loc>, пустые ?/#, live-HTML ───────────

test('<loc> внутри комментария не считается адресом карты', () => {
  const inner = sitemapXml([`${BASE}/`, `${BASE}/ceny/`, `${BASE}/kuzov/`]);
  const ghost = inner.replace('</urlset>', `  <!-- старый адрес: <loc>https://other.example/ghost/</loc> -->\n</urlset>`);
  const { dir, site } = makeSite(healthy({ 'sitemap.xml': ghost }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.match(res.stdout, /ИТОГ: PASS/);
    assert.doesNotMatch(res.stdout, /other\.example/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('повреждённый XML отклоняется, а не разбирается «как получится»', () => {
  const valid = sitemapXml([`${BASE}/`, `${BASE}/ceny/`, `${BASE}/kuzov/`]);
  const cases = [
    ['нарушенная вложенность', valid.replace('</url>\n  <url><loc>https://abs.example/ceny/', '</urlset>\n  <url><loc>https://abs.example/ceny/'), /ожидался <\/url>|лишний закрывающий/],
    ['<url> без <loc>', valid.replace('<loc>https://abs.example/ceny/</loc>', '<lastmod>2026-12-01</lastmod>'), /<url> без <loc>/],
    ['неизвестный элемент', valid.replace('<loc>https://abs.example/ceny/</loc>', '<loc>https://abs.example/ceny/</loc><ghost>x</ghost>'), /неизвестный элемент <ghost>/],
    ['два корня', `${valid}<urlset><url><loc>${BASE}/</loc></url></urlset>`, /корневых элементов 2/],
    ['незакрытый комментарий', `${valid}<!-- хвост`, /комментарий <!-- не закрыт/],
  ];
  for (const [name, body, expect] of cases) {
    const { dir, site } = makeSite(healthy({ 'sitemap.xml': body }));
    try {
      const res = runAudit(site);
      assert.equal(res.status, 1, `${name}: ожидался провал\n${res.stdout}`);
      assert.match(res.stdout, expect, name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('sitemapindex отклоняется как нарушение контракта АБС, а не как «не стандарт»', () => {
  const index = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>${BASE}/sitemap-pages.xml</loc></sitemap>
</sitemapindex>
`;
  const { dir, site } = makeSite(healthy({ 'sitemap.xml': index }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /корень — <sitemapindex>, а нужен <urlset>/);
    assert.match(res.stdout, /стандарт Sitemap допускает/);
    assert.match(res.stdout, /docs\/SITEMAP-CONTRACT\.md/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('пустые «?» и «#» в адресах карты — провал', () => {
  const { dir, site } = makeSite(healthy({
    'sitemap.xml': sitemapXml([`${BASE}/`, `${BASE}/ceny/`, `${BASE}/kuzov/`, `${BASE}/ceny/?`, `${BASE}/kuzov/#`]),
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /пустой «\?» в адресе/);
    assert.match(res.stdout, /пустой «#» в адресе/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--live: meta robots noindex и чужой canonical в HTML валят аудит', async () => {
  const { createServer } = await import('node:http');
  const port = 19000 + Math.floor(Math.random() * 900);
  const base = `http://127.0.0.1:${port}`;
  const xml = sitemapXml([`${base}/`, `${base}/ceny/`]);
  const server = createServer((req, res) => {
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(xml);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (req.url === '/') {
      res.end(`<!DOCTYPE html><html><head><meta content="noindex, follow" name="robots"><link rel="canonical" href="${base}/"></head><body>ok</body></html>`);
      return;
    }
    // canonical ведёт на главную: страница /ceny/ заявляет чужой адрес
    res.end(`<!DOCTYPE html><html><head><meta name="robots" content="index, follow"><link rel="canonical" href="${base}/"></head><body>ok</body></html>`);
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const { dir, site } = makeSite(healthy(), { base_url: base });
  try {
    const res = await runAuditAsync(site, ['--live']);
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stdout, /в HTML meta robots noindex/);
    assert.match(res.stdout, /canonical http:\/\/127\.0\.0\.1:\d+\/ не совпадает с путём \/ceny\//);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});

test('--live: адреса на чужом хосте из карты не запрашиваются', async () => {
  const { createServer } = await import('node:http');
  let foreignHits = 0;
  const foreign = createServer((req, res) => {
    foreignHits += 1;
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body>чужой</body></html>');
  });
  const foreignPort = 20000 + Math.floor(Math.random() * 900);
  await new Promise((r) => foreign.listen(foreignPort, '127.0.0.1', r));

  const port = 21000 + Math.floor(Math.random() * 900);
  const base = `http://127.0.0.1:${port}`;
  const xml = sitemapXml([`${base}/`, `${base}/ceny/`, `${base}/kuzov/`, `http://127.0.0.1:${foreignPort}/chuzhoy/`]);
  const server = createServer((req, res) => {
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(xml);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html><html><head><meta name="robots" content="index, follow"><link rel="canonical" href="${base}${req.url}"></head><body>ok</body></html>`);
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const { dir, site } = makeSite(healthy(), { base_url: base });
  try {
    const res = await runAuditAsync(site, ['--live']);
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stdout, /чужой хост/);
    assert.equal(foreignHits, 0, `аудит пошёл на посторонний хост ${foreignHits} раз`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    server.closeAllConnections?.();
    foreign.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    await new Promise((r) => foreign.close(r));
  }
});

test('canonical в HTML-комментарии не считается разметкой', () => {
  const page = (body) => `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<title>t</title><meta name="robots" content="index, follow">
${body}
</head><body><h1>t</h1></body></html>`;
  // 1) canonical только в комментарии — его нет
  const hidden = makeSite(healthy({
    'ceny/index.html': page(`<!-- <link rel="canonical" href="${BASE}/ceny/"> -->`),
  }));
  try {
    const res = runAudit(hidden.site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /ceny\/index\.html: нет canonical/);
  } finally {
    rmSync(hidden.dir, { recursive: true, force: true });
  }
  // 2) в комментарии «правильный», в разметке — чужой путь: побеждает разметка
  const wrong = makeSite(healthy({
    'ceny/index.html': page(`<!-- <link rel="canonical" href="${BASE}/ceny/"> -->
<link rel="canonical" href="${BASE}/wrong/">`),
  }));
  try {
    const res = runAudit(wrong.site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /не совпадает с путём \/ceny\//);
  } finally {
    rmSync(wrong.dir, { recursive: true, force: true });
  }
});

test('robots noindex без кавычек и адрес карты в комментарии', () => {
  // meta без кавычек — тот же запрет
  const bare = makeSite(healthy({
    'kuzov/index.html': `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<title>t</title><meta name=robots content=noindex>
<link rel=canonical href="${BASE}/kuzov/">
</head><body><h1>t</h1></body></html>`,
  }));
  try {
    const res = runAudit(bare.site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /а там noindex/);
  } finally {
    rmSync(bare.dir, { recursive: true, force: true });
  }

  // <loc> внутри комментария — не адрес карты, лишней страницы быть не должно
  const commented = makeSite(healthy({
    'sitemap.xml': sitemapXml([`${BASE}/`, `${BASE}/ceny/`, `${BASE}/kuzov/`])
      .replace('</urlset>', `  <!-- <url><loc>${BASE}/net-takoy/</loc></url> -->\n</urlset>`),
  }));
  try {
    const res = runAudit(commented.site);
    assert.equal(res.status, 0, res.stdout);
  } finally {
    rmSync(commented.dir, { recursive: true, force: true });
  }
});

test('закрывающий тег карты с мусором — провал до проверки адресов', () => {
  const broken = sitemapXml([`${BASE}/`, `${BASE}/ceny/`, `${BASE}/kuzov/`])
    .replace('</urlset>', '</urlset invalid>');
  const { dir, site } = makeSite(healthy({ 'sitemap.xml': broken }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /лишними символами/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


// ── Раунд 4: разметку читает парсер, а не шаблон по строке ───────────────────
// Регрессии взяты из ревью: шаблон по строке находил «canonical» и «noindex»
// где угодно — в чужом атрибуте, внутри JS, внутри комментария.

test('canonical в чужом атрибуте (data-rel / data-href) — не canonical', () => {
  // Прежний шаблон \brel= совпадал в `data-rel`, а \bhref= — в `data-href`,
  // поэтому ссылка из разметки для соцсетей выдавала себя за canonical.
  const decoy = `<link rel="preconnect" data-rel="canonical" data-href="https://evil.example/stolen/">`;
  const page = (body) => `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<title>t</title><meta name="robots" content="index, follow">
${decoy}
${body}
</head><body><a data-rel="canonical" data-href="https://evil.example/stolen/">x</a></body></html>`;
  // 1) настоящий canonical есть, и он единственный
  const ok = makeSite(healthy({
    'ceny/index.html': page(`<link rel="alternate" href="${BASE}/other/"><link rel="canonical" href="${BASE}/ceny/">`),
  }));
  try {
    const res = runAudit(ok.site);
    assert.equal(res.status, 0, res.stdout);
    assert.doesNotMatch(res.stdout, /evil\.example/);
  } finally {
    rmSync(ok.dir, { recursive: true, force: true });
  }
  // 2) настоящего canonical нет — чужой атрибут его не заменяет
  const bare = makeSite(healthy({ 'ceny/index.html': page('') }));
  try {
    const res = runAudit(bare.site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /ceny\/index\.html: нет canonical/);
  } finally {
    rmSync(bare.dir, { recursive: true, force: true });
  }
});

test('canonical внутри строки JavaScript — не разметка', () => {
  const js = makeSite(healthy({
    'ceny/index.html': `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<title>t</title><meta name="robots" content="index, follow">
<script>window.TEMPLATE = '<link rel="canonical" href="${BASE}/ceny/">';</script>
</head><body><h1>t</h1></body></html>`,
  }));
  try {
    const res = runAudit(js.site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /ceny\/index\.html: нет canonical/);
  } finally {
    rmSync(js.dir, { recursive: true, force: true });
  }
});

test('два разных canonical — провал: поиск не выбирает ни один', () => {
  const { dir, site } = makeSite(healthy({
    'ceny/index.html': `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<title>t</title><meta name="robots" content="index, follow">
<link rel="canonical" href="${BASE}/ceny/">
<link rel="canonical" href="${BASE}/kuzov/">
</head><body><h1>t</h1></body></html>`,
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /2 разных rel=canonical .* при конфликте поиск не выбирает ни один/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('noindex в постороннем атрибуте запретом не считается', () => {
  // Прежний шаблон искал слово noindex во всём теге, поэтому служебная пометка
  // `data-note="noindex"` закрывала индексируемую страницу от аудита.
  const { dir, site } = makeSite(healthy({
    'kuzov/index.html': `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<title>t</title><meta name="robots" content="index, follow" data-note="noindex">
<link rel="canonical" href="${BASE}/kuzov/">
</head><body><h1>t</h1></body></html>`,
  }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 0, res.stdout);
    assert.match(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('закрывающий тег карты со слешем (</urlset/>) — провал', () => {
  // Для шаблона `</urlset/>` неотличим от нормального закрывающего тега.
  const broken = sitemapXml([`${BASE}/`, `${BASE}/ceny/`, `${BASE}/kuzov/`])
    .replace('</urlset>', '</urlset/>');
  const { dir, site } = makeSite(healthy({ 'sitemap.xml': broken }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /закрывающий тег с лишними символами/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('DTD и внешние сущности не разбираются: содержимое файла в карту не попадает', () => {
  // Карта с объявлением внешней сущности: парсер не имеет права её разрешать.
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE urlset [<!ENTITY stolen SYSTEM "file:///etc/passwd">]>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>&stolen;</loc></url>
  <url><loc>${BASE}/</loc></url>
</urlset>
`;
  const { dir, site } = makeSite(healthy({ 'sitemap.xml': xml }));
  try {
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /сущность объявлена, но не определена/);
    assert.doesNotMatch(res.stdout, /root:|daemon:/, 'содержимое внешнего файла не должно попадать в вывод');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test('индексируемая страница, опубликованная с noindex, — провал', () => {
  // /kuzov/ объявлена индексируемой, canonical у неё верный, но сборка оставила
  // noindex: страницу не увидят, а карта её обещает.
  const files = healthy();
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files, { override: { 'kuzov/index.html': pageHtml('/kuzov/', { noindex: true }) } });
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /kuzov\/index\.html: в сборке мета robots «noindex»/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


// ── Раунд 5: три дефекта, подтверждённые ChatGPT/Sol ─────────────────────────
// 1) saxes сообщает «unexpected end» об оборванной конструкции, которую наше
//    дерево не видит вовсе; подавлять это сообщение — значит пропускать битый файл.
// 2) DOCTYPE отклоняется по событию парсера, а не «если в нём есть сущности».
// 3) в режиме сборки canonical, robots и refresh читаются из dist, а отсутствующая
//    страница сборки — провал, без подмены исходником.

test('оборванный комментарий после закрытого корня — провал', () => {
  // Карта корректна, но файл оборван на комментарии после </urlset>. Случай «<!-»
  // парсер называет «unexpected end», и раньше это сообщение подавлялось — карта
  // считалась корректной, хотя её хвост не разбирается.
  const valid = sitemapXml([`${BASE}/`, `${BASE}/ceny/`, `${BASE}/kuzov/`]);
  for (const [name, tail, expect] of [
    ['комментарий без закрытия', '<!-- старый адрес', /комментарий <!-- не закрыт/],
    ['оборванное начало комментария', '<!-', /обрывается на незавершённой конструкции/],
    ['оборванный тег в хвосте', '<url', /обрывается на незавершённой конструкции/],
  ]) {
    const { dir, site } = makeSite(healthy({ 'sitemap.xml': `${valid}${tail}` }));
    try {
      const res = runAudit(site);
      assert.equal(res.status, 1, `${name}: ожидался провал\n${res.stdout}`);
      assert.match(res.stdout, expect, name);
      assert.doesNotMatch(res.stdout, /ИТОГ: PASS/, name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('любой DOCTYPE отклоняется — в том числе без объявленных сущностей', () => {
  const body = (decl) => `<?xml version="1.0" encoding="UTF-8"?>\n${decl}\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`
    + `  <url><loc>${BASE}/</loc></url>\n  <url><loc>${BASE}/ceny/</loc></url>\n  <url><loc>${BASE}/kuzov/</loc></url>\n</urlset>\n`;
  for (const [name, decl] of [
    ['DOCTYPE без сущностей', '<!DOCTYPE urlset>'],
    ['DOCTYPE с внутренним подмножеством', '<!DOCTYPE urlset [<!ELEMENT urlset ANY>]>'],
    ['DOCTYPE с внешним DTD', '<!DOCTYPE urlset SYSTEM "https://dtd.example/sitemap.dtd">'],
  ]) {
    const { dir, site } = makeSite(healthy({ 'sitemap.xml': body(decl) }));
    try {
      const res = runAudit(site);
      assert.equal(res.status, 1, `${name}: ожидался провал\n${res.stdout}`);
      assert.match(res.stdout, /DOCTYPE не допускается/, name);
      assert.doesNotMatch(res.stdout, /ИТОГ: PASS/, name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('ошибочный canonical в сборке валит аудит, даже если исходник верен', () => {
  // Исходник /kuzov/index.html несёт правильный canonical, а сборка — чужой путь.
  // Аудит обязан читать canonical из dist: публикуется сборка.
  const files = healthy();
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files, { override: { 'kuzov/index.html': pageHtml('/kuzov-old/') } });
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /kuzov\/index\.html: canonical .*\/kuzov-old\/ не совпадает с путём \/kuzov\//);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('страницы сборки нет — провал без подмены исходником', () => {
  const files = healthy();
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files, { omit: ['kuzov/index.html'] });
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /kuzov\/index\.html: нет файла сборки dist\/kuzov\/index\.html/);
    assert.doesNotMatch(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--dist без каталога сборки — провал, а не тихая проверка исходников', () => {
  const { dir, site } = makeSite(healthy());
  try {
    const res = runAudit(site, ['--dist']);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /dist\/ не найден/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
