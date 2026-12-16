import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const expected = new Map([
  ['diagnostics', '/service/diagnostika/'],
  ['maintenance', '/service/tehobsluzhivanie/'],
  ['suspension', '/service/remont-hodovoj-chasti/'],
  ['brakes', '/services/#brakes'],
  ['tires', '/service/shinomontazh/'],
  ['alignment', '/services/3d-shod-razval/'],
  ['air-conditioning', '/service/remont-kondicionerov/'],
  ['body-repair', '/service/kuzovnoj-remont/'],
  ['dent-removal', '/service/udalenie-vmjatin-bez-pokraski/'],
]);
const html = readFileSync('dist/index.html','utf8');

test('home services use verified detail routes and keep the broad brakes price section', () => {
  const block = html.match(/<div class="pictograms"[^>]*>(.*?)<\/div>/s)?.[1];
  assert.ok(block);
  const links = [...block.matchAll(/<a href="([^"]+)" id="([^"]+)"/g)];
  assert.equal(links.length, expected.size);
  assert.deepEqual(new Map(links.map(([,href,id])=>[id,href])),expected);
  for (const [id,href] of expected) {
    const [path,hash] = href.split('#');
    const page = readFileSync('dist'+path+'index.html','utf8');
    assert.match(page, /<meta name="robots" content="noindex, nofollow">/, id);
    if(hash) assert.ok(page.includes('id="'+hash+'"'),id);
    assert.doesNotMatch(page,/rel="canonical"/);
  }
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
});

test('price examples and bodywork feature link directly to the matching detail pages', () => {
  const prices = html.match(/<div class="examples"[^>]*>(.*?)<\/div>/s)?.[1];
  assert.ok(prices);
  for(const key of ['alignment','tires','air-conditioning']) assert.ok(prices.includes('href="'+expected.get(key)+'"'),key);
  const bodywork = html.match(/<div class="bodywork"[^>]*>(.*?)<aside/s)?.[1];
  assert.ok(bodywork?.includes('href="'+expected.get('body-repair')+'"'));
});
