#!/usr/bin/env node
// Снимает визуальный пакет прототипа «Рабочий свет»: первый экран на трёх
// ширинах, открытая форма с выбранной услугой, блок доверия и низ на 360.
// Только loopback, только GET/HEAD, без POST и внешних запросов.
//
//   PW_MODULE=… CHROME_PATH=… node tools/capture-package.mjs --out design/qa-v2
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const { chromium } = await import(process.env.PW_MODULE || 'playwright');
const base = new URL(process.env.WL_URL || 'http://127.0.0.1:4179/');
const outArg = process.argv.indexOf('--out');
const out = resolve(process.cwd(), outArg > -1 ? process.argv[outArg + 1] : 'design/qa-v2');
const SERVICE = 'ТО и тормоза';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const shots = [];
const problems = [];

async function context(width, height) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const bad = [], failed = [], posts = [];
  await ctx.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== base.origin || !['GET', 'HEAD'].includes(req.method())) {
      posts.push(`${req.method()} ${url.origin}${url.pathname}`);
      return route.abort();
    }
    return route.continue();
  });
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') bad.push(m.text()); });
  page.on('pageerror', e => bad.push(e.message));
  page.on('response', r => { if (r.status() >= 400) failed.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  return { ctx, page, bad, failed, posts };
}

async function save(page, name, opts) {
  const buf = await page.screenshot({ ...opts, animations: 'disabled' });
  await writeFile(`${out}/${name}`, buf);
  const sha256 = createHash('sha256').update(buf).digest('hex');
  shots.push({ file: name, bytes: buf.length, sha256, width: opts.clip?.width ?? page.viewportSize().width });
}

async function hero(role, width, height) {
  const { ctx, page, bad, failed, posts } = await context(width, height);
  await page.goto(base.href, { waitUntil: 'networkidle' });
  const cta = await page.locator('#hero-cta').boundingBox();
  if (!cta || cta.y + cta.height > height) problems.push(`${role}: CTA ниже сгиба`);
  if (bad.length || failed.length || posts.length) problems.push(`${role}: ${[...bad, ...failed, ...posts].join(' | ')}`);
  await save(page, `hero-${role}.png`, {});
  await ctx.close();
}

async function formAndRest(role, width, height, rest) {
  const { ctx, page, bad, failed, posts } = await context(width, height);
  await page.goto(base.href, { waitUntil: 'networkidle' });
  await page.locator(`.sit[data-service="${SERVICE}"]`).click();
  await page.waitForTimeout(400);
  await page.locator('#lead').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const status = await page.locator('#lead-service-status').innerText().catch(() => '');
  const picked = page.locator('#lead-picked');
  const pickedVisible = await picked.isVisible().catch(() => false);
  const pickedText = pickedVisible ? (await picked.innerText()).replace(/\s+/g, ' ').trim() : '';
  const card = await page.locator('#lead-card').boundingBox();
  if (!card) problems.push(`${role}: форма не найдена`);
  if (!pickedVisible || !pickedText.includes(SERVICE)) problems.push(`${role}: выбранная услуга не показана`);
  if (status.trim()) problems.push(`${role}: неожиданный статус «${status.trim()}»`);
  const buf = await page.locator('#lead').screenshot({ animations: 'disabled' });
  await writeFile(`${out}/form-selected-${role}.png`, buf);
  shots.push({ file: `form-selected-${role}.png`, bytes: buf.length,
               sha256: createHash('sha256').update(buf).digest('hex'), width });
  if (rest.includes('proof')) {
    await page.locator('#proof').scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await save(page, `proof-${role}.png`, {});
  }
  if (rest.includes('bottom')) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(200);
    await save(page, `bottom-${role}.png`, {});
  }
  if (bad.length || failed.length || posts.length) problems.push(`${role}: ${[...bad, ...failed, ...posts].join(' | ')}`);
  await ctx.close();
}

await mkdir(out, { recursive: true });
await hero('desktop', 1440, 900);
await hero('mobile', 390, 844);
await hero('compact', 360, 800);
await formAndRest('desktop', 1440, 900, ['proof']);
await formAndRest('mobile', 390, 844, []);
await formAndRest('compact', 360, 800, ['proof', 'bottom']);
await browser.close();

const manifest = { generated_at: new Date().toISOString(), service: SERVICE, shots, problems };
await writeFile(`${out}/capture.json`, JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ shots: shots.map(s => `${s.file} ${s.bytes}B`), problems }));
process.exit(problems.length ? 1 : 0);
