import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('the homepage offers a direct path when no symptom matches', () => {
  const page = readFileSync(new URL('../src/pages/index.astro', import.meta.url), 'utf8');
  assert.match(page, /href="\/podbor-uslugi\/#picker-unknown"[^>]*>В списке нет моего симптома</u);
});
