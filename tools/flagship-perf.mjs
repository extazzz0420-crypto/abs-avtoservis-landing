#!/usr/bin/env node
/* ABS FLAGSHIP — лабораторный замер LCP/CLS: 1 прогрев + 3 прогона, медиана.
   Запуск: PW_MODULE=… CHROME_PATH=… node tools/flagship-perf.mjs --base=… --out=… */
import { mkdir, writeFile } from 'node:fs/promises';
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

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});

async function measure(viewport) {
  const page = await browser.newPage({ viewport });
  await page.addInitScript(() => {
    window.__m = { lcp: 0, cls: 0, el: null, lcpAt: 0 };
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.startTime >= window.__m.lcp) {
            window.__m.lcp = e.startTime;
            window.__m.el = e.element ? `${e.element.tagName}.${String(e.element.className || '').split(' ')[0]}` : '';
          }
        }
      }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (!e.hadRecentInput) window.__m.cls += e.value;
      }).observe({ type: 'layout-shift', buffered: true });
    } catch {}
  });
  const t = Date.now();
  await page.goto(base, { waitUntil: 'load', timeout: 45000 });
  const load = Date.now() - t;
  await page.waitForTimeout(2200);
  const m = await page.evaluate(() => ({
    lcp: Math.round(window.__m.lcp),
    cls: Number(window.__m.cls.toFixed(4)),
    el: window.__m.el,
    ready: !!window.__ABS3D,
    transferKB: Math.round(performance.getEntriesByType('resource').reduce((s, r) => s + (r.transferSize || 0), 0) / 1024),
  }));
  await page.close();
  return { load, ...m };
}

const report = { base, at: new Date().toISOString(), viewports: {} };
for (const vp of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 390, height: 844 }]) {
  const viewport = { width: vp.width, height: vp.height };
  await measure(viewport); // прогрев кэша/сервера
  const runs = [];
  for (let i = 0; i < 3; i++) runs.push(await measure(viewport));
  const lcps = runs.map((r) => r.lcp).sort((a, b) => a - b);
  const loads = runs.map((r) => r.load).sort((a, b) => a - b);
  report.viewports[vp.name] = {
    runs,
    lcpMedian: lcps[1],
    lcpMin: lcps[0],
    lcpMax: lcps[2],
    loadMedian: loads[1],
    clsMax: Math.max(...runs.map((r) => r.cls)),
    transferKB: runs[0].transferKB,
    lcpElement: runs[1].el,
    abs3d: runs.every((r) => r.ready),
  };
}
await writeFile(resolve(out, 'perf.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.viewports, null, 2));
await browser.close();
