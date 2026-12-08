# PAGE KIT — АБС «Цех» (для внутренних страниц)

Единая дизайн-система: `styles/abs.css` + `site.js`. Старые CSS (`v21.css`, `site.css`, `kuzov.css`, …) на новых страницах **не подключать**.
Образец разметки и классов — `index.html`. Копируй шапку, мобильное меню, подвал и `svg`-спрайт **дословно** из `index.html`, меняя только активные ссылки.

## Обязательный каркас страницы

```html
<!doctype html>
<html lang="ru" data-preview="1" data-site-version="abs-2027">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content">
  <meta name="robots" content="noindex, nofollow">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; font-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'">
  <title>… (сохранить существующий title)</title>
  <meta name="description" content="… (сохранить/уточнить)">
  <link rel="icon" href="../assets/favicon-v19.svg?v=2" type="image/svg+xml">
  <link rel="preload" href="../assets/fonts/onest-full-var.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="canonical" href="https://abs.maveno.ru/<путь>/">
  <link rel="stylesheet" href="../styles/abs.css">
  <script>document.documentElement.classList.add('js')</script>
</head>
<body>
  … шапка из index.html (пути с ../) …
  <main id="main">
    <section class="page-hero"> … </section>
    … секции …
  </main>
  … подвал из index.html (пути с ../) …
  <div class="mbar"> … </div>
  <script src="../site.js" defer></script>
</body>
</html>
```

Для страниц в подкаталоге (`ceny/`, `kuzov/`, `remont-hodovoy/`, `diagnostika/`) все пути к ассетам — с `../`.

## Первый экран внутренней страницы

```html
<section class="page-hero">
  <div class="wrap">
    <nav class="crumbs" aria-label="Хлебные крошки">
      <a href="../">Главная</a><span>/</span><span>Цены</span>
    </nav>
    <div class="page-hero__grid">
      <div>
        <p class="eyebrow"><span class="eyebrow__idx">Цены</span><span>Полоненко, 15Б</span></p>
        <h1 class="h1">Цены на ремонт и ТО в Волгограде</h1>
        <p class="lead page-hero__lead">47 работ в 9 разделах. Все цены «от» — за работу, без запчастей и расходников.</p>
        <div class="hero__actions">
          <a class="btn btn--primary" href="#zayavka">Оставить заявку …</a>
          <a class="btn btn--ghost" href="#price-tehobsluzhivanie">Смотреть прайс</a>
        </div>
      </div>
      <div class="page-hero__side">
        <p class="note-box">Ориентировочные цены. Точную стоимость назовём после осмотра — до начала работ. Запчасти и расходники считаются отдельно.</p>
        <div class="mini-facts">
          <div class="mini-fact"><b>47 работ</b><span>в открытом прайсе</span></div>
          <div class="mini-fact"><b>8:00–20:00</b><span>ежедневно, по записи</span></div>
        </div>
      </div>
    </div>
  </div>
</section>
```

## Секции

- `section class="sec"` (обычная), `sec sec--tint` (тёплая подложка), `sec sec--ink` (тёмная), `sec sec--tight`.
- Шапка секции:

```html
<div class="sec-head">
  <p class="eyebrow"><span class="eyebrow__idx">01</span> Что делаем</p>
  <div class="sec-head__row">
    <h2 class="h2">Заголовок</h2>
    <p class="sec-head__note">Короткое пояснение справа.</p>
  </div>
</div>
```

- Нумерованные пункты: `.proof` → `.proof__i` (иконка + `<b>` + `<span>`).
- Шаги: `.steps` → `.step` (`span.step__n`, `h3`, `p`).
- Тёмный блок с ценами: `.kz`, `.kz__label`, `.kz__list`, `.kz__row` (`span` + `b`).
- Сноска: `<p class="price-note">…</p>`.
- FAQ: `.faq` → `<details><summary>…</summary><p>…</p></details>`.
- Финальный CTA: `sec sec--tint` + `.lead-box` (слева заголовок, справа кнопки/телефон).

## Прайс-таблицы

Цены в HTML **не вписывать руками**. Только маркеры, их подставит `tools/site-build.mjs`:

```html
<table class="ptable">
  <thead><tr><th>Работа</th><th>Цена</th></tr></thead>
  <tbody><!-- PRICES:ROWS:hodovaya --></tbody>
</table>
```

Slug’и: `tehobsluzhivanie`, `diagnostika`, `hodovaya`, `shinomontazh`, `shod-razval`, `kondicionery`, `kuzov`, `vmjatiny`, `prochee`.
Доступны: `<!-- PRICES:COUNT:slug -->`, `<!-- PRICES:FROM:slug -->`, `<!-- PRICES:INDEX -->`, `<!-- PRICES:ITEM_LI:code -->`.

## Формы

Использовать форму с `index.html` (`#lead-form`, `data-est` не нужен). На внутренних страницах достаточно одного поля услуги/ситуации + имя + телефон + согласие. Кнопка `type="submit" data-submit`; демо-режим (`data-preview="1"`) показывает «Заявка не отправлена», не «принята».
Согласие: `#lead-consent`, ссылка `../privacy/`.
Не добавлять POST в обход `site.js`.

## Запрещено

- 3D, рендеры машин, чертежи, хотспоты, «до/после» кузовного (права не подтверждены).
- Старые CSS/JS, старые классы, тёмный «кибер» стиль.
- Выдуманные цены, отзывы, гарантии, сроки, «100 %», «бесплатно», «лучший».
- Дублирование телефона больше 2 раз в видимом тексте (шапка + подвал).
- `target="_blank"` без `rel="noopener"`.

## Проверка перед сдачей

1. `node tools/site-build.mjs --base-url=http://127.0.0.1:4184` — сборка без ошибок, маркеры заменены.
2. Скриншоты 1440 и 390: `design/pages-qa/<page>-1440.png`, `<page>-390.png`; переполнение `scrollWidth == clientWidth`, консоль 0 ошибок.
3. Все ссылки живые, цены совпадают с прайсом, H1 сохранён.
4. Отчёт: что изменено, какие секции, какие проверки, остатки.
