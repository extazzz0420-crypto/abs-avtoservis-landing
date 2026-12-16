import test from 'node:test';
import assert from 'node:assert/strict';
import { createMock, newId, savedLead } from '../src/lib/mock-api.ts';

const question = 'Стук на неровностях. Подойдёт услуга «Диагностика подвески»?';
const send = (message) => ({message, consent_version:'synthetic-demo', client_message_id:newId()});

test('a chat transfer needs confirmation, retains service context and sends the pending reply only once',()=>{
  const mock=createMock(), initial=send(question);
  const started=mock.chat(initial).body;
  const {chat_token}=started;
  const bot=mock.updates({chat_token,after:started.last_id}).body;
  const url=bot.continue.telegram_url;
  mock.chat(initial);
  const request = {...send('Позовите администратора'),chat_token};
  mock.chat(request);
  mock.chat(request);
  assert.equal(mock.telegramPreview(url),null);
  mock.chat({chat_token,channel_choice:'telegram'});
  assert.equal(mock.telegramPreview(url),null);
  assert.equal(mock.simulateClaim(url),true);
  assert.equal(mock.telegramPreview(url+'wrong'),null);
  const messages = mock.telegramPreview(url);
  assert.deepEqual(messages.map(x=>x.author),['user','bot','user','staff']);
  assert.equal(messages[0].text,question);
  assert.deepEqual(mock.telegramPreview(url),messages);
  assert.deepEqual(mock.updates({chat_token,after:bot.last_id}).body.messages,[]);
  assert.equal(mock.simulateClaim(url),false);
  assert.notEqual(mock.chat({...send('Продолжить'),chat_token}).body.ok,true);
});

test('lost response keeps the original booking and time preference; no personal data in the transfer',()=>{
  const mock=createMock();
  const booking={client_request_id:newId(),kind:'booking',service:'Диагностика подвески',
    comment:'Стук на неровностях. Удобнее после обеда.',phone:'+70000000000',
    consent:{pd:true,text_version:'synthetic-demo'},website:''};
  assert.throws(()=>mock.lead(booking,'lost'));
  const saved=savedLead(mock.lead(booking,'lost'));
  assert.equal(saved.status,'duplicate');
  const url=saved.messenger.telegram_url;
  assert.equal(mock.bookingPreview(url+'other'),null);
  const preview=mock.bookingPreview(url);
  assert.deepEqual(preview,{lead_no:saved.lead_no,service:booking.service,comment:booking.comment});
  assert.equal(JSON.stringify(preview).includes(booking.phone),false);
  assert.equal(mock.telegramPreview(url),null);
});
