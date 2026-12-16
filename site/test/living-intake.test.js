import test from 'node:test';
import assert from 'node:assert/strict';
import { createLivingIntake, normalizeLivingSnapshot } from '../src/lib/living-intake.js';

const fixture = { original:'  Руль стоит неровно.\nНа прямой дороге.  ', description:'После замены шин руль стоит неровно.', answer:'Машину не тянет.',
  symptom_id:'crooked-steering-wheel', vehicle:'Седан', preferred_time:'После обеда' };
const recommendations={'crooked-steering-wheel':{serviceId:'alignment',price:1800,priceNote:'одна ось, седан'}};
const catalog={recommendations,priceCheckedOn:'2026-12-13'};
const id='78de55f2-d1ae-4a2d-bd1f-66204f55a2fb';
const origin='http://127.0.0.1:4173';
const makeRequestId = () => id;
const options={mode:'synthetic',origin,makeRequestId,catalog};
const accepted=(status='accepted',overrides={})=>new Response(JSON.stringify({ok:true,status,mode:'synthetic',client_request_id:id,receipt_id:'DEMO-0123456789ABCDEF0123456789ABCDEF',...overrides}),{
  status:200, headers:{'content-type':'application/json; charset=utf-8'}
});

test('one allowlisted snapshot keeps the exact source text and authoritative service/price condition', () => {
  const clean=normalizeLivingSnapshot({...fixture,phone:'do not include',service_id:'invented',price:{amount:1},source:'ad-secret'},catalog);
  assert.deepEqual(clean,{
    original:fixture.original,description:fixture.description,answer:fixture.answer,symptom_id:'crooked-steering-wheel',
    service_id:'alignment',service_code:'shod_razval_one_axle_sedan',price:{amount:1800,condition:'одна ось, седан',checked_on:'2026-12-13'},
    vehicle:'Седан',preferred_time:'После обеда',source:'site_consultation'
  });
  assert.equal(normalizeLivingSnapshot({...fixture,vehicle:'Кроссовер'},catalog).price,null);
  assert.equal(normalizeLivingSnapshot({...fixture,vehicle:'Кроссовер'},catalog).service_code,null);
  assert.equal(normalizeLivingSnapshot({...fixture,answer:'Позвоните +7 999 123-45-67'},catalog),null);
  assert.equal(normalizeLivingSnapshot({...fixture,answer:''},catalog).answer,'');
});

test('demo allows both channel previews, but explicit stage consent and exact loopback are necessary to submit', async () => {
  let calls=0;
  const request = async ()=>{calls++;return accepted();};
  const demo=createLivingIntake({...options,mode:'demo',request});
  for(const name of ['Telegram','MAX']) assert.equal(demo.preview(name,fixture).original,fixture.original);
  assert.equal(demo.preview('other',fixture),null);
  assert.equal((await demo.submit(fixture,{synthetic:true})).ok,false);
  for (const bad of ['https://127.0.0.1:4173','http://localhost:4173','http://127.0.0.2:4173','https://example.test','http://127.0.0.1:1000','http://127.0.0.1:70000']) {
    assert.equal((await createLivingIntake({...options,origin:bad,request}).submit(fixture,{synthetic:true})).ok,false,bad);
  }
  assert.equal((await createLivingIntake({...options,request}).submit(fixture,{synthetic:false})).ok,false);
  assert.equal(calls,0);
});

test('a lost response retries the same id and bytes and a changed digest does not start a second request',async () => {
  const calls=[];
  const request=async (url,init)=>{
    calls.push({url,init});
    if (calls.length===1) throw Error('socket closed after save');
    return accepted('duplicate');
  };
  const intake=createLivingIntake({...options,request});
  assert.equal((await intake.submit(fixture,{synthetic:true})).ok,false);
  assert.deepEqual(await intake.submit({...fixture,description:'новое описание'}, {synthetic:true}),{ok:false,error:'changed_snapshot'});
  const receipt=await intake.submit(fixture,{synthetic:true});
  assert.deepEqual(receipt,{ok:true,status:'duplicate',receipt_id:'DEMO-0123456789ABCDEF0123456789ABCDEF'});
  assert.equal(calls.length,2);
  assert.equal(calls[0].url,origin+'/api/abs/v1/intake-preview');
  assert.equal(calls[0].init.body,calls[1].init.body);
  const sent=JSON.parse(calls[0].init.body);
  assert.equal(sent.client_request_id,id);
  assert.deepEqual(sent.consent,{synthetic:true,text_version:'abs-intake-test-v1'});
  assert.equal(sent.context.original,fixture.original);
  assert.equal(calls[0].init.method,'POST');
  assert.equal(calls[0].init.headers['X-ABS-Synthetic'],'living-intake-v1');
  for(const [key,value] of Object.entries({redirect:'error',referrerPolicy:'no-referrer',credentials:'omit',mode:'same-origin',cache:'no-store'}))
    assert.equal(calls[0].init[key],value);
});

test('the browser does not trust a mismatched untrusted server receipt or an external link', async () => {
  for (const reply of [
    accepted('accepted',{client_request_id:'other'}),accepted('accepted',{receipt_id:'A-0001'}),
    accepted('accepted',{mode:'production'}),accepted('duplicate',{telegram_url:'https://example.test'}),
    new Response('<p>ok</p>',{status:200,headers:{'content-type':'text/html'}}),
  ]) {
    const intake=createLivingIntake({...options,request:async()=>reply});
    assert.equal((await intake.submit(fixture,{synthetic:true})).ok,false);
  }
});

test('only approved synthetic samples may cross the stage boundary even with an explicit check', async () => {
  let called=0;
  const intake=createLivingIntake({...options,request:async()=>{called++;return accepted();}});
  const other={...fixture,description:'Другая строка, похожая на обычный запрос, Ольга.'};
  assert.equal(intake.preview('MAX',other).description,other.description,'arbitrary safe text remains available locally');
  assert.deepEqual(await intake.submit(other,{synthetic:true}),{ok:false,error:'fixture_required'});
  assert.equal(called,0,'no call for an unapproved synthetic fixture');
});
