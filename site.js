/* АБС-Автосервис — поведение сайта «Цех».
   Без зависимостей. Всё работает без JS, кроме сметы, формы и помощника. */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const doc = document.documentElement;
  const PREVIEW = doc.dataset.preview === '1';
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const money = (n) => new Intl.NumberFormat('ru-RU').format(Number(n)) + '\u00a0₽';
  const plural = (n, one, few, many) => { const a = n % 10, b = n % 100; if (a === 1 && b !== 11) return one; if (a >= 2 && a <= 4 && (b < 10 || b >= 20)) return few; return many; };
  const digits = (s) => String(s || '').replace(/\D/g, '');

  /* ── Шапка ─────────────────────────────────────────────────────────── */
  const hdr = $('.hdr');
  if (hdr) {
    const onScroll = () => hdr.classList.toggle('is-scrolled', window.scrollY > 6);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  /* ── Мобильное меню ────────────────────────────────────────────────── */
  const burger = $('[data-menu-toggle]');
  const mnav = $('[data-menu]');
  if (burger && mnav) {
    const setOpen = (open) => {
      burger.setAttribute('aria-expanded', String(open));
      mnav.classList.toggle('is-open', open);
      mnav.hidden = !open;
      document.body.classList.toggle('is-locked', open);
    };
    mnav.hidden = true;
    burger.addEventListener('click', () => setOpen(burger.getAttribute('aria-expanded') !== 'true'));
    $$('a', mnav).forEach((a) => a.addEventListener('click', () => setOpen(false)));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && burger.getAttribute('aria-expanded') === 'true') {
        setOpen(false);
        burger.focus();
      }
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 900 && burger.getAttribute('aria-expanded') === 'true') setOpen(false);
    });
  }

  /* ── Появление блоков ──────────────────────────────────────────────── */
  $$('.sec-head, .sits, .kz > div, .trust > div, .steps, .contacts > *, .faq, .lead-box > *')
    .forEach((el) => { if (!el.hasAttribute('data-reveal')) el.setAttribute('data-reveal', ''); });
  const reveals = $$('[data-reveal]');
  if (reveals.length && !reduceMotion) doc.classList.add('motion');
  if (reveals.length) {
    if (reduceMotion || !('IntersectionObserver' in window)) {
      reveals.forEach((el) => el.classList.add('is-in'));
    } else {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-in');
            io.unobserve(entry.target);
          }
        });
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
      reveals.forEach((el) => io.observe(el));
    }
  }

  /* ── Данные прайса ─────────────────────────────────────────────────── */
  let PRICES = null;
  try {
    const node = $('#abs-prices');
    if (node) PRICES = JSON.parse(node.textContent);
  } catch (e) {
    PRICES = null;
  }

  /* ── Смета ─────────────────────────────────────────────────────────── */
  const estRoot = $('[data-est]');
  if (estRoot && PRICES && Array.isArray(PRICES.categories)) {
    const catsBox = $('[data-est-cats]', estRoot);
    const listBox = $('[data-est-list]', estRoot);
    const totalBox = $('[data-est-total]', estRoot);
    const countBox = $('[data-est-count]', estRoot);
    const emptyBox = $('[data-est-empty]', estRoot);
    const sendBtn = $('[data-est-send]', estRoot);
    const selected = new Map();

    PRICES.categories.forEach((cat, ci) => {
      const det = document.createElement('details');
      det.className = 'cat';
      if (ci === 0) det.open = true;
      const summary = document.createElement('summary');
      summary.innerHTML = `${cat.category}<span class="cat__count">${cat.items.length} работ</span>`;
      det.append(summary);

      const body = document.createElement('div');
      body.className = 'cat__body';
      cat.items.forEach((item) => {
        const id = 'est-' + item.code;
        const label = document.createElement('label');
        label.className = 'chk';
        label.setAttribute('for', id);
        const note = item.note ? `<span class="chk__n">${item.note}</span>` : '';
        label.innerHTML = `<input type="checkbox" id="${id}" value="${item.code}"><span>${item.title}${note}</span><span class="chk__p">${item.price_from ? 'от ' : ''}${money(item.price)}</span>`;
        const input = $('input', label);
        input.addEventListener('change', () => {
          if (input.checked) selected.set(item.code, item);
          else selected.delete(item.code);
          renderEst();
        });
        body.append(label);
      });
      det.append(body);
      catsBox.append(det);
    });

    function renderEst() {
      listBox.innerHTML = '';
      let sum = 0;
      selected.forEach((item) => {
        sum += Number(item.price) || 0;
        const row = document.createElement('div');
        row.className = 'est__item';
        row.innerHTML = `<span>${item.title}${item.note ? ' · ' + item.note : ''}</span><b>${money(item.price)}</b>`;
        listBox.append(row);
      });
      emptyBox.hidden = selected.size > 0;
      listBox.hidden = selected.size === 0;
      countBox.textContent = selected.size ? `${selected.size} ${plural(selected.size, 'работа', 'работы', 'работ')}` : 'ничего не выбрано';
      totalBox.textContent = selected.size ? 'от ' + money(sum) : '—';
      sendBtn.disabled = selected.size === 0;
    }

    sendBtn?.addEventListener('click', () => {
      if (!selected.size) return;
      const names = Array.from(selected.values()).map((i) => `${i.title}${i.note ? ' (' + i.note + ')' : ''} — от ${money(i.price)}`).join('\n');
      const select = $('#lead-service');
      const comment = $('#lead-comment');
      if (select) {
        const opt = Array.from(select.options).find((o) => o.value === 'Смета с сайта');
        if (opt) select.value = opt.value;
      }
      if (comment && !comment.value.trim()) comment.value = 'Из сметы:\n' + names;
      const target = $('#zapis');
      if (target) {
        history.replaceState(null, '', '#zapis');
        target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
        setTimeout(() => $('#lead-name')?.focus({ preventScroll: true }), reduceMotion ? 0 : 500);
      }
    });
  }

  /* ── Ситуации → форма ──────────────────────────────────────────────── */
  $$('[data-situation]').forEach((el) => {
    el.addEventListener('click', () => {
      const service = el.dataset.situation || '';
      const title = el.dataset.title || service;
      const price = el.dataset.price || '';
      const select = $('#lead-service');
      if (select && service) {
        const opt = Array.from(select.options).find((o) => o.value === service);
        if (opt) select.value = service;
      }
      const comment = $('#lead-comment');
      if (comment) comment.value = `Интересует: ${title}${price ? ' — ' + price : ''}.`;
    });
  });

  /* ── Форма заявки ──────────────────────────────────────────────────── */
  const form = $('#lead-form');
  if (form) {
    const phone = $('#lead-phone');
    const msg = $('[data-form-msg]', form);
    const done = $('#lead-done');
    const summary = $('#lead-summary');
    const submit = $('[data-submit]', form);
    const consent = $('#lead-consent');

    const showMsg = (text) => {
      if (!msg) return;
      msg.textContent = text;
      msg.hidden = !text;
    };

    phone?.addEventListener('blur', () => {
      const d = digits(phone.value);
      if (d.length === 11 && (d[0] === '7' || d[0] === '8')) {
        phone.value = `+7 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9, 11)}`;
      }
    });

    const fail = (text, field) => {
      showMsg(text);
      field?.focus();
      return false;
    };

    submit?.addEventListener('click', (e) => {
      e.preventDefault();
      showMsg('');
      const name = $('#lead-name')?.value.trim() || '';
      const tel = digits(phone?.value);
      const service = $('#lead-service')?.value || '';
      if (name.length < 2) return fail('Как к вам обращаться? Имя — две буквы или больше.', $('#lead-name'));
      if (tel.length < 10) return fail('Проверьте номер: нужно 10 цифр после +7 или 8.', phone);
      if (!consent?.checked) return fail('Нужно согласие на обработку персональных данных.', consent);
      if (!service) return fail('Выберите, что нужно сделать.', $('#lead-service'));

      const car = $('#lead-car')?.value.trim() || '';
      const time = $('#lead-time')?.value.trim() || '';
      const comment = $('#lead-comment')?.value.trim() || '';
      const line = [`Услуга: ${service}`, car ? `Авто: ${car}` : '', time ? `Удобно: ${time}` : '', comment ? `Комментарий: ${comment}` : '', `Телефон: ${phone.value.trim()}`].filter(Boolean).join(' · ');

      if (summary) summary.textContent = line;

      if (PREVIEW) {
        if (done) {
          done.hidden = false;
          const badge = $('[data-done-badge]', done);
          const title = $('[data-done-title]', done);
          const text = $('[data-done-text]', done);
          if (badge) badge.textContent = 'Демонстрация';
          if (title) title.textContent = 'Заявка не отправлена';
          if (text) text.textContent = 'Это прототип: форма проверена, но данные никуда не уходят. В рабочей версии заявка придёт мастеру, и он перезвонит.';
        }
        form.hidden = true;
        done?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
        done?.focus?.({ preventScroll: true });
        return;
      }

      submit.disabled = true;
      submit.textContent = 'Отправляем…';
      fetch((window.ABS_API_BASE || '/api/abs/v1').replace(/\/+$/, '') + '/lead', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          kind: 'booking', phone: phone.value.trim(), service, car, name,
          wish_time: time, comment, page: location.pathname.slice(0, 300),
          consent: { pd: true, ads: false, text_version: 'abs-2026-12' },
        }),
      }).then(async (r) => {
        const json = await r.json().catch(() => null);
        if (!r.ok || !json || json.ok !== true) throw new Error('rejected');
        if (done) {
          done.hidden = false;
          const badge = $('[data-done-badge]', done);
          const title = $('[data-done-title]', done);
          const text = $('[data-done-text]', done);
          if (badge) badge.textContent = 'Готово';
          if (title) title.textContent = 'Заявка отправлена';
          if (text) text.textContent = 'Мастер свяжется с вами, чтобы согласовать время. Если удобнее — позвоните сами.';
        }
        form.hidden = true;
        done?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
      }).catch(() => {
        showMsg('Не удалось отправить. Позвоните: 8-937-085-48-88 — или попробуйте ещё раз.');
      }).finally(() => {
        submit.disabled = false;
        submit.textContent = 'Отправить заявку';
      });
    });

    $('[data-form-again]')?.addEventListener('click', () => {
      form.reset();
      form.hidden = false;
      if (done) done.hidden = true;
      showMsg('');
      phone?.focus();
    });
  }

  /* ── Помощник ──────────────────────────────────────────────────────── */
  const asst = $('[data-asst]');
  if (asst) {
    const log = $('[data-asst-log]', asst);
    const input = $('#asst-input', asst);
    const send = $('[data-asst-send]', asst);

    const priceOf = (code) => {
      if (!PRICES) return null;
      for (const cat of PRICES.categories) {
        const hit = cat.items.find((i) => i.code === code);
        if (hit) return hit;
      }
      return null;
    };
    const p = (code) => {
      const item = priceOf(code);
      return item ? `${item.title}${item.note ? ' (' + item.note + ')' : ''} — ${item.price_from ? 'от ' : ''}${money(item.price)}` : '';
    };

    const answers = [
      { k: ['масл', 'то', 'техобслуж', 'фильтр', 'свеч'], a: `Плановое ТО — это работа по прайсу, без стоимости запчастей и расходников: ${p('to_engine_oil')}; салонный и воздушный фильтры — по ${p('to_air_filter').split('— ')[1]}. Можно привезти свои запчасти. Скажите модель и пробег — подскажем объём при записи.` },
      { k: ['тормоз', 'колодк', 'диск', 'скрип', 'биен'], a: `Тормоза смотрим и считаем до работ: ${p('susp_brake_pads')}, ${p('susp_brake_disc')}, проточка диска — ${p('brake_disc_turning_with_removal').split('— ')[1]}. Точную сумму назовём после осмотра.` },
      { k: ['подвеск', 'стук', 'гул', 'амортизатор', 'стойк', 'втулк'], a: `Начните с диагностики подвески — ${p('diag_suspension')}. Дальше по результату: ${p('susp_front_shock_absorber')}, ${p('susp_stabilizer_link')}. Сумму согласуем до работ.` },
      { k: ['сход', 'развал', 'тянет', 'резин', 'колес'], a: `Сход-развал на стенде HUNTER: ${p('shod_razval_one_axle_sedan')} — одна ось, ${p('shod_razval_two_axles_sedan').split('— ')[1]} — две оси (седан). Если тянет в сторону — сначала диагностика подвески.` },
      { k: ['кузов', 'дтп', 'покрас', 'крыл', 'бампер', 'двер'], a: `Кузовной ремонт — по договору: сроки и гарантия фиксируются в документе. Ориентиры: ${p('body_wing_repair_paint')}, ${p('body_bumper_paint_install')}. Точная сумма — после осмотра.` },
      { k: ['вмятин', 'вмят'], a: `Удаление вмятин без покраски: до 3 см — ${p('dent_removal_up_to_3cm').split('— ')[1]}, до 5 см — ${p('dent_removal_up_to_5cm').split('— ')[1]}. Без демонтажа деталей.` },
      { k: ['кондиционер', 'кондей', 'холод', 'фреон', 'климат'], a: `Кондиционеры — на станции GRUN BAUM. Заправка — ${p('ac_refill').split('— ')[1]} плюс фреон. Если не холодит — сначала диагностика, потом согласуем работы.` },
      { k: ['шин', 'колес', 'баланс', 'порез', 'латка'], a: `Шиномонтаж: комплект — ${p('tire_set_complect').split('— ')[1]} (снятие, монтаж, балансировка). Латка на снятом колесе — ${p('tire_patch_on_removed_wheel').split('— ')[1]}, боковой порез — ${p('tire_side_cut_repair').split('— ')[1]}.` },
      { k: ['цена', 'стоим', 'сколько', 'прайс', 'дорого'], a: 'Все 47 позиций — в разделе «Цены». Цены указаны за работу, без запчастей и расходников; точную сумму называем после осмотра и не меняем без согласия.' },
      { k: ['запис', 'время', 'когда', 'свобод', 'сегодня'], a: 'Приём по записи, ежедневно с 8:00 до 20:00. Оставьте заявку или позвоните 8-937-085-48-88 — согласуем удобное время.' },
      { k: ['адрес', 'где', 'находит', 'добрат', 'карт'], a: 'Волгоград, ул. Полоненко, 15Б (Дзержинский район, пос. Ангарский). Ориентир — вывеска «АБС-Автосервис», вход со стороны улицы.' },
      { k: ['гарант', 'договор', 'срок'], a: 'По кузовному ремонту сроки и гарантия фиксируются в договоре. По остальным работам условия и сроки обсуждаем при записи — без обещаний, которых не сможем выполнить.' },
      { k: ['запчаст', 'детал', 'свои'], a: 'Можно привезти свои запчасти. На запчасти мы не делаем накрутку — заказываем по каталогам. Стоимость запчастей в цены работ не входит.' },
    ];

    const reply = (text) => {
      const row = document.createElement('div');
      row.className = 'asst__msg asst__msg--bot';
      row.textContent = text;
      log.append(row);
      log.scrollTop = log.scrollHeight;
    };
    const ask = (text) => {
      const q = String(text || '').trim();
      if (!q) return;
      const me = document.createElement('div');
      me.className = 'asst__msg asst__msg--me';
      me.textContent = q;
      log.append(me);
      log.scrollTop = log.scrollHeight;
      const low = q.toLowerCase();
      const hit = answers.find((a) => a.k.some((k) => low.includes(k)));
      setTimeout(() => {
        reply(hit ? hit.a : 'Пока не понял вопрос. Проще позвонить мастеру: 8-937-085-48-88 — или выберите один из вариантов выше. Я отвечаю по прайсу и фактам сервиса.');
      }, reduceMotion ? 0 : 320);
      if (input) input.value = '';
    };

    $$('[data-q]', asst).forEach((chip) => chip.addEventListener('click', () => ask(chip.dataset.q)));
    send?.addEventListener('click', (e) => { e.preventDefault(); ask(input?.value); });
    input?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ask(input.value); } });
  }

  /* ── Год в подвале ─────────────────────────────────────────────────── */
  $$('[data-year]').forEach((el) => { el.textContent = String(new Date().getFullYear()); });
})();
