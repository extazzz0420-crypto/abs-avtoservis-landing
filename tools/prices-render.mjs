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

// Знак рубля (U+20BD) есть не в каждом шрифте: на телефоне владельца он рисовался
// пустым квадратом (04.12). Пишем словом — символ не зависит от шрифта.
const money = (n) => 'от\u00a0' + new Intl.NumberFormat('ru-RU').format(Number(n)).replaceAll(' ', '\u00a0') + '\u00a0руб.';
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
    `<span class="pindex__m">${s.items.length}\u00a0${workWord(s.items.length)} · ${money(s.min)}</span>` +
    `</a></li>`).join('\n');
}

const ICONS = {
  // Один набор: сетка 24, stroke 1.5, currentColor, без заливок и акцентов
  // (в прайсе акцент уже занят оранжевой кнопкой). V20: перерисованы все
  // девять, чтобы не смешивать «каплю», «шестерню» и «кружок с делениями».
  tehobsluzhivanie: '<path d="M12 3.2c2.9 3.6 5.8 7 5.8 10a5.8 5.8 0 0 1-11.6 0c0-3 2.9-6.4 5.8-10z"/><path d="M9.2 14.4h5.6"/>',
  diagnostika: '<path d="M2.6 13.6h2.6l2.1-6 3.1 10.8 2.6-8.4 1.6 3.6h6.8"/>',
  hodovaya: '<circle cx="12" cy="15.6" r="4.6"/><path d="M12 2.8v6.2M9.2 9h5.6M9.2 5.6h5.6"/>',
  shinomontazh: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 4v2.2M12 17.8V20M4 12h2.2M17.8 12H20M6.3 6.3l1.6 1.6M16.1 16.1l1.6 1.6M17.7 6.3l-1.6 1.6M7.9 16.1l-1.6 1.6"/>',
  'shod-razval': '<path d="M3.4 19h17.2M3.4 19 17 5.6"/><path d="M10.2 19a7 7 0 0 0 2-4.9"/>',
  kondicionery: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/>',
  kuzov: '<path d="M3.4 15.4v-2.1c0-.5.2-1 .6-1.3l1.7-1.4 2.4-3.1c.3-.4.8-.6 1.2-.6h4.3c.5 0 .9.2 1.2.6l2.4 3.1 1.7 1.4c.4.3.6.8.6 1.3v2.1"/><path d="M3.4 15.4h17.2"/><circle cx="7.3" cy="16.6" r="1.6"/><circle cx="16.7" cy="16.6" r="1.6"/>',
  vmjatiny: '<rect x="3" y="5" width="18" height="14"/><path d="M7.4 13.8c1.9-1.8 5.3-1.8 7.2 0"/><path d="M11 14v4.2"/>',
  prochee: '<circle cx="12" cy="12" r="8.4"/><circle cx="8.4" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="15.6" cy="12" r="1" fill="currentColor" stroke="none"/>',
};

// Полный прайс на главной: те же данные, что на /ceny/, в аккордеонах.
// Иначе владелец меняет цену в боте, /ceny/ обновляется, а главная остаётся старой.
export function fullBlock() {
  ensure();
  const items = PRICE_SECTIONS.map((s) => {
    const rows = s.items.map((i) => {
      const note = i.note ? `<i>${esc(i.note)}</i>` : '';
      return `<li class="pg__row"><span class="pg__t">${esc(i.title)}${note}</span><span class="pg__v">${money(i.price)}</span></li>`;
    }).join('\n            ');
    return `        <details class="pg">
          <summary>
            <span class="pg__i" aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS[s.slug] || ''}</svg></span>
            <span class="pg__name">${esc(s.title)}</span>
            <span class="pg__count">${s.items.length}&nbsp;${workWord(s.items.length)}</span>
            <span class="pg__from">${money(s.from)}</span>
            <span class="pg__chev" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></span>
          </summary>
          <ul class="pg__body">
            ${rows}
          </ul>
        </details>`;
  }).join('\n');
  return `<div class="pg-list" id="price-full">\n${items}\n      </div>`;
}

const SHOWCASE = [
  { code: 'diag_suspension' },
  { code: 'to_engine_oil' },
  { code: 'tire_set_complect' },
  { code: 'ac_refill', note: 'плюс фреон' },
  { code: 'body_wing_repair_paint' },
  { code: 'dent_removal_up_to_3cm', note: 'до 3 см' },
];

const findItem = (code) => {
  ensure();
  for (const s of PRICE_SECTIONS) {
    const it = s.items.find((i) => i.code === code);
    if (it) return it;
  }
  throw new Error(`prices-render: нет позиции «${code}»`);
};

export function showcaseBlock() {
  return SHOWCASE.map(({ code, note }) => {
    const it = findItem(code);
    const n = note ?? it.note;
    return `<li class="price"><span class="price__n">${esc(it.title)}</span><span class="price__v"><b>${money(it.price)}</b>${n ? `<i>${esc(n)}</i>` : ''}</span></li>`;
  }).join('\n');
}

export function listItems(slug) {
  const s = section(slug);
  return s.items.map((i) => `<li><span>${esc(i.title)}</span><b>${money(i.price)}</b></li>`).join('\n');
}

const itemLi = (code) => {
  const it = findItem(code);
  return `<li><span>${esc(it.title)}</span><b>${money(it.price)}</b></li>`;
};

// Машиночитаемый снимок для интерфейса «Смета»: те же данные, что в таблицах.
export function jsonBlock() {
  ensure();
  const data = {
    currency: 'RUB',
    categories: PRICE_SECTIONS.map((s) => ({
      category: s.category,
      items: s.items.map((i) => ({
        code: i.code, title: i.title, note: i.note || '',
        price: i.price, price_from: Boolean(i.price_from),
      })),
    })),
  };
  return JSON.stringify(data).replaceAll('</', '<\\/');
}

export function renderPrices(html) {
  html = html.replace(/(<!--\s*prices:full:start\s*-->)[\s\S]*?(<!--\s*prices:full:end\s*-->)/i,
    (_, a, b) => `${a}\n${fullBlock()}\n      ${b}`);
  html = html.replace(/<!--\s*PRICES:ROWS:([a-z0-9-]+)\s*-->/g, (_, slug) => rowsFor(slug));
  html = html.replace(/<!--\s*PRICES:LIST:([a-z0-9-]+)\s*-->/g, (_, slug) => listItems(slug));
  html = html.replace(/<!--\s*PRICES:ITEM_LI:([a-z0-9_-]+)\s*-->/g, (_, code) => itemLi(code));
  html = html.replace(/<!--\s*PRICES:ITEM:([a-z0-9_-]+)\s*-->/g, (_, code) => money(findItem(code).price));
  html = html.replace(/<!--\s*PRICES:SHOWCASE\s*-->/g, () => showcaseBlock());
  html = html.replace(/<!--\s*PRICES:COUNT:([a-z0-9-]+)\s*-->/g, (_, slug) => String(section(slug).items.length));
  html = html.replace(/<!--\s*PRICES:FROM:([a-z0-9-]+)\s*-->/g, (_, slug) => money(section(slug).from));
  html = html.replace(/<!--\s*PRICES:MIN:([a-z0-9-]+)\s*-->/g, (_, slug) => money(section(slug).min));
  html = html.replace(/<!--\s*PRICES:TOTAL\s*-->/g, () => String(PRICE_SECTIONS.reduce((n, s) => n + s.items.length, 0)));
  html = html.replace(/<!--\s*PRICES:SECTIONS\s*-->/g, () => String(PRICE_SECTIONS.length));
  html = html.replace(/<!--\s*PRICES:INDEX\s*-->/g, () => indexLinks());
  html = html.replace(/<!--\s*PRICES:JSON\s*-->/g, () => jsonBlock());
  const left = html.match(/<!--\s*PRICES:[^>]*-->/);
  if (left) throw new Error(`prices-render: не заменён маркер ${left[0]}`);
  return html;
}
