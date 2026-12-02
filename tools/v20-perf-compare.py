#!/usr/bin/env python3
"""Сравнение V19 (8788) и V20 (8787): LCP, CLS, fps прокрутки — один и тот же прогон."""
import asyncio
import json
import sys
from pathlib import Path

from playwright.async_api import async_playwright

PERF = """
() => new Promise((resolve) => {
  const res = { cls: 0, lcp: 0 };
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) res.cls += e.value; })
        .observe({ type: 'layout-shift', buffered: true }); } catch (e) {}
  try { new PerformanceObserver(l => { const es = l.getEntries(); if (es.length) res.lcp = Math.round(es[es.length-1].renderTime || es[es.length-1].loadTime); })
        .observe({ type: 'largest-contentful-paint', buffered: true }); } catch (e) {}
  setTimeout(() => { res.cls = +res.cls.toFixed(4); resolve(res); }, 3000);
})
"""

FPS = """
() => new Promise((resolve) => {
  const d = []; let last = performance.now(); const t0 = last; let dir = 1, y = 0;
  const step = () => { const n = performance.now(); d.push(n - last); last = n;
    if (n - t0 < 3000) requestAnimationFrame(step);
    else { const s = d.slice(3); resolve({ frames: s.length,
      min: Math.round(1000 / Math.max(...s)), avg: Math.round(1000 / (s.reduce((a,b)=>a+b,0)/s.length)) }); } };
  const tick = () => { if (performance.now() - t0 > 2900) return; y += 28; window.scrollTo(0, y);
    if (y > 2400) dir = -1; if (y < 0) dir = 1; requestAnimationFrame(tick); };
  requestAnimationFrame(step); requestAnimationFrame(tick);
})
"""


async def probe(b, base, path, w, scroll):
    page = await b.new_page(viewport={"width": w, "height": 900})
    await page.goto(base + path, wait_until="load")
    m = await page.evaluate(PERF)
    if scroll:
        await page.wait_for_timeout(600)
        m.update(await page.evaluate(FPS))
    await page.close()
    return m


async def main():
    out = {}
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for label, base in (("v19", "http://127.0.0.1:8788"), ("v20", "http://127.0.0.1:8787")):
            runs = []
            for i in range(3):
                for w in (1440, 390):
                    m = await probe(b, base, "/", w, scroll=(w == 1440 or w == 390))
                    m["w"] = w
                    runs.append(m)
            out[label] = runs
        await b.close()
    Path("reports/v20-polish/perf-compare.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
    for label, runs in out.items():
        lcp = [r["lcp"] for r in runs]
        cls = [r["cls"] for r in runs]
        fps = [r["avg"] for r in runs if "avg" in r]
        fmin = [r["min"] for r in runs if "min" in r]
        print(f"{label}: LCP med {sorted(lcp)[len(lcp)//2]} ms (min {min(lcp)}, max {max(lcp)}) | "
              f"CLS med {sorted(cls)[len(cls)//2]} | fps avg med {sorted(fps)[len(fps)//2]} | fps min med {sorted(fmin)[len(fmin)//2]}")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
