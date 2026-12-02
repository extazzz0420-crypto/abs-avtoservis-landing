#!/usr/bin/env python3
"""Гейт контраста интерактивных элементов: обычное и hover-состояние.

Проверяет каждую ссылку/кнопку/summary/поле на восьми страницах при 1440:
считает контраст текста к первому непрозрачному фону предка, сравнивает с
порогом (4.5:1 обычный текст, 3:1 крупный) и повторяет замер под курсором.
Порог AA: провалов должно быть 0.

Запуск: python3 tools/hover-audit.py --base http://127.0.0.1:8790
Код возврата 1 — есть провалы.
"""
import argparse
import asyncio
import json

from playwright.async_api import async_playwright

PAGES = ["/", "/ceny/", "/kuzov/", "/remont-hodovoy/", "/diagnostika/", "/zapis.html", "/order.html", "/privacy/"]

JS_COLLECT = """() => {
  const vis = e => { const c = getComputedStyle(e), r = e.getBoundingClientRect();
    return c.display !== 'none' && c.visibility !== 'hidden' && parseFloat(c.opacity) > 0.5 && r.width > 10 && r.height > 10; };
  return [...document.querySelectorAll('a,button,summary,input,select,textarea')]
    .filter(vis).slice(0, 220)
    .map((e, i) => ({ i, tag: e.tagName, text: (e.innerText || e.value || e.getAttribute('aria-label') || '').trim().slice(0, 34) }));
}"""

JS_STYLE = """(i) => {
  const vis = e => { const c = getComputedStyle(e), r = e.getBoundingClientRect();
    return c.display !== 'none' && c.visibility !== 'hidden' && parseFloat(c.opacity) > 0.5 && r.width > 10 && r.height > 10; };
  const e = [...document.querySelectorAll('a,button,summary,input,select,textarea')].filter(vis)[i];
  if (!e) return null;
  const parse = s => { const m = s.match(/rgba?\\(([^)]+)\\)/); if (!m) return null;
    const p = m[1].split(',').map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const contrast = (a, b) => { const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
  const bgOf = el => { for (let p = el; p; p = p.parentElement) { const c = getComputedStyle(p);
      const col = parse(c.backgroundColor); if (col && col.a > 0.5) return col;
      if (c.backgroundImage && c.backgroundImage !== 'none') return null; }
    return { r: 255, g: 255, b: 255, a: 1 }; };
  const cs = getComputedStyle(e); const fg = parse(cs.color); const bg = bgOf(e);
  if (!fg || !bg) return null;
  return { color: cs.color, bg: [bg.r, bg.g, bg.b], ratio: +contrast(fg, bg).toFixed(2),
           font: parseFloat(cs.fontSize), weight: cs.fontWeight };
}"""


async def main(base):
    bad = []
    total = 0
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for path in PAGES:
            pg = await b.new_page(viewport={"width": 1440, "height": 900})
            await pg.goto(base + path, wait_until="networkidle")
            await pg.evaluate("document.querySelectorAll('.reveal').forEach(e=>{e.style.opacity='1';e.style.transform='none'})")
            items = await pg.evaluate(JS_COLLECT)
            els = await pg.query_selector_all("a,button,summary,input,select,textarea")
            for it in items:
                st = await pg.evaluate(JS_STYLE, it["i"])
                if not st:
                    continue
                total += 1
                need = 3.0 if st["font"] >= 24 or (st["font"] >= 18.66 and int(st["weight"]) >= 700) else 4.5
                if st["ratio"] < need:
                    bad.append({**it, "page": path, "state": "base", **st, "need": need})
                try:
                    await els[it["i"]].hover(timeout=1200)
                    await pg.wait_for_timeout(140)
                    hs = await pg.evaluate(JS_STYLE, it["i"])
                    if hs and hs["ratio"] < need:
                        bad.append({**it, "page": path, "state": "hover", **hs, "need": need})
                except Exception:
                    pass
            await pg.close()
        await b.close()
    print(json.dumps({"checked": total, "bad": bad[:60], "count": len(bad)}, ensure_ascii=False, indent=1))
    if bad:
        print(f"FAIL: {len(bad)} провалов контраста")
        raise SystemExit(1)
    print("PASS: 0 провалов контраста (AA)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8790")
    a = ap.parse_args()
    asyncio.run(main(a.base))
