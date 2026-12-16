import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import snapshot from '../data/official-prices.json' with { type: 'json' };
import { formatRubles } from '../src/data/services.ts';

const plans = [
  { url: '/service/diagnostika/', category: 'Диагностика', anchor: 'diagnostics', lead: 'Диагностика автомобиля' },
  { url: '/service/tehobsluzhivanie/', category: 'Техобслуживание', anchor: 'maintenance', lead: 'Техобслуживание автомобиля' }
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
    assert.equal((html.match(/data-seo-price=/g)??[]).length, page.items.length);
    assert.match(html, /13\.12\.2026/);
    assert.ok(html.includes('id="contact-demo"'));
    for(const entry of page.items) {
      const row = html.split('data-seo-price="'+entry.code+'"')[1]?.split('</li>')[0];
      assert.ok(row?.includes(entry.title) && row.includes('от '+formatRubles(entry.price)) && row.includes('data-service-code="'+entry.code+'"'), entry.code);
      if(entry.note) assert.ok(row.includes(entry.note), entry.code);
    }
  }
});
