// Сравнение «старый шаблон по строке» и «парсер» на одних и тех же строках.
// Запуск из корня сайта: node docs/evidence/2026-12-08-round4/parser-regressions.mjs
// Файл лежит в репозитории, чтобы вывод в parser-regressions.txt можно было перепроверить.
import { readCanonical, hasNoindex } from '../../../tools/lib/canonical.mjs';
import { sitemapXmlProblems, parseSitemap } from '../../../tools/lib/sitemap.mjs';

const BASE = 'https://abs.example';

// ── Прежняя реализация (как было в tools/lib/canonical.mjs до раунда 4) ──────
const oldStrip = (html) => html.replace(/<!--[\s\S]*?-->/g, '');
const oldReadCanonical = (html) => {
  let href = null;
  for (const m of oldStrip(html).matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\brel\s*=\s*["']?canonical["']?/i.test(tag)) continue;
    const h = tag.match(/\bhref\s*=\s*["']?([^"'\s>]+)/i);
    if (h) href = h[1];
  }
  return href;
};
const oldHasNoindex = (html) => {
  for (const m of oldStrip(html).matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\bname\s*=\s*["']?robots["']?/i.test(tag)) continue;
    if (/\bnoindex\b/i.test(tag)) return true;
  }
  return false;
};
// Прежний разбор карты — линейный проход по тегам без проверки синтаксиса XML.
const oldSitemapProblems = (raw) => {
  const problems = [];
  const stack = [];
  const text = raw.replace(/^\uFEFF/, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const tagRe = /<(\/?)([A-Za-z_][\w.:-]*)([^>]*?)(\/?)>/g;
  let m;
  while ((m = tagRe.exec(text))) {
    const [, closing, name, attrs, selfClose] = m;
    if (!closing) {
      if (attrs.trim() && !/^\s/.test(attrs)) problems.push(`свой разбор: <${name}> — атрибуты без пробела`);
      for (const q of ['"', "'"]) if ((attrs.split(q).length - 1) % 2 !== 0) problems.push(`свой разбор: <${name}> — кавычка не закрыта`);
      const node = { name };
      if (selfClose !== '/') stack.push(node);
      continue;
    }
    if (attrs.trim()) problems.push(`свой разбор: закрывающий тег </${name}${attrs}> с лишними символами`);
    const idx = stack.map((n) => n.name).lastIndexOf(name);
    if (idx === -1) problems.push(`свой разбор: лишний закрывающий тег </${name}>`);
    else stack.length = idx;
  }
  for (const n of stack) problems.push(`свой разбор: не закрыт <${n.name}>`);
  return problems;
};
const oldParseSitemap = (xml) =>
  [...oldStrip(xml).matchAll(/<url\b[^>]*>([\s\S]*?)<\/url>/gi)]
    .flatMap((u) => [...u[1].matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc>/gi)].map((l) => l[1].trim()));

const page = (body) => `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">${body}</head><body></body></html>`;
const show = (name, oldValue, newValue) =>
  console.log(`${name}\n  было:  ${oldValue}\n  стало: ${newValue}\n`);

// 1. data-rel / data-href
const dataRel = page(`<link rel="preconnect" data-rel="canonical" data-href="https://evil.example/stolen/">`);
show('canonical в чужом атрибуте (data-rel / data-href)',
  JSON.stringify(oldReadCanonical(dataRel)), JSON.stringify(readCanonical(dataRel)));

// 2. canonical в строке JS
const inJs = page(`<script>window.T = '<link rel="canonical" href="${BASE}/ceny/">';</script>`);
show('canonical внутри строки JavaScript',
  JSON.stringify(oldReadCanonical(inJs)), JSON.stringify(readCanonical(inJs)));

// 3. конфликтующие canonical
const conflict = page(`<link rel="canonical" href="${BASE}/ceny/"><link rel="canonical" href="${BASE}/kuzov/">`);
show('два разных canonical (старое брало последний молча)',
  JSON.stringify(oldReadCanonical(conflict)),
  `${JSON.stringify(readCanonical(conflict))} + отдельная проблема в аудите, если адреса разные`);

// 4. noindex в постороннем атрибуте
const foreign = page(`<meta name="robots" content="index, follow" data-note="noindex">`);
show('noindex в постороннем атрибуте', oldHasNoindex(foreign), hasNoindex(foreign));

// 5. закрывающий тег со слешем
const sm = `${BASE}/`;
const slash = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${sm}</loc></url>\n</urlset/>\n`;
show('закрывающий тег карты со слешем </urlset/>',
  JSON.stringify(oldSitemapProblems(slash)), JSON.stringify(sitemapXmlProblems(slash)));

// 6. DTD и внешняя сущность
const dtd = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE urlset [<!ENTITY stolen SYSTEM "file:///etc/passwd">]>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>&stolen;</loc></url>\n</urlset>\n`;
show('DTD с внешней сущностью (содержимое файла читать нельзя)',
  JSON.stringify(oldSitemapProblems(dtd)), JSON.stringify(sitemapXmlProblems(dtd)));

// 7. разница не в списке адресов, а в том, что поломка не была замечена
console.log('битая карта </urlset/> — список адресов:');
console.log('  было:  ' + JSON.stringify(oldParseSitemap(slash)) + ', проблем: 0 (поломка не замечена)');
console.log('  стало: ' + JSON.stringify(parseSitemap(slash)) + ', проблем: ' + sitemapXmlProblems(slash).length);
