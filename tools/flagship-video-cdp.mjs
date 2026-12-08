#!/usr/bin/env node
/* ABS FLAGSHIP — видео работы сайта без playwright-ffmpeg.
   Кадры снимаются через CDP Page.startScreencast, собираются системным ffmpeg.
   Запуск: PW_MODULE=… CHROME_PATH=/snap/bin/chromium node tools/flagship-video-cdp.mjs --base=… --out=…
*/
import { mkdir, writeFile, rm } from 'node:fs/promises';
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
const base = arg('base', 'http://127.0.0.1:4182/');
const out = resolve(process.cwd(), arg('out', 'design/flagship/video'));
const framesDir = join(out, 'frames');
await mkdir(framesDir, { recursive: true });
await rm(framesDir, { recursive: true, force: true });
await mkdir(framesDir, { recursive: true });

const ctx = await chromium.launchPersistentContext('/tmp/abs-flagship-video', {
  executablePath: process.env.CHROME_PATH || '/snap/bin/chromium',
  headless: true,
  viewport: { width: 1440, height: 900 },
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--hide-scrollbars'],
});
const page = await ctx.newPage();
const pause = (ms) => page.waitForTimeout(ms);

// Курсор и бейдж демо — только для видео.
await page.addInitScript(() => {
  addEventListener('DOMContentLoaded', () => {
    const c = document.createElement('div');
    c.id = 'demo-cursor';
    c.style.cssText = 'position:fixed;left:0;top:0;width:18px;height:18px;border:1px solid #fff;background:rgba(191,26,33,.55);border-radius:50%;z-index:99999;pointer-events:none;transform:translate(-50%,-50%);box-shadow:0 0 0 5px rgba(191,26,33,.16);transition:width .12s,height .12s';
    document.body.append(c);
    addEventListener('mousemove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }, { passive: true });
    const b = document.createElement('div');
    b.textContent = 'ДЕМО · заявки не отправляются';
    b.style.cssText = 'position:fixed;right:16px;top:86px;z-index:99998;padding:7px 10px;background:rgba(10,17,24,.88);border:1px solid rgba(244,247,251,.22);color:#ffb9bc;font:400 10px/1 "Plex Mono",monospace;letter-spacing:.12em;pointer-events:none';
    document.body.append(b);
  });
});

let frameNo = 0;
const frames = [];
const client = await ctx.newCDPSession(page);
client.on('Page.screencastFrame', async (f) => {
  const file = join(framesDir, `f${String(frameNo).padStart(5, '0')}.jpg`);
  await writeFile(file, Buffer.from(f.data, 'base64'));
  frames.push({ file, t: f.metadata.timestamp });
  frameNo++;
  client.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await client.send('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });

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
const move = async (x, y) => { await page.mouse.move(x, y, { steps: 12 }); await pause(200); };

await page.goto(base, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__ABS3D?.ready === true, { timeout: 20000 }).catch(() => {});
await pause(1600);

// 3D: навести и покрутить
const stage = await page.$('#car-stage');
if (stage) {
  const b = await stage.boundingBox();
  if (b) {
    await move(b.x + b.width * 0.55, b.y + b.height * 0.55);
    await page.mouse.down();
    for (let i = 0; i < 26; i++) {
      await page.mouse.move(b.x + b.width * (0.55 - i * 0.011), b.y + b.height * (0.55 + i * 0.0008), { steps: 2 });
      await pause(16);
    }
    await page.mouse.up();
  }
}
await pause(900);

// Зоны
for (const z of ['brakes', 'body']) {
  const btn = await page.$(`button[data-zone="${z}"]`);
  if (btn) { await btn.scrollIntoViewIfNeeded(); await btn.click({ force: true }).catch(() => {}); await pause(1100); }
}

// Цены
await page.evaluate(() => document.querySelector('#prices')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
await pause(1300);
await smooth(await page.evaluate(() => window.scrollY + 820), 1000);
await pause(900);

// Кузов
await page.evaluate(() => document.querySelector('#kuzov')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
await pause(1300);
const panel = await page.$('.panel-dot[aria-label*="03"]') || await page.$('.panel-dot');
if (panel) { await panel.click().catch(() => {}); await pause(1100); }

// Заявка (демо)
await page.evaluate(() => document.querySelector('#lead')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
await pause(1300);
const chip = await page.$('a[data-situation="ТО и тормоза"]') || await page.$('[data-situation]');
if (chip) { await chip.click().catch(() => {}); await pause(600); }
const next = await page.$('[data-next]');
if (next) { await next.click().catch(() => {}); await pause(800); }
const phone = await page.$('#lead-phone');
if (phone) { await phone.click(); await phone.type('9000000000', { delay: 50 }); }
const consent = await page.$('#lead-consent');
if (consent) { await consent.check().catch(() => {}); await pause(300); }
const submit = await page.$('[data-submit]');
if (submit) { await submit.click().catch(() => {}); await pause(2000); }

// Помощник
await page.evaluate(() => document.querySelector('#bot')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
await pause(1300);
const quick = await page.$('[data-question]');
if (quick) { await quick.click().catch(() => {}); await pause(2000); }

// Финал
await smooth(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight), 1400);
await pause(1400);
await client.send('Page.stopScreencast').catch(() => {});
await pause(300);
await ctx.close();

// Сборка: concat с длительностями по timestamp кадров.
const baseT = frames[0]?.t || 0;
const lines = [];
for (let i = 0; i < frames.length; i++) {
  const next = frames[i + 1]?.t ?? frames[i].t + 0.06;
  const dur = Math.max(0.02, Math.min(0.25, next - frames[i].t));
  lines.push(`file '${frames[i].file.replace(/'/g, "'\\''")}'`);
  lines.push(`duration ${dur.toFixed(3)}`);
}
lines.push(`file '${frames[frames.length - 1].file.replace(/'/g, "'\\''")}'`);
lines.push('duration 0.2');
await writeFile(join(out, 'frames.txt'), lines.join('\n'));

const raw = join(out, 'abs-flagship-raw.mp4');
await run('ffmpeg', [
  '-y', '-f', 'concat', '-safe', '0', '-i', join(out, 'frames.txt'),
  '-vf', "fps=30,scale=1440:900:force_original_aspect_ratio=decrease,pad=1440:900:(ow-iw)/2:(oh-ih)/2,format=yuv420p",
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-movflags', '+faststart', '-an', raw,
]);

const final = join(out, 'abs-flagship-demo.mp4');
await run('ffmpeg', [
  '-y', '-i', raw,
  '-vf', "drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf:text='АБС-Автосервис · флагманский прототип':fontcolor=white:fontsize=30:x=56:y=44:alpha=0.92:enable='lt(t,3.2)',drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf:text='Демонстрация · заявки не отправляются':fontcolor=0xff8f93:fontsize=18:x=56:y=86:alpha=0.9:enable='lt(t,3.2)',fade=t=in:st=0:d=0.5,fade=t=out:st=999:d=0.5",
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', final,
]).catch(async () => {
  // Если drawtext/шрифт недоступен — отдаём raw без титров, видео важнее.
  await run('cp', [raw, final]);
});

await run('rm', ['-rf', framesDir]).catch(() => {});
console.log(JSON.stringify({ raw, final, frames: frames.length, seconds: frames.length ? (frames[frames.length - 1].t - baseT).toFixed(1) : 0 }, null, 2));
