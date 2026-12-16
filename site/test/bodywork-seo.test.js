import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import snapshot from '../data/official-prices.json' with { type: 'json' };
import { formatRubles } from '../src/data/services.ts';

const pages = [
  { pathname:'/service/kuzovnoj-remont/', group:'Кузовной ремонт', anchor:'body-repair', count:7 },
  { pathname:'/service/udalenie-vmjatin-bez-pokraski/', group:'Удаление вмятин', anchor:'dent-removal', count:3 },
  { pathname:'/service/remont-kondicionerov/', group:'Кондиционеры', anchor:'air-conditioning', count:4 },
];

test('the three legacy service URLs render noindex with source and list-level prices only', () => {
  for (const { pathname, group, anchor, count } of pages) {
    const html = readFileSync('dist'+pathname+'index.html', 'utf8');
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
    assert.ok(html.includes('href="/services/#'+anchor+'"'), pathname);
    assert.ok(html.includes('href="'+new URL(pathname,snapshot.source).href+'"'), pathname);
    assert.doesNotMatch(html, /rel="canonical"|aggregateRating|href="https:\/\/(t\.me|max\.ru)/);
    assert.match(html, /13\.12\.2026/);
    const hero = html.match(/<h1(?:[^>]*)>[\s\S]*?<\/section>/)?.[0];
    assert.ok(hero, pathname);
    assert.doesNotMatch(hero, /₽|data-service-code=/);
    const entries = snapshot.categories.find(c => c.category===group)?.items ?? [];
    assert.equal(entries.length, count);
    assert.equal((html.match(/data-seo-price=/g)??[]).length, count);
    for(const entry of entries) {
      const row = html.split('data-seo-price="'+entry.code+'"')[1]?.split('</li>')[0];
      assert.ok(row?.includes(entry.title) && row.includes('от '+formatRubles(entry.price)) && row.includes('data-service-code="'+entry.code+'"'), entry.code);
      if(entry.note) assert.ok(row.includes(entry.note), entry.code);
    }
  }
});
