import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Локальный демо-стенд АБС: только loopback, только чтение статики.
 *
 * Зачем: показать состояния формы, чата и аналитики без API, без POST и без
 * настоящих заявок. Файлы живут в tools/ — эта папка не входит в деплой
 * (site-gate.mjs: SHIP_EXCLUDE), поэтому в публичной сборке демо нет вовсе:
 * ни по query, ни по hash, ни по конфигу его не включить.
 *
 * Безопасность: сервер отказывается слушать не-loopback адрес, отдаёт только
 * GET/HEAD внутри папки сайта, ставит CSP с connect-src 'none' и
 * form-action 'none' и считает каждый запрос — тест проверяет, что POST и
 * внешних запросов не было.
 */

const SITE_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const DEMO_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.avif': 'image/avif',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

const CSP = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "script-src 'none'",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** Демо-стенд не должен оказаться в сети: только петля. */
export function assertLoopback(host) {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
}

function inside(base, target) {
  const full = resolve(base, target);
  return full === base || full.startsWith(base + sep) ? full : null;
}

export function createDemoServer({ siteRoot = SITE_ROOT, demoDir = DEMO_DIR } = {}) {
  const log = [];

  const server = createServer(async (req, res) => {
    const method = req.method || 'GET';
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    log.push({ method, path: url.pathname });

    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' });
      res.end('Демо-стенд принимает только GET');
      return;
    }

    let file = null;
    if (url.pathname === '/' || url.pathname === '/index.html') {
      file = join(demoDir, 'index.html');
    } else if (url.pathname.startsWith('/styles/') || url.pathname.startsWith('/assets/')) {
      file = inside(siteRoot, url.pathname);
    } else {
      file = inside(demoDir, url.pathname);
    }

    if (!file) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Нет такого файла');
      return;
    }

    try {
      const info = await stat(file);
      if (!info.isFile()) throw new Error('not a file');
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': MIME[extname(file)] || 'application/octet-stream',
        'content-security-policy': CSP,
        'x-abs-demo': 'local-only',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      if (method === 'HEAD') res.end();
      else res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Нет такого файла');
    }
  });

  server.demoLog = log;
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const host = process.env.ABS_DEMO_HOST || '127.0.0.1';
  const port = Number(process.env.ABS_DEMO_PORT || 8123);
  if (!assertLoopback(host)) {
    console.error('demo: слушаю только loopback (127.0.0.1/::1), иначе демо утечёт в сеть');
    process.exit(2);
  }
  const server = createDemoServer();
  server.listen(port, host, () => {
    console.log(`АБС демо (только локально): http://${host}:${port}/`);
    console.log('Ничего не отправляется: POST/форма/сеть запрещены политикой страницы.');
  });
}
