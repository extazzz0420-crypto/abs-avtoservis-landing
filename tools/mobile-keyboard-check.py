#!/usr/bin/env python3
"""tools/mobile-keyboard-check.py — чат на телефоне при открытой экранной клавиатуре.

Зачем: на Android/Gboard клавиатура занимает ~46 % экрана. Панель чата висит на
`position: fixed` и считает высоту от `100dvh`, а layout viewport при клавиатуре
не меняется — поле ввода, кнопка «Отправить» и хвост ленты уезжают под клавиатуру.

Headless-браузер настоящий Gboard не открывает, поэтому visualViewport детерминированно
подменяется объектом с height/offsetTop и EventTarget resize/scroll (см. installKbProbe).
Это ровно тот контракт, на который опирается фикс; dvh при этом остаётся высотой
layout viewport, как на Android без `interactive-widget=resizes-content`.

Проверки:
  • 390×844 → visual 390×440: поле, «Отправить», низ панели и последнее сообщение
    внутри visualViewport;
  • 360×740 → visual 360×360;
  • 390×844 с offsetTop=20 (браузер подскроллил visual viewport);
  • закрытие клавиатуры возвращает прежнюю геометрию, класс is-kb снят;
  • desktop 1440×900 без регресса (панель 560, ноль горизонтального скролла);
  • Escape закрывает панель, фокус возвращается на вход, страница снова активна.

Запуск: python3 tools/mobile-keyboard-check.py [--site=dist] [--shots=reports/...]
  exit 0 — все проверки прошли; 1 — есть FAIL; 2 — нет стенда/Playwright.
"""

import argparse
import json
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SITE = ROOT / "dist"
DEFAULT_SHOTS = ROOT / "reports" / "v18-visual" / "mobile-keyboard"

GREETING = "Здравствуйте!"

API_ROUTES = {
    "chat/updates": {"ok": True, "messages": [], "last_id": 1, "operator": False, "working_now": True},
}

INSTALL_PROBE = r"""
(() => {
  const vv = window.visualViewport;
  const state = { h: window.innerHeight, w: window.innerWidth, top: 0, left: 0 };
  let ready = false;
  try {
    Object.defineProperty(vv, 'height', { configurable: true, get: () => state.h });
    Object.defineProperty(vv, 'width', { configurable: true, get: () => state.w });
    Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => state.top });
    Object.defineProperty(vv, 'offsetLeft', { configurable: true, get: () => state.left });
    ready = vv.height === state.h;
  } catch (err) {
    ready = false;
  }
  if (!ready) {
    try {
      const fake = new EventTarget();
      Object.defineProperties(fake, {
        height: { get: () => state.h },
        width: { get: () => state.w },
        offsetTop: { get: () => state.top },
        offsetLeft: { get: () => state.left },
        scale: { get: () => 1 },
        pageTop: { get: () => window.scrollY + state.top },
        pageLeft: { get: () => window.scrollX + state.left },
      });
      Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => fake });
      ready = window.visualViewport.height === state.h;
    } catch (err) {
      ready = false;
    }
  }
  const fire = () => {
    const v = window.visualViewport;
    v.dispatchEvent(new Event('resize'));
    v.dispatchEvent(new Event('scroll'));
  };
  window.__kbProbe = {
    ready,
    open(visualHeight, offsetTop = 0) {
      state.h = visualHeight;
      state.top = offsetTop;
      state.w = window.innerWidth;
      fire();
    },
    close() {
      state.h = window.innerHeight;
      state.w = window.innerWidth;
      state.top = 0;
      fire();
    },
    info() {
      const v = window.visualViewport;
      return { ready, height: v.height, width: v.width, offsetTop: v.offsetTop, innerHeight: window.innerHeight };
    },
  };
})();
"""

MEASURE = r"""
() => {
  const box = (el) => {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { top: +b.top.toFixed(1), bottom: +b.bottom.toFixed(1), left: +b.left.toFixed(1),
             right: +b.right.toFixed(1), width: +b.width.toFixed(1), height: +b.height.toFixed(1) };
  };
  const panel = document.getElementById('chat-panel');
  const input = document.getElementById('chat-input');
  const send = document.getElementById('chat-send');
  const log = document.getElementById('chat-log');
  const consent = document.getElementById('chat-consent');
  const bubbles = log ? [...log.querySelectorAll('.chat-bubble')] : [];
  const last = bubbles[bubbles.length - 1];
  const vv = window.visualViewport;
  const hit = (el) => {
    const b = el.getBoundingClientRect();
    const node = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return !!(node && (node === el || el.contains(node)));
  };
  return {
    innerH: window.innerHeight,
    innerW: window.innerWidth,
    vv: { height: vv.height, width: vv.width, offsetTop: vv.offsetTop },
    vvBottom: vv.offsetTop + vv.height,
    panel: box(panel), input: box(input), send: box(send), log: box(log), consent: box(consent),
    inputScroll: input ? { scrollHeight: input.scrollHeight, clientHeight: input.clientHeight, height: input.style.height } : null,
    last: box(last), lastText: last ? last.textContent.trim().slice(0, 48) : '',
    bubbles: bubbles.length,
    logScroll: log ? { top: Math.round(log.scrollTop), height: log.scrollHeight, client: log.clientHeight } : null,
    isKb: document.getElementById('chat-widget').classList.contains('is-kb'),
    panelStyle: { bottom: getComputedStyle(panel).bottom, height: getComputedStyle(panel).height, top: getComputedStyle(panel).top },
    active: document.activeElement ? document.activeElement.id : '',
    hitInput: input ? hit(input) : false,
    hitSend: send ? hit(send) : false,
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
    panelHtmlHeight: panel.offsetHeight,
  };
}
"""

LAUNCHER = r"""
() => {
  const t = document.getElementById('chat-toggle');
  const s = t.querySelector('span');
  const r = t.getBoundingClientRect();
  const sr = s.getBoundingClientRect();
  const cs = getComputedStyle(s);
  const mbar = document.getElementById('mbar');
  const mb = mbar ? mbar.getBoundingClientRect() : null;
  return {
    visible: t.closest('.chat-widget').classList.contains('is-visible'),
    aria: t.getAttribute('aria-label'),
    rect: { left: +r.left.toFixed(1), right: +r.right.toFixed(1), top: +r.top.toFixed(1),
            bottom: +r.bottom.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) },
    span: { display: cs.display, left: +sr.left.toFixed(1), right: +sr.right.toFixed(1),
            width: +sr.width.toFixed(1), scrollWidth: s.scrollWidth, clientWidth: s.clientWidth,
            text: s.textContent.trim() },
    mbarTop: mb ? +mb.top.toFixed(1) : null,
    innerW: window.innerWidth,
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  };
}
"""

OVERLAY = r"""
(kb) => {
  document.getElementById('__kb_overlay')?.remove();
  const el = document.createElement('div');
  el.id = '__kb_overlay';
  el.setAttribute('data-test-only', 'keyboard');
  el.style.cssText = [
    'position:fixed', 'left:0', 'right:0', 'bottom:0', `height:${kb}px`,
    'background:#202124', 'z-index:2147483000', 'display:flex', 'align-items:flex-start',
    'justify-content:center', 'padding-top:10px', 'color:#9aa0a6', 'font:12px/1.3 system-ui,sans-serif',
    'letter-spacing:.08em',
  ].join(';');
  el.textContent = 'TEST KEYBOARD ' + kb + 'px — не часть сайта';
  document.body.append(el);
}
"""


class Checker:
    def __init__(self):
        self.rows = []

    def check(self, ok, label, detail=""):
        self.rows.append({"ok": bool(ok), "label": label, "detail": "" if ok else detail})
        return bool(ok)

    def fail_count(self):
        return sum(1 for r in self.rows if not r["ok"])


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def start_server(site_dir):
    port = free_port()
    proc = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"],
        cwd=str(site_dir),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    url = f"http://127.0.0.1:{port}/index.html"
    deadline = time.time() + 15
    while time.time() < deadline:
        if proc.poll() is not None:
            raise RuntimeError("http.server упал сразу после старта")
        try:
            with urllib.request.urlopen(url, timeout=2) as resp:
                if resp.status == 200:
                    return proc, f"http://127.0.0.1:{port}"
        except Exception:
            time.sleep(0.15)
    proc.terminate()
    raise RuntimeError(f"стенд на {url} не ответил за 15 с")


def install_routes(page, chats):
    def handler(route):
        url = route.request.url
        method = route.request.method
        if "/api/abs/v1/event" in url:
            return route.fulfill(status=202, content_type="application/json", body='{"ok":true}')
        if "/api/abs/v1/chat/updates" in url:
            return route.fulfill(status=200, content_type="application/json", body=json.dumps(API_ROUTES["chat/updates"]))
        if "/api/abs/v1/chat" in url:
            body = route.request.post_data_json if method == "POST" else None
            chats.append(body or {})
            return route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({
                    "ok": True, "chat_token": "t" * 30, "last_id": 2, "working_now": True,
                    "operator": False, "ask_phone": False,
                    "messages": [{"id": 2, "author": "bot", "text": "Понял. Что за машина и когда удобно подъехать?", "created_at": "2026-12-02T10:00:00Z"}],
                }),
            )
        return route.fulfill(status=404, content_type="application/json", body='{"ok":false}')

    page.route("**/api/abs/v1/**", handler)


def open_chat(page):
    page.wait_for_selector("#hero-ask", state="visible")
    page.locator("#hero-ask").click()
    page.wait_for_selector("#chat-panel:not([hidden])", timeout=8000)
    page.wait_for_timeout(350)


def fill_feed(page, count=3):
    """Лента должна быть длиннее своего окна, иначе «хвост обрезан» нечем проверить."""
    for i in range(count):
        page.fill("#chat-input", f"Тестовая реплика {i + 1}. " + "Проверяем, что длинный ответ переносится и лента прокручивается вниз. " * 2)
        page.locator("#chat-input").press("Enter")
        page.wait_for_timeout(250)


def measure(page):
    return page.evaluate(MEASURE)


def assert_visible_in_viewport(c, m, label, tolerance=1.5):
    top = m["vv"]["offsetTop"] - tolerance
    bottom = m["vvBottom"] + tolerance
    for key, name in (("panel", "панель"), ("input", "поле ввода"), ("send", "кнопка «Отправить»"), ("consent", "согласие")):
        box = m[key]
        c.check(box is not None, f"{label}: {name} найдена", "элемент отсутствует")
        if not box:
            continue
        c.check(
            box["top"] >= top and box["bottom"] <= bottom,
            f"{label}: {name} внутри visualViewport",
            f'{name}: top={box["top"]}, bottom={box["bottom"]}, visual={m["vv"]["offsetTop"]}..{m["vvBottom"]}',
        )
    c.check(m["hitInput"], f"{label}: поле ввода не перекрыто", f"elementFromPoint по центру поля = {m.get('active')}")
    c.check(m["hitSend"], f"{label}: кнопка отправки кликабельна", "центр кнопки перекрыт другим элементом")


def run(site_dir, shots_dir, quiet=False):
    try:
        from playwright.sync_api import sync_playwright
    except Exception as err:  # noqa: BLE001
        return {"ok": False, "error": f"Playwright для Python недоступен: {err}"}

    if not (site_dir / "index.html").is_file():
        return {"ok": False, "error": f"нет собранного сайта в {site_dir} — собери: node tools/site-build.mjs"}

    shots_dir.mkdir(parents=True, exist_ok=True)
    c = Checker()
    meta = {}

    server = None
    try:
        server, base = start_server(site_dir)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                # ── мобильный профиль ────────────────────────────────────────
                ctx = browser.new_context(
                    viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
                    device_scale_factor=2, locale="ru-RU",
                )
                ctx.add_init_script(INSTALL_PROBE)
                page = ctx.new_page()
                chats = []
                install_routes(page, chats)
                page.goto(f"{base}/index.html", wait_until="domcontentloaded")
                page.wait_for_selector("#chat-toggle", state="attached")
                meta["probe_ready"] = page.evaluate("window.__kbProbe && window.__kbProbe.ready")

                open_chat(page)
                fill_feed(page, 3)
                c.check(measure(page)["bubbles"] >= 3, "лента: в чате несколько сообщений для проверки хвоста", "сообщений меньше трёх")

                # ── 390×844 → visual 440 ────────────────────────────────────
                page.evaluate("window.__kbProbe.open(440)")
                page.wait_for_timeout(450)
                m = measure(page)
                meta["390_kb404"] = m
                c.check(m["vv"]["height"] == 440, "390: visualViewport = 440", json.dumps(m["vv"]))
                c.check(m["isKb"], "390: панель перешла в режим клавиатуры (is-kb)", f'класса нет; panelStyle={m["panelStyle"]}')
                assert_visible_in_viewport(c, m, "390×844→440")
                c.check(m["inputScroll"]["scrollHeight"] <= m["inputScroll"]["clientHeight"] + 1,
                        "390: содержимое поля ввода не обрезано", json.dumps(m["inputScroll"]))
                if m["last"]:
                    c.check(
                        m["last"]["bottom"] <= m["log"]["bottom"] + 1.5,
                        "390: последнее сообщение не обрезано низом ленты",
                        f'last.bottom={m["last"]["bottom"]}, log.bottom={m["log"]["bottom"]}, scroll={m["logScroll"]}',
                    )
                    c.check(m["last"]["top"] >= m["log"]["top"] - 1.5, "390: последнее сообщение не уехало под шапку ленты",
                            f'last.top={m["last"]["top"]}, log.top={m["log"]["top"]}')
                    c.check(m["last"]["bottom"] <= m["vvBottom"] + 1.5, "390: хвост ленты виден над клавиатурой",
                            f'last.bottom={m["last"]["bottom"]}, visualBottom={m["vvBottom"]}')
                c.check(m["log"]["height"] >= 120, "390: ленте осталось читаемое место", f'log.height={m["log"]["height"]}')
                page.evaluate(OVERLAY, 404)
                page.screenshot(path=str(shots_dir / "390x844-visual440-keyboard.png"))
                page.evaluate("document.getElementById('__kb_overlay')?.remove()")

                # ── 360×740 → visual 360 ────────────────────────────────────
                page.set_viewport_size({"width": 360, "height": 740})
                page.wait_for_timeout(300)
                page.evaluate("window.__kbProbe.open(360)")
                page.wait_for_timeout(450)
                m2 = measure(page)
                meta["360_kb380"] = m2
                c.check(m2["vv"]["height"] == 360, "360: visualViewport = 360", json.dumps(m2["vv"]))
                assert_visible_in_viewport(c, m2, "360×740→360")
                c.check(m2["inputScroll"]["scrollHeight"] <= m2["inputScroll"]["clientHeight"] + 1,
                        "360: содержимое поля ввода не обрезано", json.dumps(m2["inputScroll"]))
                if m2["last"] and m2["log"]:
                    c.check(m2["last"]["bottom"] <= m2["log"]["bottom"] + 1.5, "360: последнее сообщение не обрезано",
                            f'last.bottom={m2["last"]["bottom"]}, log.bottom={m2["log"]["bottom"]}')
                    c.check(m2["last"]["bottom"] <= m2["vvBottom"] + 1.5, "360: хвост ленты виден над клавиатурой",
                            f'last.bottom={m2["last"]["bottom"]}, visualBottom={m2["vvBottom"]}')
                c.check(m2["log"]["height"] >= 90, "360: лента не схлопнулась", f'log.height={m2["log"]["height"]}')
                c.check(m2["scrollW"] - m2["clientW"] <= 0, "360: нет горизонтального скролла",
                        f'scrollWidth={m2["scrollW"]}, clientWidth={m2["clientW"]}')
                page.evaluate(OVERLAY, 380)
                page.screenshot(path=str(shots_dir / "360x740-visual360-keyboard.png"))
                page.evaluate("document.getElementById('__kb_overlay')?.remove()")

                # ── visual viewport подскроллен: offsetTop=20 ───────────────
                page.set_viewport_size({"width": 390, "height": 844})
                page.wait_for_timeout(250)
                page.evaluate("window.__kbProbe.open(440, 20)")
                page.wait_for_timeout(450)
                m3 = measure(page)
                meta["390_offset20"] = m3
                c.check(m3["vv"]["offsetTop"] == 20, "offsetTop: проба выставила offsetTop=20", json.dumps(m3["vv"]))
                c.check(m3["panel"]["top"] >= 20 - 1.5 and m3["panel"]["bottom"] <= 460 + 1.5,
                        "offsetTop: панель не вышла за visual viewport",
                        f'panel={m3["panel"]}, visual=20..460')

                # ── клавиатура закрыта: прежняя геометрия ──────────────────
                page.evaluate("window.__kbProbe.close()")
                page.wait_for_timeout(450)
                m4 = measure(page)
                meta["after_close"] = m4
                c.check(not m4["isKb"], "восстановление: класс is-kb снят", f'класс остался, {m4["panelStyle"]}')
                c.check(m4["input"]["bottom"] <= m4["innerH"] - 40, "восстановление: поле ввода снова над нижним краем",
                        f'input.bottom={m4["input"]["bottom"]}, innerH={m4["innerH"]}')
                c.check(m4["panel"]["bottom"] <= m4["innerH"] - 8, "восстановление: панель вернулась на нижний отступ",
                        f'panel.bottom={m4["panel"]["bottom"]}')
                c.check(m4["panel"]["height"] >= 400, "восстановление: панель снова высокая", f'panel.height={m4["panel"]["height"]}')
                page.screenshot(path=str(shots_dir / "390x844-keyboard-closed.png"))

                # ── Escape: закрытие, фокус, фон ───────────────────────────
                page.keyboard.press("Escape")
                page.wait_for_timeout(350)
                c.check(page.locator("#chat-panel").is_hidden(), "Escape: панель закрыта", "панель осталась видимой")
                c.check(page.evaluate("document.activeElement && document.activeElement.id") == "hero-ask",
                        "Escape: фокус вернулся на вход hero", f'activeElement={page.evaluate("document.activeElement && document.activeElement.id")}')
                c.check(page.evaluate("document.querySelector('main').inert") is False, "Escape: страница снова активна", "main остался inert")
                ctx.close()

                # ── desktop 1440×900: без регресса ─────────────────────────
                ctx2 = browser.new_context(viewport={"width": 1440, "height": 900}, locale="ru-RU")
                ctx2.add_init_script(INSTALL_PROBE)
                page2 = ctx2.new_page()
                install_routes(page2, [])
                page2.goto(f"{base}/index.html", wait_until="domcontentloaded")
                open_chat(page2)
                page2.evaluate("window.__kbProbe.open(500)")  # даже при «клавиатуре» desktop не переключается
                page2.wait_for_timeout(400)
                d = measure(page2)
                meta["desktop"] = d
                c.check(not d["isKb"], "desktop: режим клавиатуры не включается", "is-kb на 1440")
                c.check(abs(d["panel"]["height"] - 560) < 2, "desktop: панель по-прежнему 560", f'height={d["panel"]["height"]}')
                c.check(d["panel"]["right"] >= d["innerW"] - 30, "desktop: панель справа у края", f'panel.right={d["panel"]["right"]}')
                c.check(d["input"]["bottom"] <= d["innerH"], "desktop: поле ввода в экране", f'input.bottom={d["input"]["bottom"]}')
                c.check(d["scrollW"] - d["clientW"] <= 0, "desktop: нет горизонтального скролла",
                        f'scrollWidth={d["scrollW"]}, clientWidth={d["clientW"]}')
                page2.screenshot(path=str(shots_dir / "desktop-1440x900.png"))
                ctx2.close()

                # ── кнопка чата на мобильном: ни обрезанной надписи, ни наезда ──
                for lw, lh in ((320, 640), (390, 844)):
                    ctx3 = browser.new_context(
                        viewport={"width": lw, "height": lh}, is_mobile=True, has_touch=True,
                        device_scale_factor=2, locale="ru-RU",
                    )
                    page3 = ctx3.new_page()
                    install_routes(page3, [])
                    page3.goto(f"{base}/index.html", wait_until="domcontentloaded")
                    page3.wait_for_selector("#chat-toggle", state="attached")
                    for pos, label in (("faq", "FAQ"), ("form", "после формы")):
                        if pos == "faq":
                            page3.evaluate("() => { const el = document.getElementById('faq'); window.scrollTo({ top: Math.round(el.getBoundingClientRect().top + window.scrollY + 40), behavior: 'instant' }); window.dispatchEvent(new Event('scroll')); }")
                        else:
                            page3.evaluate("() => { const el = document.getElementById('lead-card'); window.scrollTo({ top: Math.round(el.getBoundingClientRect().bottom + window.scrollY + 24), behavior: 'instant' }); window.dispatchEvent(new Event('scroll')); }")
                        page3.wait_for_timeout(900)
                        L = page3.evaluate(LAUNCHER)
                        meta[f"launcher_{lw}_{pos}"] = L
                        c.check(L["visible"], f"кнопка {lw}/{label}: видна по текущему правилу", "кнопка скрыта")
                        c.check(L["aria"] == "Задать вопрос", f"кнопка {lw}/{label}: aria-label на кнопке", str(L["aria"]))
                        span = L["span"]
                        if span["display"] == "none":
                            c.check(True, f"кнопка {lw}/{label}: подпись скрыта целиком (display:none)")
                        else:
                            inside = (span["left"] >= L["rect"]["left"] - 1 and span["right"] <= L["rect"]["right"] + 1
                                      and span["scrollWidth"] <= span["clientWidth"] + 1)
                            c.check(inside, f"кнопка {lw}/{label}: видимая подпись целиком в кнопке", json.dumps(span, ensure_ascii=False))
                        c.check(L["rect"]["left"] >= 0 and L["rect"]["right"] <= L["innerW"],
                                f"кнопка {lw}/{label}: не выходит за экран", json.dumps(L["rect"]))
                        c.check(L["mbarTop"] is None or L["rect"]["bottom"] <= L["mbarTop"] - 4,
                                f"кнопка {lw}/{label}: выше нижней панели", f'bottom={L["rect"]["bottom"]}, mbarTop={L["mbarTop"]}')
                        c.check(L["scrollW"] - L["clientW"] <= 0, f"кнопка {lw}/{label}: нет горизонтального скролла",
                                f'scrollWidth={L["scrollW"]}, clientWidth={L["clientW"]}')
                        page3.screenshot(path=str(shots_dir / f"launcher-{pos}-{lw}.png"))
                    ctx3.close()
            finally:
                browser.close()
    except Exception as err:  # noqa: BLE001
        return {"ok": False, "error": f"сбой прогона: {err}", "rows": c.rows}
    finally:
        if server is not None:
            server.terminate()
            try:
                server.wait(timeout=5)
            except Exception:  # noqa: BLE001
                server.kill()

    failed = [r for r in c.rows if not r["ok"]]
    ok = not failed
    if not quiet:
        for r in c.rows:
            print(f'{"ok  " if r["ok"] else "FAIL"} {r["label"]}' + ("" if r["ok"] else f' — {r["detail"]}'))
    report = {
        "ok": ok,
        "total": len(c.rows),
        "failed": len(failed),
        "rows": c.rows,
        "meta": meta,
        "shots": sorted(p.name for p in shots_dir.glob("*.png")),
    }
    (shots_dir / "mobile-keyboard-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if not quiet:
        print(f'\nИТОГО: {len(c.rows) - len(failed)}/{len(c.rows)} PASS' + ("" if ok else f', FAIL: {"; ".join(r["label"] for r in failed)}'))
    return report


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site", default=str(DEFAULT_SITE))
    ap.add_argument("--shots", default=str(DEFAULT_SHOTS))
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()
    res = run(Path(args.site).resolve(), Path(args.shots).resolve(), quiet=args.quiet)
    if res.get("error"):
        print(f'mobile-keyboard-check: {res["error"]}')
        return 2
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
