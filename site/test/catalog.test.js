import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { getAnchorPrice, services } from '../src/data/services.ts';
import { getSymptomRecommendation } from '../src/lib/symptoms.ts';

test('the catalogue contains the nine confirmed service directions', () => {
  assert.equal(services.length, 9);
  assert.deepEqual(
    services.map(({ id }) => id),
    [
      'diagnostics',
      'maintenance',
      'suspension',
      'brakes',
      'tires',
      'alignment',
      'air-conditioning',
      'body-repair',
      'dent-removal',
    ],
  );
});

test('3D alignment uses its exact sedan and one axle price anchor', () => {
  assert.deepEqual(getAnchorPrice('alignment'), {
    amount: 1800,
    from: true,
    note: 'одна ось, седан',
    title: '3D Сход-развал',
  });
});

test('a category without its exact price anchor never falls back to the cheapest item', () => {
  assert.equal(getAnchorPrice('missing-category'), null);
});

test('suspension knock suggests a price-supported direction and warns it is not a diagnosis', () => {
  assert.deepEqual(getSymptomRecommendation('suspension-knock'), {
    description: 'Подбор подсказывает направление и не подтверждает неисправность.',
    detail: 'Стук на неровностях — повод обсудить диагностику подвески.',
    price: 600,
    priceNote: null,
    serviceId: 'diagnostics',
    serviceTitle: 'Диагностика подвески',
    href: '/services/#diagnostics',
  });
});

test('an unknown symptom returns no invented service or price', () => {
  assert.equal(getSymptomRecommendation('unlisted-symptom'), null);
});

test('all four scoped routes are static Russian HTML and marked noindex for preview', () => {
  const routes = [
    'dist/index.html',
    'dist/services/index.html',
    'dist/services/3d-shod-razval/index.html',
    'dist/podbor-uslugi/index.html',
  ];

  for (const route of routes) {
    const html = readFileSync(resolve(route), 'utf8');
    assert.match(html, /<html lang="ru">/);
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
    assert.match(html, /<main\b/);
  }
});

test('the 3D service page states the exact published condition and has no fabricated hours or rating', () => {
  const html = readFileSync(resolve('dist/services/3d-shod-razval/index.html'), 'utf8');
  assert.match(html, /от 1 800 ₽/);
  assert.match(html, /Седан, одна ось/);
  assert.doesNotMatch(html, /4,8|505 оценок|режим работы|09:00/);
});
