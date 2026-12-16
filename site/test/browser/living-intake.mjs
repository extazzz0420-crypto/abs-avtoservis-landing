// Run against actual built demo and optional synthetic stage: ABS_INTAKE_DEMO_URL=http://127.0.0.1:4173 ABS_INTAKE_STAGE_URL=http://127.0.0.1:4174 node test/browser/living-intake.mjs
// ABS_CHROMIUM and ABS_PLAYWRIGHT_MODULE are optional paths to already installed browser/tools.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const { chromium }=await import(process.env.ABS_PLAYWRIGHT_MODULE || 'playwright');
const demo=process.env.ABS_INTAKE_DEMO_URL;
const stage=process.env.ABS_INTAKE_STAGE_URL;
const path='/api/abs/v1/intake-preview';
const local=url=>typeof url==='string' && /^http:\/\/127\.0\.0\.1:[1-9][0-9]{3,4}$/.test(url)
  && Number(url.split(':').at(-1))>=1024 && Number(url.split(':').at(-1))<=65535;
assert.ok(local(demo),'explicit loopback demo origin required');
assert.ok(stage===undefined || local(stage),'stage must be an explicit loopback origin');
const binary=process.env.ABS_CHROMIUM;
const browser=await chromium.launch({executablePath:binary,args:['--no-sandbox','--disable-dev-shm-usage']});
const capture=process.env.ABS_INTAKE_CAPTURE;
if(capture) await mkdir(capture,{recursive:true});

const original='  Руль стоит неровно.\nНа прямой дороге.  ';
const revised='После замены шин руль стоит неровно.';
const answer='Машину не тянет.';
const clarification='Машину не тянет, заметил на прямой.';
const receiptPattern=/DEMO-[0-9A-F]{32}/;
async function journey(origin,width,synthetic,loseFirst=false) {
  const page=await browser.newPage({viewport:{width,height:width<500?844:940},isMobile:width<500,hasTouch:width<500,reducedMotion:'reduce'});
  page.setDefaultTimeout(7500);
  const routes=[], attempts=[], errors=[], serverReceipts=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',async r=>{
    const req=r.request(),url=new URL(req.url());
    if(url.origin!==origin) {attempts.push(req.method()+' '+url);return r.abort();}
    if(url.pathname.startsWith('/api/')) {
      attempts.push(req.method()+' '+url.pathname);
      if(!synthetic || url.pathname!==path || req.method()!=='POST' || url.search) return r.abort();
      routes.push({body:req.postData(),headers:req.headers()});
      const real=await r.fetch({maxRedirects:0});
      serverReceipts.push({code:real.status(),...await real.json()});
      if(loseFirst && routes.length===1) return r.abort('failed');
      return r.fulfill({response:real});
    }
    if(req.method()!=='GET') {attempts.push(req.method()+' '+url.pathname);return r.abort();}
    return r.continue();
  });
  const button = name=>page.getByRole('button',{name,exact:true});
  const waitText = (selector,pattern)=>page.waitForFunction(([selector,regexp])=>new RegExp(regexp).test(document.querySelector(selector)?.textContent || ''),[selector,pattern]);
  await page.goto(origin+'/');
  await page.locator('#living-note').fill(original);
  await page.locator('#living-entry button[type="submit"]').click();
  await page.locator('#living-resume').click();
  assert.equal(await page.locator('[data-lc-turn="original"] p').textContent(),original);
  await page.getByLabel('Ваш ответ').fill(answer);
  await button('Ответить').click();
  assert.match(await page.locator('[data-lc-price]').textContent(),/1800|1 800/);
  assert.match(await page.locator('[data-lc-price-note]').textContent(),/одна ось, седан/);
  await button('Посмотреть сводку').click();
  assert.equal(await page.locator('[data-lc-history]').evaluate(d=>d.open),false,'history stays compact in the summary');
  const mobileViewport = async selector=>{
    if(width>760) return;
    const rect=await page.locator(selector).boundingBox();
    assert.ok(rect && rect.y>=0 && rect.y<150,'heading must land near the top of the mobile viewport');
  };
  await mobileViewport('[data-lc-summary-heading]');
  await page.getByLabel('Описание в сводке').fill(revised);
  await page.getByLabel('Уточнение').fill(clarification);
  await page.locator('.lc-optional-fields summary').click();
  await page.locator('[data-lc-vehicle]').selectOption({label:'Кроссовер'});
  await page.locator('[data-lc-time]').selectOption({label:'После обеда'});
  assert.match(await page.locator('[data-lc-price]').textContent(),/для выбранного кузова/i);
  assert.equal(attempts.length,0);

  for(const name of ['Telegram','MAX']) {
    await button('Пример '+name).click();
    await mobileViewport('[data-lc-handoff-title]');
    assert.equal(await page.locator('[data-lc-handoff-title]').textContent(),'Пример переноса в '+name);
    assert.equal(await page.locator('[data-lc-summary-key=original] dd').textContent(),original);
    assert.equal(await page.locator('[data-lc-summary-key=description] dd').textContent(),revised);
    assert.equal(await page.locator('[data-lc-summary-key=clarification] dd').textContent(),clarification);
    assert.equal(await page.locator('[data-lc-summary-key=price]').isVisible(),false);
    assert.equal(await page.locator('[data-lc-handoff] a').count(),0);
    assert.equal(attempts.length,0);
    await button('Вернуться к сводке').click();
    await mobileViewport('[data-lc-summary-heading]');
  }

  if(synthetic) {
    const action=button('Проверить приём на стенде');
    assert.equal(await action.isDisabled(),true);
    await page.getByLabel('Описание в сводке').fill('Непроверенный текст, имя Марина.');
    await page.locator('[data-lc-stage-consent]').check();
    await action.click();
    await waitText('[data-lc-stage-receipt]','текст остался на странице');
    assert.equal(attempts.length,0,'unapproved text must stay in the browser');
    await button('Начать вымышленный тест вместо текущего').click();
    assert.equal(await page.getByLabel('Описание в сводке').inputValue(),revised);
    assert.equal(await page.locator('[data-lc-stage-consent]').isChecked(),false,'loading an example is not consent');
    await mobileViewport('[data-lc-summary-heading]');
    await page.locator('[data-lc-stage-consent]').check();
    await action.click();
    await waitText('[data-lc-stage-receipt]',loseFirst?'не подтвердил приём':'Номер теста: DEMO-');
    if(loseFirst) assert.doesNotMatch(await page.locator('[data-lc-stage-receipt]').textContent(),receiptPattern);
    else assert.match(await page.locator('[data-lc-stage-receipt]').textContent(),/Визит не забронирован/);
    const retry=button('Повторить ту же проверку');
    await retry.click();
    await waitText('[data-lc-stage-receipt]','распознал повтор');
    assert.deepEqual(attempts,['POST '+path,'POST '+path]);
    assert.deepEqual(serverReceipts.map(row=>[row.code,row.status]),[[201,'accepted'],[200,'duplicate']]);
    assert.equal(serverReceipts[0].receipt_id,serverReceipts[1].receipt_id);
    assert.match(await page.locator('[data-lc-stage-receipt]').textContent(),receiptPattern);
    for(const entry of routes) {
      assert.equal(entry.headers['x-abs-synthetic'],'living-intake-v1');
      assert.equal(entry.body,routes[0].body,'lost response/replay must resend identical JSON bytes');
    }
    const sent=JSON.parse(routes[0].body);
    assert.deepEqual(sent.consent,{synthetic:true,text_version:'abs-intake-test-v1'});
    assert.deepEqual(sent.context,{
      original,description:revised,answer:clarification,symptom_id:'crooked-steering-wheel',service_id:'alignment',
      service_code:null,price:null,vehicle:'Кроссовер',preferred_time:'После обеда',source:'site_consultation',
    });
    await page.getByLabel('Описание в сводке').fill('Новая правка описания');
    await retry.click();
    await waitText('[data-lc-stage-receipt]','Сводка изменилась');
    assert.equal(attempts.length,2,'a changed draft must not make another request');
  } else {
    assert.equal(await button('Проверить приём на стенде').count(),0);
    assert.deepEqual(attempts,[]);
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length,document.cookie]),[0,0,'']);
  assert.deepEqual(errors,[]);
  if(capture) await page.locator('#consultation').screenshot({path:capture+'/'+(synthetic?'local-stage':'demo')+'-'+width+'.png'});
  console.log(JSON.stringify({version:browser.version(),viewport:width,synthetic,
    requests:attempts.length,lostFirstReply:loseFirst,receiptStates:serverReceipts.map(row=>row.status),noStorage:true,mockChannelOriginal:true}));
  await page.close();
}
try {
  for(const width of [320,390,1440]) await journey(demo,width,false);
  if (stage) {
    await journey(stage,390,true,true);
    await journey(stage,1440,true,false);
  }
} finally {
  await browser.close();
}
