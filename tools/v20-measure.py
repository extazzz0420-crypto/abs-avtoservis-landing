#!/usr/bin/env python3
"""Замер геометрии ключевых блоков до/после: python3 measure.py <before|after>"""
import asyncio, sys, json
from pathlib import Path
from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:8787"
TAG = sys.argv[1] if len(sys.argv) > 1 else "after"
OUT = Path(f"reports/v20-polish/measure-{TAG}.json")

JS = r"""
() => {
  const q = (s) => document.querySelector(s);
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    return { w: +r.width.toFixed(1), h: +r.height.toFixed(1), x: +r.x.toFixed(1),
      pl: cs.paddingLeft, pr: cs.paddingRight, pt: cs.paddingTop, pb: cs.paddingBottom,
      display: cs.display, cols: cs.gridTemplateColumns, lh: cs.lineHeight, fs: cs.fontSize }; };
  const lines = (el) => { if (!el) return null; const r = el.getClientRects(); return r.length; };
  const out = { url: location.pathname, width: innerWidth, scrollW: document.documentElement.scrollWidth };
  const list = q('.ct__list');
  if (list) {
    out.ctList = box(list);
    out.ctRows = [...list.children].map(d => {
      const dt = d.querySelector('dt'), dd = d.querySelector('dd');
      return { row: box(d), dt: box(dt), dd: box(dd),
        ddLines: dd ? Math.round(dd.getBoundingClientRect().height / parseFloat(getComputedStyle(dd).lineHeight)) : null,
        addrLines: dd ? Math.round(dd.getBoundingClientRect().height / parseFloat(getComputedStyle(dd).lineHeight)) : null };
    });
  }
  const quote = q('.quote'); if (quote) out.quote = box(quote);
  const plate = q('.kz__plates li'); if (plate) out.plate = box(plate);
  const priceRows = [...document.querySelectorAll('.ptable__row')].slice(0, 40).map(r => {
    const n = r.querySelector('.ptable__name'), p = r.querySelector('.ptable__price'), note = r.querySelector('.ptable__note');
    const pr = p && p.getBoundingClientRect(), nr = note && note.getBoundingClientRect(), n2 = n && n.getBoundingClientRect();
    const overlap = (pr && nr) ? { ix: Math.round(Math.min(pr.right, nr.right) - Math.max(pr.left, nr.left)), iy: Math.round(Math.min(pr.bottom, nr.bottom) - Math.max(pr.top, nr.top)) } : null;
    return { name: (n?.innerText||'').slice(0,26), price: (p?.innerText||'').slice(0,14), note: (note?.innerText||'').slice(0,22),
      rowH: Math.round(r.getBoundingClientRect().height), overlap, noteTop: nr && Math.round(nr.top), priceTop: pr && Math.round(pr.top), nameTop: n2 && Math.round(n2.top) };
  });
  if (priceRows.length) out.priceRows = priceRows.filter(r => r.overlap && r.overlap.ix > 6 && r.overlap.iy > 6).slice(0, 8);
  // отступы всех «рамок»: рамка или фон, ширина >= 200
  const framed = [];
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    const w = el.getBoundingClientRect().width;
    if (w < 240 || el.children.length === 0) continue;
    const hasFrame = cs.borderTopWidth !== '0px' || (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent');
    if (!hasFrame) continue;
    const pl = parseFloat(cs.paddingLeft), pr = parseFloat(cs.paddingRight);
    if (pl < 16 || pr < 16) framed.push({ cls: String(el.className).slice(0, 44), pl, pr });
  }
  out.thinFrames = framed.slice(0, 14);
  const chat = q('.chat-toggle, .chat-launcher, .chat-fab'); if (chat) out.chat = box(chat);
  return out;
}
"""

async def main():
    res = []
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for path in ["/", "/ceny/", "/kuzov/", "/remont-hodovoy/", "/diagnostika/", "/zapis.html", "/order.html", "/privacy/"]:
            for w in (1440, 390, 320):
                page = await b.new_page(viewport={"width": w, "height": 900})
                await page.goto(BASE + path, wait_until="networkidle")
                await page.evaluate("document.querySelectorAll('.reveal').forEach(e=>{e.style.opacity='1';e.style.transform='none';e.style.transition='none'})")
                await page.wait_for_timeout(150)
                m = await page.evaluate(JS)
                res.append(m)
                await page.close()
        await b.close()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(res, ensure_ascii=False, indent=1))
    print("wrote", OUT)
    for m in res:
        if m["url"] == "/" and m["width"] in (1440, 390, 320):
            print(f'--- / @{m["width"]} scrollW={m["scrollW"]}')
            if m.get("ctList"): print(" ctList", m["ctList"])
            for r in m.get("ctRows", []): print("  row", r["row"], "dt", r["dt"]["w"], "dd", r["dd"], "lines", r["ddLines"])
            print(" quote", m.get("quote"), "\n plate", m.get("plate"), "\n thinFrames", m.get("thinFrames"))
    for m in res:
        if m.get("priceRows"): print("OVERLAP", m["url"], m["width"], m["priceRows"][:2])

asyncio.run(main())
