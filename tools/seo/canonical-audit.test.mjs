// Аудит canonical и sitemap на синтетическом сайте-фикстуре.
//
// Зачем отдельный файл: правило пути уже покрыто тестом гейта, а здесь проверяются
// вещи, которых гейт не видит вовсе — настоящий sitemap.xml, дубли canonical между
// страницами и корректность страницы-переезда. Фикстура строится в tmp и удаляется,
// внешняя папка клиента не нужна: тест проходит в чистом клоне.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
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
    // Боевое состояние сайта: страницы из index_pages открыты, остальное закрыто.
    // Так же выглядит site-config.json проекта — сборка в тестах должна повторять её.
    index_allowed: true,
    // Контракт переездов явный: пустой объект допустим, отсутствие ключа — провал.
    redirect_pages: { 'kuzov.html': 'kuzov/index.html' },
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
 *
 * DEPLOY-MANIFEST.txt пишется здесь же: site-gate составляет его по дереву исходников,
 * а аудит сверяет с ним сборку. По умолчанию в манифест идёт состав фикстуры
 * (ожидаемое), а не то, что фактически попало в dist. manifest — для негативных
 * сценариев: страница есть в сборке, но забыта в манифесте, или наоборот.
 */
function writeDist(site, files, { override = {}, omit = [], manifest = null } = {}) {
  const dist = join(site, 'dist');
  for (const [rel, body] of Object.entries({ ...files, ...override })) {
    if (omit.includes(rel)) continue;
    const full = join(dist, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  writeFileSync(join(site, 'DEPLOY-MANIFEST.txt'),
    `${(manifest ?? Object.keys(files)).join('\n')}\n`);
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
  const files = healthy({
    'kuzov/index.html': `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<title>t</title><meta content="noindex, follow" name="robots">
<link rel="canonical" href="${BASE}/kuzov/">
</head><body><h1>t</h1></body></html>`,
  });
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files);
    const res = runAudit(site, ['--dist']);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /а там noindex/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('цель переезда с noindex или второй переезд — провал', () => {
  const noindexFiles = healthy({
    'kuzov/index.html': pageHtml('/kuzov/', { noindex: true }),
  });
  const noindexTarget = makeSite(noindexFiles);
  try {
    writeDist(noindexTarget.site, noindexFiles);
    const res = runAudit(noindexTarget.site, ['--dist']);
    assert.equal(res.status, 1, res.stdout);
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
  const bareFiles = healthy({
    'kuzov/index.html': `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<title>t</title><meta name=robots content=noindex>
<link rel=canonical href="${BASE}/kuzov/">
</head><body><h1>t</h1></body></html>`,
  });
  const bare = makeSite(bareFiles);
  try {
    writeDist(bare.site, bareFiles);
    const res = runAudit(bare.site, ['--dist']);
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


// ── Раунд 6: полнота проверки сборки, а не только найденные файлы ─────────────
// Дефект вердикта Sol: аудит обходил дерево источника, а не сборку. Страница,
// забытая в dist, лишний HTML в публикации, 404, демо и презентации в подкаталогах
// в проверку не попадали вовсе. Плюс отсутствующий dist/sitemap.xml молча
// подменялся картой из исходников.
//
// Ожидаемый состав — DEPLOY-MANIFEST.txt (его site-gate сверяет с исходниками) плюс
// 404.html, который site-build генерирует из tools/seo/404.template.html.

const notFoundHtml = () => `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><title>404</title>
<meta name="robots" content="noindex, nofollow">
</head><body><h1>Страница не найдена</h1></body></html>`;

/** Шаблон 404 на месте — значит сборщик обязан выпустить 404.html. */
const with404Template = (site) => {
  const tpl = join(site, 'tools', 'seo', '404.template.html');
  mkdirSync(dirname(tpl), { recursive: true });
  writeFileSync(tpl, notFoundHtml());
};

/** Полная боевая сборка: индексируемые страницы, служебные, демо, презентация и 404. */
const fullBuild = (over = {}) => ({
  'index.html': pageHtml('/'),
  'ceny/index.html': pageHtml('/ceny/'),
  'kuzov/index.html': pageHtml('/kuzov/'),
  'kuzov.html': redirectHtml(),
  'zapis.html': pageHtml('/zapis.html', { noindex: true }),
  'demo/index.html': pageHtml('/demo/', { noindex: true }),
  'presentation/index.html': pageHtml('/presentation/', { noindex: true }),
  'sitemap.xml': sitemapXml([`${BASE}/`, `${BASE}/ceny/`, `${BASE}/kuzov/`]),
  ...over,
});

test('чистая сборка проходит аудит: состав, 404 и карта сходятся', () => {
  // Позитивный сценарий: все страницы сборки из манифеста, 404 на месте и без
  // canonical, демо и презентация в подкаталогах закрыты, карта сходится.
  const files = fullBuild();
  const { dir, site } = makeSite(files);
  try {
    with404Template(site);
    writeDist(site, files, { override: { '404.html': notFoundHtml() } });
    const res = runAudit(site);
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.match(res.stdout, /ИТОГ: PASS/);
    assert.match(res.stdout, /состав: 8 HTML в dist\//);
    assert.match(res.stdout, /404\.html .*страница ошибки, canonical не нужен/);
    assert.match(res.stdout, /demo\/index\.html/);
    assert.match(res.stdout, /presentation\/index\.html/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('страница из манифеста отсутствует в сборке — провал, даже из подкаталога', () => {
  const files = fullBuild();
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files, { omit: ['presentation/index.html'] });
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /presentation\/index\.html: нет файла сборки dist\/presentation\/index\.html/);
    assert.match(res.stdout, /РАСХОЖДЕНИЯ \(1\)/);
    assert.doesNotMatch(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('лишний HTML в сборке — провал: публикуется не то, что в манифесте', () => {
  const files = fullBuild();
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files, { override: { 'extra/index.html': pageHtml('/extra/', { noindex: true }) } });
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /dist\/extra\/index\.html: HTML есть в сборке, но его нет ни в DEPLOY-MANIFEST\.txt, ни среди страниц, которые генерирует сборщик/);
    assert.match(res.stdout, /РАСХОЖДЕНИЯ \(1\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('404.html предусмотрен сборщиком, но не выпущен — провал', () => {
  const files = fullBuild();
  const { dir, site } = makeSite(files);
  try {
    with404Template(site);
    writeDist(site, files); // шаблон есть, страницы сборки нет
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /404\.html: нет файла сборки dist\/404\.html/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('без DEPLOY-MANIFEST.txt состав сборки не с чем сверять — провал', () => {
  const files = fullBuild();
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files);
    rmSync(join(site, 'DEPLOY-MANIFEST.txt'));
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /нет DEPLOY-MANIFEST\.txt — состав сборки не с чем сверять/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('демо и презентация, уехавшие открытыми, — провал политики индексации', () => {
  // Назначение страницы важнее: служебные экраны, демо и презентации закрыты всегда,
  // даже когда canonical у них верный. Раньше эти каталоги вообще не проверялись.
  const files = fullBuild({
    'demo/index.html': pageHtml('/demo/'),
    'presentation/index.html': pageHtml('/presentation/'),
  });
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files, { override: { '404.html': notFoundHtml() } });
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /demo\/index\.html: страницы нет в index_pages, но в сборке она открыта от индекса/);
    assert.match(res.stdout, /presentation\/index\.html: страницы нет в index_pages, но в сборке она открыта от индекса/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('служебная страница открыта в сборке — провал', () => {
  const files = healthy();
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files, { override: { 'zapis.html': pageHtml('/zapis.html') } });
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /zapis\.html: страницы нет в index_pages, но в сборке она открыта от индекса/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('в режиме сборки нет dist/sitemap.xml — провал, карта из исходников не подмена', () => {
  // Карта в корне исходников есть и корректна, но публикуется сборка: если в dist
  // карты нет, проверять надо отсутствие, а не подставлять исходник.
  const files = healthy();
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files, { omit: ['sitemap.xml'] });
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /в режиме сборки dist\/sitemap\.xml не найден: карта из исходников сборку не заменяет/);
    assert.doesNotMatch(res.stdout, /sitemap\.xml, 3 адресов/);
    assert.doesNotMatch(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test('--sitemap вне сборки — провал: флаг не отменяет запрет подмены', () => {
  // Найдено ревью Sol: в режиме сборки без dist/sitemap.xml вызов
  // `--dist --sitemap=sitemap.xml` читал карту из исходников и давал PASS —
  // ровно та подмена, которую режим запрещает.
  const files = healthy();
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files, { omit: ['sitemap.xml'] }); // в сборке карты нет, в исходниках есть
    const res = runAudit(site, ['--dist', `--sitemap=${join(site, 'sitemap.xml')}`]);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /--sitemap=.*вне dist\/: в режиме сборки карта берётся только из сборки/);
    assert.match(res.stdout, /РАСХОЖДЕНИЯ \(1\)/);
    assert.doesNotMatch(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--sitemap внутри сборки работает и даёт PASS', () => {
  // Явный путь разрешён, когда он указывает на файл сборки: так идут прогоны
  // доказательств (--sitemap=dist/sitemap.xml).
  const files = healthy();
  const { dir, site } = makeSite(files);
  try {
    const dist = writeDist(site, files);
    const res = runAudit(site, ['--dist', `--sitemap=${join(dist, 'sitemap.xml')}`]);
    assert.equal(res.status, 0, res.stdout);
    assert.match(res.stdout, /ИТОГ: PASS/);
    assert.match(res.stdout, /sitemap: dist\/sitemap\.xml, 3 адресов/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── Раунд 6, правка 2: карта сборки — реальный путь, а не имя ────────────────
// Ревью ChatGPT (PARTIAL): в режиме сборки проверялся путь, а не файл. Достаточно
// было сделать dist/sitemap.xml символической ссылкой на карту из исходников или
// подсунуть вторую карту рядом (--sitemap=dist/sitemap-alt.xml) — аудит читал не
// тот файл, который публикуется, и давал PASS. Правило: в режиме сборки проверяется
// ровно фактический dist/sitemap.xml — обычный файл, realpath которого совпадает
// с ожидаемым.

test('dist/sitemap.xml — символическая ссылка на карту из исходников: провал', () => {
  const files = healthy();
  const { dir, site } = makeSite(files);
  try {
    const dist = writeDist(site, files, { omit: ['sitemap.xml'] });
    // Карта исходников лежит рядом с сайтом и корректна: раньше она проходила за сборку.
    symlinkSync(join(site, 'sitemap.xml'), join(dist, 'sitemap.xml'));
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /dist\/sitemap\.xml — символическая ссылка на sitemap\.xml/);
    assert.doesNotMatch(res.stdout, /ИТОГ: PASS/);
    assert.doesNotMatch(res.stdout, /sitemap: dist\/sitemap\.xml, 3 адресов/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dist/sitemap.xml — ссылка на другой файл внутри сборки: тоже провал', () => {
  // Ссылка внутрь dist выглядит безобидно, но публикуется ссылка, а не файл:
  // проверенный realpath и опубликованный путь расходятся.
  const files = healthy();
  const { dir, site } = makeSite(files);
  try {
    const dist = writeDist(site, files);
    writeFileSync(join(dist, 'sitemap-alt.xml'), files['sitemap.xml']);
    rmSync(join(dist, 'sitemap.xml'));
    symlinkSync('sitemap-alt.xml', join(dist, 'sitemap.xml'));
    const res = runAudit(site);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /dist\/sitemap\.xml — символическая ссылка на dist\/sitemap-alt\.xml/);
    assert.doesNotMatch(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--sitemap на альтернативную карту внутри сборки — провал', () => {
  // dist/sitemap.xml на месте и корректен, но проверять просят другую карту:
  // флаг не должен превращаться в способ проверить непубликуемый файл.
  const files = healthy();
  const { dir, site } = makeSite(files);
  try {
    const dist = writeDist(site, files);
    writeFileSync(join(dist, 'sitemap-alt.xml'), files['sitemap.xml']);
    const res = runAudit(site, ['--dist', `--sitemap=${join(dist, 'sitemap-alt.xml')}`]);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /--sitemap=.* — не dist\/sitemap\.xml \(реальный путь dist\/sitemap-alt\.xml\)/);
    assert.match(res.stdout, /РАСХОЖДЕНИЯ \(1\)/);
    assert.doesNotMatch(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--sitemap через ссылку внутри сборки на карту из исходников — провал', () => {
  // Путь по имени лежит в dist, а realpath уводит в исходники: проверка по строке
  // такое пропускала.
  const files = healthy();
  const { dir, site } = makeSite(files);
  try {
    const dist = writeDist(site, files);
    symlinkSync(join(site, 'sitemap.xml'), join(dist, 'link.xml'));
    const res = runAudit(site, ['--dist', `--sitemap=${join(dist, 'link.xml')}`]);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /--sitemap=.* — не dist\/sitemap\.xml \(реальный путь sitemap\.xml\)/);
    assert.doesNotMatch(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--sitemap на фактическую карту сборки с ./ в пути — PASS', () => {
  // Обычный путь, просто не нормализованный: resolve приводит его к тому же файлу,
  // ложного провала быть не должно.
  const files = healthy();
  const { dir, site } = makeSite(files);
  try {
    const dist = writeDist(site, files);
    const res = runAudit(site, ['--dist', `--sitemap=${join(dist, '.', 'sitemap.xml')}`]);
    assert.equal(res.status, 0, res.stdout);
    assert.match(res.stdout, /ИТОГ: PASS/);
    assert.match(res.stdout, /sitemap: dist\/sitemap\.xml, 3 адресов/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


// ── Раунд 6, правка 3: локальная карта при --live и явное назначение переезда ──
// Два дефекта вердикта Sol на becac7d: (а) с --live локальная карта не читалась
// вовсе, поэтому сборка без карты проходила по карте из сети; (б) проверка переезда
// включалась только при найденном meta refresh, поэтому обычная noindex-страница с
// self-canonical на месте kuzov.html проходила как «ok».

const redirectCfg = { redirect_pages: { 'kuzov.html': 'kuzov/index.html' } };

test('legacy-переезд заменён обычной страницей — провал', () => {
  const files = healthy();
  const { dir, site } = makeSite(files, redirectCfg);
  try {
    writeDist(site, files, {
      override: {
        'kuzov.html': pageHtml('/kuzov.html', { noindex: true }), // нет meta refresh
      },
    });
    const res = runAudit(site, ['--dist']);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /kuzov\.html: по site-config\.json это legacy-переезд на kuzov\/index\.html, а в сборке обычная страница без meta refresh/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('legacy-переезд ведёт не туда — провал', () => {
  const files = healthy({ 'kuzov.html': redirectHtml({ target: 'ceny/' }) });
  const { dir, site } = makeSite(files, redirectCfg);
  try {
    writeDist(site, files);
    const res = runAudit(site, ['--dist']);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /kuzov\.html: переезд ведёт на ceny\/index\.html, а по site-config\.json должен на kuzov\/index\.html/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── --live: локальная карта проверяется всегда, сеть добавляется сверху ──────
const pageAt = (base, path, { noindex = false, canonical = true } = {}) => `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><title>t</title>
<meta name="robots" content="${noindex ? 'noindex, nofollow' : 'index, follow'}">
${canonical ? `<link rel="canonical" href="${base}${path}">` : ''}
</head><body><h1>t</h1></body></html>`;

const liveSite = (base) => ({
  'index.html': pageAt(base, '/'),
  'ceny/index.html': pageAt(base, '/ceny/'),
  'kuzov/index.html': pageAt(base, '/kuzov/'),
  'kuzov.html': redirectHtml(),
  'zapis.html': pageAt(base, '/zapis.html', { noindex: true }),
  'sitemap.xml': sitemapXml([`${base}/`, `${base}/ceny/`, `${base}/kuzov/`]),
});

const liveServer = async (base) => {
  const { createServer } = await import('node:http');
  const port = Number(new URL(base).port);
  const xml = sitemapXml([`${base}/`, `${base}/ceny/`, `${base}/kuzov/`]);
  const server = createServer((req, res) => {
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(xml);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(pageAt(base, req.url));
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return server;
};

const withLiveSite = async (fn) => {
  const port = 20000 + Math.floor(Math.random() * 900);
  const base = `http://127.0.0.1:${port}`;
  const server = await liveServer(base);
  const files = liveSite(base);
  const { dir, site } = makeSite(files, { base_url: base, ...redirectCfg });
  try {
    await fn({ site, files, base });
  } finally {
    rmSync(dir, { recursive: true, force: true });
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
};

test('--dist --live без локальной карты — провал, сеть её не заменяет', async () => {
  await withLiveSite(async ({ site, files }) => {
    writeDist(site, files, { omit: ['sitemap.xml'] });
    const res = await runAuditAsync(site, ['--dist', '--live']);
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stdout, /в режиме сборки dist\/sitemap\.xml не найден/);
    assert.doesNotMatch(res.stdout, /ИТОГ: PASS/);
  });
});

test('--dist --live с испорченной локальной картой — провал при здоровой сети', async () => {
  await withLiveSite(async ({ site, files }) => {
    writeDist(site, files, {
      override: { 'sitemap.xml': sitemapXml(['https://other.example/', 'https://other.example/ceny/']) },
    });
    const res = await runAuditAsync(site, ['--dist', '--live']);
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stdout, /sitemap\.xml: https:\/\/other\.example\/ — чужой хост/);
  });
});

test('--dist --live с исправной локальной картой — PASS, проверены обе', async () => {
  await withLiveSite(async ({ site, files, base }) => {
    writeDist(site, files);
    const res = await runAuditAsync(site, ['--dist', '--live']);
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.match(res.stdout, /ИТОГ: PASS/);
    assert.match(res.stdout, new RegExp(`sitemap: dist/sitemap\\.xml \\+ ${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/sitemap\\.xml \\(200\\)`));
  });
});

test('объявленный переезд убран из сборки и манифеста — провал', () => {
  // Ключ redirect_pages, которого нет в проверяемом наборе, молча отключал бы
  // проверку: страницу убрали — и аудит молчит. Манифест правится здесь же, чтобы
  // дефект ловился именно проверкой контракта, а не расхождением состава.
  const files = healthy();
  const { dir, site } = makeSite(files, redirectCfg);
  try {
    writeDist(site, files, {
      omit: ['kuzov.html'],
      manifest: Object.keys(files).filter((k) => k !== 'kuzov.html'),
    });
    const res = runAudit(site, ['--dist']);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /kuzov\.html: объявлен legacy-переездом в site-config\.json, но в сборке dist\/ такой страницы нет/);
    assert.doesNotMatch(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('опечатка в ключе redirect_pages — провал, а не тихое отключение проверки', () => {
  const files = healthy();
  const { dir, site } = makeSite(files, { redirect_pages: { 'kuzov.htm': 'kuzov/index.html' } });
  try {
    writeDist(site, files);
    const res = runAudit(site, ['--dist']);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /kuzov\.htm: объявлен legacy-переездом в site-config\.json, но в сборке dist\/ такой страницы нет/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--live без сборки и без локальной карты — PASS: карту даёт сервер', async () => {
  // Обратная сторона правки: --live сам по себе не требует локальной карты, иначе
  // документированная команда падала бы в чистом клоне (dist/ в .gitignore).
  const port = 20900 + Math.floor(Math.random() * 900);
  const base = `http://127.0.0.1:${port}`;
  const server = await liveServer(base);
  const files = liveSite(base);
  const { dir, site } = makeSite(files, { base_url: base, ...redirectCfg });
  try {
    rmSync(join(site, 'sitemap.xml')); // ни сборки, ни карты рядом
    const res = await runAuditAsync(site, ['--live']);
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.match(res.stdout, /ИТОГ: PASS/);
    assert.match(res.stdout, new RegExp(`sitemap: ${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/sitemap\\.xml \\(200\\)`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});

// ── Раунд 7, правка 2: пять дефектов вердикта Sol на 8c3b7c4 ─────────────────
// (1) protocol-relative адрес переезда; (2) сетевые ошибки и таймаут не обрывают отчёт;
// (3) префикс --live: у сетевых ошибок; (4) noindex исходника не валит цель переезда вне
// сборки; (5) контракт redirect_pages обязан быть явным и валидным.

test('переезд на protocol-relative адрес — чужой хост, провал', () => {
  const files = healthy({ 'kuzov.html': redirectHtml({ target: '//kuzov/index.html' }) });
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files);
    const res = runAudit(site, ['--dist']);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /kuzov\.html: переезд ведёт на https:\/\/kuzov\/index\.html — чужой хост/);
    assert.doesNotMatch(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('переезд на относительный адрес остаётся допустимым', () => {
  const files = healthy({ 'kuzov.html': redirectHtml({ target: './kuzov/' }) });
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files);
    const res = runAudit(site, ['--dist']);
    assert.equal(res.status, 0, res.stdout);
    assert.match(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('нет redirect_pages в конфиге — провал, контракт не отключается молча', () => {
  const files = healthy();
  const { dir, site } = makeSite(files, { redirect_pages: undefined });
  try {
    writeDist(site, files);
    const res = runAudit(site, ['--dist']);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /site-config\.json: нет redirect_pages — контракт legacy-переездов должен быть явным/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('опечатка верхнего ключа redirect_pages — провал', () => {
  const files = healthy();
  const { dir, site } = makeSite(files, { redirect_page: { 'kuzov.html': 'kuzov/index.html' } });
  try {
    writeDist(site, files);
    const res = runAudit(site, ['--dist']);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /site-config\.json: ключ «redirect_page» похож на redirect_pages — опечатка контракта переездов/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('redirect_pages неверного типа (массив) — провал', () => {
  const files = healthy();
  const { dir, site } = makeSite(files, { redirect_pages: ['kuzov.html', 'kuzov/index.html'] });
  try {
    writeDist(site, files);
    const res = runAudit(site, ['--dist']);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /site-config\.json: redirect_pages должен быть объектом \{страница: цель\}, а не массив/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--live: отказ соединения не обрывает отчёт, локальный диагноз виден и есть префикс', async () => {
  // Порт 1 закрыт: сеть обязана дать FAIL с --live:, а не исключение до вывода проблем.
  const base = 'http://127.0.0.1:1';
  const files = Object.fromEntries(Object.entries(healthy()).map(([k, v]) => [k, v.split(BASE).join(base)]));
  const { dir, site } = makeSite(files, { base_url: base });
  try {
    writeDist(site, files, { omit: ['sitemap.xml'] });
    const res = await runAuditAsync(site, ['--dist', '--live']);
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stdout, /в режиме сборки dist\/sitemap\.xml не найден/);
    assert.match(res.stdout, /--live: http:\/\/127\.0\.0\.1:1\/sitemap\.xml не открывается \(/);
    assert.match(res.stdout, /РАСХОЖДЕНИЯ \(2\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--live: карта отвечает 404 — провал с префиксом --live:', async () => {
  const { createServer } = await import('node:http');
  const port = 21800 + Math.floor(Math.random() * 500);
  const base = `http://127.0.0.1:${port}`;
  const server = createServer((req, res) => {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const files = healthy();
  const { dir, site } = makeSite(files, { base_url: base });
  try {
    writeDist(site, files);
    const res = await runAuditAsync(site, ['--dist', '--live']);
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stdout, new RegExp(`--live: sitemap\\.xml по адресу ${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/sitemap\\.xml отвечает 404`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});

test('noindex исходника не валит цель переезда вне режима сборки', () => {
  // В исходнике robots закрыт по умолчанию (демо-состояние), открывает его сборка:
  // судить о цели переезда по исходнику нельзя, иначе `--site` падает ложно.
  const files = healthy({
    'kuzov/index.html': pageHtml('/kuzov/', { noindex: true }),
  });
  const { dir, site } = makeSite(files);
  try {
    // dist/ нет — режим исходников, карта берётся из корня сайта
    const res = runAudit(site);
    assert.equal(res.status, 0, res.stdout);
    assert.match(res.stdout, /ИТОГ: PASS/);
    assert.doesNotMatch(res.stdout, /а там noindex/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('в сборке noindex цели переезда по-прежнему провал', () => {
  const files = healthy({ 'kuzov/index.html': pageHtml('/kuzov/', { noindex: true }) });
  const { dir, site } = makeSite(files);
  try {
    writeDist(site, files);
    const res = runAudit(site, ['--dist']);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stdout, /kuzov\.html: переезд ведёт на kuzov\/index\.html, а там noindex — цель закрыта от индекса/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── Раунд 9: карта считается здоровой только при 200 ────────────────────────
// Sol: `res.ok` принимал HTTP 203 с валидной картой — exit 0 без диагностики.
const sitemapServer = async (status) => {
  const { createServer } = await import('node:http');
  const port = 22000 + Math.floor(Math.random() * 500);
  const base = `http://127.0.0.1:${port}`;
  const xml = sitemapXml([`${base}/`, `${base}/ceny/`, `${base}/kuzov/`]);
  const server = createServer((req, res) => {
    if (req.url === '/sitemap.xml') {
      res.writeHead(status, { 'content-type': 'application/xml' });
      res.end(xml);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(pageAt(base, req.url));
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { base, server };
};

test('--live: карта отвечает 203 с валидным телом — провал, не PASS', async () => {
  const { base, server } = await sitemapServer(203);
  const files = liveSite(base);
  const { dir, site } = makeSite(files, { base_url: base });
  try {
    writeDist(site, files);
    const res = await runAuditAsync(site, ['--dist', '--live']);
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stdout, new RegExp(`--live: sitemap\\.xml по адресу ${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/sitemap\\.xml отвечает 203`));
    assert.doesNotMatch(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});

test('--live: карта отвечает 200 — PASS остаётся', async () => {
  const { base, server } = await sitemapServer(200);
  const files = liveSite(base);
  const { dir, site } = makeSite(files, { base_url: base });
  try {
    writeDist(site, files);
    const res = await runAuditAsync(site, ['--dist', '--live']);
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.match(res.stdout, /ИТОГ: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});
