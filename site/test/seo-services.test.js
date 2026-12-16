import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import snapshot from '../data/official-prices.json' with { type: 'json' };
import { formatRubles } from '../src/data/services.ts';

const suspensionCodes = [
  'susp_stabilizer_bushings','susp_stabilizer_link','susp_rear_shock_absorber','susp_front_shock_absorber',
  'susp_brake_pads','susp_rear_brake_pads_drum','susp_brake_disc','susp_clutch',
];
const plans = [
  { url: '/service/diagnostika/', category: 'Диагностика', anchor: 'diagnostics', lead: 'Диагностика автомобиля' },
  { url: '/service/tehobsluzhivanie/', category: 'Техобслуживание', anchor: 'maintenance', lead: 'Техобслуживание автомобиля' },
  { url: '/service/remont-hodovoj-chasti/', category: 'Ходовая и тормоза', anchor: 'suspension', lead: 'Ремонт ходовой части', codes: suspensionCodes }
];

test('the previous route and new service routes remain present and cross-linked', () => {
  const cat = readFileSync('dist/services/index.html','utf8');
  for(const plan of plans) {
    assert.ok(cat.includes('href="'+plan.url+'"'), plan.url);
    assert.ok(cat.includes('id="'+plan.anchor+'"'), plan.anchor);
    const html = readFileSync('dist'+plan.url+'index.html','utf8');
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
    assert.ok(html.includes('href="/services/#'+plan.anchor+'"'));
    assert.match(html, /<meta name="description" content="[^"]+"/);
    assert.match(html, /<h1(?:\s|>)/);
    assert.ok(html.includes(plan.lead));
    assert.match(html, /ул\. Полоненко, 15Б/);
    assert.doesNotMatch(html, /rel="canonical"|href="https:\/\/(t\.me|max\.ru)|aggregateRating/);
  }
});

test('each service page carries verified price conditions and one consultation per price code', () => {
  for(const plan of plans) {
    const html=readFileSync('dist'+plan.url+'index.html','utf8');
    const page=snapshot.categories.find(({category})=>category===plan.category);
    const entries = plan.codes ? page.items.filter(item=>plan.codes.includes(item.code)) : page.items;
    assert.equal((html.match(/data-seo-price=/g)??[]).length, plan.codes?.length ?? entries.length);
    assert.match(html, /13\.12\.2026/);
    assert.ok(html.includes('id="contact-demo"'));
    for(const entry of entries) {
      const row = html.split('data-seo-price="'+entry.code+'"')[1]?.split('</li>')[0];
      assert.ok(row?.includes(entry.title) && row.includes('от '+formatRubles(entry.price)) && row.includes('data-service-code="'+entry.code+'"'), entry.code);
      if(entry.note) assert.ok(row.includes(entry.note), entry.code);
    }
  }
});

test('suspension page uses only confirmed entries from its own source and links to diagnosis',()=> {
  const page = readFileSync('dist/service/remont-hodovoj-chasti/index.html','utf8');
  assert.match(page,/https:\/\/[^/]+\/service\/remont-hodovoj-chasti\//);
  assert.match(page,/href="\/service\/diagnostika\/"/);
  assert.doesNotMatch(page,/data-seo-price="brake_disc_turning_/);
  assert.match(page,/барабанные/);
  const hero = page.match(/<h1(?:[^>]*)>[\s\S]*?<\/section>/)?.[0];
  assert.ok(hero);
  assert.match(hero,/href="#price-sheet"/);
  assert.doesNotMatch(hero,/₽|data-service-code=|data-demo/);
});
