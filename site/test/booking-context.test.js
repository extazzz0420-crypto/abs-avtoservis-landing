import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBookingContext, bookingPresentation, bookingReceipt } from '../src/lib/contact-booking.ts';
import { createStageContact } from '../src/lib/contact-api.ts';
const quoted={
  symptom:'Руль стоит неровно',
  serviceCode:'shod_razval_one_axle_sedan',
  price:'от 1 800 ₽ · Седан, одна ось'
};

test('booking preserves synthetic vehicle and time, and exact old-schema context without asserting a price',()=>{
  const context=buildBookingContext(quoted,'sedan','После обеда');
  assert.equal(context.car,'Седан (пример)');
  assert.equal(context.wish_time,'После обеда');
  assert.equal(context.service_code,quoted.serviceCode);
  assert.match(context.comment,/Руль стоит неровно/);
  assert.match(context.comment,/Седан \(пример\)/);
  assert.match(context.comment,/После обеда/);
  assert.match(context.comment,/от 1 800 ₽ · одна ось, седан/);
  assert.match(context.comment,/не согласованная стоимость/);
  assert.ok(context.comment.length<=1000);
  assert.ok(!('price' in context) && !('amount' in context));
});

test('unknown selections, unmatched amounts and missing conditions are not propagated',()=>{
  for(const price of ['', 'от 123 ₽ · одна ось, седан','от 1 800 ₽']) {
    const context=buildBookingContext({...quoted,price,symptom:'Произвольный текст 123'},'__proto__','Время не из списка');
    assert.deepEqual(context,{comment:''});
  }
  assert.deepEqual(buildBookingContext({symptom:'Шум при торможении'},'',''),{comment:'Симптом: Шум при торможении'});
});

test('receipt from a legacy backend never confirms a visit or resubmits changed context',async()=>{
  const requests=[];
  const old=createStageContact(async(path,options)=>{
    requests.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ok:true,status:requests.length===1?'accepted':'duplicate',lead_no:'A-1111',
      message:'Запись подтверждена',working_now:true,messenger:{telegram_url:'https://t.me/abs_fixture_stage_bot?start=site_'+'a'.repeat(32)}}),{headers:{'content-type':'application/json'}});
  });
  const context=buildBookingContext(quoted,'crossover','До обеда');
  const payload={...context,kind:'booking',client_request_id:'demo_case_1001',phone:'+79990000001',service:'3D Сход-развал',
    page:'/services/3d-shod-razval/',website:'',consent:{pd:true,text_version:'synthetic-demo'}};
  const first=(await old.lead(payload)).body;
  const again=(await old.lead(payload)).body;
  assert.deepEqual(requests,[payload,payload]);
  assert.equal(first.lead_no,again.lead_no);
  for(const reply of [first,again]){
    assert.equal('messenger' in reply,false);
    const caption=bookingReceipt(true,reply.status,reply.lead_no);
    assert.match(caption,/A-1111/);
    assert.match(caption,/Время визита не подтверждено/);
    assert.doesNotMatch(caption,/Запись подтверждена/);
  }
  assert.match(bookingReceipt(false,'accepted','A-1111'),/только в демо/);
});

test('sedan-only quote is hidden and not sent for crossover or hatchback',()=>{
  const selection={...quoted,service:'3D сход-развал · Седан, одна ось'};
  const sedan=bookingPresentation(selection,'sedan');
  assert.match(sedan.priceNotice,/от 1 800 ₽ · Седан, одна ось/);
  assert.equal(sedan.service,selection.service);
  for (const key of ['crossover','hatchback']) {
    const presentation=bookingPresentation(selection,key);
    assert.equal(presentation.priceNotice,'Для выбранного авто цену уточнит сотрудник');
    assert.equal(presentation.service,'3D Сход-развал');
    const context=buildBookingContext(selection,key,'После обеда');
    assert.equal(context.service_code,undefined);
    assert.match(context.comment,/Выбранный вариант: одна ось/);
    assert.doesNotMatch(context.comment,/₽|Ориентир на сайте/);
  }
  assert.equal(buildBookingContext(selection,'','').service_code,quoted.serviceCode);
});
