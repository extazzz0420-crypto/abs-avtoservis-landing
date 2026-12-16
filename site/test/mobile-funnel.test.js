import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { interpretDemoDescription } from '../src/lib/contact-description.ts';

test('local description offers a direction only for a clear, known observation',()=>{
  assert.deepEqual(interpretDemoDescription('На кочках слышу стук.'),{kind:'match',symptomId:'suspension-knock'});
  assert.deepEqual(interpretDemoDescription('При торможении появился скрип'),{kind:'match',symptomId:'brake-noise'});
  assert.deepEqual(interpretDemoDescription('Кондиционер не охлаждает воздух'),{kind:'match',symptomId:'ac-warm-air'});
  assert.deepEqual(interpretDemoDescription('Машина на трассе как-то странно едет'),{kind:'unclear'});
  assert.deepEqual(interpretDemoDescription('Руль не перекосило, на кочках не стучит'),{kind:'unclear'});
  assert.deepEqual(interpretDemoDescription('На кочках стук, при торможении скрип'),{kind:'unclear'});
});

test('description does not accept or return contact or vehicle identifiers',()=>{
  for (const value of ['Стук +7 999 000-00-01','VIN XTA00000000000001','написать на reply@example.test','госномер']) assert.deepEqual(interpretDemoDescription(value),{kind:'private'});
  for (const value of ['  ','x'.repeat(221)]) assert.deepEqual(interpretDemoDescription(value),{kind:'invalid'});
});

test('picker gives unlisted symptoms a local action with a no-JS phone fallback',()=>{
  const html=readFileSync('dist/podbor-uslugi/index.html','utf8');
  assert.match(html,/id="picker-unknown"/);
  assert.match(html,/href="#picker-unknown"/);
  assert.match(html,/id="ask-unknown"[^>]*hidden/);
  assert.match(html,/id="free-symptom-form"/);
  assert.match(html,/<textarea[^>]*maxlength="220"/);
  assert.match(html,/Никуда не отправляется/u);
  assert.match(html,/href="tel:\+79370854888"/);
  assert.doesNotMatch(html,/href="https:\/\/(t\.me|max\.ru)/);
});
