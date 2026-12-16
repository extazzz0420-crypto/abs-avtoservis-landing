import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync,readFileSync } from 'node:fs';

const files=readdirSync('dist',{recursive:true,encoding:'utf8'}).filter(path=>/(?:^|\/)index\.html$/.test(path));

test('shared shell distinguishes the homepage and keeps all 12 editorial route shells closed',()=>{
  assert.equal(files.length,13);
  for(const file of files) {
    const html=readFileSync('dist/'+file,'utf8');
    assert.match(html,file==='index.html'?/<body data-site-view="home">/:/<body data-site-view="interior">/,file);
    assert.ok(html.includes('href="#main"')&&html.includes('id="main"'),file);
    assert.match(html,/<meta name="robots" content="noindex, nofollow">/,file);
    assert.doesNotMatch(html,/rel="canonical"/,file);
    assert.match(html,/<a class="button button-small button-outline header-call" href="tel:\+79370854888"/,file);
    if(file!=='index.html') {
      assert.equal((html.match(/class="footer-consult"/g)??[]).length,1,file);
      assert.match(html,/<a class="footer-address" href="https:\/\/yandex\.com\/maps\/org\/abs_avtoservis\/1309863484\//,file);
      assert.ok(html.includes('href="/contacts/"')&&html.includes('href="/services/"'),file);
    }
  }
});

test('the site nav accurately distinguishes the marked page from its parent section',()=>{
  const detail=readFileSync('dist/service/shinomontazh/index.html','utf8');
  const catalogue=readFileSync('dist/services/index.html','utf8');
  assert.match(detail,/<a href="\/services\/" aria-current="location">Услуги<\/a>/);
  assert.match(catalogue,/<a href="\/services\/" aria-current="page">Услуги<\/a>/);
});
