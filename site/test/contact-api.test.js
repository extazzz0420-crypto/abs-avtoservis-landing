import test from 'node:test';
import assert from 'node:assert/strict';
import { createStageContact, isStageOrigin, stageTelegram } from '../src/lib/contact-api.ts';
const token='a'.repeat(32);
const lead={client_request_id:'id'.repeat(15),kind:'booking',phone:'+70000000000',service:'Диагностика подвески',
  comment:'Стук на неровностях',service_code:'diag_suspension',wish_time:'После обеда',page:'/',website:'',consent:{pd:true,text_version:'synthetic-demo'}};
const response=(body,status=200,headers={})=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json',...headers}});
const chat={ok:true, chat_token:token,messages:[],last_id:14,operator:false,ask_phone:false,working_now:false};
test('stage uses fixed same-origin endpoints, no redirects and unchanged retry payload',async()=>{
  const hits=[];
  const api=createStageContact(async(path,options)=>{hits.push([path,options]);return response(path.endsWith('/lead')
    ? {ok:true,status:'duplicate',lead_no:'A-1001',message:'',working_now:false}
    : chat);});
  await api.lead(lead); await api.lead(lead);
  const sent={chat_token:token,message:'Синтетический вопрос',client_message_id:'sample_0001',page:'/',consent_version:'synthetic-demo'};
  await api.chat(sent);
  await api.updates({chat_token:token,after:14});
  assert.deepEqual(hits.map(([p])=>p),['/api/abs/v1/lead','/api/abs/v1/lead','/api/abs/v1/chat','/api/abs/v1/chat/updates?chat_token='+token+'&after=14']);
  assert.deepEqual(JSON.parse(hits[0][1].body),lead);
  assert.equal(hits[1][1].body,hits[0][1].body);
  assert.deepEqual(JSON.parse(hits[2][1].body),sent);
  assert.equal(hits[3][1].body,undefined);
  for(const [,o] of hits) assert.deepEqual([o.cache,o.mode,o.redirect,o.referrerPolicy],['no-store','same-origin','error','no-referrer']);
});
test('stage fails closed on malformed or mismatched chat/receipt bodies, preserving retry hint',async()=>{
  const bad=createStageContact(async()=>response({ok:true,lead_no:null},200));
  assert.equal((await bad.lead(lead)).body.ok,false);
  const mismatch=createStageContact(async()=>response({...chat,chat_token:'b'.repeat(32)}));
  assert.equal((await mismatch.updates({chat_token:token,after:14})).body.ok,false);
  assert.equal((await mismatch.handoff(token)).body.ok,false);
  const legacy=createStageContact(async()=>response(chat));
  assert.equal((await legacy.updates({chat_token:token,after:14})).body.continue.telegram_url,null);
  const limit=createStageContact(async()=>response({ok:false,error:'rate_limit_exceeded'},429,{'retry-after':'90'}));
  assert.equal((await limit.lead(lead)).body.retry_after,90);
});
test('only the configured Telegram test bot and bound opaque token may leave the browser',()=>{
  const bot='abs_fixture_stage_bot';
  const chatUrl='https://t.me/'+bot+'?start=h_'+token;
  assert.equal(stageTelegram(chatUrl,bot,'handoff'),chatUrl);
  const leadUrl='https://t.me/'+bot+'?start=site_'+token;
  assert.equal(stageTelegram(leadUrl,bot,'lead'),leadUrl);
  for(const broken of [undefined,chatUrl+'#x',chatUrl+'&one=2',chatUrl.replace('t.me','t.me.invalid'),chatUrl.replace('t.me','name@t.me'),chatUrl.replace('t.me','t.me:443'),chatUrl.replace(bot,'other_bot'),chatUrl.replace('start=h_','start=c_'),leadUrl]) assert.equal(stageTelegram(broken,bot,'handoff'),null);
  assert.equal(stageTelegram(chatUrl,'','handoff'),null);
});

test('handoff issues ticket and submits confirmation only on the confirmed-dialog POST',async()=>{
  const hits=[];
  const ticket='https://t.me/abs_fixture_stage_bot?start=h_'+'ab'.repeat(16);
  const api=createStageContact(async(path,options)=>{
    hits.push(JSON.parse(options.body));
    return response(hits.length===1 ? {...chat,handoff_stage:'issued',continue:{telegram_url:ticket}}
      : {...chat,handoff_stage:'linked',linked:true});
  });
  const issued=(await api.handoff(token)).body;
  assert.equal(issued.handoff_stage,'issued');
  assert.equal(stageTelegram(issued.continue.telegram_url,'abs_fixture_stage_bot','handoff'),ticket);
  assert.equal(stageTelegram(issued.continue.telegram_url.replace('start=h_','start=c_'),'abs_fixture_stage_bot','handoff'),null);
  const result=(await api.handoff(token,'123456')).body;
  assert.equal(result.linked,true);
  assert.equal(result.continue.telegram_url,null);
  assert.deepEqual(hits,[{chat_token:token,handoff_action:'prepare'},{chat_token:token,handoff_action:'confirm',handoff_code:'123456'}]);
});

test('a staging bundle can only send from its explicit loopback HTTP preview',()=>{
  assert.equal(isStageOrigin('http://127.0.0.1:4871'),true);
  for (const bad of ['https://127.0.0.1:4871','http://localhost:4871','http://127.0.0.1.invalid:4871',
    'http://127.0.0.1:9','http://127.0.0.1:65537','http://127.0.0.1:4871/','https://автосервис-34.рф']) assert.equal(isStageOrigin(bad),false,bad);
});
