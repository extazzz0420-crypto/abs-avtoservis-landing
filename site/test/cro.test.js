import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import prices from '../data/official-prices.json' with {type:'json'};
import { readSymptom, symptomHref, matchingSymptom, exactSymptomServiceCode, formatPriceContext, matchesPriceQuery } from '../src/lib/cro.ts';

test('route context accepts just one known symptom code; rejects free text, repeated and unknown values', () => {
  const valid = readSymptom('?symptom=brake-noise');
  assert.equal(valid?.id, 'brake-noise');
  assert.equal(valid?.label, 'Шум при торможении');
  for (const bad of ['', '?symptom=unknown', '?symptom=brake-noise&symptom=ac-warm-air', '?symptom=%2B79997775555']) {
    assert.equal(readSymptom(bad), null);
  }
  assert.equal(symptomHref('/services/#brakes', valid), '/services/?symptom=brake-noise#brakes');
  assert.equal(symptomHref('/podbor-uslugi/?raw=hidden', valid), '/podbor-uslugi/?symptom=brake-noise');
  assert.equal(symptomHref('//evil.invalid/anything', valid), '/services/');
});

test('outgoing consultation uses only relevant symptom and includes price conditions', () => {
  const valid = readSymptom('?symptom=crooked-steering-wheel');
  assert.equal(matchingSymptom(valid, 'alignment')?.label, 'Руль стоит неровно');
  assert.equal(matchingSymptom(valid, 'brakes'), null);
  assert.equal(exactSymptomServiceCode(valid), 'shod_razval_one_axle_sedan');
  assert.equal(exactSymptomServiceCode(readSymptom('?symptom=brake-noise')), undefined);
  assert.equal(exactSymptomServiceCode(readSymptom('?symptom=ac-warm-air')), undefined);
  assert.equal(formatPriceContext('от 1 800 ₽', 'одна ось, седан'), 'от 1 800 ₽ · одна ось, седан');
  assert.equal(formatPriceContext('от 2 000 ₽', 'до 3 см, без учёта демонтажа деталей'), 'от 2 000 ₽ · до 3 см, без учёта демонтажа деталей');
  assert.equal(formatPriceContext('', 'без демонтажа'), undefined);
});

test('ТО matches all twelve relevant catalog rows, not braking results', () => {
  const items = prices.categories.flatMap(c => c.items.map(item => ({
    ...item, group: item.code.startsWith('to_') ? 'maintenance' : 'different'
  })));
  const matches = items.filter(item => matchesPriceQuery('То', item.group, item.title+' '+(item.note ?? '')));
  assert.equal(matches.length, 12);
  assert.ok(matches.every(item => item.group === 'maintenance'));
});

test('plain-language catalog aliases support the same service with or without a dash', () => {
  for (const term of ['развал схождение','развал-схождение','3D сход развал','сход-развал']) {
    assert.equal(matchesPriceQuery(term, 'alignment', 'Геометрия колёс'), true);
    assert.equal(matchesPriceQuery(term, 'brakes', 'Регулировка тормозов'), false);
  }
  assert.equal(matchesPriceQuery('замена масла','maintenance','Замена масла в ДВС'),true);
  assert.equal(matchesPriceQuery('стук','maintenance','Замена масла в ДВС'),false);
});

test('home SSR exposes call and catalog without treating any symptom as chosen', () => {
  const page = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
  assert.match(page, /<option value="">Не выбрано<\/option>/);
  assert.doesNotMatch(page, /data-part="[^"]+"[^>]*aria-current=/);
  assert.equal((page.match(/data-choice="[^"]+"[^>]*hidden/g) ?? []).length, 6);
  assert.match(page, /<nav[^>]*aria-label="Основная навигация"[^>]*>[^<]*<a href="\/services\/">Услуги<\/a>/u);
});
