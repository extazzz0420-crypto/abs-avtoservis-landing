import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = slug => readFileSync(new URL('../dist/service/'+slug+'/index.html', import.meta.url), 'utf8');
const price = row => row.match(/<b(?:\s[^>]*)?>([^<]+)<\/b>/)?.[1];
const parts = html => Array.from(html.matchAll(/<li data-seo-price="([^"]+)"[^>]*>([\s\S]*?)<\/li>/g));

test('tire page keeps all four exact price items, price scope and the first-party source', () => {
  const html = page('shinomontazh');
  assert.match(html, /noindex, nofollow/);
  const rows = parts(html);
  assert.deepEqual(rows.map(row => row[1]), ['tire_set_complect','tire_patch_on_removed_wheel','tire_stand_balancing','tire_side_cut_repair']);
  assert.match(rows[0][2], /снятие и установка колеса, демонтаж и монтаж шины, стендовая балансировка/);
  const amounts = ['2 000', '300', '200', '2 000'];
  rows.forEach((row,i) => {
    assert.equal(price(row[2]), 'от '+amounts[i]+' ₽');
    assert.ok(row[2].includes('data-service-code="'+row[1]+'"'));
  });
  assert.match(html, /https:\/\/[^"]+\/service\/shinomontazh\/[^>]*>Исходный прайс/);
  assert.match(html, /href="\/services\/#tires"/);
});

test('brake page does not substitute pad replacement or guess whether discs can be turned', () => {
  const html = page('protochka-tormoznyh-diskov');
  assert.match(html, /noindex, nofollow/);
  const rows = parts(html);
  assert.deepEqual(rows.map(row => row[1]), ['brake_disc_turning_with_removal','brake_disc_turning_without_removal']);
  rows.forEach((row,i) => {
    assert.equal(price(row[2]), 'от 2 500 ₽');
    assert.ok(row[2].includes('data-service-code="'+row[1]+'"'));
    const condition = i===0 ? 'со снятием' : 'без снятия';
    assert.ok(row[2].includes('за один диск '+condition+', при минимальном износе'));
  });
  assert.match(html, /Проточку обсуждают только после осмотра диска/);
  assert.match(html, /https:\/\/[^"]+\/service\/protochka-tormoznyh-diskov\/[^>]*>Исходный прайс/);
  assert.match(html, /href="\/services\/#brakes"/);
});
