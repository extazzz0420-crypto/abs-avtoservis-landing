#!/usr/bin/env node
// prices-pull.mjs — снять прайс из живого API в data/prices.json.
//
// Зачем: сайт статический, но цены живут в базе (`abs.price_items`) и меняются
// через меню владельца/бота. Этот скрипт фиксирует снимок API в репозитории,
// чтобы сборка была воспроизводимой, а не зависела от сети в момент деплоя.
//
// Запуск:
//   node tools/prices-pull.mjs                     # локальный стенд :8088
//   node tools/prices-pull.mjs --url=https://...   # другой стенд
//   node tools/prices-pull.mjs --check             # только сравнить, не писать
//
// После изменения цен: pull → build → seo-gate → публикация.

import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outFile = join(root, 'data', 'prices.json');

const argv = process.argv.slice(2);
const argVal = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const checkOnly = argv.includes('--check');
const url = argVal('url') || process.env.ABS_PRICES_URL || 'http://127.0.0.1:8088/api/abs/v1/prices';

const res = await fetch(url, { headers: { accept: 'application/json' } });
if (!res.ok) {
  console.error(`prices-pull: ${url} → HTTP ${res.status}`);
  process.exit(1);
}
const data = await res.json();

if (!data || data.ok !== true || !Array.isArray(data.categories)) {
  console.error('prices-pull: ответ не похож на прайс (ok/categories)');
  process.exit(1);
}
const items = data.categories.reduce((n, c) => n + (Array.isArray(c.items) ? c.items.length : 0), 0);
if (data.categories.length !== 9 || items !== 47) {
  console.error(`prices-pull: ожидалось 9 разделов / 47 работ, пришло ${data.categories.length} / ${items}`);
  process.exit(1);
}
for (const c of data.categories) {
  for (const it of c.items) {
    if (!it.code || !it.title || !Number.isFinite(Number(it.price)) || Number(it.price) <= 0) {
      console.error(`prices-pull: битая позиция в «${c.category}»: ${JSON.stringify(it)}`);
      process.exit(1);
    }
  }
}

const snapshot = {
  _comment: 'Снимок прайса из API. Менять цены здесь нельзя: источник — abs.price_items, правка через меню владельца/бота, затем node tools/prices-pull.mjs.',
  source: url,
  pulled_at: new Date().toISOString(),
  api_updated_at: data.updated_at || null,
  currency: data.currency || 'RUB',
  draft: data.draft === true,
  anchors: data.anchors || {},
  categories: data.categories,
};

let old = null;
if (existsSync(outFile)) old = JSON.parse(readFileSync(outFile, 'utf8'));
const same = old && JSON.stringify(old.categories) === JSON.stringify(snapshot.categories);

if (checkOnly) {
  console.log(same ? 'prices-pull: снимок совпадает с API' : 'prices-pull: снимок РАСХОДИТСЯ с API — нужен pull + rebuild');
  process.exit(same ? 0 : 2);
}

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(snapshot, null, 2) + '\n');
console.log(`prices-pull: ${data.categories.length} разделов / ${items} работ → ${outFile}`);
console.log(`  api_updated_at=${snapshot.api_updated_at}, было=${old?.api_updated_at || '—'}, ${same ? 'без изменений' : 'обновлено'}`);
