import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const home=()=>readFileSync('dist/index.html','utf8');
test('the service line has one functional entry and a layered mechanism before the result',()=>{
 const h=home();
 assert.equal((h.match(/id="sheet"/g)??[]).length,1);
 assert.equal((h.match(/id="issue"/g)??[]).length,1);
 assert.match(h,/living-workshop[\s\S]*id="living-entry"[\s\S]*Узнать, что проверить[\s\S]*id="mechanics"[\s\S]*id="sheet"/u);
 assert.doesNotMatch(h,/order-clip|order-mark|heroSuspension/);
 for(const id of ['strut','hub','rotor','wheel','air'])assert.match(h,new RegExp('mech-'+id));
 assert.match(h,/id="consultation" hidden/);
});
test('recommendation, known service, call and simulated consultation are distinct',()=>{
 const h=home();
 assert.match(h,/data-stage="symptom"[\s\S]*data-stage="service"[\s\S]*data-stage="contact"/);
 assert.match(h,/id="enquire"[^>]*disabled[^>]*aria-haspopup="dialog"/);
 assert.match(h,/id="order-demo-marker">Демо: запрос никуда не отправляется/u);
 assert.match(h,/В списке нет моего симптома/u);
 assert.match(h,/Время визита согласуйте с администратором/u);
 assert.match(h,/href="tel:\+79370854888"/);
 assert.match(h,/data-lc-channel="MAX"/);
 assert.match(h,/data-lc-channel="Telegram"/);
 assert.doesNotMatch(h,/href="https?:\/\/(?:t\.me|max\.ru)\//);
});