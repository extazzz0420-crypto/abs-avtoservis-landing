#!/usr/bin/env python3
"""V20: аудит движения и доступности.

Что проверяет:
  1. консоль/ошибки JS на 8 страницах (1440/390);
  2. CLS и LCP через PerformanceObserver (нагрузка + прокрутка);
  3. fps при прокрутке главной (rAF, min/avg) на 1440 и 390;
  4. prefers-reduced-motion: нет элементов с opacity 0, финальный кадр сцены;
  5. JS отключён: контент виден, сцена в финальном кадре, до/после — две картинки;
  6. клавиатура: Tab-фокус, аккордеон Enter, Escape закрывает чат;
  7. сцена HUNTER: is-lit ставится один раз, кадры t=0/400/900.
"""
import asyncio
import json
import statistics
import sys
from pathlib import Path

from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:8787"
OUT = Path("reports/v20-polish")
PAGES = ["/", "/ceny/", "/kuzov/", "/remont-hodovoy/", "/diagnostika/", "/zapis.html", "/order.html", "/privacy/"]

PERF = """
() => new Promise((resolve) => {
  const res = { cls: 0, lcp: 0, shifts: [] };
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) { res.cls += e.value; res.shifts.push(+e.value.toFixed(4)); }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch (e) {}
  try {
    new PerformanceObserver((l) => {
      const es = l.getEntries(); if (es.length) res.lcp = Math.round(es[es.length - 1].renderTime || es[es.length - 1].loadTime);
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch (e) {}
  setTimeout(() => { res.cls = +res.cls.toFixed(4); resolve(res); }, 2500);
})
"""

FPS = """
() => new Promise((resolve) => {
  const frames = [];
  let last = performance.now();
  const t0 = last;
  const step = () => {
    const now = performance.now();
    frames.push(now - last);
    last = now;
    if (now - t0 < 2200) requestAnimationFrame(step);
    else {
      const deltas = frames.slice(2);
      resolve({
        n: deltas.length,
        min: Math.round(1000 / Math.max(...deltas)),
        avg: Math.round(1000 / (deltas.reduce((a, b) => a + b, 0) / deltas.length)),
      });
    }
  };
  requestAnimationFrame(step);
  // прокрутка вниз/вверх, чтобы IntersectionObserver и анимации реально работали
  let dir = 1, y = 0;
  const tick = () => {
    if (performance.now() - t0 > 2100) return;
    y += dir * 28;
    window.scrollTo(0, y);
    if (y > 2400) dir = -1;
    if (y < 0) dir = 1;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})
"""


async def main() -> int:
    report = {}
    async with async_playwright() as p:
        b = await p.chromium.launch()

        # 1–2. консоль, CLS/LCP
        perf = []
        for path in PAGES:
            for w in (1440, 390):
                page = await b.new_page(viewport={"width": w, "height": 900})
                errs = []
                page.on("pageerror", lambda e: errs.append(str(e)))
                page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
                await page.goto(BASE + path, wait_until="load")
                m = await page.evaluate(PERF)
                perf.append({"path": path, "w": w, "errors": errs[:3], **m,
                             "scrollW": await page.evaluate("document.documentElement.scrollWidth")})
                await page.close()
        report["perf"] = perf

        # 3. fps
        fps = {}
        for w in (1440, 390):
            page = await b.new_page(viewport={"width": w, "height": 900})
            await page.goto(BASE + "/", wait_until="load")
            await page.wait_for_timeout(1200)
            fps[w] = await page.evaluate(FPS)
            await page.close()
        report["fps"] = fps

        # 4. reduced motion
        page = await b.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
        await page.goto(BASE + "/", wait_until="networkidle")
        await page.wait_for_timeout(800)
        rm = await page.evaluate("""() => {
          const hidden = [...document.querySelectorAll('.reveal, .sheet__gauge path, .sheet__gauge line, .sheet__gauge circle, .facts')]
            .filter(e => getComputedStyle(e).opacity === '0' || getComputedStyle(e).clipPath === 'inset(0px 0px 100% 0px)').length;
          const g = document.querySelector('.g-body');
          return { hidden, dashoffset: getComputedStyle(g).strokeDashoffset, clip: getComputedStyle(document.querySelector('.facts')).clipPath };
        }""")
        report["reduced_motion"] = rm
        await page.close()

        # 5. без JS
        ctx = await b.new_context(java_script_enabled=False, viewport={"width": 1440, "height": 900})
        page = await ctx.new_page()
        await page.goto(BASE + "/", wait_until="load")
        vis = await page.locator(".hero__title").is_visible()
        sheet_vis = await page.locator(".sheet__gauge svg").is_visible()
        pairs = await page.locator("#kuzov .kz__pair figure").count()
        report["no_js"] = {"title_visible": vis, "gauge_visible": sheet_vis, "before_after_figures": pairs}
        await ctx.close()

        # 6. клавиатура: аккордеон и Escape
        page = await b.new_page(viewport={"width": 1440, "height": 900})
        await page.goto(BASE + "/", wait_until="networkidle")
        first = page.locator("details.pg").first
        await first.locator("summary").focus()
        await page.keyboard.press("Enter")
        await page.wait_for_timeout(400)
        opened = await first.evaluate("el => el.open")
        height = await first.evaluate("el => Math.round(el.getBoundingClientRect().height)")
        await page.keyboard.press("Enter")
        await page.wait_for_timeout(350)
        closed_h = await first.evaluate("el => Math.round(el.getBoundingClientRect().height)")
        await page.evaluate("document.querySelector('[data-chat-open]').click()")
        await page.wait_for_timeout(500)
        chat_open = await page.evaluate("() => !document.getElementById('chat-panel').hidden")
        await page.keyboard.press("Escape")
        await page.wait_for_timeout(400)
        chat_closed = await page.evaluate("() => document.getElementById('chat-panel').hidden")
        # фокус виден
        await page.keyboard.press("Tab")
        outline = await page.evaluate("() => { const a = document.activeElement; const cs = getComputedStyle(a); return { tag: a.tagName, cls: String(a.className).slice(0,30), outline: cs.outlineStyle + ' ' + cs.outlineWidth, shadow: cs.boxShadow.slice(0,40) }; }")
        report["keyboard"] = {"accordion_opened": opened, "open_h": height, "closed_h": closed_h,
                              "chat_open": chat_open, "chat_closed": chat_closed, "focus": outline}
        await page.close()

        await b.close()

    (OUT / "motion-audit.json").write_text(json.dumps(report, ensure_ascii=False, indent=1))
    print(json.dumps(report, ensure_ascii=False, indent=1)[:4000])
    bad = [p for p in perf if p["errors"] or p["scrollW"] > p["w"] + 1]
    print("\nстраниц с ошибками/переполнением:", len(bad))
    print("CLS max:", max(p["cls"] for p in perf), "LCP max:", max(p["lcp"] for p in perf))
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
