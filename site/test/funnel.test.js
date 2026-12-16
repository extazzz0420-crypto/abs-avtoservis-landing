import { readdirSync } from "node:fs";
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newId, createMock, savedLead, canContinue } from '../src/lib/mock-api.ts';
import { symptoms, getSymptomRecommendation } from '../src/lib/symptoms.ts';

const request = () => ({
  client_request_id:newId(),kind:'booking',phone:'+70000000000',
  service:'Диагностика подвески',comment:'Стук на неровностях',
  consent:{pd:true,text_version:'synthetic-demo'},website:''
});

test('same id returns the saved lead and server URL; a new request has its own number',async()=>{
  const mock=createMock(), input=request();
  const [a,b]=await Promise.all([0,1].map(async()=>savedLead(mock.lead(input,'ok'))));
  assert.equal(a.status,'accepted');
  assert.equal(b.status,'duplicate');
  assert.equal(a.lead_no,b.lead_no);
  assert.equal(a.messenger.telegram_url,b.messenger.telegram_url);
  assert.ok(canContinue(a.messenger.telegram_url,'lead'));
  assert.equal(a.messenger.max_url,null);
  assert.notEqual(savedLead(mock.lead(request(),'ok')).lead_no,a.lead_no);
});

test('no false success including empty number, honeypot, invalid body and timeout',()=>{
  const mock=createMock(), input=request();
  assert.equal(savedLead(mock.lead({...input,website:'trap'},'ok')),null);
  assert.equal(savedLead(mock.lead(input,'empty')),null);
  assert.throws(()=>mock.lead(input,'lost'),/timeout/);
  const retry=mock.lead(input,'lost');
  assert.equal(savedLead(retry).status,'duplicate');
  for(const lead_no of ['',null,' ','wrong']) assert.equal(savedLead({status:200,body:{...retry.body,lead_no}}),null);
  assert.equal(savedLead({...retry,status:502}),null);
  assert.equal(savedLead({...retry,body:{...retry.body,ok:'false'}}),null);
});

test('422 field, cooldown, unavailable and same-key retry',()=>{
  const mock=createMock();
  assert.equal(mock.lead(request(),'422').body.fields.phone,'invalid');
  assert.equal(mock.lead(request(),'429').body.retry_after,5);
  for(const scenario of ['429','502']){
    const input=request(), fail=mock.lead(input,scenario);
    assert.equal(fail.status,Number(scenario));
    assert.equal(savedLead(fail),null);
    assert.equal(savedLead(mock.lead(input,scenario)).status,'accepted');
  }
});

test('delayed messages, idempotent first message, cursor, staff, choice and later claim',()=>{
  const mock=createMock(), first={message:'Стук',client_message_id:newId(),consent_version:'synthetic-demo'};
  const start=mock.chat(first).body;
  assert.deepEqual(mock.chat(first).body,start);
  assert.deepEqual(start.messages,[]);
  assert.equal(start.continue.telegram_url,null);
  const chat_token=start.chat_token;
  const poll=after=>mock.updates({chat_token,after}).body;
  const bot=poll(start.last_id);
  assert.equal(bot.messages[0].author,'bot');
  assert.deepEqual(mock.chat(first).body,bot);
  assert.deepEqual(poll(bot.last_id).messages,[]);
  const pending=mock.chat({...first,chat_token,message:'Позовите администратора',client_message_id:newId()}).body;
  const staff=poll(pending.last_id);
  assert.equal(staff.operator,true);
  assert.equal(staff.messages[0].author,'staff');
  assert.equal(staff.ask_channel,true);
  const url=staff.continue.telegram_url;
  assert.ok(canContinue(url,'chat',chat_token));
  assert.equal(mock.simulateClaim(url),false);
  assert.equal(mock.chat({chat_token,channel_choice:'telegram'}).body.linked,false);
  assert.equal(mock.simulateClaim(url),true);
  const linked=poll(staff.last_id);
  assert.equal(linked.linked,true);
  assert.equal(linked.continue.telegram_url,null);
  assert.equal(linked.ask_channel,false);
  assert.deepEqual(poll(0).messages.map(m=>m.author),['bot','staff']);
  assert.equal(mock.updates({chat_token:newId(),after:0}).status,404);
  for(const bad of [null,'',url+'#x',url+'&x=1',url.replace('t.me','t.me.invalid'),url.replace('c_','site_')])
    assert.equal(canContinue(bad,'chat',chat_token),false);
});

test('home SSR: one red CTA, all symptoms, static MAX and no messenger navigation',()=>{
  const html=readFileSync('dist/index.html','utf8');
  assert.equal(html.match(/button-red/g)?.length,1);
  assert.match(html,/<span[^>]*>MAX · Пока недоступен<\/span>/);
  assert.doesNotMatch(html,/href="https:\/\/(t\.me|max\.ru)/);
  assert.equal(html.match(/data-choice=/g)?.length,6);
  assert.equal(html.match(/data-part=/g)?.length,6);
  for(const {id} of symptoms) assert.ok(getSymptomRecommendation(id));
  for(const symptom of ['brake-noise','ac-warm-air']) assert.equal(getSymptomRecommendation(symptom).price,null);
});

test('linking before a pending operator reply stops web delivery',()=>{
  const mock=createMock();
  const post=message=>({message,client_message_id:newId(),consent_version:'synthetic-demo'});
  const {chat_token,last_id}=mock.chat(post('Вопрос')).body;
  const bot=mock.updates({chat_token,after:last_id}).body;
  const {last_id:after}=mock.chat({...post('Позовите администратора'),chat_token}).body;
  mock.chat({chat_token,channel_choice:'telegram'});
  assert.ok(mock.simulateClaim(bot.continue.telegram_url));
  assert.deepEqual(mock.updates({chat_token,after}).body.messages,[]);
  assert.equal(mock.simulateClaim(bot.continue.telegram_url),false);
});

test('all pages have unique titles, a single H1, internal targets and the same project phone',()=>{
  const routes=readdirSync('dist',{recursive:true,encoding:'utf8'}).filter(path=>/(?:^|\/)index\.html$/.test(path)).map(path=>'/'+path.replace(/index\.html$/,''));
  for(const path of ['/','/services/','/services/3d-shod-razval/','/podbor-uslugi/']) assert.ok(routes.includes(path),path);
  const pages = new Map(routes.map(path=>[path,readFileSync('dist'+path+'index.html','utf8')]));
  const titles=new Set();
  for(const [path,page] of pages){
    const title=page.match(/<title>(.+?)<\/title>/)?.[1];
    assert.ok(title);
    titles.add(title);
    assert.equal(page.match(/<h1(?: |>|\n)/g)?.length,1);
    assert.match(page,/<meta name="description" content="[^"]+"/);
    const ids=[...page.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
    assert.equal(new Set(ids).size,ids.length);
    for(const [,id] of page.matchAll(/\s(?:for|aria-controls|aria-labelledby|aria-describedby)="([^"]+)"/g))
      for (const ref of id.split(' ')) assert.ok(ids.includes(ref),ref);
    for(const [,href] of page.matchAll(/<a\s[^>]*?href="([^"]+)"/g)){
      if(href.startsWith('tel:')) assert.equal(href,'tel:+79370854888');
      else if(!href.startsWith('https:')){
        const [to,hash]=href.split('#');
        const pathname=to.split("?")[0];
        const target=pages.get(pathname||path);
        assert.ok(target,href);
        if(hash) assert.ok(target.includes('id="'+hash+'"'),href);
      }
    }
  }
  assert.equal(titles.size,routes.length);
});
