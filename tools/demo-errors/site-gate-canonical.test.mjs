// Регрессия canonical и base_url — воспроизводимая из чистого git checkout.
//
// Повод: site-gate считал ожидаемый путь плоской страницы как путь её каталога —
// для zapis.html получалось '/./'. Из-за этого правильный canonical (/zapis.html)
// был провалом, а мусорный (https://abs.maveno.ru/./) проходил.
//
// Второй повод: ссылка с ?utm=, #якорем или логином в адресе путь не меняет, поэтому
// старый гейт её принимал. Битый base_url («https://abs.maveno.ru/abs» или с ?…)
// вообще выключал сверку хоста — гейт «проходил» на сломанном конфиге.
//
// Тест не пропускается никогда: текст для сверки лежит в репозитории
// (content/copy.md), внешняя папка клиента не нужна. Так его можно прогнать
// в чистом клоне без 03-copy/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectedCanonicalPath, canonicalIssue, canonicalProblemText, baseIssue } from '../lib/canonical.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const site = resolve(here, '../..');
const vendoredCopy = resolve(site, 'content/copy.md');

test('текст для приёмки лежит в репозитории — чистый клон не зависит от папки клиента', () => {
  assert.equal(existsSync(vendoredCopy), true, `нет ${vendoredCopy}: гейт не сможет сверить H1 и лид`);
  assert.ok(readFileSync(vendoredCopy, 'utf8').includes('## Запрещённые формулировки'), 'в content/copy.md нет раздела стоп-слов');
});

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
  assert.equal(canonicalIssue('', 'zapis.html', base), 'missing');
  assert.equal(canonicalIssue('/zapis.html', 'zapis.html', base), 'relative');
  assert.equal(canonicalIssue('zapis.html', 'zapis.html', base), 'relative');
  // именно этот вид гейт раньше считал правильным для zapis.html
  assert.equal(canonicalIssue('https://abs.maveno.ru/./', 'zapis.html', base), 'path');
  assert.equal(canonicalIssue('https://abs.maveno.ru/zapis.html/', 'zapis.html', base), 'path');
  assert.equal(canonicalIssue('https://abs.maveno.ru/ceny/', 'kuzov/index.html', base), 'path');
  assert.equal(canonicalIssue('https://hub.tail0bf343.ts.net:8443/zapis.html', 'zapis.html', base), 'host');
});

test('отрицательные кейсы: query, hash, логин в адресе', () => {
  const base = 'https://abs.maveno.ru';
  // ?utm_source=… в canonical — это другой адрес той же страницы
  assert.equal(canonicalIssue('https://abs.maveno.ru/zapis.html?utm_source=tg', 'zapis.html', base), 'query');
  assert.equal(canonicalIssue('https://abs.maveno.ru/ceny/?page=2', 'ceny/index.html', base), 'query');
  // фрагмент делает из страницы ссылку на блок внутри неё
  assert.equal(canonicalIssue('https://abs.maveno.ru/zapis.html#form', 'zapis.html', base), 'hash');
  assert.equal(canonicalIssue('https://abs.maveno.ru/#top', 'index.html', base), 'hash');
  // учётные данные в разметке — утечка, даже если путь верный
  assert.equal(canonicalIssue('https://user:pass@abs.maveno.ru/zapis.html', 'zapis.html', base), 'credentials');
  assert.equal(canonicalIssue('https://user@abs.maveno.ru/zapis.html', 'zapis.html', base), 'credentials');
});

test('пустой query и пустой фрагмент тоже отклоняются', () => {
  const base = 'https://abs.maveno.ru';
  // `new URL('https://x/zapis.html?').search` равен '' — разделитель без значения
  // разбор молча съедал, и такой canonical проходил.
  assert.equal(canonicalIssue('https://abs.maveno.ru/zapis.html?', 'zapis.html', base), 'query');
  assert.equal(canonicalIssue('https://abs.maveno.ru/zapis.html#', 'zapis.html', base), 'hash');
  assert.equal(baseIssue('https://abs.maveno.ru/?'), 'base_query');
  assert.equal(baseIssue('https://abs.maveno.ru/#'), 'base_hash');
});

test('битый base_url — отдельная ошибка, а не молчаливое «всё хорошо»', () => {
  assert.equal(baseIssue('https://abs.maveno.ru'), null);
  assert.equal(baseIssue('https://abs.maveno.ru/'), null);
  assert.equal(baseIssue(''), null);
  assert.equal(baseIssue(null), null);
  assert.equal(baseIssue('abs.maveno.ru'), 'base_unparsable');
  assert.equal(baseIssue('https://abs.maveno.ru/abs'), 'base_path');
  assert.equal(baseIssue('https://abs.maveno.ru/?x=1'), 'base_query');
  assert.equal(baseIssue('https://abs.maveno.ru/#top'), 'base_hash');
  assert.equal(baseIssue('https://user:pass@abs.maveno.ru'), 'base_credentials');
  assert.equal(baseIssue('ftp://abs.maveno.ru'), 'base_scheme');
  // при битом base канонический адрес не оценивается вовсе
  assert.equal(canonicalIssue('https://abs.maveno.ru/zapis.html', 'zapis.html', 'https://abs.maveno.ru/abs'), 'base_invalid');
});

test('тексты причин — те же слова, что в отчёте гейта', () => {
  assert.match(canonicalProblemText('query', { page: 'zapis.html', href: 'https://abs.maveno.ru/zapis.html?utm=1' }), /лишние параметры запроса/);
  assert.match(canonicalProblemText('base_invalid', { base: 'https://abs.maveno.ru/abs' }), /base_url/);
  assert.match(canonicalProblemText('path', { page: 'zapis.html', href: 'https://abs.maveno.ru/./', base: 'x' }), /не совпадает с путём \/zapis\.html/);
});

// ── Поведение самого гейта на копии сайта ──────────────────────────────────
// Одна копия на весь блок: сборка дерева дороже, чем прогон гейта.
const copyRoot = mkdtempSync(join(tmpdir(), 'gate-canon-'));
const siteCopy = join(copyRoot, 'site');
cpSync(site, siteCopy, {
  recursive: true,
  filter: (src) => !/[\\/](\.git|node_modules|reports|qa|dist)([\\/]|$)/.test(src),
});
// Аудит и гейт читают разметку парсерами (parse5, saxes) — это обычная установка
// зависимостей (`npm ci`), как в любом клоне. Симлинк дешевле копирования и не
// меняет смысл теста: проверяется гейт, а не установка пакетов.
if (!existsSync(join(site, 'node_modules'))) {
  throw new Error(`нет ${join(site, 'node_modules')} — выполни npm ci в корне сайта`);
}
symlinkSync(join(site, 'node_modules'), join(siteCopy, 'node_modules'), 'dir');
const gate = join(siteCopy, 'tools/site-gate.mjs');
const runGate = (args = []) => spawnSync(process.execPath, [gate, ...args], { encoding: 'utf8', cwd: siteCopy });
const canonicalLink = (file) => {
  const path = join(siteCopy, file);
  return { path, html: readFileSync(path, 'utf8') };
};
const setCanonical = (file, href) => {
  const { path, html } = canonicalLink(file);
  writeFileSync(path, html.replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${href}">`));
};

test.after(() => rmSync(copyRoot, { recursive: true, force: true }));

test('гейт: чистая сборка проходит без внешней папки клиента', () => {
  const res = runGate();
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /приёмка пройдена/);
});

test('гейт: мусорный путь в canonical валит приёмку', () => {
  setCanonical('zapis.html', 'https://abs.maveno.ru/./');
  const res = runGate();
  assert.equal(res.status, 1, 'битый canonical обязан валить приёмку');
  assert.match(res.stdout, /zapis\.html: canonical https:\/\/abs\.maveno\.ru\/\.\/ не совпадает с путём \/zapis\.html/);
  setCanonical('zapis.html', 'https://abs.maveno.ru/zapis.html');
});

test('гейт: canonical с ?utm= валит приёмку', () => {
  setCanonical('ceny/index.html', 'https://abs.maveno.ru/ceny/?utm_source=telegram');
  const res = runGate();
  assert.equal(res.status, 1);
  assert.match(res.stdout, /ceny\/index\.html: в canonical лишние параметры запроса/);
  setCanonical('ceny/index.html', 'https://abs.maveno.ru/ceny/');
});

test('гейт: canonical с #якорем валит приёмку', () => {
  setCanonical('order.html', 'https://abs.maveno.ru/order.html#status');
  const res = runGate();
  assert.equal(res.status, 1);
  assert.match(res.stdout, /order\.html: в canonical фрагмент/);
  setCanonical('order.html', 'https://abs.maveno.ru/order.html');
});

test('гейт: canonical с логином в адресе валит приёмку', () => {
  setCanonical('privacy/index.html', 'https://abs:secret@abs.maveno.ru/privacy/');
  const res = runGate();
  assert.equal(res.status, 1);
  assert.match(res.stdout, /privacy\/index\.html: в canonical логин или пароль/);
  setCanonical('privacy/index.html', 'https://abs.maveno.ru/privacy/');
});

test('гейт: битый base_url в конфиге — остановка с объяснением', () => {
  const cfgPath = join(siteCopy, 'site-config.json');
  const original = readFileSync(cfgPath, 'utf8');
  const broken = JSON.parse(original);
  broken.base_url = 'https://abs.maveno.ru/abs';
  writeFileSync(cfgPath, JSON.stringify(broken, null, 2));
  const res = runGate();
  assert.equal(res.status, 1);
  assert.match(res.stderr, /base_url .* некорректен: нужен только адрес сайта/);
  writeFileSync(cfgPath, original);
});
