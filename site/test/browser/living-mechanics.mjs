import {readFile,stat,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.ABS_PLAYWRIGHT_MODULE||'playwright');
const dist=resolve(process.env.ABS_LAYOUT_DIST||'dist'),out=resolve(process.env.ABS_LIVING_EVIDENCE||'/tmp/abs-living-evidence'),origin='http://127.0.0.1:8418';
const mime={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.webp':'image/webp','.woff2':'font/woff2','.svg':'image/svg+xml'};
await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.ABS_CHROMIUM,args:['--no-sandbox','--disable-dev-shm-usage']});
const rows=[];
try{for(const [width,height] of [[1440,940],[390,844],[320,667]]){
 const page=await browser.newPage({viewport:{width,height},isMobile:width<500,hasTouch:width<500,reducedMotion:'reduce',deviceScaleFactor:1});
 page.setDefaultTimeout(7500);
 const net=[],errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 await page.route('**/*',async r=>{
  const u=new URL(r.request().url()),path=u.pathname;
  if(u.origin!==origin||r.request().method()!=='GET'||path.startsWith('/api/')){net.push(path);return r.abort();}
  if(path==='/__qa-axe.js'&&process.env.ABS_AXE) return r.fulfill({body:await readFile(process.env.ABS_AXE),contentType:'text/javascript'});
  const f=resolve(dist,'.'+(path.endsWith('/')?path+'index.html':path));
  if(!f.startsWith(dist+'/')||!(await stat(f).catch(()=>null))?.isFile()) return r.fulfill({status:404,body:'Not found'});
  return r.fulfill({body:await readFile(f),contentType:mime[extname(f)]??'text/plain'});
 });
 await page.goto(origin+'/',{waitUntil:'networkidle'});await page.evaluate(()=>document.fonts.ready);
 const pos=await page.evaluate(()=>Object.fromEntries(['#living-note','.living-start button','#mechanics .mech-viewport','#mechanics .mech-wheel img','#sheet'].map(s=>[s,[Math.round(document.querySelector(s).getBoundingClientRect().top),Math.round(document.querySelector(s).getBoundingClientRect().bottom)]])));
 assert.ok(pos['.living-start button'][1]<=height,'input action above fold');
 assert.ok(Math.min(height,pos['#mechanics .mech-wheel img'][1])-Math.max(0,pos['#mechanics .mech-wheel img'][0])>=65,'recognizable part visible in first view');
 await page.screenshot({path:out+'/landing-'+width+'.png'});
 const before=await page.locator('.mech-wheel').evaluate(el=>getComputedStyle(el).transform);
 await page.locator('#assemble').click();
 assert.equal(await page.locator('#mechanics').getAttribute('data-assembled'),'true');
 const after=await page.locator('.mech-wheel').evaluate(el=>getComputedStyle(el).transform);
 assert.notEqual(before,after);
 assert.equal(await page.evaluate(()=>document.getAnimations().length),0);
 await page.locator('#assemble').click();
 await page.locator('[data-quick="brake-noise"]').click();
 assert.equal(await page.locator('#mechanics').getAttribute('data-mechanism'),'brakes');
 await page.locator('[data-quick="ac-warm-air"]').click();
 assert.equal(await page.locator('#mechanics').getAttribute('data-mechanism'),'air-conditioning');
 assert.equal(await page.locator('.mech-air').evaluate(el=>getComputedStyle(el).visibility),'visible');
 const original='На небольших кочках слышу стук спереди.';
 await page.locator('#living-note').fill(original);await page.locator('#living-entry button[type=submit]').click();
 assert.equal(await page.locator('#mechanics').getAttribute('data-mechanism'),'suspension');
 assert.match(await page.locator('.recommend:not([hidden])').textContent(),/600 ₽/u);
 await page.screenshot({path:out+'/symptom-'+width+'.png'});
 await page.locator('#living-resume').click();
 assert.match(await page.locator('[data-lc-turns]').textContent(),new RegExp(original.replaceAll('.','\\.')));
 await page.locator('[data-lc-input]').fill('На небольших неровностях, кузов седан.');
 await page.locator('[data-lc-send]').click();
 assert.match(await page.locator('[data-lc-price]').textContent(),/600 ₽/u);
 await page.locator('[data-lc-open-summary]').click();
 await page.locator('[data-lc-description]').fill('На кочках слышу стук справа.');
 await page.locator('#living-resume').click();
 assert.equal(await page.locator('[data-lc-description]').inputValue(),'На кочках слышу стук справа.');
 for(const c of ['Telegram','MAX']){
   await page.locator('[data-lc-channel="'+c+'"]').click();
   assert.match(await page.locator('[data-lc-handoff-title]').textContent(),new RegExp(c));
   assert.equal(await page.locator('[data-lc-summary-key=original] dd').textContent(),original);
   assert.match(await page.locator('[data-lc-summary-key=description] dd').textContent(),/справа/u);
   await page.screenshot({path:out+'/'+c+'-'+width+'.png'});
   await page.locator('[data-lc-close-handoff]').click();
 }
 const all=await page.evaluate(()=>[innerWidth,document.documentElement.scrollWidth,localStorage.length,sessionStorage.length,document.cookie,location.search]);
 assert.deepEqual(all,[width,width,0,0,'','']);assert.deepEqual(net,[]);assert.deepEqual(errors,[]);
 let violations=[];
 if(process.env.ABS_AXE){
  await page.addScriptTag({url:origin+'/__qa-axe.js'});
  violations=await page.evaluate(async ()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})).violations.map(v=>[v.id,v.nodes.map(n=>n.target)]));
 }
 rows.push({width,pos,transforms:[before,after],violations,net,errors});
 await page.screenshot({path:out+'/summary-'+width+'.png'}); await page.close();
}}
finally{await browser.close()}
await writeFile(out+'/evidence.json',JSON.stringify(rows,null,2));
console.log(JSON.stringify(rows));
for(const row of rows)assert.deepEqual(row.violations,[]);
