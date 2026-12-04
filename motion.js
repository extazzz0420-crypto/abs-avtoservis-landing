/* АБС-Автосервис — движение v10 «Точный сервис».
   Один движок: CSS-переходы + IntersectionObserver. Без scroll-обработчиков.
   Правило: без JS и при prefers-reduced-motion страница показывает полную
   статичную композицию — ничто важное не остаётся скрытым. */
(function () {
  'use strict';
  if (window.__absMotion) return;
  window.__absMotion = true;

  var D = document;
  var root = D.documentElement;
  root.classList.add('js');

  var reduce = false;
  try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { reduce = false; }

  var revealAll = function () {
    var nodes = D.querySelectorAll('.reveal');
    for (var i = 0; i < nodes.length; i++) nodes[i].classList.add('is-in');
    root.classList.add('hero-ready');
    var sheet = D.querySelector('.sheet');
    if (sheet) sheet.classList.add('is-lit');
    var cases = D.querySelectorAll('[data-case]');
    for (var k = 0; k < cases.length; k++) cases[k].classList.add('is-in');
  };

  var once = function (el, cls, threshold) {
    if (!('IntersectionObserver' in window)) { el.classList.add(cls); return; }
    var io = new IntersectionObserver(function (list) {
      for (var i = 0; i < list.length; i++) {
        if (!list[i].isIntersecting) continue;
        el.classList.add(cls);
        io.disconnect();
        return;
      }
    }, { threshold: threshold || 0.15, rootMargin: '0px 0px -4% 0px' });
    io.observe(el);
  };

  try {
    if (reduce) {
      revealAll();
    } else {
      /* Первая сцена: текст, прибор и «калибровочный проход» стартуют одним кадром. */
      /* Класс ставим на <html>, а не на секцию: у .hero гейт проверяет состав классов. */
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { root.classList.add('hero-ready'); });
      });

      var sheet = D.querySelector('.sheet');
      if (sheet) once(sheet, 'is-lit', 0.2);

      if ('IntersectionObserver' in window) {
        var io = new IntersectionObserver(function (list) {
          for (var i = 0; i < list.length; i++) {
            if (!list[i].isIntersecting) continue;
            list[i].target.classList.add('is-in');
            io.unobserve(list[i].target);
          }
        }, { threshold: 0.12, rootMargin: '0px 0px -5% 0px' });
        var items = D.querySelectorAll('.reveal');
        for (var j = 0; j < items.length; j++) io.observe(items[j]);

        var cases = D.querySelectorAll('[data-case]');
        for (var c = 0; c < cases.length; c++) once(cases[c], 'is-in', 0.25);
      } else {
        revealAll();
      }

      /* Страховка: если наблюдатель не сработал, видимое в первом экране показываем сами. */
      window.setTimeout(function () {
        var rest = D.querySelectorAll('.reveal:not(.is-in)');
        for (var i = 0; i < rest.length; i++) {
          if (rest[i].getBoundingClientRect().top < window.innerHeight * 1.1) rest[i].classList.add('is-in');
        }
      }, 1600);
    }
  } catch (err) {
    revealAll();
  }

  /* Мобильная панель: появляется после ухода главного действия и уступает место форме.
     У формы она не только уезжает transform'ом, но и становится inert: иначе скрытые
     «Заявка/Позвонить» остаются в Tab-порядке. Следим за самой карточкой формы
     (#lead-card), а не за всей секцией #lead: на /kuzov/ заголовок секции стоит выше
     первого экрана, и по секции панель не включалась ни на одной прокрутке. */
  try {
    var bar = D.getElementById('mbar') || D.getElementById('bar');
    var cta = D.getElementById('hero-cta') || D.getElementById('tg-hero');
    var lead = D.getElementById('lead-card') || D.getElementById('lead');
    var passed = false;
    var atLead = false;
    var mq = window.matchMedia('(max-width: 900px)');
    var sync = function () {
      var on = passed && mq.matches && !atLead;
      D.body.classList.toggle('at-lead', atLead);
      if (!bar) return;
      bar.classList.toggle('is-on', on);
      D.body.classList.toggle('has-mbar', on);
      if (on) bar.removeAttribute('inert');
      else bar.setAttribute('inert', '');
    };
    if (bar && cta) {
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(function (e) { passed = !e[0].isIntersecting; sync(); }, { threshold: 0 }).observe(cta);
      }
      if (mq.addEventListener) mq.addEventListener('change', sync);
      else if (mq.addListener) mq.addListener(sync);
    }

    /* Пока форма в кадре, панель не закрывает поля и не держит фокус. */
    if (lead && 'IntersectionObserver' in window) {
      new IntersectionObserver(function (e) {
        atLead = e[0].isIntersecting;
        sync();
      }, { threshold: 0.02 }).observe(lead);
    } else if (lead) {
      atLead = false;
    }
    sync();
  } catch (e) { /* панель — не критичный путь: кнопки в потоке остаются */ }
})();

/* ── Мобильное меню разделов (≤900 px) ─────────────────────────────────────
   Почему здесь: motion.js уже подключён на всех страницах сайта. Отдельный
   файл — ещё один запрос рядом с первым экраном, а кнопка меню без своего
   скрипта была бы мёртвой, поэтому её скрывает <noscript>-стиль в шапке.
   Панель — модальный слой: фон не прокручивается, Tab ходит только по
   шторке, Escape и клик вне шторки возвращают фокус на бургер. */
(function () {
  'use strict';
  var D = document;
  var btn = D.querySelector('.mnav__btn');
  var panel = D.getElementById('mnav');
  if (!btn || !panel) return;

  var sheet = panel.querySelector('.mnav__sheet');
  var hd = D.querySelector('.hd');
  var root = D.documentElement;
  var mq = window.matchMedia('(max-width: 900px)');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var opened = false;
  var hideTimer = 0;

  /* Длительность должна совпадать с transition в v21.css: при reduced motion
     шторка без анимации, иначе она «висит» 240 мс после aria-expanded=false. */
  function hideDelay() { return reduce.matches ? 0 : 240; }

  /* Шапка липкая и меняет высоту между 320 и 900: низ считаем перед каждым
     открытием, иначе на 320 шторка заезжает под шапку или оставляет щель. */
  function placePanel() {
    var top = hd ? Math.round(hd.getBoundingClientRect().bottom) : 64;
    panel.style.setProperty('--mnav-top', Math.max(0, top) + 'px');
  }

  function focusables() {
    var list = sheet.querySelectorAll(
      'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    var out = [];
    /* Бургер — единственное средство закрытия, поэтому он в том же круге Tab:
       иначе клавиатура могла выйти из меню только по Escape. */
    if (btn.offsetWidth > 0 || btn.offsetHeight > 0) out.push(btn);
    for (var i = 0; i < list.length; i++) {
      if (list[i].offsetWidth > 0 || list[i].offsetHeight > 0) out.push(list[i]);
    }
    return out;
  }

  function openPanel() {
    if (opened) return;
    opened = true;
    window.clearTimeout(hideTimer);
    placePanel();
    panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    root.classList.add('nav-open');
    /* Кадр между hidden и is-on: без него transition не увидит начало. */
    window.requestAnimationFrame(function () {
      if (opened) panel.classList.add('is-on');
    });
    var first = sheet.querySelector('a[href]') || focusables()[0];
    if (first) first.focus({ preventScroll: true });
  }

  function closePanel(restoreFocus) {
    if (!opened) return;
    opened = false;
    window.clearTimeout(hideTimer);
    panel.classList.remove('is-on');
    btn.setAttribute('aria-expanded', 'false');
    root.classList.remove('nav-open');
    hideTimer = window.setTimeout(function () {
      if (!opened) panel.hidden = true;
    }, hideDelay());
    if (restoreFocus) btn.focus({ preventScroll: true });
  }

  btn.addEventListener('click', function (event) {
    event.preventDefault();
    event.stopPropagation();
    if (opened) closePanel(true);
    else openPanel();
  });

  /* Ссылка закрывает меню без возврата фокуса: человек уходит в раздел,
     а фокус ставит сам раздел (для #lead — первое поле формы). */
  panel.addEventListener('click', function (event) {
    var target = event.target;
    if (!target.closest) return;
    if (target.closest('a')) { closePanel(false); return; }
    if (target.closest('[data-mnav-close]')) { closePanel(true); return; }
    if (!target.closest('.mnav__sheet')) closePanel(true);
  });

  /* Клик по шапке (логотип, номер) — это тоже «вне панели»: сначала закрываем
     меню, затем браузер выполняет переход. */
  D.addEventListener('click', function (event) {
    if (!opened || !event.target.closest) return;
    if (event.target.closest('.mnav__sheet') || event.target.closest('.mnav__btn')) return;
    closePanel(true);
  });

  D.addEventListener('keydown', function (event) {
    if (!opened) return;
    if (event.key === 'Escape' || event.key === 'Esc') {
      event.preventDefault();
      closePanel(true);
      return;
    }
    if (event.key !== 'Tab') return;
    var items = focusables();
    if (items.length < 2) return;
    var first = items[0];
    var last = items[items.length - 1];
    var active = D.activeElement;
    if (event.shiftKey && (active === first || !sheet.contains(active))) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && (active === last || !sheet.contains(active))) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  });

  /* На десктопе меню не нужно: панель закрываем, бургер прячется сам. */
  var onViewportChange = function () {
    if (opened && !mq.matches) closePanel(false);
    else if (opened) placePanel();
  };
  if (mq.addEventListener) mq.addEventListener('change', onViewportChange);
  else if (mq.addListener) mq.addListener(onViewportChange);
  window.addEventListener('resize', function () {
    if (opened) placePanel();
  }, { passive: true });
  window.addEventListener('orientationchange', function () {
    if (opened) placePanel();
  });
})();
