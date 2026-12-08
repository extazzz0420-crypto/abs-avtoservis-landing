#!/usr/bin/env node
/* ABS FLAGSHIP — видеодемонстрация интерфейса.
   Пишет 30–45 секунд реального взаимодействия: 3D, drag, зоны, цены, кузов,
   демо-заявка и помощник. Только локальный стенд, без POST в API.
   Запуск: PW_MODULE=… CHROME_PATH=… node tools/flagship-video.mjs --base=… --out=design/flagship/video
*/
import { mkdir, readdir, rename, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const pw = await import(process.env.PW_MODULE || 'playwright');
const { chromium } = pw.default || pw;
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const base = arg('base', 'http://127.0.0.1:4180/');
const out = resolve(process.cwd(), arg('out', 'design/flagship/video'));
await mkdir(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--hide-scrollbars'],
});
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  recordVideo: { dir: out, size: { width: 1440, height: 900 } },
  serviceWorkers: 'block',
});
const page = await ctx.newPage();
const pause = (ms) => page.waitForTimeout(ms);
const smooth = async (y, ms = 900) => {
  await page.evaluate(async ({ y, ms }) => {
    const start = window.scrollY;
    const t0 = performance.now();
    await new Promise((done) => {
      const tick = (t) => {
        const p = Math.min(1, (t - t0) / ms);
        const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        window.scrollTo(0, start + (y - start) * e);
        if (p < 1) requestAnimationFrame(tick); else done();
      };
      requestAnimationFrame(tick);
    });
  }, { y, ms });
};

await page.goto(base, { waitUntil: 'networkidle', timeout: 60000 });
await page.evaluate(() => document.fonts?.ready).catch(() => {});
await page.waitForFunction(() => window.__ABS3D?.ready === true, { timeout: 15000 }).catch(() => {});
await pause(1600);

// 3D: drag
const stage = await page.$('#car-stage');
if (stage) {
  const box = await stage.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.55);
    await page.mouse.down();
    for (let i = 0; i < 18; i++) {
      await page.mouse.move(box.x + box.width * (0.55 - i * 0.012), box.y + box.height * 0.55, { steps: 2 });
      await pause(18);
    }
    await page.mouse.up();
  }
}
await pause(900);

// зоны
for (const z of ['brakes', 'body']) {
  const btn = await page.$(`[data-zone="${z}"]`);
  if (btn) {
    await btn.scrollIntoViewIfNeeded();
    await btn.click({ force: true }).catch(() => {});
    await pause(1000);
  }
}

// цены
await page.evaluate(() => document.querySelector('#prices')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
await pause(1200);
await smooth(await page.evaluate(() => window.scrollY + 900), 1100);
await pause(800);

// кузов
await page.evaluate(() => document.querySelector('#kuzov')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
await pause(1200);
const panel = await page.$('.panel-dot[aria-label*="03"]') || await page.$('.panel-dot');
if (panel) { await panel.click().catch(() => {}); await pause(1000); }

// заявка (демо)
await page.evaluate(() => document.querySelector('#lead')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
await pause(1200);
const chip = await page.$('a[data-situation="ТО и тормоза"]') || await page.$('[data-situation]');
if (chip) { await chip.click().catch(() => {}); await pause(500); }
const next = await page.$('[data-next]');
if (next) { await next.click().catch(() => {}); await pause(700); }
const phone = await page.$('#lead-phone');
if (phone) { await phone.click(); await phone.type('9000000000', { delay: 45 }); }
const consent = await page.$('#lead-consent');
if (consent) { await consent.check().catch(() => {}); await pause(300); }
const submit = await page.$('[data-submit]');
if (submit) { await submit.click().catch(() => {}); await pause(1600); }

// помощник
await page.evaluate(() => document.querySelector('#bot')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
await pause(1200);
const quick = await page.$('[data-question]');
if (quick) { await quick.click().catch(() => {}); await pause(1800); }

// финал
await smooth(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight), 1600);
await pause(1200);

const video = page.video();
await ctx.close();
await browser.close();
const webm = await video.path();
const raw = join(out, 'abs-flagship-raw.webm');
await copyFile(webm, raw).catch(async () => { await rename(webm, raw); });
const mp4 = join(out, 'abs-flagship-demo.mp4');
await run('ffmpeg', ['-y', '-i', raw, '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', mp4]);
console.log(JSON.stringify({ raw, mp4 }, null, 2));
