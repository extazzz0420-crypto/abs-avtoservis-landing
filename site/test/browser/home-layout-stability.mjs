// Run after a default demo build: ABS_CHROMIUM=/path/to/chromium node test/browser/home-layout-stability.mjs
// ABS_PLAYWRIGHT_MODULE can point to an existing Playwright ESM entry, without a project dependency.
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const { chromium } = await import(process.env.ABS_PLAYWRIGHT_MODULE || 'playwright');
const dist = resolve(process.env.ABS_LAYOUT_DIST || 'dist');
const origin = 'http://127.0.0.1:8418';
const mime = { '.html':'text/html; charset=UTF-8','.css':'text/css','.js':'text/javascript','.webp':'image/webp','.woff2':'font/woff2','.svg':'image/svg+xml' };
const browser = await chromium.launch({executablePath:process.env.ABS_CHROMIUM, args:['--no-sandbox','--disable-dev-shm-usage']});

async function demoPage(width,height,javaScriptEnabled = true) {
  const page = await browser.newPage({viewport:{width,height},deviceScaleFactor:width < 700 ? 1.75 : 1,
    isMobile:width < 700,hasTouch:width < 700,reducedMotion:'reduce',javaScriptEnabled});
  page.setDefaultTimeout(5000);
  return page;
}

async function routeBuild(page, delay) {
  await page.route('**/*',async route=>{
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (url.origin !== origin || path.startsWith('/api/')) return route.abort();
    const file = resolve(dist,'.'+path+(path.endsWith('/')?'index.html':''));
    if (!file.startsWith(dist+sep) || !(await stat(file).catch(()=>null))?.isFile()) {
      return route.fulfill({status:404,body:'Not found'});
    }
    const ext = extname(file);
    if (delay && ext === '.js') await new Promise(r=>setTimeout(r,delay));
    return route.fulfill({body:await readFile(file),contentType:mime[ext] || 'application/octet-stream'});
  });
}

function installObserver() {
  const entries = [];
  window.layoutShifts = entries;
  new PerformanceObserver(list=>{
    for (const mark of list.getEntries()) if (!mark.hadRecentInput) entries.push({
      time:mark.startTime,value:mark.value, nodes:mark.sources.map(s=>s.node?.id || s.node?.className || s.node?.nodeName),
    });
  }).observe({type:'layout-shift',buffered:true});
}

function cumulativeShift(entries) {
  let total = 0, session = 0, start = -Infinity, previous = -Infinity;
  for (const {time,value} of entries) {
    if (time - previous >= 1000 || time - start >= 5000) {
      session = 0;
      start = time;
    }
    previous = time;
    session += value;
    total = Math.max(total,session);
  }
  return total;
}

try {
  const measurements = [];
  for (const [width,height] of [[320,667],[390,844],[1440,940]]) {
    for (const delay of [850,0]) {
      const page = await demoPage(width,height);
      const errors = [];
      page.on('pageerror',err=>errors.push(err.message));
      await page.addInitScript(installObserver);
      await routeBuild(page,delay);
      const requested = delay ? page.waitForRequest(req=>req.url().startsWith(origin) && new URL(req.url()).pathname.endsWith('.js')) : undefined;
      await page.goto(origin+'/',{waitUntil:'commit'});
      if (delay) {
        await requested;
        const preJS = await page.evaluate(()=>{
          const canSee = id => {const e=document.getElementById(id);return !!e && !e.closest('details:not([open])') && getComputedStyle(e).visibility !== 'hidden' && e.getClientRects().length > 0;};
          const focusable = ['issue','enquire','ask-assistant','living-note','assemble'].some(id=>{
            const control = document.getElementById(id);
            if(!control)return false;
            control.focus();
            return document.activeElement === control;
          });
          return {
            select:canSee('issue'),enquire:canSee('enquire'),chat:canSee('ask-assistant'),inactive:['issue','enquire','ask-assistant','living-note'].every(id=>document.getElementById(id).disabled),focusable,
            empty:canSee('sheet-empty'),phone:!!document.querySelector('.header-call[href^="tel:"]')?.getClientRects().length,
          };
        });
        assert.deepEqual({select:preJS.select,phone:preJS.phone,inactive:preJS.inactive,focusable:preJS.focusable},
          {select:false,phone:true,inactive:true,focusable:false},'before JavaScript, the contact route is phone, not disabled actions');
        // Report with CLS below; do not mask the metric regression behind an early assertion.
        measurements.push({width,delay,preJS});
      }
      await page.waitForLoadState('networkidle');
      await page.evaluate(()=>document.fonts.ready);
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const layout = await page.evaluate(()=>({
        entries:window.layoutShifts,
        viewport:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,
      }));
      const cls = cumulativeShift(layout.entries);
      console.log(JSON.stringify({width,height,delay,cls,...layout}));
      measurements.push({width,delay,cls});
      assert.equal(layout.viewport,layout.scrollWidth,'the worksheet must not cause horizontal overflow');
      await page.locator('.question summary').click();
      await page.locator('#issue').selectOption('crooked-steering-wheel');
      await page.locator('.recommend:not([hidden]) [data-price-condition]').filter({hasText:'одна ось, седан'}).waitFor();
      await page.getByRole('button',{name:'Запросить запись'}).click();
      await page.locator('#contact-demo[open]').waitFor();
      await page.keyboard.press('Escape');
      assert.deepEqual(errors,[]);
      await page.close();
    }

    const noJS = await demoPage(width,height,false);
    await routeBuild(noJS,0);
    await noJS.goto(origin+'/');
    await noJS.locator('.header-call[href^="tel:"]').waitFor();
    assert.equal(await noJS.locator('#issue').isVisible(),false);
    assert.equal(await noJS.locator('#enquire').isVisible(),false);
    assert.equal(await noJS.locator('#ask-assistant').isVisible(),false);
    const noJsOption = noJS.locator('.order-sheet noscript details').first();
    await noJsOption.locator('summary').click();
    assert.equal(await noJsOption.locator('a').isVisible(),true,'a no-JS symptom still opens a real service link');
    await noJS.close();
  }
  for (const {width,delay,cls} of measurements.filter(m => 'cls' in m)) {
    assert.ok(cls < .1,`homepage CLS ${cls.toFixed(3)} at ${width}px / ${delay}ms must be < .1`);
  }
  for (const {width,preJS} of measurements.filter(m => m.preJS)) {
    assert.equal(preJS.empty,false,`no empty result is rendered before input at ${width}px`);
  }
} finally {
  await browser.close();
}
