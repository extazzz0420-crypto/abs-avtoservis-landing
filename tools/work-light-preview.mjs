#!/usr/bin/env node
// Isolated preview: serves the homepage and read-only supporting pages on loopback.
// This is not a build or deploy path. No back end, proxy, directory listing or POST.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { renderPrices } from './prices-render.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PORT = Number(process.argv[2] ?? 4179);
const HOST = '127.0.0.1';
const HTML = new Set(['index.html', 'ceny/index.html', 'kuzov/index.html', 'diagnostika/index.html', 'remont-hodovoy/index.html', 'privacy/index.html']);
const CODE = new Set(['work-light-preview.js', 'form.js', 'motion.js', 'chat.js', 'chat-mount.js', 'map-zoom.js', 'favicon.ico']);
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml', '.webp':'image/webp', '.avif':'image/avif', '.png':'image/png', '.jpg':'image/jpeg', '.ico':'image/x-icon', '.woff2':'font/woff2' };
const TEXT = new Set(['.html', '.js', '.css', '.svg']);
const UNVERIFIED_BODY_PHOTOS = /^assets\/img\/(?:kuzov-(?:before|after)-wide|og-kuzov-1200)\./;

function renderSupportingPage(html, path) {
  // These are static V21 templates, not a second working enquiry flow.
  html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<\/head>/i, '<style>@view-transition{navigation:none}</style>$&');
  if (path === 'kuzov/index.html') {
    // Omit the unverified pair in preview only; leave the V21 source intact.
    html = html.replace(/<figure\b[^>]*\sdata-case(?=[\s>])[^>]*>[\s\S]*?<\/figure>/i, '')
      .replace(/<meta\b[^>]*\b(?:property="og:image(?::[a-z]+)?"|name="twitter:image")\s[^>]*>/gi, '')
      .replace('name="twitter:card" content="summary_large_image"', 'name="twitter:card" content="summary"')
      .replace(/<\/head>/i, '<style>body.v19 .khero .khero__grid{grid-template-columns:minmax(0,1fr)}body.v19 .khero .khero__copy{max-width:48rem}</style>$&');
  }
  const lead = /(<section\b[^>]*\sid="lead"[^>]*>)[\s\S]*?(<\/section>)/i;
  const hasLead = lead.test(html);
  if (hasLead) {
    html = html
      .replace(lead, '$1<div class="shell"><h2 id="lead-title">Форма заявки в прототипе</h2><p class="leadsec__lede">Данные не отправляются.</p><a class="btn btn--main" href="/#lead">Открыть форму прототипа</a></div>$2')
      .replace(/\bhref="#lead"/g, 'href="/#lead"')
      .replace(/<button\b[^>]*>[\s\S]*?<\/button>/gi, '')
      .replace(/<div class="ct__map-zoom" hidden>[\s\S]*?<\/div>/gi, '')
      .replace(/<link\b[^>]*\shref="[^"]*\/leadform\.css[^"<>]*"[^>]*>/gi, '');
  }
  const formLink = hasLead ? ' · <a href="/#lead">Перейти к демоформе</a>' : '';
  const banner = `<p style="margin:0;padding:8px 20px;background:#e3eaf3;color:#0b2f5f">Вспомогательная страница V21 · только просмотр · <a href="/">Вернуться к прототипу</a>${formLink}</p>`;
  const skipLink = /<a\b[^>]*\sclass="skip"[^>]*>[\s\S]*?<\/a>/i;
  return html.replace(skipLink.test(html) ? skipLink : /<body\b[^>]*>/i, match => match + banner);
}

const server = createServer(async (req, res) => {
  try {
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow:'GET, HEAD' }).end(); return; }
    let path = decodeURIComponent(new URL(req.url, `http://${HOST}`).pathname).slice(1);
    if (path.endsWith('/') || path === '') path += 'index.html';
    const file = resolve(ROOT, path);
    const ext = extname(file);
    if (UNVERIFIED_BODY_PHOTOS.test(path) || !file.startsWith(resolve(ROOT) + sep) || !MIME[ext] || !(
      HTML.has(path) || CODE.has(path) || /^styles\/[a-z\d-]+\.css$/.test(path) ||
      /^assets\/(?:fonts|img)\/[a-z\d.-]+$/.test(path) || /^assets\/favicon(?:-v19)?\.svg$/.test(path)
    )) { res.writeHead(404).end(); return; }

    let data = await readFile(file);
    if (HTML.has(path)) {
      const html = renderPrices(data.toString('utf8'));
      data = Buffer.from(path === 'index.html' ? html : renderSupportingPage(html, path));
    }
    const headers = {
      'Content-Type': MIME[ext],
      'Content-Security-Policy': `default-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'; script-src ${path === 'index.html' ? "'self'" : "'none'"}; img-src 'self' data:`,
      'Cache-Control':'no-cache', 'X-Robots-Tag':'noindex, nofollow', 'X-Content-Type-Options':'nosniff',
    };
    if (TEXT.has(ext)) {
      headers.Vary = 'Accept-Encoding';
      if (/\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
        headers['Content-Encoding'] = 'gzip';
        data = gzipSync(data);
      }
    }
    headers['Content-Length'] = data.length;
    res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : data);
  } catch (error) {
    res.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
    if (error.code !== 'ENOENT') console.error(error.message);
  }
});
server.listen(PORT, HOST, () => console.log(`Work Light preview: http://${HOST}:${server.address().port}/`));
