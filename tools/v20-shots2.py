#!/usr/bin/env python3
"""V20: скриншоты до/после и ключевые кадры сцены HUNTER.

python3 tools/v20-shots2.py after      # секции 1440/390/320
python3 tools/v20-shots2.py scene      # кадры hero-сцены t=0/400/900/1600
"""
import asyncio
import sys
from pathlib import Path

from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:8787"
OUT = Path("reports/v20-polish/shots")
OUT.mkdir(parents=True, exist_ok=True)

REVEAL = "document.querySelectorAll('.reveal').forEach(e=>{e.style.opacity='1';e.style.transform='none';e.style.transition='none'})"

SECTIONS = [
    ("/", ".hero", "hero", (1440, 390)),
    ("/", "#situations", "situations", (1440, 390)),
    ("/", "#process", "process", (1440, 390)),
    ("/", "#prices", "prices", (1440, 390)),
    ("/", "#kuzov", "kuzov", (1440, 390)),
    ("/", "#reviews", "reviews", (1440, 390)),
    ("/", "#contacts", "contacts", (1440, 390, 320)),
    ("/", "footer", "footer", (1440, 390, 320)),
    ("/ceny/", ".psec", "ceny-prices", (390, 320)),
    ("/ceny/", "#contacts", "ceny-contacts", (1440,)),
]


async def sections(prefix: str) -> None:
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for path, sel, name, widths in SECTIONS:
            for w in widths:
                page = await b.new_page(viewport={"width": w, "height": 900})
                await page.goto(BASE + path, wait_until="networkidle")
                await page.evaluate(REVEAL)
                await page.wait_for_timeout(350)
                el = await page.query_selector(sel)
                if not el:
                    print("miss", sel, path)
                    await page.close()
                    continue
                await el.scroll_into_view_if_needed()
                await page.wait_for_timeout(300)
                f = OUT / f"{prefix}-{name}-{w}.png"
                await el.screenshot(path=str(f))
                print(f.name, round(f.stat().st_size / 1024), "KB")
                await page.close()
        await b.close()


async def scene() -> None:
    """Сцена HUNTER: пауза анимаций через CDP, чтобы поймать кадры точно."""
    async with async_playwright() as p:
        b = await p.chromium.launch()
        page = await b.new_page(viewport={"width": 1440, "height": 900})
        await page.goto(BASE + "/", wait_until="networkidle")
        sheet = await page.query_selector(".sheet")
        await sheet.scroll_into_view_if_needed()
        # сбрасываем сцену: убираем is-lit и ждём следующий кадр
        await page.evaluate("document.querySelector('.sheet').classList.remove('is-lit')")
        await page.wait_for_timeout(120)
        await sheet.screenshot(path=str(OUT / "scene-000.png"))
        await page.evaluate("document.querySelector('.sheet').classList.add('is-lit')")
        for t, label in ((380, "scene-400"), (880, "scene-900"), (1600, "scene-1600")):
            await page.wait_for_timeout(t if label == "scene-400" else 500)
            await sheet.screenshot(path=str(OUT / f"{label}.png"))
        print("scene frames ready")
        await b.close()


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "after"
    asyncio.run(scene() if mode == "scene" else sections(mode))
