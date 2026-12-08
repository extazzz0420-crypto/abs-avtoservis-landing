/* ABS FLAGSHIP — интерфейс главной.
   Без зависимостей. Всё, что здесь есть, — прогрессивное улучшение:
   без JS страница читается, зоны и прайс видны, форма объясняет демо-режим. */

import { ZONES } from './flagship-zones.js';
import { answerFor, QUICK_QUESTIONS } from './flagship-assistant.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const digits = (s) => String(s || '').replace(/\D/g, '');
const preview = document.documentElement.dataset.preview === '1';

/* ── шапка ──────────────────────────────────────────────────────────── */
function initHeader() {
  const header = $('[data-header]') || $('.hd');
  if (!header) return;
  const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 24);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Мобильное меню — нативный <details>: закрываем после выбора раздела,
  // иначе панель остаётся открытой поверх страницы.
  const menu = header.querySelector('.hd__menu');
  if (menu) {
    menu.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => { menu.open = false; }));
    document.addEventListener('click', (e) => {
      if (menu.open && !menu.contains(e.target)) menu.open = false;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary')?.focus(); }
    });
  }
}

/* ── появление секций ───────────────────────────────────────────────── */
function initReveals() {
  const items = $$('.sec-head, .sit, .anchor, .pcat, .proof-item, .quote, .step, .lead__copy, .bot, .kz__fig');
  if (!items.length) return;
  items.forEach((el) => el.classList.add('reveal'));
  if (reduced || !('IntersectionObserver' in window)) {
    items.forEach((el) => el.classList.add('is-revealed'));
    return;
  }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add('is-revealed');
      io.unobserve(e.target);
    }
  }, { rootMargin: '0px 0px -10% 0px', threshold: 0.08 });
  items.forEach((el) => io.observe(el));
}

/* ── карта зон ──────────────────────────────────────────────────────── */
const zoneButtons = () => $$('button[data-zone]');

function openZone(zone, { scroll = false } = {}) {
  if (!ZONES[zone]) return;
  $$('.zone').forEach((d) => { d.open = d.id === `zone-${zone}`; });
  zoneButtons().forEach((b) => {
    const on = b.dataset.zone === zone;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  $$('.map-dot').forEach((d) => {
    const on = d.getAttribute('href') === `#zone-${zone}`;
    d.classList.toggle('is-active', on);
    if (on) d.setAttribute('aria-current', 'true');
    else d.removeAttribute('aria-current');
  });
  window.dispatchEvent(new CustomEvent('abs:zone-select', { detail: { zone } }));
  if (scroll) {
    document.getElementById('map')?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }
}

function initZones() {
  zoneButtons().forEach((btn) => {
    btn.addEventListener('click', () => openZone(btn.dataset.zone, { scroll: true }));
  });
  $$('.map-dot').forEach((dot) => {
    dot.addEventListener('click', () => {
      const zone = dot.getAttribute('href')?.replace('#zone-', '');
      if (zone) openZone(zone);
    });
  });
  window.addEventListener('abs:zone', (e) => {
    const zone = e.detail?.zone;
    if (zone) openZone(zone, { scroll: false });
  });
  const map = {
    'Двигатель и ТО': 'ТО и тормоза',
    'Подвеска': 'Стук и ходовая',
    'Тормоза': 'ТО и тормоза',
    'Колёса': 'Шины и сход-развал',
    'Кузов': 'Кузов после ДТП',
    'Климат': 'Кондиционер',
  };
  $$('[data-zone-lead]').forEach((link) => {
    link.addEventListener('click', () => prefillSituation(map[link.dataset.zoneLead] || link.dataset.zoneLead));
  });
  const open = $('.zone[open]')?.id?.replace('zone-', '');
  if (open) {
    zoneButtons().forEach((b) => {
      const on = b.dataset.zone === open;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }
}

/* ── форма ──────────────────────────────────────────────────────────── */
function prefillSituation(value) {
  if (!value) return;
  const form = $('#lead-form');
  if (!form) return;
  const radios = $$('input[name="situation"]', form);
  let matched = false;
  radios.forEach((r) => {
    const on = r.value === value;
    r.checked = on;
    if (on) matched = true;
  });
  const free = $('#lead-service', form);
  if (!matched && free) free.value = value;
  form.classList.remove('is-step2');
  const step1 = $('[data-step="1"]', form);
  const step2 = $('[data-step="2"]', form);
  if (step1) step1.hidden = false;
  if (step2) step2.hidden = true;
  const status = $('#lead-status', form);
  if (status) status.textContent = '';
}

function initLeadForm() {
  const form = $('#lead-form');
  if (!form) return;
  const step1 = $('[data-step="1"]', form);
  const step2 = $('[data-step="2"]', form);
  const next = $('[data-next]', form);
  const back = $('[data-back]', form);
  const submit = $('[data-submit]', form);
  const status = $('#lead-status', form);
  const done = $('#lead-done', form);
  const summary = $('#lead-summary', form);
  const phone = $('#lead-phone', form);
  const consent = $('#lead-consent', form);
  const inds = $$('.step-ind', form);

  const say = (text, bad = false) => {
    if (!status) return;
    status.textContent = text;
    status.classList.toggle('is-error', bad);
  };
  const toStep = (n) => {
    form.classList.toggle('is-step2', n === 2);
    if (step1) step1.hidden = n !== 1;
    if (step2) step2.hidden = n !== 2;
    inds.forEach((el, i) => el.classList.toggle('is-on', i + 1 === n));
    say('');
  };
  const situation = () => {
    const checked = $('input[name="situation"]:checked', form);
    const free = ($('#lead-service', form)?.value || '').trim();
    return checked?.value || free;
  };

  if (document.documentElement.classList.contains('js')) toStep(1);

  next?.addEventListener('click', () => {
    if (!situation()) { say('Выберите ситуацию или коротко опишите работу — без этого не перейти дальше.', true); return; }
    toStep(2);
    phone?.focus({ preventScroll: true });
  });
  back?.addEventListener('click', () => toStep(1));

  $$('input[name="situation"]', form).forEach((r) => {
    r.addEventListener('change', () => say(''));
  });

  submit?.addEventListener('click', () => {
    const sit = situation();
    if (!sit) { toStep(1); say('Выберите ситуацию или коротко опишите работу.', true); return; }
    const tel = digits(phone?.value);
    if (tel.length < 10) { say('Проверьте российский номер — 10 цифр после +7 или 8.', true); phone?.focus(); return; }
    if (!consent?.checked) { say('Нужно согласие на обработку данных.', true); consent?.focus(); return; }
    const car = ($('#lead-car', form)?.value || '').trim();
    const time = ($('#lead-time', form)?.value || '').trim();
    const name = ($('#lead-name', form)?.value || '').trim();
    if (summary) {
      summary.textContent = [
        `Ситуация: ${sit}`,
        car ? `Автомобиль: ${car}` : '',
        time ? `Когда удобно: ${time}` : '',
        name ? `Имя: ${name}` : '',
        `Телефон: ${phone.value.trim()}`,
      ].filter(Boolean).join(' · ');
    }
    if (done) {
      done.hidden = false;
      done.focus?.({ preventScroll: true });
    }
    if (step1) step1.hidden = true;
    if (step2) step2.hidden = true;
    say('');
    if (!preview) submitProduction({ sit, car, time, name });
  });

  function submitProduction(data) {
    fetch((window.ABS_API_BASE || '/api/abs/v1').replace(/\/+$/, '') + '/lead', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        kind: 'booking', phone: phone.value.trim(), service: data.sit, car: data.car,
        name: data.name, wish_time: data.time, page: location.pathname.slice(0, 300),
        consent: { pd: true, ads: false, text_version: 'flagship-2026-12' },
      }),
    }).then(async (r) => {
      const json = await r.json().catch(() => null);
      if (!r.ok || !json || json.ok !== true) throw new Error('lead_rejected');
      if (done) done.querySelector('[data-done-title]').textContent = 'Заявка отправлена';
      if (summary) summary.textContent = 'Согласуем время и уточним детали — в Telegram или звонком.';
    }).catch(() => {
      if (done) done.hidden = true;
      toStep(2);
      say('Не удалось отправить. Повторите или позвоните: 8-937-085-48-88.', true);
    });
  }

  $('[data-lead-again]', form)?.addEventListener('click', () => {
    form.reset();
    if (done) done.hidden = true;
    toStep(1);
    form.querySelector('input[name="situation"]')?.focus({ preventScroll: true });
  });

  $('[data-copy-lead]', form)?.addEventListener('click', async (e) => {
    const text = `Заявка с сайта · АБС-Автосервис\n${summary?.textContent || ''}\nПрошу подтвердить время.`;
    try {
      await navigator.clipboard.writeText(text);
      e.currentTarget.textContent = 'Скопировано';
    } catch {
      e.currentTarget.textContent = 'Выделите текст вручную';
    }
  });

  $$('[data-situation]').forEach((el) => {
    el.addEventListener('click', () => prefillSituation(el.dataset.situation));
  });
}

/* ── помощник ───────────────────────────────────────────────────────── */
function initAssistant() {
  const root = $('#bot');
  const form = $('#bot-form');
  const log = $('#bot-log');
  if (!root || !form || !log) return;
  const input = $('#bot-input', form);
  let busy = false;

  const add = (who, text, extra = null) => {
    const row = document.createElement('div');
    row.className = `bot__msg bot__msg--${who}`;
    const bubble = document.createElement('p');
    bubble.className = 'bot__bubble';
    bubble.textContent = text;
    row.append(bubble);
    if (extra?.cta) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bot__cta';
      btn.textContent = extra.cta;
      btn.addEventListener('click', () => {
        if (extra.zone) {
          openZone(extra.zone, { scroll: true });
        } else if (extra.form) {
          document.getElementById('lead')?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
        } else if (extra.tel) {
          location.href = 'tel:+79370854888';
        }
      });
      row.append(btn);
    }
    log.append(row);
    log.scrollTop = log.scrollHeight;
  };

  const ask = (text) => {
    const q = String(text || '').trim();
    if (!q || busy) return;
    busy = true;
    add('user', q);
    const typing = document.createElement('div');
    typing.className = 'bot__msg bot__msg--bot is-typing';
    typing.innerHTML = '<p class="bot__bubble"><span></span><span></span><span></span></p>';
    log.append(typing);
    log.scrollTop = log.scrollHeight;
    setTimeout(() => {
      typing.remove();
      const a = answerFor(q);
      add('bot', a.text, a);
      busy = false;
    }, reduced ? 60 : 420);
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value;
    input.value = '';
    ask(v);
  });
  $('[data-bot-send]', form)?.addEventListener('click', (e) => {
    e.preventDefault();
    const v = input.value;
    input.value = '';
    ask(v);
  });
  $$('[data-question]', root).forEach((btn) => {
    btn.addEventListener('click', () => ask(btn.dataset.question));
  });
  if (!$$('[data-question]', root).length) {
    QUICK_QUESTIONS.forEach((q) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bot__q';
      btn.dataset.question = q;
      btn.textContent = q;
      btn.addEventListener('click', () => ask(q));
      $('.bot__qs', root)?.append(btn);
    });
  }
}

/* ── запуск ─────────────────────────────────────────────────────────── */
initHeader();
initReveals();
initZones();
initLeadForm();
initAssistant();
