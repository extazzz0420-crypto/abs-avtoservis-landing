import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,existsSync } from 'node:fs';
import { migrationInventory, serviceSchema } from '../src/lib/release-seo.ts';

test('legacy inventory preserves implemented equivalent paths and names every hold explicitly',()=>{
  assert.equal(migrationInventory.length,11);
  assert.equal(new Set(migrationInventory.map(x=>x.legacy)).size,11);
  for(const entry of migrationInventory){
    assert.match(entry.legacy,/^\/(?:[a-z0-9-]+\/)*$/);
    if(entry.state==='pending') assert.equal(entry.target,null);
    else assert.ok(existsSync('dist'+entry.target+'index.html'),entry.target);
  }
  assert.ok(migrationInventory.some(x=>x.legacy==='/contacts/'&&x.state==='pending'));
  assert.ok(migrationInventory.some(x=>x.legacy==='/service/remont-hodovoj-chasti/'&&x.target===x.legacy&&x.state==='keep'));
  assert.ok(migrationInventory.some(x=>x.legacy==='/service/3d-shod-razval/'&&x.target==='/services/3d-shod-razval/'&&x.state==='candidate-301'));
});

test('preview structure never invents offers, reviews or a release canonical',()=>{
  for(const route of ['/service/diagnostika/','/service/tehobsluzhivanie/','/service/remont-hodovoj-chasti/','/services/3d-shod-razval/']){
    const schema=serviceSchema(route);
    assert.equal(schema['@type'],'Service');
    assert.equal(schema.areaServed.name,'Волгоград');
    const page=readFileSync('dist'+route+'index.html','utf8');
    assert.match(page,/name="robots" content="noindex, nofollow"/);
    assert.doesNotMatch(page,/rel="canonical"/);
    const entries=[...page.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/g)].map(m=>JSON.parse(m[1]));
    assert.ok(entries.some(s=>s['@type']==='Service'&&s.name===schema.name),route);
    assert.ok(entries.every(s=>!('aggregateRating' in s)&&!('offers' in s)&&!('telephone' in s)),route);
  }
  assert.equal(serviceSchema('/not-a-service/'),null);
  assert.equal(existsSync('dist/sitemap.xml'),false);
});
