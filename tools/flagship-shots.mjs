#!/usr/bin/env node
/* ABS FLAGSHIP — финальные скриншоты desktop/mobile.
   Системный Chromium (snap) + persistent context: в окружении нет
   playwright-сборки под Ubuntu 26.04, поэтому используем установленный браузер.
   Запуск: PW_MODULE=… CHROME_PATH=/snap/bin/chromium node tools/flagship-shots.mjs --base=… --out=…
*/
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const pw = await import(process.env.PW_MODULE || 'playwright');
const { chromium } = pw.default || pw;
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const base = arg('base', 'http://127.0.0.1:4182/');
const out = resolve(process.cwd(), arg('out', 'design/flagship/qa'));
await mkdir(out, { recursive: true });

const ctx = await chromium.launchPersistentContext('/tmp/abs-flagship-shots', {
  executablePath: process.env.CHROME_PATH || '/snap/bin/chromium',
  headless: true,
  viewport: { width: 1440, height: 900 },
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--hide-scrollbars'],
});

const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(base, { waitUntil: 'load', timeout: 45000 });
await page.waitForFunction(() => window.__ABS3D?.ready === true, { timeout: 15000 }).catch(() => {});
await page.evaluate(async () => {
  const h = document.documentElement.scrollHeight;
  for (let y = 0; y < h; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); }
  window.scrollTo(0, 0);
  document.querySelectorAll('.reveal').forEach((el) => el.classList.add('is-revealed'));
});
await page.waitForTimeout(600);

const checks = await page.evaluate(() => ({
  scrollWidth: document.documentElement.scrollWidth,
  clientWidth: document.documentElement.clientWidth,
  height: document.documentElement.scrollHeight,
  abs3d: window.__ABS3D || null,
  h1: document.querySelector('h1')?.innerText.replace(/\s+/g, ' ').trim(),
}));
await page.screenshot({ path: resolve(out, 'desktop-fold.png') });
await page.screenshot({ path: resolve(out, 'desktop.png'), fullPage: true });

await page.setViewportSize({ width: 390, height: 844 });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__ABS3D?.ready === true, { timeout: 15000 }).catch(() => {});
await page.evaluate(async () => {
  const h = document.documentElement.scrollHeight;
  for (let y = 0; y < h; y += 420) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); }
  window.scrollTo(0, 0);
  document.querySelectorAll('.reveal').forEach((el) => el.classList.add('is-revealed'));
});
await page.waitForTimeout(600);
const mobile = await page.evaluate(() => ({
  scrollWidth: document.documentElement.scrollWidth,
  clientWidth: document.documentElement.clientWidth,
  height: document.documentElement.scrollHeight,
  abs3d: window.__ABS3D || null,
}));
await page.screenshot({ path: resolve(out, 'mobile-fold.png') });
await page.screenshot({ path: resolve(out, 'mobile.png'), fullPage: true });

console.log(JSON.stringify({ checks, mobile, errors }, null, 2));
await ctx.close();
