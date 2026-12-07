// Регрессия канонического пути страницы.
//
// Повод: site-gate считал ожидаемый путь плоской страницы как путь её каталога —
// для zapis.html получалось '/./'. Из-за этого правильный canonical (/zapis.html)
// был провалом, а мусорный (https://abs.maveno.ru/./) проходил. Тест проверяет
// и правило, и поведение самого гейта на копии сайта с намеренно битым canonical.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectedCanonicalPath, canonicalIssue } from '../lib/canonical.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const site = resolve(here, '../..');
const clientRoot = resolve(site, '../..');
const copyMd = resolve(clientRoot, '03-copy/copy.md');

test('путь canonical: каталог — с index.html, плоская страница — сам файл', () => {
  assert.equal(expectedCanonicalPath('index.html'), '/');
  assert.equal(expectedCanonicalPath('ceny/index.html'), '/ceny/');
  assert.equal(expectedCanonicalPath('privacy/index.html'), '/privacy/');
  assert.equal(expectedCanonicalPath('zapis.html'), '/zapis.html');
  assert.equal(expectedCanonicalPath('order.html'), '/order.html');
  assert.equal(expectedCanonicalPath('nested/deep/page.html'), '/nested/deep/page.html');
});

test('верный canonical принимается, включая плоские страницы', () => {
  const base = 'https://abs.maveno.ru';
  assert.equal(canonicalIssue('https://abs.maveno.ru/', 'index.html', base), null);
  assert.equal(canonicalIssue('https://abs.maveno.ru/ceny/', 'ceny/index.html', base), null);
  assert.equal(canonicalIssue('https://abs.maveno.ru/zapis.html', 'zapis.html', base), null);
  assert.equal(canonicalIssue('https://abs.maveno.ru/order.html', 'order.html', base), null);
});

test('ошибочный canonical отклоняется с правильной причиной', () => {
  const base = 'https://abs.maveno.ru';
  assert.equal(canonicalIssue(undefined, 'zapis.html', base), 'missing');
  assert.equal(canonicalIssue('/zapis.html', 'zapis.html', base), 'relative');
  // именно этот вид гейт раньше считал правильным для zapis.html
  assert.equal(canonicalIssue('https://abs.maveno.ru/./', 'zapis.html', base), 'path');
  assert.equal(canonicalIssue('https://abs.maveno.ru/zapis.html/', 'zapis.html', base), 'path');
  assert.equal(canonicalIssue('https://abs.maveno.ru/ceny/', 'kuzov/index.html', base), 'path');
  assert.equal(canonicalIssue('https://hub.tail0bf343.ts.net:8443/zapis.html', 'zapis.html', base), 'host');
});

test('гейт на копии сайта: чистая сборка проходит, битый canonical — провал', (t) => {
  if (!existsSync(copyMd)) {
    t.skip(`нет ${copyMd} — текстовая приёмка недоступна`);
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'gate-canon-'));
  try {
    const copy = join(dir, 'site');
    cpSync(site, copy, {
      recursive: true,
      filter: (src) => !/[\\/](\.git|node_modules|reports|qa)([\\/]|$)/.test(src),
    });
    const text = join(dir, 'copy.md');
    cpSync(copyMd, text);
    const gate = join(copy, 'tools/site-gate.mjs');
    const run = () => spawnSync(process.execPath, [gate, `--copy=${text}`], { encoding: 'utf8', cwd: copy });

    const clean = run();
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.match(clean.stdout, /приёмка пройдена/);

    const page = join(copy, 'zapis.html');
    const broken = readFileSync(page, 'utf8').replace(
      /<link rel="canonical" href="[^"]*">/,
      '<link rel="canonical" href="https://abs.maveno.ru/./">',
    );
    writeFileSync(page, broken);

    const bad = run();
    assert.equal(bad.status, 1, 'битый canonical обязан валить приёмку');
    assert.match(bad.stdout, /zapis\.html: canonical https:\/\/abs\.maveno\.ru\/\.\/ не совпадает с путём \/zapis\.html/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
