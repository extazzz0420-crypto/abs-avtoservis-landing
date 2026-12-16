import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const home = () => readFileSync(process.env.ABS_TEST_HTML ?? new URL('../dist/index.html', import.meta.url), 'utf8');

test('home SSR gives local context, a direct call and an ordered symptom-to-price worksheet', () => {
  const page = home();
  assert.match(page, /Волгоград · ул\. Полоненко, 15Б/);
  assert.match(page, /<h1[^>]*>Автосервис/);
  assert.match(page, /data-stage="symptom"[\s\S]*data-stage="service"[\s\S]*data-stage="contact"/);
  assert.match(page, /href="tel:\+79370854888"/);
});
test('all six visual nodes have resilient no-JavaScript destinations and a plain-language output', () => {
  const page = home();
  assert.equal((page.match(/data-part="/g) ?? []).length, 6);
  assert.equal((page.match(/data-choice="/g) ?? []).length, 6);
  assert.match(page, /<noscript>[\s\S]*Стук на неровностях/);
  assert.match(page, /не заменяет диагностику/);
});
