import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDemoServer, assertLoopback } from '../demo/server.mjs';

const ROOT = new URL('../../', import.meta.url);
const read = (path) => readFile(fileURLToPath(new URL(path, ROOT)), 'utf8');

async function withServer(run) {
  const server = createDemoServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    await run(base, server);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('demo: только loopback', () => {
  assert.equal(assertLoopback('127.0.0.1'), true);
  assert.equal(assertLoopback('::1'), true);
  assert.equal(assertLoopback('localhost'), true);
  assert.equal(assertLoopback('0.0.0.0'), false);
  assert.equal(assertLoopback('hub.tail0bf343.ts.net'), false);
});

test('demo: страница отдаётся с запретом сети и без форм', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-abs-demo'), 'local-only');
    const csp = res.headers.get('content-security-policy') || '';
    assert.match(csp, /connect-src 'none'/);
    assert.match(csp, /form-action 'none'/);
    assert.match(csp, /script-src 'none'/);

    const html = await res.text();
    assert.match(html, /ДЕМО/);
    assert.ok(!/<form\b/i.test(html), 'в демо нет формы, которую можно отправить');
    assert.ok(!/<script\b/i.test(html), 'в демо нет скриптов');
    assert.ok(!/fetch\s*\(|sendBeacon|XMLHttpRequest/.test(html), 'сетевых вызовов нет');
    assert.ok(!/https?:\/\/(?!127\.0\.0\.1)/.test(html.replace(/https:\/\/t\.me/g, '')), 'внешних адресов нет');
  });
});

test('demo: только чтение — POST отклоняется и попадает в лог', async () => {
  await withServer(async (base, server) => {
    const res = await fetch(`${base}/`, { method: 'POST', body: 'x' });
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('allow'), 'GET, HEAD');
    const posts = server.demoLog.filter((entry) => entry.method !== 'GET' && entry.method !== 'HEAD');
    assert.equal(posts.length, 1, 'ни одного POST, кроме проверочного');
    assert.equal(server.demoLog.filter((entry) => entry.method === 'POST').length, 1);
  });
});

test('demo: production-сборка не знает про демо', async () => {
  const index = await read('index.html');
  assert.ok(!/tools\/demo|local-demo|ДЕМО/.test(index), 'index.html не содержит демо-кода');

  const manifest = await read('DEPLOY-MANIFEST.txt');
  assert.ok(!manifest.split('\n').some((line) => line.startsWith('tools/')), 'tools/ не уезжает в деплой');

  const server = await read('tools/demo/server.mjs');
  assert.match(server, /assertLoopback/);
  assert.ok(!/process\.env\.ABS_DEMO_HOST \|\| '0\.0\.0\.0'/.test(server), 'по умолчанию не 0.0.0.0');
});
