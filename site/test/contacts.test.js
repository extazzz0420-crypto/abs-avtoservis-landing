import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = () => readFileSync('dist/contacts/index.html','utf8');

test('legacy contacts route is static, local, and not indexable in demo', () => {
  const page = html();
  assert.match(page, /<meta name="robots" content="noindex, nofollow"/);
  assert.equal((page.match(/<h1(?:\s|>)/g) || []).length, 1);
  assert.match(page, /Полоненко, 15Б/u);
  assert.match(page, /Дзержинский район/u);
  assert.match(page, /08:00/u);
  assert.match(page, /20:00/u);
});

test('maps link goes to the verified card without an embed or unverified coordinates', () => {
  const page = html();
  assert.match(page, /href="https:\/\/yandex\.com\/maps\/org\/abs_avtoservis\/1309863484\/"/);
  assert.doesNotMatch(page, /<iframe\b|(?:https?:\/\/t\.me\/|https?:\/\/max\.ru\/)/iu);
  assert.match(page, /Время визита согласовывает администратор/u);
});

test('the existing dial action stays attributed and conflicted data is not added to structured markup', () => {
  const page = html();
  assert.match(page, /Номер указан в Яндекс Картах/u);
  assert.match(page, /href="tel:\+79370854888"/);
  assert.doesNotMatch(page, /(?:\+?79616671534|8[- ]961[- ]667[- ]15[- ]34)/u);
  const items = [...page.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs)].map(([,s]) => JSON.parse(s));
  assert.ok(items.some(item => item.address?.streetAddress === 'ул. Полоненко, 15Б'));
  for (const item of items) {
    assert.doesNotMatch(JSON.stringify(item), /"telephone"|"openingHours"|"openingHoursSpecification"/);
  }
});
