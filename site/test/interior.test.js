import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import prices from '../data/official-prices.json' with {type:'json'};
import { services, formatRubles } from '../src/data/services.ts';
import { symptoms, getSymptomRecommendation } from '../src/lib/symptoms.ts';

const page = (route) => readFileSync('dist/'+route+'/index.html','utf8');
test('all price entries appear exactly once and keep conditions', () => {
  const html = page('services');
  const list = prices.categories.flatMap(c=>c.items);
  assert.equal((html.match(/data-work="/g)??[]).length,list.length);
  for(const s of services) assert.ok(html.includes('id="'+s.id+'"'));
  for(const item of list) {
    const row = html.split('data-work="'+item.code+'"')[1]?.split('</li>')[0];
    assert.ok(row?.includes(item.title) && row.includes('от '+formatRubles(item.price)), item.code);
    if(item.note) assert.ok(row.includes(item.note),item.code);
  }
  assert.ok(html.includes('type="search"'));
});
test('all symptoms have server-rendered recommendations and consultation actions', () => {
  const html = page('podbor-uslugi');
  for(const s of symptoms){
    const row=html.split('data-answer="'+s.id+'"')[1]?.split('</article>')[0];
    const rec=getSymptomRecommendation(s.id);
    assert.ok(row?.includes(rec.serviceTitle) && row.includes(rec.href) && row.includes('data-consult'),s.id);
    if(!rec.price) assert.ok(!row.includes('₽'),s.id);
  }
});
test('one and two axle prices are present without JavaScript', () => {
  const html=page('services/3d-shod-razval');
  for(const n of [1,2]) assert.ok(html.includes('data-axle="'+n+'"'));
  for(const item of prices.categories.find(c=>c.category==='Сход-развал').items) assert.ok(html.includes('от '+formatRubles(item.price)));
});
test('every internal page links to the dialog and avoids real messenger links', () => {
  for(const route of ['services','services/3d-shod-razval','podbor-uslugi']){
    const html=page(route);
    assert.ok(html.includes('id="contact-demo"') && html.includes('data-consult'));
    assert.doesNotMatch(html,/href="https:\/\/(t\.me|max\.ru)/);
  }
});
