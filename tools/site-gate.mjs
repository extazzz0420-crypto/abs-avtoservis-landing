#!/usr/bin/env node
// site-gate.mjs — приёмка сайта машиной, а не глазами.
//
// Зачем: в раунде 3 приёмка проверила «лучший», «100%», «бесплатная диагностика» — и пропустила
// 30 вхождений «приёмщик», «заказ-наряд», «мастер» из списка стоп-слов copy.md. Список слов жил
// в одном файле, вёрстка собиралась по копии до коммита с заменами, и никто не сверял.
// Этот скрипт сверяет: берёт запрещённые формулировки из copy.md (единственный источник),
// читает собранный HTML и падает, если хоть одна фраза есть в видимом тексте.
//
// Что проверяет:
//   1) стоп-слова и запрещённые формулировки из copy.md — в видимом тексте страниц;
//   2) ссылки на локальные файлы (img/src/poster/url()) — файл существует;
//   3) мёртвые ассеты: упоминания cert-* (сертификат истёк, в прод не едет);
//   4) meta robots noindex на всех страницах, пока прайс не подтверждён;
//   5) телефон: tel: в международном виде, подпись «ориентировочно» у цен;
//   6) бюджет телефона: вхождений номера ≤ phone_text_max, tel:-ссылок ≤ tel_links_max,
//      «позвоните» ≤ phone_calls_max (в v7 это 4 / 6 / 2 — из site-config, не из кода);
//   7) режим формы: lead_mode/api_base — api без api_base на github.io это ошибка;
//   8) честность transfer: нет «Заявка принята»/«Номер заявки», есть плашка демо-режима;
//   9) форма v7: 6 чипов data-service-code, согласие site-consent-v2, ссылка /privacy/,
//      ловушка website, data-mode; ПДн не уходят в URL (?text=, max.ru/:share);
//  10) в transfer нет запросов к /lead, /event, /chat: каждая такая строка в подключённом
//      скрипте должна стоять под проверкой режима;
//  11) MAX: max_enabled=false и пустой max_profile_url — 0 ссылок и 0 упоминаний; иначе
//      каждая ссылка с data-max, ссылка только на max.ru, бот задан при max_enabled=true.
//      v8: при max_placeholder выбор MAX обязан стоять в форме (#lead) и не иметь href.
//
// Запуск: node tools/site-gate.mjs [--allow-index] [--base=https://домен] [--site=путь]
//                                 [--copy=путь/к/copy.md] [--pages=a.html,b.html]
//         node tools/site-gate.mjs --help
// Код возврата 1 — приёмка не пройдена.

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkStructure } from './html-structure.mjs';
import { canonicalIssue, canonicalProblemText, baseIssue, hasNoindex, readCanonical } from './lib/canonical.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const HELP = `site-gate — машинная приёмка сайта АБС.

  node tools/site-gate.mjs                     # проверить сайт рядом со скриптом
  node tools/site-gate.mjs --site=<путь>       # проверить другую сборку (worktree, макет)
  node tools/site-gate.mjs --copy=<путь>       # явный copy.md (иначе content/copy.md или 03-copy/copy.md)
  node tools/site-gate.mjs --base=https://…    # сверить canonical с хостом
  node tools/site-gate.mjs --allow-index       # разрешить индексацию (или index_allowed=true)
  node tools/site-gate.mjs --pages=index.html,zapis.html
  node tools/site-gate.mjs --write-manifest    # пересобрать DEPLOY-MANIFEST.txt

Читает site-config.json: lead_mode, api_base, max_enabled, max_ready, max_bot_username,
phone_text_max, tel_links_max, phone_calls_max, index_allowed, base_url.
Код возврата 1 — приёмка не пройдена.`;
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}

// Скрипт может лежать и в папке клиента (рядом 05-site/), и внутри репозитория площадки
// (index.html рядом). Оба варианта поддерживаются: иначе прогон на worktree молча проверял
// бы не ту папку.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const siteDefault = existsSync(join(root, 'index.html')) ? root : join(root, '05-site');
const siteArg = arg('site');
const site = siteArg ? resolve(siteArg) : siteDefault;
const isMock = site !== siteDefault;
if (!existsSync(join(site, 'index.html'))) {
  console.error(`site-gate: в ${site} нет index.html — проверять нечего`);
  process.exit(1);
}
// Состояние запуска — из site-config.json: одно место для noindex, canonical, режима формы и MAX.
const cfgPath = join(site, 'site-config.json');
let cfg = {};
try {
  cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
} catch (e) {
  console.error(`site-gate: не читается ${cfgPath} — ${e.message}`);
  process.exit(1);
}
const allowIndex = argv.includes('--allow-index') || cfg.index_allowed === true;
// домен для canonical: --base=https://автосервис-34.рф
// без него сверяется только путь — хост проверяется, когда домен выбран окончательно
const base = (arg('base', cfg.base_url || '') || '').replace(/\/$/, '') || null;
// Битый адрес сайта — это ошибка конфига, а не страницы: сверять canonical не с чем,
// а раньше такая ссылка молча проходила (host-проверка просто выключалась).
{
  const broken = baseIssue(base);
  if (broken) {
    console.error(`site-gate: ${canonicalProblemText('base_invalid', { base })} [${broken}]`);
    process.exit(1);
  }
}
const maxEnabled = cfg.max_enabled === true;
const maxBotUsername = String(cfg.max_bot_username || '').trim();
const maxProfileUrl = String(cfg.max_profile_url || '').trim();
// MAX разрешён, если включён канал (бот) или владелец дал публичный контакт в MAX
// (тогда в transfer допустима кнопка «Открыть MAX» со ссылкой на профиль).
const maxPlaceholder = cfg.max_placeholder === true;
const maxReady = cfg.max_ready === true;
const maxAllowed = maxEnabled || Boolean(maxProfileUrl) || maxPlaceholder;
const leadMode = typeof cfg.lead_mode === 'string' ? cfg.lead_mode : null;
const apiBase = typeof cfg.api_base === 'string' ? cfg.api_base : null;
const githubHost = /(^|\.)github\.io$/i.test((() => {
  try { return new URL(base || '').hostname; } catch { return ''; }
})());

const read = (p) => readFileSync(p, 'utf8');
const fail = [];
const warn = [];
let checks = 0;

// MAX-контакт владельца (профиль/группа) — только https и только max.ru: иначе кнопка
// «Открыть MAX» уведёт на чужой домен под видом канала.
if (maxProfileUrl) {
  checks++;
  if (!/^https:\/\/max\.ru\//i.test(maxProfileUrl)) {
    fail.push(`site-config: max_profile_url="${maxProfileUrl}" — нужен https://max.ru/…`);
  }
}

// ── 0. Источник copy.md ───────────────────────────────────────────────────
// Текст живёт либо в репозитории площадки (content/copy.md), либо в папке клиента
// (03-copy/copy.md). v7 сверяет H1 и лид именно с этим файлом — устаревшая копия
// здесь означает, что вёрстка и текст разъедутся молча.
const copyPath = (() => {
  const explicit = arg('copy');
  if (explicit) return resolve(explicit);
  const candidates = [
    join(site, 'content', 'copy.md'),
    join(root, '03-copy', 'copy.md'),
    resolve(dirname(site), '03-copy', 'copy.md'),
    resolve(site, '..', '03-copy', 'copy.md'),
  ];
  return candidates.find(existsSync) || candidates[0];
})();
if (!existsSync(copyPath)) {
  console.error(`site-gate: не найден copy.md (искал ${copyPath}). Передай --copy=<путь>.`);
  process.exit(1);
}

// ── 1. Стоп-слова из copy.md ──────────────────────────────────────────────
const copy = read(copyPath);
const section = copy.split('## Запрещённые формулировки')[1];
if (!section) {
  fail.push('copy.md: не найден раздел «Запрещённые формулировки» — источник стоп-слов пропал');
}
const head = (section || '').trim().split('\n\n')[0];
// Область действия берём из самого copy.md: «Ситуации» в меню — запрет на пункт меню,
// а не на слово в прозе («Достаточно ситуации и телефона» — разрешённая строка v7).
const banned = [...head.matchAll(/«([^»]{3,60})»([^,;.]{0,24})/g)]
  .map((m) => ({ phrase: m[1], scope: /в\s+меню/i.test(m[2]) ? 'menu' : 'text' }));
// слова, которые ловятся как корень, а не как точная фраза
const bannedStems = ['приёмщик', 'приемщик', 'заказ-наряд', 'мастер', 'под одной крышей'];
if (banned.length === 0) fail.push('copy.md: список запрещённых формулировок пуст — проверять нечего');

const stripComments = (html) => html.replace(/<!--[\s\S]*?-->/g, ' ');
const visibleRaw = (html) =>
  stripComments(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');
const visibleText = (html) => visibleRaw(html).toLowerCase();

const pages = arg('pages')
  ? arg('pages').split(',').map((p) => p.trim()).filter(Boolean)
  : [...new Set([
    ...(Array.isArray(cfg.index_pages) ? cfg.index_pages : []),
    'index.html', 'zapis.html', 'kuzov/index.html', 'order.html', 'privacy/index.html',
  ])];
for (const page of pages) {
  const path = join(site, page);
  if (!existsSync(path)) {
    fail.push(`${page}: файла нет`);
    continue;
  }
  const html = read(path);
  const structure = checkStructure(html, { page });
  checks += structure.checks;
  for (const e of structure.errors) fail.push(e);
  const pageDir = dirname(path);
  const text = visibleText(html);
  // Цитаты в <blockquote> — это чужой голос с площадкой и датой, а не текст сайта.
  // Стоп-слова (в т.ч. «мастер») проверяем в голосе сайта; иначе честная цитата
  // «в нескольких мастерских Ахтубинска» красит приёмку и провоцирует правку отзыва.
  const textWithoutQuotes = visibleText(html.replace(/<blockquote\b[\s\S]*?<\/blockquote>/gi, ' '));

  for (const word of bannedStems) {
    checks++;
    const n = textWithoutQuotes.split(word.toLowerCase()).length - 1;
    if (n > 0) fail.push(`${page}: «${word}» — ${n} вхождений в тексте`);
  }
  // Меню считаем отдельно: часть запретов в copy.md привязана к пунктам меню.
  const menuText = visibleText([...html.matchAll(/<(header|nav)\b[\s\S]*?<\/\1>/gi)].map((m) => m[0]).join(' '));
  for (const { phrase, scope } of banned) {
    checks++;
    const haystack = scope === 'menu' ? menuText : textWithoutQuotes;
    if (haystack.includes(phrase.toLowerCase())) {
      fail.push(`${page}: запрещённая формулировка «${phrase}»${scope === 'menu' ? ' в меню' : ''}`);
    }
  }

  // MAX: пока site-config.max_enabled = false, обещать канал нельзя ни в тексте, ни чипом.
  // Когда бота зарегистрируют, правило снимается правкой одного поля, а не правкой гейта.
  if (!maxAllowed) {
    checks++;
    const maxLinks = [...html.matchAll(/<a\b[^>]*href="[^"]*max\.ru[^"]*"[^>]*>/gi)];
    if (maxLinks.length) fail.push(`${page}: ${maxLinks.length} ссылок MAX, а канал не подключён (site-config.max_enabled=false)`);
    for (const m of html.matchAll(/<(a|button)\b[^>]*>([\s\S]{0,300}?)<\/\1>/gi)) {
      if (/MAX/i.test(m[2])) {
        checks++;
        fail.push(`${page}: MAX в кликабельном <${m[1].toLowerCase()}> — до запуска только неактивная заглушка`);
      }
    }
    // v7: не только ссылки — любое упоминание. «MAX скоро» на странице без MAX-бота
    // читается как обещание канала. Комментарии и скрипты не считаем: это не текст для человека.
    checks++;
    const maxMentions = [];
    for (const m of stripComments(html).replace(/<script[\s\S]*?<\/script>/gi, ' ').matchAll(/\bMAX\b/g)) maxMentions.push(m[0]);
    for (const m of html.matchAll(/\b(?:aria-label|alt|title)="([^"]*)"/gi)) {
      if (/\bMAX\b/i.test(m[1])) maxMentions.push(m[1]);
    }
    for (const m of html.matchAll(/\bdata-max\b/gi)) maxMentions.push('data-max');
    if (maxMentions.length) fail.push(`${page}: ${maxMentions.length} упоминаний MAX, а max_enabled=false — сначала регистрация бота`);
    for (const m of html.matchAll(/<span\b[^>]*aria-disabled="true"[^>]*role="link"[^>]*>([\s\S]{0,80}?)<\/span>/gi)) {
      if (/MAX/i.test(m[1])) {
        checks++;
        warn.push(`${page}: заглушка MAX объявлена role="link" без href — скринридер обещает ссылку, которой нет`);
      }
    }
  } else if (maxPlaceholder && !maxEnabled && !maxProfileUrl) {
    // Заглушка MAX: владелец ещё не дал бота/профиль. С v8 MAX — не кнопка первого экрана,
    // а выбор канала ответа в шаге 2 формы: без href, без data-max, без ссылки на max.ru.
    const plain = stripComments(html).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ');
    // Правило — про выбор канала В ФОРМЕ. На странице статуса заказа MAX — просто
    // ссылка в мессенджер (кнопка «скоро»), формы там нет: проверять нечего.
    const hasLeadForm = /id="lead-card"|id="lead"/.test(html);
    if (hasLeadForm && (/\bMAX\b/i.test(plain) || /data-max-choice/i.test(html))) {
      checks++;
      if (maxReady) fail.push('site-config: max_placeholder=true и max_ready=true — либо заглушка, либо готовый канал');
      // Область формы: выбор канала обязан жить внутри #lead, а не в первом экране.
      const leadAt = stripComments(html).search(/id="lead"/);
      const leadBlock = leadAt < 0 ? '' : stripComments(html).slice(leadAt, leadAt + 16000);
      const maxChoiceTags = [...leadBlock.matchAll(/<(?:button|input)\b[^>]*\bdata-max-choice="[^"]+"[^>]*>/gi)].map((m) => m[0]);
      if (!leadBlock) {
        fail.push(`${page}: max_placeholder=true, а секции #lead нет — выбор MAX негде проверить`);
      } else if (!maxChoiceTags.length) {
        fail.push(`${page}: max_placeholder=true, но выбора MAX в форме нет (data-max-choice внутри #lead)`);
      }
      // Видимая метка: у кнопки — её текст, у радиокнопки — текст объемлющего <label>.
      const radioLabels = [...leadBlock.matchAll(/<label\b[^>]*>([\s\S]{0,500}?)<\/label>/gi)]
        .filter((m) => /data-max-choice="[^"]+"/i.test(m[1]))
        .map((m) => m[1].replace(/<[^>]+>/g, ' '));
      const radioOk = radioLabels.some((t) => /\bMAX\b/i.test(t));
      const buttonOk = maxChoiceTags.filter((t) => /^<button/i.test(t)).every((t) => /\bMAX\b/i.test(t));
      if (maxChoiceTags.length && !radioOk && !buttonOk) {
        fail.push(`${page}: выбор MAX без видимой метки MAX — человек не поймёт, что выбирает`);
      }
      if (/<a\b[^>]*\bdata-max-choice/i.test(html)) {
        fail.push(`${page}: MAX оформлен ссылкой — до регистрации бота это выбор канала, а не дверь`);
      }
      // Порядок в документе: до формы выбора MAX быть не должно (в hero его убрали в v8).
      const maxAt = html.search(/data-max-choice/i);
      const leadMarkAt = html.search(/id="lead"/);
      if (maxAt >= 0 && leadMarkAt >= 0 && maxAt < leadMarkAt) {
        fail.push(`${page}: выбор MAX стоит до формы — в v8 он живёт только в шаге 2`);
      }
      if (/<a\b[^>]*href="[^"]*max\.ru/i.test(html)) fail.push(`${page}: заглушка MAX не должна вести на max.ru, пока канал не подключён`);
      if (/\bdata-max="[^"]*"/i.test(html)) fail.push(`${page}: заглушка MAX не должна иметь data-max — это не ссылка на канал`);
    }
  } else {
    if (maxEnabled && !maxBotUsername) {
      checks++;
      fail.push('site-config: max_enabled=true, а max_bot_username пуст — кнопка поведёт в никуда');
    }
    // MAX разрешён, но упоминание без рабочей ссылки — обещание канала без двери.
    checks++;
    const maxLinkTags = [...html.matchAll(/<a\b[^>]*href="[^"]*max\.ru[^"]*"[^>]*>/gi)].length;
    const outsideLinks = stripComments(html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<a\b[\s\S]{0,600}?<\/a>/gi, ' ');
    if (maxLinkTags === 0 && /\bMAX\b/.test(outsideLinks)) {
      fail.push(`${page}: MAX упомянут, но рабочей ссылки на канал нет — либо ссылка с data-max, либо ни слова о MAX`);
    }
    for (const tag of [...html.matchAll(/<a\b[^>]*href="[^"]*max\.ru[^"]*"[^>]*>/gi)].map((m) => m[0])) {
      checks++;
      const href = (tag.match(/href="([^"]*)"/) || [])[1] || '';
      if (!/\bdata-max="[a-z0-9-]{1,12}"/.test(tag)) fail.push(`${page}: ссылка MAX без data-max="src" — клик уйдёт как unknown`);
      if (!/^https:\/\/max\.ru\//i.test(href)) fail.push(`${page}: ссылка MAX не на max.ru (${href.slice(0, 60)})`);
      if (maxEnabled && maxBotUsername && href.includes('?start=') && !href.includes(`max.ru/${maxBotUsername}`)) {
        warn.push(`${page}: ссылка MAX (${href.slice(0, 60)}) не на бота ${maxBotUsername}`);
      }
      if (/[?&]text=/.test(href)) fail.push(`${page}: ссылка MAX с ?text= — ПДн в URL, текст только буфером обмена`);
    }
  }

  // ── 2. Локальные ссылки на файлы ────────────────────────────────────────
  const refs = new Set();
  // src на <a> — это не файл, а метка источника события (data-* в старых сборках): файлом её не считаем.
  for (const m of html.matchAll(/<([a-z][\w-]*)\b([^>]*)>/gi)) {
    const tag = m[1].toLowerCase();
    const attrs = m[2];
    for (const name of tag === 'a' ? ['href'] : ['src', 'href', 'poster']) {
      const v = new RegExp(`\\b${name}="([^"]+)"`).exec(attrs);
      if (v) refs.add(v[1]);
    }
  }
  for (const m of html.matchAll(/url\(['"]?([^'")]+)['"]?\)/g)) refs.add(m[1]);
  const css = html.match(/<link[^>]+href="([^"]+\.css)"/g) || [];
  for (const link of css) {
    const href = link.match(/href="([^"]+)"/)[1];
    const cssPath = resolve(dirname(join(site, page)), href);
    if (existsSync(cssPath)) {
      const cssDir = dirname(cssPath);
      for (const m of read(cssPath).matchAll(/url\(['"]?([^'")]+)['"]?\)/g)) {
        const u = m[1];
        if (!u || u.startsWith('http') || u.startsWith('data:')) continue;
        checks++;
        if (!existsSync(resolve(cssDir, u.split('#')[0]))) fail.push(`${page}: ${href} ссылается на отсутствующий ${u}`);
      }
    }
  }
  for (const ref of refs) {
    if (!ref || ref.startsWith('http') || ref.startsWith('//') || ref.startsWith('#')) continue;
    if (ref.startsWith('tel:') || ref.startsWith('mailto:') || ref.startsWith('data:')) continue;
    if (ref.startsWith('/api') || ref.includes('?')) continue;
    // Абсолютный путь («/kuzov/») — адрес прода от корня сайта, а не от папки страницы.
    // Раньше такие ссылки либо пропускались в режиме макета, либо падали в строгом
    // режиме: resolve(pageDir, '/kuzov/') даёт '/kuzov/' в корне файловой системы.
    const clean = ref.split('#')[0];
    checks++;
    const target = clean.startsWith('/')
      ? resolve(site, clean.replace(/^\/+/, ''))
      : resolve(pageDir, clean);
    if (!existsSync(target)) fail.push(`${page}: ссылка на несуществующий файл ${clean}`);
  }

  // ── 3. Мёртвые ассеты ───────────────────────────────────────────────────
  checks++;
  if (/(cert-[^"')\s]+)/.test(html)) fail.push(`${page}: ссылка на cert-* — сертификат истёк 27.04.2022, в прод не едет`);

  // ── 4. Индекс ───────────────────────────────────────────────────────────
  const noindex = hasNoindex(html);
  if (!isMock) {
    checks++;
    if (!noindex && !allowIndex) fail.push(`${page}: нет noindex, а site-config.index_allowed=false (прайс не подтверждён)`);
  }

  // ── 5. Структура для поиска ─────────────────────────────────────────────
  // У их сайта нет ни одного H1 на главной — наша дешёвая фора, и её надо удержать машинно.
  checks++;
  const h1 = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
  if (h1.length === 0) fail.push(`${page}: нет H1`);
  if (h1.length > 1) fail.push(`${page}: ${h1.length} H1 — должен быть один`);
  // Страницы-документы не продвигают город: у политики ПДн H1 про данные, а не про Волгоград.
  const copyH1Text = (() => {
    const heroSrc = (copy.split('## 1. Первый экран')[1] || '').split('\n## ')[0];
    return ((heroSrc.match(/^H1:\s*(.+)$/m) || [])[1] || '').trim();
  })();
  // Город в H1 — правило v6. Если маркетинг в v7 утвердил H1 без города (copy.md),
  // это решение текста, а не ошибка вёрстки: тогда молчим, иначе предупреждение врёт.
  const marketingDroppedCity = Boolean(copyH1Text) && !/волгоград/i.test(copyH1Text);
  if (h1.length === 1 && !/волгоград/i.test(h1[0]) && !marketingDroppedCity
      && !['zapis.html', 'order.html', 'privacy/index.html'].includes(page)) {
    warn.push(`${page}: в H1 нет города («${h1[0].slice(0, 60)}»)`);
  }

  // canonical: пока страница в noindex — предупреждение, после снятия — требование.
  // Ссылка должна быть абсолютной и указывать на саму страницу, иначе поиск склеит её с другой.
  if (!isMock) {
  checks++;
  // Разметку читает парсер (tools/lib/canonical.mjs): шаблон по строке находил
  // `rel=canonical` в комментарии, в строке JS и в чужом атрибуте `data-rel`.
  const canonicalHref = readCanonical(html);
  const issue = canonicalIssue(canonicalHref, page, base);
  if (issue === 'missing') {
    if (noindex && !allowIndex) warn.push(`${page}: нет canonical — станет провалом при index_allowed=true`);
    else fail.push(`${page}: нет canonical`);
  } else if (issue === 'base_invalid') {
    // Сюда попадаем, только если base_url сломали в обход проверки выше (--base).
    fail.push(canonicalProblemText(issue, { page, href: canonicalHref, base }));
  } else if (issue) {
    // relative / credentials / query / hash / path / host — все валят приёмку:
    // любая такая ссылка склеивает в поиске два разных адреса одной страницы.
    fail.push(canonicalProblemText(issue, { page, href: canonicalHref, base }));
  }
  }

  // ── 6. Телефон и цены ───────────────────────────────────────────────────
  if (page === 'index.html') {
    checks++;
    const tel = html.match(/href="tel:([^"]+)"/);
    if (!tel) fail.push(`${page}: нет ссылки tel: — телефон не кликается`);
    else if (!/^\+7\d{10}$/.test(tel[1])) fail.push(`${page}: tel:${tel[1]} — нужен международный вид +7XXXXXXXXXX`);
    checks++;
    if (!/ориентир/i.test(visibleText(html))) warn.push(`${page}: нет пометки «ориентировочно» у цен`);
  }

  // ── 7. Бюджет точек входа и каналов ─────────────────────────────────────
  // Смысл: телефон — путь, а не фон. Считаем по видимому тексту, а не глазами:
  // прошлая приёмка дала PASS странице с 12 tel-ссылками и семью «если неудобно — позвоните».
  // Бюджеты v7 заданы в site-config (4 / 6 / 2), а не в коде гейта: маркетинг меняет число,
  // не трогая приёмку. Одно условное вхождение номера в строке ошибки сети допускается.
  if (!['zapis.html', 'order.html', 'privacy/index.html'].includes(page)) {
    // Номер считаем по тексту с убранными разделителями внутри цифр: «8-937-085-48-88» → «89370854888».
    const phoneText = text.replace(/(\d)[\s\-().+]+(?=\d)/g, '$1');
    const numCount = (phoneText.split('89370854888').length - 1) + (phoneText.split('79370854888').length - 1);
    // Условная строка ошибки сети помечается data-error / role="alert" / классом *error.
    // Голый hidden не считаем: так скрыта ловушка и служебные шаги, а не ошибка.
    const hasErrorBlock = /data-error|data-state="error"|role="alert"|class="[^"]*error/i.test(html);
    checks++;
    const numBudget = Number(cfg.phone_text_max ?? 3);
    if (numCount > numBudget) {
      if (numCount === numBudget + 1 && hasErrorBlock) {
        warn.push(`${page}: номер в тексте ${numCount} при бюджете ${numBudget} — лишнее считаем условным (строка ошибки сети)`);
      } else {
        fail.push(`${page}: номер в видимом тексте ${numCount} раз, бюджет ${numBudget}`);
      }
    }

    checks++;
    // Считаем точки-приглашения («Позвоните:»), а не слово в прозе: copy-delta v7 §6
    // нормирует именно CTA (hero, строка под формой), а «…или позвоните» в тексте процесса
    // и transfer-лида — обычная речь. Все вхождения всё равно показываем предупреждением.
    const callsPrompts = (visibleRaw(html).match(/Позвоните(?=\s*[:!.,—–-]|$)/g) || []).length;
    const callsAny = (text.match(/позвоните/g) || []).length;
    const callsMax = Number(cfg.phone_calls_max ?? 2);
    if (callsPrompts > callsMax) fail.push(`${page}: «Позвоните» ${callsPrompts} раз (максимум ${callsMax}: hero и строка под формой) — это страховка, а не действие`);
    if (callsAny > callsPrompts) warn.push(`${page}: «позвоните» всего ${callsAny} (CTA ${callsPrompts}), остальное — в прозе; бюджет считает CTA`);

    checks++;
    const byPhone = (text.match(/по телефону/g) || []).length;
    if (byPhone > 1) {
      if (leadMode) fail.push(`${page}: «по телефону» ${byPhone} раз — в v7 формулировка убрана из текста (допустимо 0)`);
      else fail.push(`${page}: «по телефону» ${byPhone} раз (максимум 1)`);
    }

    // Каналы. Владелец 23.11: WhatsApp и Viber не нужны, только Telegram и MAX.
    for (const word of ['whatsapp', 'viber']) {
      checks++;
      if (text.includes(word)) fail.push(`${page}: «${word}» в тексте — канал запрещён владельцем`);
    }
    checks++;
    if (text.includes('telegram') && cfg.telegram_confirmed !== true) {
      fail.push(`${page}: «telegram» в тексте, а канал не подтверждён (site-config.telegram_confirmed != true)`);
    }

    // Каждая tel:-ссылка несёт src, иначе клик уходит в abs.events как unknown.
    const telTags = [...html.matchAll(/<a\b[^>]*href="tel:[^"]*"[^>]*>/g)].map((m) => m[0]);
    checks++;
    if (telTags.length === 0) fail.push(`${page}: нет ни одной tel:-ссылки`);
    // v7: 6 tel:-ссылок (шапка, hero, форма, контакты, панель, экран успеха). +1 условная в ошибке.
    checks++;
    const telMax = Number(cfg.tel_links_max ?? 6);
    if (telTags.length > telMax) {
      if (telTags.length === telMax + 1 && hasErrorBlock) {
        warn.push(`${page}: tel:-ссылок ${telTags.length} при бюджете ${telMax} — лишняя в скрытой строке ошибки сети`);
      } else {
        fail.push(`${page}: tel:-ссылок ${telTags.length}, бюджет ${telMax}`);
      }
    }
    for (const tag of telTags) {
      checks++;
      const label = (tag.match(/href="tel:[^"]*"/) || [''])[0];
      const bareSrc = (tag.match(/(?:^|\s)src="([^"]*)"/) || [])[1];
      if (bareSrc !== undefined) {
        fail.push(`${page}: ${label} — голый src="${bareSrc}" вместо data-tel="…": обработчик читает dataset, а не src`);
        continue;
      }
      const src = (tag.match(/\bdata-tel="([^"]*)"/) || [])[1]
        ?? (tag.match(/\bdata-phone-click="([^"]*)"/) || [])[1]
        ?? (tag.match(/\bdata-src="([^"]*)"/) || [])[1];
      if (src === undefined || src === '') {
        fail.push(`${page}: ${label} — нет src (data-tel/data-phone-click): клик не попадёт в abs.events`);
      } else if (!/^[a-z0-9-]{1,12}$/.test(src)) {
        fail.push(`${page}: ${label} — src="${src}" не проходит: только [a-z0-9-], до 12 знаков`);
      }
    }

    // WhatsApp запрещён владельцем 23.11: любая ссылка wa.me — провал, а не предупреждение.
    const waTags = [...html.matchAll(/<a\b[^>]*href="https?:\/\/(?:www\.)?wa\.me\/[^"]*"[^>]*>/gi)];
    checks++;
    if (waTags.length) fail.push(`${page}: ${waTags.length} ссылок wa.me — WhatsApp запрещён владельцем`);

    // Ссылка в клиентского бота — тоже точка входа: без data-tg событие придёт как messenger_click/unknown.
    const tgTags = [...html.matchAll(/<a\b[^>]*href="https?:\/\/t\.me\/[^"]*"[^>]*>/g)].map((m) => m[0]);
    for (const tag of tgTags) {
      checks++;
      const val = (tag.match(/\bdata-tg="([^"]*)"/) || [])[1];
      // copy-delta v7 §7.3: src у t.me-ссылок ≤ 32 знаков, только [a-z0-9-].
      if (val === undefined) fail.push(`${page}: t.me-ссылка без data-tg="src" — клик уйдёт как unknown`);
      else if (!/^[a-z0-9-]{1,32}$/.test(val)) fail.push(`${page}: data-tg="${val}" не проходит: только [a-z0-9-], до 32 знаков`);
    }
  }
}

// ── 1-й экран дословно из copy.md ─────────────────────────────────────────
// Трижды вёрстка разъезжалась со старой копией (30 стоп-слов, «Ситуации», MAX в лиде).
// Причина одна: сверяли подмножество. Проверяем два главных текста целиком.
{
  // --site=<другой каталог> раньше выключал сверку текста целиком; с явным --copy
  // сверяем всегда: иначе предпросмотр v8 проходил приёмку с чужим H1.
  if (!isMock || arg('copy')) {
  const heroSrc = (copy.split('## 1. Первый экран')[1] || '').split('\n## ')[0];
  const copyH1 = (heroSrc.match(/^H1:\s*(.+)$/m) || [])[1];
  const copyLead = (heroSrc.match(/^Подзаголовок:\s*(.+)$/m) || [])[1];
  const norm = (v) => v.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const indexHtml = read(join(site, 'index.html'));
  const h1Text = norm((indexHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
  const ledeText = norm((indexHtml.match(/<p class="hero__lede"[^>]*>([\s\S]*?)<\/p>/i) || [])[1] || '');

  checks++;
  if (!copyH1) fail.push('copy.md: не найден H1 первого экрана');
  else if (h1Text !== copyH1.trim()) fail.push(`index.html: H1 расходится с copy.md\n      в вёрстке: «${h1Text}»\n      в copy.md: «${copyH1.trim()}»`);

  checks++;
  if (!copyLead) fail.push('copy.md: не найден подзаголовок первого экрана');
  else if (ledeText !== copyLead.trim()) fail.push(`index.html: лид первого экрана расходится с copy.md\n      в вёрстке: «${ledeText}»\n      в copy.md: «${copyLead.trim()}»`);
  }
}

// ── 8. Форма v7: режим, поля, согласие, ПДн, запросы ──────────────────────
// Всё ниже — только когда на странице есть форма. У v6 формы нет: правила v6 остаются
// как были, а не «падают от того, что v7 ещё не собрана».
{
  const indexPath = join(site, 'index.html');
  const html = read(indexPath);
  const indexVisible = visibleText(html);
  const markup = stripComments(html);
  // Область формы: именно <form>, а не 20 000 знаков после якоря. Иначе карточки ситуаций
  // (у них тоже data-service-code — они подставляют услугу) считаются чипами и дают 12 вместо 6.
  const formBlock = (() => {
    const forms = [...markup.matchAll(/<form\b[\s\S]*?<\/form>/gi)].map((m) => m[0]);
    return forms.find((f) => /data-service-code=|name="website"|data-mode=/.test(f)) || forms[0] || '';
  })();
  // Якорь #lead: в нём живёт карточка формы и её data-mode (на <div>, не на <form>).
  const leadSection = (() => {
    const at = markup.search(/id="lead"/);
    if (at < 0) return formBlock;
    return markup.slice(at, at + 12000);
  })();
  const formSection = formBlock || leadSection;
  const formPresent = /data-service-code=/.test(html) || /id="lead"/.test(html) || /data-mode=/.test(html);

  // Скрипты, которые реально подключены страницей: form.js/motion.js. Лежащие рядом
  // app.js/chat.js от v4 не проверяем — они не грузятся и врут о текущем поведении.
  const scriptSrcs = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)]
    .map((m) => m[1]).filter((s) => !/^(https?:)?\/\//.test(s) && !s.startsWith('data:'));
  const scripts = scriptSrcs
    .map((s) => resolve(site, s.split(/[?#]/)[0].replace(/^\//, '')))
    .filter(existsSync)
    .map((p) => ({ path: p, name: basename(p), src: read(p) }));
  const jsText = scripts.map((s) => s.src).join('\n');
  const jsInline = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join('\n');

  if (formPresent && !leadMode) {
    checks++;
    fail.push('site-config: форма на странице есть, а lead_mode не задан — страница не знает, отправлять заявку или собирать текст');
  }
  if (leadMode && !['api', 'transfer'].includes(leadMode)) {
    checks++;
    fail.push(`site-config: lead_mode="${leadMode}" — допустимо только api или transfer`);
  }
  if (leadMode && leadMode !== 'transfer' && cfg.phone_text_max !== undefined && Number(cfg.phone_text_max) < 4) {
    warn.push(`site-config: phone_text_max=${cfg.phone_text_max}, а copy-delta v7 разрешает 4 вхождения номера`);
  }

  if (formPresent) {
    // Режим: api без адреса API на статическом хостинге — форма, которая стучится в пустоту.
    if (leadMode === 'api') {
      checks++;
      const apiEmpty = !apiBase || apiBase === '';
      if (apiEmpty && githubHost) {
        fail.push('site-config: lead_mode=api и пустой api_base при публикации на github.io — форма не должна указывать в несуществующий API');
      } else if (apiEmpty) {
        warn.push('site-config: lead_mode=api, api_base пуст — расчёт на same-origin /api/abs/v1 (нужен домен + прокси)');
      }
      if (apiBase) {
        checks++;
        const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(apiBase);
        if (!/^https:\/\//.test(apiBase) && !isLocal) {
          fail.push(`site-config: api_base="${apiBase}" — в публикацию только https, http допустим лишь для 127.0.0.1/localhost`);
        }
        if (isLocal) warn.push(`site-config: api_base="${apiBase}" — лабораторный адрес, в публикуемый предпросмотр не годится`);
      }
    }

    // Честность transfer: демо не имеет права показывать «принята» и номер.
    // Литералы допустимы только внутри api-блока (id="…api…"): он скрыт и включается
    // только в api-режиме. В остальной разметке — провал.
    const apiRegions = [];
    for (const m of markup.matchAll(/<div\b[^>]*\bid="[^"]*(?:api|api-only|done-api)[^"]*"[^>]*>/gi)) {
      const start = m.index;
      const tagRe = /<div\b[^>]*>|<\/div>/gi;
      tagRe.lastIndex = start;
      let depth = 0;
      let end = -1;
      let t;
      while ((t = tagRe.exec(markup))) {
        depth += t[0][1] === '/' ? -1 : 1;
        if (depth === 0) { end = t.index + t[0].length; break; }
      }
      if (end > 0) apiRegions.push([start, end, m[0]]);
    }
    const inApiBlock = (idx) => apiRegions.some(([s, e]) => idx >= s && idx < e);
    if (leadMode === 'transfer') {
      checks++;
      for (const literal of ['Заявка принята', 'Номер заявки']) {
        for (const m of markup.matchAll(new RegExp(literal, 'gi'))) {
          if (!inApiBlock(m.index)) {
            fail.push(`index.html (transfer): литерал «${literal}» вне api-блока — заявка не создаётся, успех имитировать нельзя`);
          }
        }
      }
      // api-блок, который видно в transfer, — та же ложь, только спрятанная хуже.
      for (const [s, e, openTag] of apiRegions) {
        checks++;
        if (!/\bhidden\b|aria-hidden="true"/i.test(openTag)) {
          fail.push(`index.html (transfer): api-блок виден (${openTag.slice(0, 60)}…) — добавь hidden`);
        }
        void s; void e;
      }
      checks++;
      if (!/демо-режим|заявка собрана|не отправлен/i.test(indexVisible)) {
        fail.push('index.html (transfer): нет честной плашки демо-режима («Заявка собрана, но ещё не отправлена» / «Демо-режим…»)');
      }
      checks++;
      if (/lead_no/i.test(jsInline) && !/leadMode\s*===\s*['"]api['"]/.test(jsInline)) {
        warn.push('index.html: lead_no в inline-скрипте без проверки режима — проверь, что номер не рисуется в transfer');
      }
    }

    // Поля формы: 6 чипов, согласие нужной версии, ссылка на политику, ловушка, режим в разметке.
    checks++;
    const chipCodes = [...formSection.matchAll(/data-service-code="([^"]*)"/g)].map((m) => m[1]);
    const EXPECTED_CODES = [
      'diag_suspension', 'to_engine_oil', 'tire_set_complect',
      'ac_refill', 'body_wing_repair_paint', 'dent_removal_up_to_3cm',
    ];
    if (chipCodes.length !== 6) fail.push(`index.html: чипов в форме ${chipCodes.length}, а по copy-delta v7 должно быть ровно 6`);
    const unknown = chipCodes.filter((c) => !EXPECTED_CODES.includes(c));
    const missing = EXPECTED_CODES.filter((c) => !chipCodes.includes(c));
    if (unknown.length) fail.push(`index.html: неизвестные service_code (${unknown.join(', ')}) — чип не свяжется с прайсом`);
    if (missing.length && chipCodes.length === 6) warn.push(`index.html: нет чипов ${missing.join(', ')}`);
    // Карточки ситуаций тоже несут data-service-code — это не ошибка, но их число полезно видеть:
    // если карточек не 6, они разойдутся с чипами и подставят в форму чужую услугу.
    const cardCodes = [...markup.matchAll(/data-service-code="([^"]*)"/g)].length - chipCodes.length;
    if (cardCodes > 0 && cardCodes !== chipCodes.length) {
      warn.push(`index.html: карточек ситуаций с service_code ${cardCodes}, чипов ${chipCodes.length} — проверь соответствие`);
    }

    checks++;
    if (!/site-consent-v2/.test(html) && !/site-consent-v2/.test(jsText)) {
      fail.push('index.html: нет версии согласия site-consent-v2 — сервер вернёт 422 consent=text_version_required');
    }
    checks++;
    const consentInput = formSection.match(/<input\b[^>]*name="consent[^"]*"[^>]*>/i);
    if (!consentInput) fail.push('index.html: нет чекбокса согласия внутри формы');
    else if (/\bchecked\b/i.test(consentInput[0])) fail.push('index.html: чекбокс согласия предустановлен — согласие должно быть явным');

    checks++;
    if (!/href="(?:\/|\.\.\/|)privacy\/"/.test(formSection)) {
      fail.push('index.html: в форме нет ссылки на /privacy/ — согласие без политики не считается');
    }

    checks++;
    const honeypot = [...formSection.matchAll(/<input\b[^>]*name="website"[^>]*>/gi)].map((m) => m[0]);
    if (!honeypot.length) fail.push('index.html: нет ловушки name="website" в форме — боты пойдут в базу');
    else if (!honeypot.some((tag) => /\bhidden\b|aria-hidden="true"|tabindex="-1"/i.test(tag))) {
      fail.push('index.html: ловушка website видна человеку — нужен hidden + tabindex="-1"');
    }

    checks++;
    // data-mode висит на карточке формы (#lead-card), а не на <form>: ищем в секции #lead.
    const modeAttr = leadSection.match(/\bdata-mode="([^"]*)"/);
    if (!modeAttr) fail.push('index.html: нет data-mode у формы — режим не виден ни CSS, ни тестам');
    // pending — законное переходное состояние: конфиг просит api, вёрстка ещё не знает,
    // отвечает ли API на этом контуре (v11 подтверждает режим запросом без ПДн).
    else if (leadMode && modeAttr[1] !== leadMode && modeAttr[1] !== 'pending') {
      warn.push(`index.html: data-mode="${modeAttr[1]}", а site-config.lead_mode="${leadMode}" — разметка и конфиг разошлись`);
    }

    // ПДн в URL: телефон, имя и текст заявки живут в POST-теле и буфере обмена, не в query.
    checks++;
    const piiSources = [{ name: 'index.html', src: html }, ...scripts];
    for (const { name, src } of piiSources) {
      for (const m of src.matchAll(/[?&]text=/g)) {
        const window = src.slice(m.index, m.index + 300);
        if (/\b(?:phone|tel|name|fullText|leadText|message)\b/i.test(window)) {
          fail.push(`${name}: «?text=» с телефоном/именем (${window.slice(0, 80)}…) — ПДн в URL`);
        }
      }
      for (const m of src.matchAll(/max\.ru\/:share/gi)) {
        const window = src.slice(m.index, m.index + 300);
        if (/\b(?:phone|tel|name)\b/i.test(window)) {
          fail.push(`${name}: max.ru/:share с телефоном/именем — query попадёт в историю и referrer`);
        }
      }
    }

    // Запросы к API из формы: в transfer их не должно быть вовсе. Статически проверяем,
    // что каждая строка с /lead, /event, /chat стоит под проверкой режима — иначе при
    // переключении конфига предпросмотр молча начинает слать ПДн на статический хостинг.
    // Проверка щадящая к стилю кода: режим можно проверять и у вызова, а не у fetch —
    // тогда смотрим все места вызова функции, в которой стоит запрос.
    checks++;
    if (!scripts.length) {
      warn.push('index.html: не найдено подключённых локальных скриптов — проверка запросов к /lead, /event, /chat пропущена');
    }
    // Режим должен быть именно условием, а не упоминанием: `const leadMode = 'transfer'`
    // в начале файла не защищает ни один запрос.
    const MODE_GUARD = /if\s*\([^)]*(?:\bleadMode\b|\bapiMode\b|\bisApi\b|\bcanUseApi\b|\bAPI_MODE\b)|(?:\bleadMode\b|\bapiMode\b|\bisApi\b|\bcanUseApi\b|\bAPI_MODE\b)\s*(?:===|!==|==|!=|\?|&&|\|\|)|return\s+(?:\bleadMode\b|\bisApi\b)|\bmode\s*(?:===|==|!==)\s*['"]api['"]/;
    const CALL_GUARD = MODE_GUARD;
    // Имя функции, в теле которой стоит запрос: идём назад по скобкам, а не по regex —
    // иначе «function () {» внутри setTimeout() выдаёт себя за функцию и гейт врёт.
    const nameBefore = (src, braceIdx) => {
      const head = src.slice(Math.max(0, braceIdx - 300), braceIdx);
      const m = head.match(/(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*$/)
        || head.match(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\s*)?\([^)]*\)\s*(?:=>)?\s*$/);
      return m ? m[1] : null;
    };
    const enclosingFn = (src, idx) => {
      let depth = 0;
      let hops = 0;
      for (let i = idx; i > 0 && hops < 6; i--) {
        const ch = src[i];
        if (ch === '}') depth++;
        else if (ch === '{') {
          if (depth === 0) {
            const name = nameBefore(src, i);
            if (name) return name;
            hops++;
          } else depth--;
        }
      }
      return null;
    };
    const callsGuarded = (src, name) => {
      if (!name) return false;
      const id = name.replace(/[$]/g, '\\$');
      const re = new RegExp(`(^|[^\\w$.])${id}\\s*\\(`, 'g');
      const declRe = new RegExp(`(?:function|const|let|var|new)\\s+${id}\\s*\\(`);
      let m;
      let sites = 0;
      let guarded = 0;
      while ((m = re.exec(src))) {
        const around = src.slice(Math.max(0, m.index - 14), m.index + m[0].length);
        if (declRe.test(around)) continue;
        sites++;
        if (CALL_GUARD.test(src.slice(Math.max(0, m.index - 320), m.index))) guarded++;
      }
      return sites > 0 && guarded === sites;
    };
    const endpointHits = [];
    for (const { name, src } of scripts) {
      for (const m of src.matchAll(/['"`][^'"`\s]*(?:\/lead|\/event|\/chat)\b[^'"`\s]*['"`]/g)) {
        // локальный модуль (import('./chat.js')) — это файл, а не endpoint API:
        // иначе динамический импорт модуля чата читается как запрос к /chat.
        if (/\.(?:m?js|css)['"`]$/.test(m[0]) || /^['"`]\.{1,2}\//.test(m[0])) continue;
        const before = src.slice(Math.max(0, m.index - 900), m.index);
        if (MODE_GUARD.test(before)) continue;
        if (callsGuarded(src, enclosingFn(src, m.index))) continue;
        const line = src.slice(0, m.index).split('\n').length;
        endpointHits.push(`${name}:${line} ${m[0].slice(0, 60)}`);
      }
      for (const m of src.matchAll(/navigator\.sendBeacon\s*\(/g)) {
        const window = src.slice(m.index, m.index + 400);
        if (/\b(?:phone|tel|name)\b/i.test(window) && /text=/.test(window)) {
          fail.push(`${name}: sendBeacon с телефоном/именем в query — ПДн уйдут даже без ожидания ответа`);
        }
      }
    }
    for (const hit of endpointHits) {
      fail.push(`index.html: запрос к API без проверки режима — ${hit}`);
    }
  } else if (leadMode) {
    checks++;
    fail.push('site-config: lead_mode задан, а формы на странице нет — конфиг обещает то, чего не собрано');
  }
}

// ── Манифест деплоя ───────────────────────────────────────────────────────
// Что именно уезжает на прод — список файлов, а не пересказ. Всё, что не в списке, на прод
// не едет: сканы сертификата, qa-скриншоты, макеты, архив прототипа, инструменты сборки,
// отчёты приёмки (reports/<версия>/ — скриншоты и JSON прогонов, они не часть сайта).
// Новый файл без пересборки манифеста = провал приёмки, чтобы «забыл добавить» не всплывало
// на хостинге.
const SHIP_EXCLUDE = ['qa/', 'reports/', 'design/', 'dist/', '.git/', '.git', 'tools/', 'content/', 'docs/', 'assets/docs/',
  'node_modules/', '.hermes.md', 'abs-prototype.zip', 'README.md', 'DEPLOY-MANIFEST.txt',
  'package.json', 'package-lock.json'];
// Манифест — свойство конкретного каталога сайта: в worktree он тоже нужен, иначе
// предпросмотр v8 уезжает без новых файлов (v8.css) и «--write-manifest» молчит.
if (!isMock || argv.includes('--write-manifest') || existsSync(join(site, 'DEPLOY-MANIFEST.txt'))) {
const manifestPath = join(site, 'DEPLOY-MANIFEST.txt');

const walk = (dir, out = []) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(site, full).split('\\').join('/') + (statSync(full).isDirectory() ? '/' : '');
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(rel);
  }
  return out;
};
const onDisk = walk(site)
  .filter((f) => !SHIP_EXCLUDE.some((x) => (x.endsWith('/') ? f.startsWith(x) : f === x)))
  .sort();

checks++;
for (const f of onDisk) {
  if (/(^|\/)cert-[^/]*$/.test(f)) fail.push(`манифест: ${f} — сертификат истёк, в прод не едет`);
}

if (argv.includes('--write-manifest')) {
  writeFileSync(manifestPath, onDisk.join('\n') + '\n');
  console.log(`манифест записан: ${onDisk.length} файлов → DEPLOY-MANIFEST.txt`);
} else if (!existsSync(manifestPath)) {
  if (!isMock) fail.push('нет DEPLOY-MANIFEST.txt — собери: node tools/site-gate.mjs --write-manifest');
} else {
  checks++;
  const listed = readFileSync(manifestPath, 'utf8').split('\n').map((x) => x.trim()).filter(Boolean);
  const missing = listed.filter((f) => !onDisk.includes(f));
  const extra = onDisk.filter((f) => !listed.includes(f));
  for (const f of missing) fail.push(`манифест: ${f} в списке, но файла нет`);
  for (const f of extra) fail.push(`манифест: ${f} не в списке — добавь или исключи, потом пересобери --write-manifest`);
  console.log(`манифест: ${listed.length} файлов, расхождений ${missing.length + extra.length}`);
}
}

// ── Отчёт ─────────────────────────────────────────────────────────────────
console.log(`site-gate: проверок ${checks}, страниц ${pages.length}, сайт ${relative(process.cwd(), site) || '.'}`);
console.log(`состояние: index_allowed=${allowIndex ? 'да' : 'нет'}, max_enabled=${maxEnabled ? 'да' : 'нет'}, ` +
  `max_profile_url=${maxProfileUrl ? 'задан' : '—'}, lead_mode=${leadMode || '—'}, ` +
  `api_base=${apiBase === null ? '—' : (apiBase || 'same-origin')}, base_url=${base || '—'}`);
console.log(`copy.md: ${relative(process.cwd(), copyPath) || copyPath}`);
if (warn.length) {
  console.log(`\nпредупреждения (${warn.length}):`);
  for (const w of warn) console.log(`  · ${w}`);
}
if (fail.length) {
  console.log(`\nНЕ ПРОЙДЕНО (${fail.length}):`);
  for (const f of fail) console.log(`  ✗ ${f}`);
  process.exit(1);
}
console.log('\nприёмка пройдена');
