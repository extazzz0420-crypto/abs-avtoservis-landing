import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const home = () => readFileSync('dist/index.html','utf8');

test('one live paper order sheet is inside the homepage hero and precedes decorative art',()=>{
  const html=home();
  assert.equal((html.match(/id="sheet"/g)??[]).length,1);
  assert.equal((html.match(/id="issue"/g)??[]).length,1);
  assert.match(html,/class="workshop"[\s\S]*class="diagnostic order-sheet"[\s\S]*id="issue"[\s\S]*class="order-art"/);
  assert.match(html,/Открытый заказ-наряд/u);
  assert.match(html,/Не выбрано/u);
});
test('sheet preserves audited path from symptoms to contact and an alternative for unlisted symptoms',()=>{
  const html=home();
  assert.match(html,/data-stage="symptom"[\s\S]*data-stage="service"[\s\S]*data-stage="contact"/);
  assert.match(html,/id="enquire"[^>]*hidden/);
  assert.match(html,/id="order-demo-marker">Демо: запрос никуда не отправляется/u);
  assert.match(html,/id="ask-assistant"[^>]*data-mode="chat"/);
  assert.match(html,/href="\/podbor-uslugi\/#picker-unknown"[^>]*>В списке нет моего симптома/u);
  assert.match(html,/Время визита согласуйте с администратором/u);
  assert.match(html,/href="tel:\+79370854888"/);
});
