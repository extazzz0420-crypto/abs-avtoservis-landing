import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = () => readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');

test('home prioritizes the diagnostic result and contact before its optional explainer', () => {
  const page = html();
  assert.match(page, /data-stage="symptom"[\s\S]*id="issue"[\s\S]*data-stage="service"[\s\S]*data-stage="contact"[\s\S]*class="sheet-footer"[\s\S]*class="sheet-picker"/);
  assert.match(page, /Время визита согласуйте с администратором/);
  assert.match(page, /href="\/podbor-uslugi\/"/);
});

test('home trust panel gives the public address and links to the existing official map listing', () => {
  const page = html();
  assert.match(page, /Как нас найти[\s\S]*<address>Волгоград · ул\. Полоненко, 15Б<\/address>/);
  assert.match(page, /href="https:\/\/yandex\.ru\/maps\/org\/abs_avtoservis\/1309863484\/"[^>]*>Карта и отзывы/);
  assert.equal((page.match(/Допработы только с вашего согласия/g) ?? []).length, 1);
});
