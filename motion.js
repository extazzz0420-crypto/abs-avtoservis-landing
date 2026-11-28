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
