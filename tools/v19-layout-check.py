#!/usr/bin/env python3
"""Геометрический гейт V19+: ловит класс дефектов «текст в рамке» и слипшиеся сетки.

Зачем: в V19 контактный список унаследовал display:grid в две колонки из v10,
и адрес оказался зажат в 121 px, а метка «ЧАСЫ» встала вплотную к адресу.
Глазами это видно только на части ширин, поэтому проверка живёт здесь.

Что проверяется на каждой странице и ширине (1440 / 390 / 320):
  1. нет горизонтального переполнения документа;
  2. .ct__list — один столбец: каждая строка шире 90% списка и строки не делят y;
  3. у карточек с рамкой/фоном (.quote, .kz__plates li, .lead, .prices, .faq-cta)
     внутренний отступ слева и справа не меньше 12 px;
  4. текст не наезжает на соседний текст (пересечение > 6 px по обеим осям);
  5. плавающая кнопка чата не накрывает ссылку политики в подвале
     (проверка в трёх положениях прокрутки).

Запуск:
    python3 tools/v19-layout-check.py --base http://127.0.0.1:8787
    python3 tools/v19-layout-check.py --base http://127.0.0.1:8787 --json reports/v20/layout.json
Код возврата 1 — есть дефекты.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path

from playwright.async_api import async_playwright

PAGES = [
    "/", "/ceny/", "/kuzov/", "/remont-hodovoy/", "/diagnostika/",
    "/zapis.html", "/order.html", "/privacy/",
]
WIDTHS = [(1440, 1000), (390, 844), (320, 720)]

FORCE_REVEAL = """
document.querySelectorAll('.reveal').forEach(e => {
  e.style.opacity = '1'; e.style.transform = 'none'; e.style.transition = 'none';
});
"""

MEASURE = r"""
() => {
  const out = { overflow: null, contacts: null, paddings: [], overlaps: [], chat: [], icons: [] };
  const doc = document.documentElement;
  if (doc.scrollWidth > window.innerWidth + 1) {
    out.overflow = { scrollWidth: doc.scrollWidth, inner: window.innerWidth };
  }

  const list = document.querySelector('.ct__list');
  if (list) {
    const lr = list.getBoundingClientRect();
    const rows = [...list.children].map(el => {
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), x: Math.round(r.x), y: Math.round(r.y), h: Math.round(r.height) };
    });
    out.contacts = { listW: Math.round(lr.width), rows };
  }

  const padSel = ['.quote', '.kz__plates li', '.lead', '.prices', '.faq-cta'];
  for (const sel of padSel) {
    for (const el of document.querySelectorAll(sel)) {
      const cs = getComputedStyle(el);
      // Плашки кузовного блока проверяем, когда они стоят в один столбец:
      // на мобиле у них нет рамки, и текст с padding-left: 0 прилипал к
      // торцу правил (фидбек 04.12). На десктопе это таблица из трёх колонок,
      // где нулевой отступ первой — часть замысла.
      const stacked = sel === '.kz__plates li'
        && Math.abs(el.getBoundingClientRect().width - el.parentElement.getBoundingClientRect().width) < 8;
      const hasFrame = stacked || cs.borderTopWidth !== '0px' || cs.backgroundColor !== 'rgba(0, 0, 0, 0)';
      if (!hasFrame) continue;
      const pl = parseFloat(cs.paddingLeft), pr = parseFloat(cs.paddingRight);
      if (pl < 12 || pr < 12) {
        out.paddings.push({ sel, pl, pr, cls: String(el.className).slice(0, 40) });
      }
    }
  }

  // Иконка-гамбургер: полосы центрируются по обоим осям. Во flex
  // place-items не работает по горизонтали — линии прилипали к левой рамке.
  const burgerBtn = document.querySelector('.mnav__btn');
  const burgerLines = document.querySelector('.mnav__btn-lines');
  if (burgerBtn && burgerLines && getComputedStyle(burgerBtn).display !== 'none') {
    const b = burgerBtn.getBoundingClientRect(), l = burgerLines.getBoundingClientRect();
    const left = l.x - b.x, right = b.right - l.right;
    const top = l.y - b.y, bottom = b.bottom - l.bottom;
    if (Math.abs(left - right) > 1 || Math.abs(top - bottom) > 1) {
      out.icons.push({ sel: '.mnav__btn', left: +left.toFixed(1), right: +right.toFixed(1), top: +top.toFixed(1), bottom: +bottom.toFixed(1) });
    }
  }

  // Пересечения текстовых листьев: сравниваем только элементы с прямым текстом.
  const clipped = (el) => {
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.clipPath && cs.clipPath.includes('inset(50%)')) return true;
      if ((p.clientWidth <= 1 || p.clientHeight <= 1) && cs.overflow === 'hidden') return true;
      if (/(visually-hidden|sr-only)/.test(String(p.className || ''))) return true;
    }
    return false;
  };
  const leaves = [...document.querySelectorAll('body *')].filter(el => {
    if (el.children.length) return false;
    if (!(el.innerText || '').trim()) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.5) return false;
    if (cs.position === 'fixed') return false;
    if (clipped(el)) return false;
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2;
  });
  const rects = leaves.map(el => ({ el, r: el.getBoundingClientRect() }));
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const ix = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const iy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (ix > 6 && iy > 6) {
        out.overlaps.push({
          a: (a.el.innerText || '').trim().slice(0, 28),
          b: (b.el.innerText || '').trim().slice(0, 28),
          ix: Math.round(ix), iy: Math.round(iy),
        });
      }
    }
  }
  out.overlaps = out.overlaps.slice(0, 10);
  return out;
}
"""

CHAT_FOOTER = r"""
() => {
  const chat = document.querySelector('.chat-toggle, .chat-launcher, .chat-fab');
  const link = [...document.querySelectorAll('footer a')].find(a => /политик/i.test(a.textContent || ''));
  if (!chat || !link) return null;
  const c = chat.getBoundingClientRect(), l = link.getBoundingClientRect();
  const ix = Math.min(c.right, l.right) - Math.max(c.left, l.left);
  const iy = Math.min(c.bottom, l.bottom) - Math.max(c.top, l.top);
  return { overlap: ix > 2 && iy > 2, ix: Math.round(ix), iy: Math.round(iy), chat: [Math.round(c.x), Math.round(c.y), Math.round(c.width), Math.round(c.height)], link: [Math.round(l.x), Math.round(l.y), Math.round(l.width), Math.round(l.height)] };
}
"""


async def check(url: str, width: int, height: int) -> dict:
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page(viewport={"width": width, "height": height})
        errors: list[str] = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(url, wait_until="networkidle")
        await page.evaluate(FORCE_REVEAL)
        await page.wait_for_timeout(250)
        m = await page.evaluate(MEASURE)
        # Плавающая кнопка чата против ссылки политики: три положения прокрутки.
        chat = []
        for frac in (0, 0.5, 1):
            await page.evaluate("f => window.scrollTo(0, (document.body.scrollHeight - innerHeight) * f)", frac)
            await page.wait_for_timeout(200)
            hit = await page.evaluate(CHAT_FOOTER)
            if hit and hit["overlap"]:
                chat.append({"at": frac, **hit})
        await browser.close()
        return {"url": url, "width": width, "errors": errors, "measure": m, "chat_overlap": chat}


def verdict(results: list[dict]) -> list[str]:
    bad: list[str] = []
    for r in results:
        tag = f'{r["url"]} @{r["width"]}'
        if r["errors"]:
            bad.append(f"{tag}: JS-ошибки: {r['errors'][:2]}")
        m = r["measure"]
        if m["overflow"]:
            bad.append(f'{tag}: горизонтальное переполнение {m["overflow"]}')
        c = m["contacts"]
        if c:
            ys = {row["y"] for row in c["rows"]}
            if len(ys) != len(c["rows"]):
                bad.append(f"{tag}: строки контактов делят одну горизонталь: {c['rows']}")
            for row in c["rows"]:
                if row["w"] < c["listW"] * 0.9:
                    bad.append(f"{tag}: строка контактов {row['w']}px уже списка {c['listW']}px")
        for p in m["paddings"]:
            bad.append(f'{tag}: {p["sel"]} padding {p["pl"]}/{p["pr"]} < 12')
        for i in m.get("icons", []):
            bad.append(f'{tag}: {i["sel"]} полосы не по центру: L{i["left"]}/R{i["right"]} T{i["top"]}/B{i["bottom"]}')
        for o in m["overlaps"]:
            bad.append(f'{tag}: наложение текста «{o["a"]}» и «{o["b"]}» на {o["ix"]}×{o["iy"]}px')
        for ch in r["chat_overlap"]:
            bad.append(f'{tag}: кнопка чата накрывает ссылку политики при прокрутке {ch["at"]}')
    return bad


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8787")
    ap.add_argument("--json", default=None)
    ap.add_argument("--pages", default=None, help="подмножество путей через запятую")
    ap.add_argument("--widths", default=None, help="подмножество ширин через запятую")
    args = ap.parse_args()
    base = args.base.rstrip("/")
    pages = args.pages.split(",") if args.pages else PAGES
    widths = [(int(w), h) for w, h in WIDTHS if not args.widths or str(w) in args.widths.split(",")]
    results = []
    for path in pages:
        for w, h in widths:
            results.append(await check(base + path, w, h))
    bad = verdict(results)
    print(f"Проверено: {len(results)} страниц×ширин")
    if bad:
        print(f"FAIL: {len(bad)}")
        for line in bad:
            print(" -", line)
    else:
        print("PASS: 0 дефектов")
    if args.json:
        out = Path(args.json)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps({"results": results, "defects": bad}, ensure_ascii=False, indent=2), encoding="utf-8")
        print("JSON:", out)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
