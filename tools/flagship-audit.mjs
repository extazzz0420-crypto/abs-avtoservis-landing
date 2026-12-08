#!/usr/bin/env node
/* ABS FLAGSHIP — приёмочный замер страницы.
   Скриншоты desktop/mobile, переполнения, ошибки консоли, битые ресурсы,
   LCP/CLS из PerformanceObserver, состояние 3D. Только GET, без POST.
   Запуск: PW_MODULE=… CHROME_PATH=… node tools/flagship-audit.mjs --base=http://127.0.0.1:4180/ --out=design/flagship/qa
*/
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const pw = await import(process.env.PW_MODULE || 'playwright');
const { chromium } = pw.default || pw;
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const base = arg('base', 'http://127.0.0.1:4180/');
const out = resolve(process.cwd(), arg('out', 'design/flagship/qa'));
await mkdir(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  headless: true,
  args: ['--no-sandbox', '--font-render-hinting=none', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});

const report = { base, at: new Date().toISOString(), viewports: {}, console: [], failed: [], checks: {} };

async function scrollThrough(page) {
  await page.evaluate(async () => {
    const h = document.documentElement.scrollHeight;
    const step = Math.max(300, Math.round(window.innerHeight * 0.75));
    for (let y = 0; y < h; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 90));
    }
    window.scrollTo(0, h);
    await new Promise((r) => setTimeout(r, 400));
    window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 500));
  });
}

for (const vp of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
  { name: 'w360', width: 360, height: 800 },
  { name: 'w768', width: 768, height: 1024 },
  { name: 'w1024', width: 1024, height: 768 },
  { name: 'w1920', width: 1920, height: 1080 },
]) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: vp.name === 'desktop' || vp.name === 'mobile' ? 1 : 1,
    serviceWorkers: 'block',
  });
  await ctx.addInitScript(() => {
    window.__metrics = { lcp: 0, cls: 0, long: [] };
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__metrics.lcp = Math.max(window.__metrics.lcp, e.startTime);
      }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (!e.hadRecentInput) window.__metrics.cls += e.value;
      }).observe({ type: 'layout-shift', buffered: true });
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__metrics.long.push(Math.round(e.duration));
      }).observe({ type: 'longtask', buffered: true });
    } catch {}
  });
  const page = await ctx.newPage();
  const bad = [], failed = [];
  page.on('console', (m) => { if (m.type() === 'error') bad.push(m.text()); });
  page.on('pageerror', (e) => bad.push(`PAGEERROR ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  page.on('requestfailed', (r) => failed.push(`NET ${r.url()}`));

  const t0 = Date.now();
  await page.goto(base, { waitUntil: 'load', timeout: 45000 }).catch((e) => bad.push(`GOTO ${e.message}`));
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.waitForTimeout(600);
  const initialLcp = await page.evaluate(() => Math.round(window.__metrics?.lcp || 0));

  // ждём 3D, но не блокируем приёмку
  await page.waitForFunction(() => window.__ABS3D?.ready === true, { timeout: 12000 }).catch(() => {});
  await scrollThrough(page);
  await page.evaluate(() => {
    document.querySelectorAll('.reveal').forEach((el) => el.classList.add('is-revealed'));
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(400);
  const loadMs = Date.now() - t0;

  const data = await page.evaluate(() => {
    const over = [];
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width > 2 && r.right > window.innerWidth + 1 && getComputedStyle(el).position !== 'fixed') {
        over.push({ tag: el.tagName, cls: String(el.className).slice(0, 80), right: Math.round(r.right), w: Math.round(r.width) });
      }
      if (over.length > 12) break;
    }
    const imgs = Array.from(document.images).map((i) => ({ src: i.currentSrc || i.src, ok: i.complete && i.naturalWidth > 0, w: i.naturalWidth })).filter((i) => !i.ok);
    const canvas = document.querySelector('#car-stage canvas');
    return {
      title: document.title,
      h1: document.querySelector('h1')?.innerText?.replace(/\s+/g, ' ').trim() || '',
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      height: document.documentElement.scrollHeight,
      overflow: over,
      brokenImages: imgs,
      zones: document.querySelectorAll('[data-zone]').length,
      situations: document.querySelectorAll('[data-situation]').length,
      priceItems: document.querySelectorAll('[data-price-row]').length,
      form: !!document.querySelector('#lead-form'),
      assistant: !!document.querySelector("#bot"),
      preview: document.documentElement.dataset.preview || document.body.dataset.preview || '',
      abs3d: window.__ABS3D || null,
      canvas: canvas ? { w: canvas.width, h: canvas.height } : null,
      metrics: window.__metrics,
      assets: performance.getEntriesByType('resource').length,
      transferKB: Math.round(performance.getEntriesByType('resource').reduce((s, r) => s + (r.transferSize || 0), 0) / 1024),
    };
  });

  const key = vp.name;
  report.viewports[key] = { ...data, initialLcp, loadMs, console: bad, failed };
  if (bad.length) report.console.push(...bad.map((t) => `${key}: ${t}`));
  if (failed.length) report.failed.push(...failed.map((t) => `${key}: ${t}`));

  if (vp.name === 'desktop' || vp.name === 'mobile') {
    await page.screenshot({ path: resolve(out, `${key}.png`), fullPage: true, animations: 'disabled' });
    await page.screenshot({ path: resolve(out, `${key}-fold.png`), fullPage: false, animations: 'disabled' });
  }

  await ctx.close();
}

// сквозные проверки
const d = report.viewports.desktop, m = report.viewports.mobile;
report.checks = {
  noHorizontalOverflow: Object.fromEntries(Object.entries(report.viewports).map(([k, v]) => [k, v.scrollWidth <= v.clientWidth + 1])),
  h1: d.h1,
  title: d.title,
  zones: d.zones,
  situations: d.situations,
  form: d.form,
  assistant: d.assistant,
  abs3d: d.abs3d,
  consoleErrors: report.console.length,
  failedRequests: report.failed.length,
  lcpDesktop: Math.round(d.initialLcp || d.metrics.lcp),
  clsDesktop: Number(d.metrics.cls.toFixed(4)),
  lcpMobile: Math.round(m.initialLcp || m.metrics.lcp),
  clsMobile: Number(m.metrics.cls.toFixed(4)),
  transferKBDesktop: d.transferKB,
  transferKBMobile: m.transferKB,
};
await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.checks, null, 2));
console.log('console errors:', report.console.length, report.console.slice(0, 8));
console.log('failed:', report.failed.length, report.failed.slice(0, 8));
await browser.close();
