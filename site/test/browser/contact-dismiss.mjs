// Run after a default demo build: ABS_CHROMIUM=/path/to/chromium node test/browser/contact-dismiss.mjs
// ABS_PLAYWRIGHT_MODULE can point to an existing Playwright ESM entry, without a project dependency.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';

const { chromium } = await import(process.env.ABS_PLAYWRIGHT_MODULE || 'playwright');
const dist = resolve('dist');
const mime = { '.html':'text/html; charset=UTF-8','.css':'text/css','.js':'text/javascript','.webp':'image/webp','.woff2':'font/woff2' };
const server = createServer(async (req,res)=>{
  const path = new URL(req.url,'http://127.0.0.1').pathname;
  const file = resolve(dist, '.'+path+(path.endsWith('/')?'index.html':''));
  if (!file.startsWith(dist+sep)) { res.writeHead(404).end(); return; }
  try {
    const data = await readFile(file);
    res.setHeader('content-type', mime[extname(file)] || 'application/octet-stream');
    res.end(data);
  } catch {res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin = 'http://127.0.0.1:'+server.address().port;
const browser = await chromium.launch({executablePath:process.env.ABS_CHROMIUM, args:['--no-sandbox','--disable-dev-shm-usage']});
try {
  const page = await browser.newPage({viewport:{width:320,height:667},deviceScaleFactor:1,isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin ? r.continue() : r.abort());
  await page.goto(origin+'/service/remont-kondicionerov/?qa=1');
  const dialog = page.locator('#contact-demo');
  const close = dialog.getByRole('button',{name:'Закрыть'});
  const opener = page.locator('[data-service-code="ac_compressor_pulley_bearing"]');
  const capture = async (label) => {
    if(process.env.ABS_DIALOG_CAPTURE) await page.screenshot({path:process.env.ABS_DIALOG_CAPTURE+'-'+label+'.png'});
  };
  const rect = async () => close.evaluate(button=>{
    const b=button.getBoundingClientRect();
    const d=button.closest('dialog').getBoundingClientRect();
    const x=b.left+b.width/2, y=b.top+b.height/2;
    return {x,y,inside:b.top>=d.top && b.bottom<=d.bottom && b.left>=d.left && b.right<=d.right, hit:document.elementFromPoint(x,y)?.closest('button')===button};
  });
  const scrollY = () => dialog.evaluate(d=>Math.max(d.scrollTop,d.querySelector('.demo-body').scrollTop));
  const move = async (start,end) => {
    const cdp=await page.context().newCDPSession(page);
    const send=(type,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:y===undefined?[]:[{x:160,y}]});
    await send('touchStart',start);
    for(let i=1;i<=9;i++) {
      await send('touchMove',Math.round(start+(end-start)*i/9));
      await new Promise(resolve=>setTimeout(resolve,16));
    }
    await send('touchEnd');
    await cdp.detach();
  };

  await opener.tap();
  assert.equal(await dialog.getAttribute('aria-labelledby'),'demo-heading');
  assert.equal(await dialog.getAttribute('aria-describedby'),'demo-notice');
  await dialog.locator('#back-request').tap();
  await dialog.locator('details.demo-tests > summary').tap();
  await dialog.locator('#scenario').selectOption('lost');
  await dialog.locator('#booking-vehicle').selectOption({index:1});
  await dialog.locator('#visit-time').selectOption({index:1});
  await dialog.locator('#consent').check();
  await dialog.locator('#send-lead').tap();
  await page.waitForFunction(()=>document.querySelector('#receipt').textContent.includes('Ответ не пришёл'));
  await dialog.locator('#send-lead').tap();
  await page.waitForFunction(()=>document.querySelector('#receipt').textContent.includes('Дубликата нет'));
  await dialog.locator('#telegram').tap();
  await page.waitForFunction(()=>document.querySelector('#continuation').textContent.includes('В бота ничего не отправлено.'));

  // Exercise an unusually tall status independently of installed fonts; this synthetic suffix
  // is appended after the real demo receipt, only in the browser fixture, never via an API.
  await dialog.locator('#continuation').evaluate(p=>p.append('\n'+('Тестовый пример переноса контекста и выбранной услуги. ').repeat(9)));
  await dialog.evaluate(d=>{d.scrollTop=0;d.querySelector('.demo-body').scrollTop=0;});
  await capture('initial');
  assert.equal((await rect()).hit,true,'the close control starts in view');
  const touchStart=await scrollY();
  await move(583,268);
  await page.waitForFunction(start=>{
    const d=document.querySelector('#contact-demo');
    return Math.max(d.scrollTop,d.querySelector('.demo-body').scrollTop)>start+160;
  },touchStart);
  const pos=await scrollY();
  const after=await rect();
  const receiptBelowHeader = await dialog.evaluate(d=>d.querySelector('.demo-body').getBoundingClientRect().top>=d.querySelector('.demo-header').getBoundingClientRect().bottom-.5);
  await capture('scrolled');
  console.log(JSON.stringify({browser:browser.version(),viewport:'320×667 touch',scroll:pos,close:after,bodyStartsBelowHeader:receiptBelowHeader}));
  assert.ok(after.inside && after.hit, 'long demo receipt scrolled the dismiss control out of reach');
  assert.equal(receiptBelowHeader,true,'scrolling receipt body should not cover fields with the header');
  await page.touchscreen.tap(after.x,after.y);
  assert.equal(await dialog.evaluate(d=>d.open),false,'touch closes the modal without scrolling back');
  assert.equal(await opener.evaluate(el=>document.activeElement===el),true,'dismiss restores focus to the opener');
  await opener.tap();
  assert.equal(await scrollY(),0,'reopening shows the start of the modal');
  await page.keyboard.press('Escape');
  assert.equal(await dialog.evaluate(d=>d.open),false);
  assert.equal(await opener.evaluate(el=>document.activeElement===el),true,'Escape restores focus to the opener');
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  await new Promise(r=>server.close(r));
}
