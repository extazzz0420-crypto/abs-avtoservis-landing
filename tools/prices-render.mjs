// prices-render.mjs — HTML-строки прайса для сборки страниц.
//
// Источник — data/prices.json (снимок API, см. tools/prices-pull.mjs).
// Шаблоны страниц содержат маркеры, сборщик заменяет их до SEO-обработки:
//   <!-- PRICES:ROWS:hodovaya -->   строки <tr> для одного раздела
//   <!-- PRICES:INDEX -->           список девяти ссылок с количеством и «от»
//   <!-- PRICES:COUNT:hodovaya -->  число работ в разделе
//   <!-- PRICES:MIN:hodovaya -->    «от 800 ₽» по минимальной цене раздела
//
// Неизвестный slug или маркер, оставшийся в HTML, — ошибка сборки, а не пустая таблица.

import { readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataFile = join(root, 'data', 'prices.json');

export const PRICE_SECTIONS = [
  { slug: 'tehobsluzhivanie', category: 'Техобслуживание', title: 'Техобслуживание' },
  { slug: 'diagnostika', category: 'Диагностика', title: 'Диагностика' },
  { slug: 'hodovaya', category: 'Ходовая и тормоза', title: 'Ходовая и тормоза' },
  { slug: 'shinomontazh', category: 'Шиномонтаж', title: 'Шиномонтаж' },
  { slug: 'shod-razval', category: 'Сход-развал', title: 'Сход-развал' },
  { slug: 'kondicionery', category: 'Кондиционеры', title: 'Кондиционеры' },
  { slug: 'kuzov', category: 'Кузовной ремонт', title: 'Кузовной ремонт' },
  { slug: 'vmjatiny', category: 'Удаление вмятин', title: 'Удаление вмятин' },
  { slug: 'prochee', category: 'Прочее', title: 'Прочее' },
];

const esc = (s) => String(s ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

const money = (n) => 'от\u00a0' + new Intl.NumberFormat('ru-RU').format(Number(n)).replaceAll(' ', '\u00a0') + '\u00a0₽';
const workWord = (n) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'работа';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'работы';
  return 'работ';
};

export function loadPrices() {
  const d = JSON.parse(readFileSync(dataFile, 'utf8'));
  if (!Array.isArray(d.categories)) throw new Error(`prices-render: ${dataFile} без categories`);
  const byCategory = new Map(d.categories.map((c) => [c.category, c]));
  for (const s of PRICE_SECTIONS) {
    const c = byCategory.get(s.category);
    if (!c) throw new Error(`prices-render: в снимке нет раздела «${s.category}»`);
    s.items = c.items;
    s.min = Math.min(...c.items.map((i) => Number(i.price)));
    // «от» в индексе — якорная позиция раздела (как в чипах на главной), иначе минимум.
    // Минимум по ТО — воздушный фильтр 400 ₽; человек читает «от 400» и слышит 4–6 тысяч.
    const anchorCode = d.anchors?.[s.category];
    const anchorItem = anchorCode ? c.items.find((i) => i.code === anchorCode) : null;
    s.from = anchorItem ? Number(anchorItem.price) : s.min;
  }
  const total = PRICE_SECTIONS.reduce((n, s) => n + s.items.length, 0);
  if (PRICE_SECTIONS.length !== 9 || total !== 47) {
    throw new Error(`prices-render: ожидалось 9 разделов / 47 работ, в снимке ${PRICE_SECTIONS.length} / ${total}`);
  }
  return { sections: PRICE_SECTIONS, total, updatedAt: d.api_updated_at, pulledAt: d.pulled_at };
}

let loaded = false;
const ensure = () => {
  if (!loaded) { loadPrices(); loaded = true; }
  return PRICE_SECTIONS;
};

const section = (slug) => {
  ensure();
  const s = PRICE_SECTIONS.find((x) => x.slug === slug);
  if (!s || !s.items) throw new Error(`prices-render: неизвестный раздел «${slug}»`);
  return s;
};

export function rowsFor(slug) {
  const s = section(slug);
  return s.items.map((i) => {
    const note = i.note ? esc(i.note) : '';
    return `<tr class="ptable__row" data-code="${esc(i.code)}">` +
      `<th class="ptable__name" scope="row">${esc(i.title)}</th>` +
      `<td class="ptable__price"><b>${money(i.price)}</b></td>` +
      `<td class="ptable__note">${note}</td>` +
      `</tr>`;
  }).join('\n');
}

export function indexLinks() {
  ensure();
  return PRICE_SECTIONS.map((s) =>
    `<li class="pindex__i"><a class="pindex__a" href="#${s.slug}">` +
    `<span class="pindex__n">${esc(s.title)}</span>` +
    `<span class="pindex__m">${s.items.length}\u00a0${workWord(s.items.length)} · ${money(s.from)}</span>` +
    `</a></li>`).join('\n');
}

export function renderPrices(html) {
  html = html.replace(/<!--\s*PRICES:ROWS:([a-z0-9-]+)\s*-->/g, (_, slug) => rowsFor(slug));
  html = html.replace(/<!--\s*PRICES:COUNT:([a-z0-9-]+)\s*-->/g, (_, slug) => String(section(slug).items.length));
  html = html.replace(/<!--\s*PRICES:FROM:([a-z0-9-]+)\s*-->/g, (_, slug) => money(section(slug).from));
  html = html.replace(/<!--\s*PRICES:MIN:([a-z0-9-]+)\s*-->/g, (_, slug) => money(section(slug).min));
  html = html.replace(/<!--\s*PRICES:INDEX\s*-->/g, () => indexLinks());
  const left = html.match(/<!--\s*PRICES:[^>]*-->/);
  if (left) throw new Error(`prices-render: не заменён маркер ${left[0]}`);
  return html;
}
