"""V20: спрайт линейных «сервисных чертежей» и правки разметки.

Один обработчик на все 8 публичных страниц, идемпотентный: повторный запуск
ничего не дублирует. Спрайт inline в начале body — без внешних запросов,
без CDN. Стиль: сетка 24×24, stroke 1.5, currentColor, один оранжевый
акцент на рисунок (точка/деталь), без заливок.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

PAGES = [
    "index.html", "ceny/index.html", "kuzov/index.html", "remont-hodovoy/index.html",
    "diagnostika/index.html", "zapis.html", "order.html", "privacy/index.html",
]

COMMON = 'fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"'
ACC = 'style="stroke:var(--v19-signal,#f26a3d)"'
FILL_ACC = 'style="fill:var(--v19-signal,#f26a3d);stroke:none"'

SPRITE = f'''<svg class="v20-sprite" width="0" height="0" aria-hidden="true" focusable="false">
  <defs>
    <clipPath id="v20-star-80"><rect x="0" y="0" width="19.2" height="24"/></clipPath>
    <symbol id="i-sit-diag" viewBox="0 0 24 24" {COMMON}>
      <path d="M2.6 13.6h2.6l2.1-6 3.1 10.8 2.6-8.4 1.6 3.6h6.8"/><circle cx="20.6" cy="13.6" r="1.5" {FILL_ACC}/>
    </symbol>
    <symbol id="i-sit-to" viewBox="0 0 24 24" {COMMON}>
      <circle cx="10.6" cy="12" r="7.2"/><circle cx="10.6" cy="12" r="2.4"/><path d="M18 8.4v7.2" {ACC} stroke-width="2.2"/>
    </symbol>
    <symbol id="i-sit-tire" viewBox="0 0 24 24" {COMMON}>
      <circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>
      <path d="M12 4v2.6M12 17.4V20M4 12h2.6M17.4 12H20"/><path d="M18.2 5.8 16.5 7.5" {ACC}/>
    </symbol>
    <symbol id="i-sit-ac" viewBox="0 0 24 24" {COMMON}>
      <path d="M12 2.8v18.4M4 7.4l16 9.2M20 7.4 4 16.6"/><circle cx="12" cy="12" r="2.2" {ACC}/>
    </symbol>
    <symbol id="i-sit-body" viewBox="0 0 24 24" {COMMON}>
      <path d="M3.4 15.4v-2.1c0-.5.2-1 .6-1.3l1.7-1.4 2.4-3.1c.3-.4.8-.6 1.2-.6h4.3c.5 0 .9.2 1.2.6l2.4 3.1 1.7 1.4c.4.3.6.8.6 1.3v2.1"/>
      <path d="M3.4 15.4h17.2"/><circle cx="7.3" cy="16.6" r="1.6"/><circle cx="16.7" cy="16.6" r="1.6"/>
      <path d="M12.4 8.2v3.4" {ACC}/>
    </symbol>
    <symbol id="i-sit-dent" viewBox="0 0 24 24" {COMMON}>
      <rect x="3" y="4.8" width="18" height="14.4"/><path d="M7.4 13.6c1.9-1.8 5.3-1.8 7.2 0"/><path d="M11 13.8v4.2" {ACC}/>
    </symbol>
    <symbol id="i-step-1" viewBox="0 0 24 24" {COMMON}>
      <rect x="7" y="2.6" width="10" height="18.8" rx="1.6"/><path d="M9.8 5.8h4.4M9.8 18.2h4.4"/><path d="M10.4 9.6h3.2" {ACC}/>
    </symbol>
    <symbol id="i-step-2" viewBox="0 0 24 24" {COMMON}>
      <circle cx="10.8" cy="10.6" r="5.6"/><path d="M14.8 14.6 20 19.8"/><path d="M8.2 10.6h5.2" {ACC}/>
    </symbol>
    <symbol id="i-step-3" viewBox="0 0 24 24" {COMMON}>
      <circle cx="12" cy="12" r="8.4"/><path d="m7.8 12.2 3 3 5.4-6.2" {ACC} stroke-width="1.8"/>
    </symbol>
    <symbol id="i-cal" viewBox="0 0 24 24" {COMMON}>
      <rect x="3.4" y="5.2" width="17.2" height="15.4"/><path d="M3.4 9.8h17.2M8 3.2v4M16 3.2v4"/><path d="M7.4 13.4h3.2" {ACC}/>
    </symbol>
    <symbol id="i-key" viewBox="0 0 24 24" {COMMON}>
      <path d="M20.4 4.6a4.6 4.6 0 0 1-5.8 5.8L6.2 18.8a2.2 2.2 0 1 1-3.1-3.1l8.4-8.4A4.6 4.6 0 0 1 17.3 1.5l-2.4 2.4.2 2.9 2.9.2z"/>
    </symbol>
    <symbol id="i-ruler" viewBox="0 0 24 24" {COMMON}>
      <path d="M3.2 14.8 14.8 3.2l6 6L9.2 20.8z"/><path d="m7.4 10.6 2 2M10.4 7.6l2 2" {ACC}/>
    </symbol>
    <symbol id="i-calc" viewBox="0 0 24 24" {COMMON}>
      <rect x="4.6" y="2.8" width="14.8" height="18.4" rx="1.4"/><path d="M7.8 6.4h8.4" {ACC}/>
      <path d="M8 10.6h.02M11.4 10.6h.02M14.8 10.6h.02M8 14.2h.02M11.4 14.2h.02M14.8 14.2h.02M8 17.8h6.8"/>
    </symbol>
    <symbol id="i-pin" viewBox="0 0 24 24" {COMMON}>
      <path d="M12 20.8c4.2-4.6 6.2-7.4 6.2-10.2a6.2 6.2 0 1 0-12.4 0c0 2.8 2 5.6 6.2 10.2z"/><circle cx="12" cy="10.4" r="2.3"/>
    </symbol>
    <symbol id="i-clock" viewBox="0 0 24 24" {COMMON}>
      <circle cx="12" cy="12" r="8.4"/><path d="M12 6.6V12l3.6 2.2"/>
    </symbol>
    <symbol id="i-phone" viewBox="0 0 24 24" {COMMON}>
      <path d="M6.4 3.8 8.9 3.3a1 1 0 0 1 1.2.7l1 3.6a1 1 0 0 1-.4 1.1L8.9 10a12.6 12.6 0 0 0 5.1 5.1l1.3-1.8a1 1 0 0 1 1.1-.4l3.6 1a1 1 0 0 1 .7 1.2l-.5 2.5a1.6 1.6 0 0 1-1.7 1.3C10.3 18 6 13.7 5.1 5.5a1.6 1.6 0 0 1 1.3-1.7z"/>
    </symbol>
    <symbol id="i-star" viewBox="0 0 24 24">
      <path d="M12 3.2l2.63 5.33 5.88.86-4.25 4.14 1 5.86L12 16.6l-5.26 2.79 1-5.86L3.5 9.39l5.87-.86z"/>
    </symbol>
  </defs>
</svg>'''

ICON_BY_CODE = {
    "diag_suspension": "i-sit-diag",
    "to_engine_oil": "i-sit-to",
    "tire_set_complect": "i-sit-tire",
    "ac_refill": "i-sit-ac",
    "body_wing_repair_paint": "i-sit-body",
    "dent_removal_up_to_3cm": "i-sit-dent",
}

SIT_RE = re.compile(r'<button class="sit reveal"([^>]*)>(.*?)</button>', re.S)
CODE_RE = re.compile(r'data-service-code="([^"]+)"')
H_RE = re.compile(r'<span class="sit__h">(.*?)</span>', re.S)
P_RE = re.compile(r'<span class="sit__p">(.*?)</span>', re.S)
N_RE = re.compile(r'<span class="sit__n"[^>]*>(?:<svg.*?</svg>)?\s*(\d{2})</span>', re.S)
ARROW_RE = re.compile(r'(<svg class="i"[^>]*>.*?</svg>)', re.S)


def sprite_block() -> str:
    return SPRITE


def patch_situations(html: str) -> str:
    def repl(m: re.Match) -> str:
        attrs, inner = m.group(1), m.group(2)
        code = CODE_RE.search(attrs)
        icon = ICON_BY_CODE.get(code.group(1) if code else "", "i-sit-diag")
        h = H_RE.search(inner)
        p = P_RE.search(inner)
        n = N_RE.search(inner)
        arrow = ARROW_RE.search(inner)
        if not (h and p and n and arrow):
            return m.group(0)
        return (
            f'<button class="sit reveal"{attrs}>'
            f'<span class="sit__fig" aria-hidden="true"><svg class="ill" viewBox="0 0 24 24"><use href="#{icon}"></use></svg></span>'
            f'<span class="sit__h">{h.group(1)}</span>'
            f'<span class="sit__p">{p.group(1)}</span>'
            f'<span class="sit__n" aria-hidden="true">{n.group(1)}</span>'
            f'{arrow.group(1)}'
            f'</button>'
        )
    return SIT_RE.sub(repl, html)


def patch_steps(html: str) -> str:
    for i in (1, 2, 3):
        old = f'<span class="step__n" aria-hidden="true">0{i}</span>'
        new = (f'<span class="step__fig" aria-hidden="true"><svg class="ill" viewBox="0 0 24 24">'
               f'<use href="#i-step-{i}"></use></svg></span>\n          ' + old)
        if old in html and f"#i-step-{i}" not in html:
            html = html.replace(old, new, 1)
    return html


def patch_plates(html: str) -> str:
    pairs = [("График", "i-cal"), ("Работы", "i-key"), ("Оценка", "i-calc")]
    for label, icon in pairs:
        old = f"<b>{label}</b>"
        new = (f'<b><svg class="ill" viewBox="0 0 24 24" aria-hidden="true">'
               f'<use href="#{icon}"></use></svg>{label}</b>')
        if old in html and f"#{icon}" not in html:
            html = html.replace(old, new)
    return html


def patch_contacts(html: str) -> str:
    pairs = [("Адрес", "i-pin"), ("Часы", "i-clock"), ("Телефон", "i-phone")]
    for label, icon in pairs:
        old = f"<dt>{label}</dt>"
        new = (f'<dt><svg class="ill" viewBox="0 0 24 24" aria-hidden="true">'
               f'<use href="#{icon}"></use></svg><span>{label}</span></dt>')
        if old in html:
            html = html.replace(old, new)
    return html


STARS = (
    '<span class="rev__stars" aria-hidden="true">'
    + "".join('<svg viewBox="0 0 24 24" class="star"><use href="#i-star"></use></svg>' for _ in range(4))
    + '<svg viewBox="0 0 24 24" class="star star--part"><path class="star__ring" d="M12 3.2l2.63 5.33 5.88.86-4.25 4.14 1 5.86L12 16.6l-5.26 2.79 1-5.86L3.5 9.39l5.87-.86z"/><path class="star__fill" clip-path="url(#v20-star-80)" d="M12 3.2l2.63 5.33 5.88.86-4.25 4.14 1 5.86L12 16.6l-5.26 2.79 1-5.86L3.5 9.39l5.87-.86z"/></svg>'
    + "</span>"
)


def patch_reviews(html: str) -> str:
    old = '<p class="rev__num">4,8</p>'
    if old in html and "rev__stars" not in html:
        html = html.replace(old, old + "\n          " + STARS, 1)
    return html


def remove_faq(html: str) -> str:
    i = html.find('<section class="sec sec--panel" id="faq"')
    if i < 0:
        return html
    j = html.find("</section>", i)  # в #faq нет вложенных section
    if j < 0:
        return html
    j += len("</section>")
    # съедаем пустую строку после блока
    while j < len(html) and html[j] == "\n":
        j += 1
    return html[:i] + html[j:]


def patch_sprite(html: str) -> str:
    if "v20-sprite" in html:
        return html
    m = re.search(r'(<a class="skip" href="#main">[^<]*</a>\n)', html)
    if not m:
        return html
    return html[: m.end()] + sprite_block() + "\n" + html[m.end():]


def patch_idx(html: str) -> str:
    if 'data-idx=' in html:
        return html
    idx = 0
    out = []
    pos = 0
    for m in re.finditer(r'<header class="sec__head reveal">', html):
        idx += 1
        out.append(html[pos:m.start()])
        out.append(f'<header class="sec__head reveal" data-idx="{idx:02d} / 07">')
        pos = m.end()
    out.append(html[pos:])
    return "".join(out) if idx else html


def bump_assets(html: str) -> str:
    """Подключает слой V20 последним. Файлы V19 не меняются — откат = убрать одну строку."""
    if "v20-polish.css" in html:
        return html
    prefix = "" if '<link rel="stylesheet" href="styles/' in html else "../"
    link = f'<link rel="stylesheet" href="{prefix}styles/v20-polish.css?v=1">\n'
    return html.replace("</head>", link + "</head>", 1)


def main() -> int:
    changed = []
    for rel in PAGES:
        p = ROOT / rel
        src = p.read_text(encoding="utf-8")
        html = src
        html = patch_sprite(html)
        if rel == "index.html":
            html = remove_faq(html)
            html = patch_situations(html)
            html = patch_steps(html)
            html = patch_reviews(html)
            html = patch_idx(html)
        if rel.startswith(("index", "ceny", "kuzov", "remont", "diag")):
            html = patch_plates(html)
            html = patch_contacts(html)
        html = bump_assets(html)
        if html != src:
            p.write_text(html, encoding="utf-8")
            changed.append(rel)
    print("изменено:", ", ".join(changed) or "—")
    return 0


if __name__ == "__main__":
    sys.exit(main())
