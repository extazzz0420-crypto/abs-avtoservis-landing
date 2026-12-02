// html-structure.mjs — проверка структуры HTML без браузера.
//
// Зачем: незакрытый <div> браузер «лечит» сам — следующий блок уезжает
// внутрь чужой сетки. Текст и ссылки при этом целы, site-gate молчит,
// а вёрстка ломается только на части ширин. Здесь считается стек тегов
// и проверяются ключевые вложения, чтобы такой дефект падал до публикации.
//
// Экспорт: checkStructure(html, { page }) -> { checks, errors }

const VOID = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
]);
// Теги с необязательным закрывающим: браузер закрывает их сам.
const OPTIONAL = new Set(['p', 'li', 'dt', 'dd', 'tr', 'td', 'th', 'option', 'optgroup']);

const CLASS_RE = /\bclass\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i;
const ID_RE = /\bid\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i;

function attrs(raw) {
  const c = raw.match(CLASS_RE);
  const i = raw.match(ID_RE);
  return {
    cls: c ? (c[2] ?? c[3] ?? c[4] ?? '').trim() : '',
    id: i ? (i[2] ?? i[3] ?? i[4] ?? '') : '',
  };
}

export function checkStructure(html, opts = {}) {
  const page = opts.page || 'html';
  const errors = [];
  let checks = 0;

  // Вырезаем комментарии и содержимое script/style, сохраняя переводы строк.
  const src = html
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, (m) => m.replace(/[^\n]/g, ' '));

  const stack = [];
  const ids = new Map();
  const all = [];
  const lineAt = (idx) => src.slice(0, idx).split('\n').length;

  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  let m;
  while ((m = tagRe.exec(src))) {
    const raw = m[0];
    const name = m[1].toLowerCase();
    const rest = m[2] || '';
    const line = lineAt(m.index);
    const closing = raw.startsWith('</');
    const self = /\/\s*>$/.test(raw);

    if (!closing) {
      const { cls, id } = attrs(rest);
      const node = { name, cls, id, line, children: [] };
      all.push(node);
      if (id) {
        if (ids.has(id)) errors.push(`${page}:${line}: id="${id}" повторяется (первый раз на строке ${ids.get(id)})`);
        else ids.set(id, line);
      }
      const parent = stack[stack.length - 1];
      if (parent) {
        parent.children.push(node);
        node.parent = parent;
      }
      if (!VOID.has(name) && !self) stack.push(node);
      continue;
    }

    // Закрывающий тег: ищем совпадение в стеке.
    checks++;
    let hit = -1;
    for (let k = stack.length - 1; k >= 0; k--) {
      if (stack[k].name === name) { hit = k; break; }
    }
    if (hit === -1) {
      if (!OPTIONAL.has(name)) errors.push(`${page}:${line}: </${name}> без открывающего тега`);
      continue;
    }
    const unclosed = stack.slice(hit + 1);
    const hard = unclosed.filter((n) => !OPTIONAL.has(n.name));
    if (hard.length) {
      const names = hard.map((n) => `<${n.name}${n.cls ? ' class="' + n.cls + '"' : ''}> (строка ${n.line})`).join(', ');
      errors.push(`${page}:${line}: </${name}> закрывает ${names} — тег не закрыт вовремя`);
    }
    stack.length = hit;
  }

  const left = stack.filter((n) => !OPTIONAL.has(n.name));
  if (left.length) {
    errors.push(
      `${page}: не закрыты теги: ` +
        left.map((n) => `<${n.name}${n.cls ? ' class="' + n.cls + '"' : ''}> (строка ${n.line})`).join(', ')
    );
  }

  // Ключевые вложения: их перестановка ломает сетку, но не текст.
  const byClass = (cls) => all.filter((n) => n.cls.split(/\s+/).includes(cls));
  const parentOf = (node) => node.parent || null;

  if (page === 'index.html') {
    checks++;
    const grid = byClass('hero__grid')[0];
    const facts = byClass('facts')[0];
    if (grid && facts && parentOf(facts) === grid) {
      errors.push('index.html: .facts лежит внутри .hero__grid — полоса фактов уедет в колонку');
    }
    checks++;
    if (grid) {
      const names = grid.children.map((n) => n.cls);
      if (!names.some((c) => c.includes('hero__copy')) || !names.some((c) => c.includes('sheet'))) {
        errors.push(`index.html: в .hero__grid нет пары .hero__copy + .sheet (найдено: ${names.join(' | ') || 'пусто'})`);
      }
    }
  }

  if (byClass('leadsec').length) {
    checks++;
    const head = byClass('leadsec__head')[0];
    const tips = byClass('tips')[0];
    if (head && tips && parentOf(tips) === head) {
      errors.push(`${page}: .tips лежит внутри .leadsec__head — форма уедет под длинный список`);
    }
    checks++;
    const form = all.find((n) => n.id === 'lead-form');
    if (!form) errors.push(`${page}: нет формы #lead-form`);
  }

  return { checks, errors };
}
