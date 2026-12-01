#!/usr/bin/env node
// preview-server.mjs — локальный предпросмотр собранного dist/ с поведением боевого Caddy.
//
// Зачем отдельный сервер: `python -m http.server` не отдаёт gzip/br, не знает .avif и .woff2,
// отдаёт 200 на несуществующий путь и не делает 301. Из-за этого SEO-приёмка падала бы
// не на сайте, а на стенде, и дефекты «на глаз» уезжали бы в прод.
//
// Повторяет правила tools/deploy/Caddyfile: сжатие, MIME, кэш, редиректы, 404, nosniff.
// Зависимостей нет, только встроенные модули Node >= 18.
//
// Запуск: node tools/preview-server.mjs --root=dist --port=10001 --host=0.0.0.0
//
// /api/* на предпросмотре не проксируется: ответ 501 с no-store, чтобы форма не считала
// стенд боевым API. Прокси живёт в Caddy (tools/deploy/Caddyfile) и в automation.

import http from 'node:http';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, extname, sep } from 'node:path';
import { gzipSync, brotliCompressSync, constants as zlibConstants } from 'node:zlib';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const root = resolve(arg('root', 'dist'));
const port = Number(arg('port', '10001'));
const host = arg('host', '127.0.0.1');

// Расширения → MIME. Часть типов Node не знает (avif, woff2), и браузер получает
// application/octet-stream: картинка не рисуется, шрифт не грузится.
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.pdf': 'application/pdf',
};
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.mjs', '.json', '.xml', '.txt', '.svg', '.md']);

const IMMUTABLE = new Set(['.avif', '.webp', '.png', '.jpg', '.jpeg', '.svg', '.ico', '.woff2', '.woff', '.pdf']);
const WEEK = new Set(['.css', '.js', '.mjs']);
const HOUR = new Set(['/robots.txt', '/sitemap.xml', '/llms.txt']);

const cacheFor = (pathname, ext) => {
  if (pathname.startsWith('/api/')) return 'no-store';
  if (HOUR.has(pathname)) return 'public, max-age=3600';
  if (IMMUTABLE.has(ext)) return 'public, max-age=31536000, immutable';
  if (WEEK.has(ext)) return 'public, max-age=604800';
  if (ext === '.html') return 'no-cache';
  return 'public, max-age=3600';
};

// 301 вместо 200+meta refresh: склеивание адреса и сохранённый вес страницы.
const REDIRECTS = new Map([
  ['/kuzov.html', '/kuzov/'],
  ['/kuzov', '/kuzov/'],
  ['/privacy', '/privacy/'],
]);

const pickEncoding = (header = '') => {
  const accepts = String(header).toLowerCase();
  if (/\bbr\b/.test(accepts)) return 'br';
  if (/\bgzip\b/.test(accepts)) return 'gzip';
  return null;
};

const send = (req, res, status, headers, body = null) => {
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || body === null) res.end();
  else res.end(body);
};

const notFound = (req, res) => {
  const file = join(root, '404.html');
  const headers = {
    'Content-Type': MIME['.html'],
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Accept-Encoding',
  };
  if (!existsSync(file)) {
    return send(req, res, 404, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' }, '404: страница не найдена\n');
  }
  const buf = readFileSync(file);
  const enc = pickEncoding(req.headers['accept-encoding']);
  if (enc) {
    headers['Content-Encoding'] = enc;
    headers['Content-Length'] = String(enc === 'br'
      ? brotliCompressSync(buf, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } }).length
      : gzipSync(buf, { level: 6 }).length);
    return send(req, res, 404, headers, enc === 'br'
      ? brotliCompressSync(buf, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } })
      : gzipSync(buf, { level: 6 }));
  }
  headers['Content-Length'] = String(buf.length);
  return send(req, res, 404, headers, buf);
};

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname);
  } catch {
    return send(req, res, 400, { 'Content-Type': 'text/plain; charset=utf-8' }, '400: битый адрес\n');
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(req, res, 405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }, '405: только GET и HEAD\n');
  }

  // /api/* на предпросмотре не обслужен: стенд без бэкенда не должен отвечать как API.
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    return send(req, res, 501, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }, '{"error":"preview has no api backend"}\n');
  }

  const redirect = REDIRECTS.get(pathname);
  if (redirect) {
    return send(req, res, 301, { Location: redirect, 'Cache-Control': 'no-cache' });
  }

  // Каталог без завершающего слэша — 301 на слэш, как Caddy: иначе относительные
  // пути внутри страницы разрешаются от родителя и ломают CSS.
  if (!pathname.endsWith('/') && existsSync(join(root, pathname)) && statSync(join(root, pathname)).isDirectory()) {
    return send(req, res, 301, { Location: `${pathname}/`, 'Cache-Control': 'no-cache' });
  }

  let rel = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
  const file = join(root, rel);

  // Выход из корня dist запрещён: «..» в URL не должен читать файлы клиента.
  if (!file.startsWith(root + sep) && file !== root) return notFound(req, res);
  if (!existsSync(file) || !statSync(file).isFile()) return notFound(req, res);

  const ext = extname(file).toLowerCase();
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': cacheFor(pathname, ext),
    'X-Content-Type-Options': 'nosniff',
  };

  const size = statSync(file).size;
  if (COMPRESSIBLE.has(ext)) {
    headers.Vary = 'Accept-Encoding';
    const enc = pickEncoding(req.headers['accept-encoding']);
    if (enc && size > 512) {
      const buf = readFileSync(file);
      const out = enc === 'br'
        ? brotliCompressSync(buf, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } })
        : gzipSync(buf, { level: 6 });
      headers['Content-Encoding'] = enc;
      headers['Content-Length'] = String(out.length);
      return send(req, res, 200, headers, out);
    }
  }

  headers['Content-Length'] = String(size);
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
});

server.listen(port, host, () => {
  console.log(`preview-server: ${root} → http://${host}:${port}`);
  console.log('  gzip/br, MIME avif/webp/woff2, кэш по типу, 301 /kuzov и /privacy, 404 из 404.html');
});
