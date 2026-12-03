/* Ползунок масштаба статической карты в блоке контактов.
   Подложка — заранее отрендеренные PNG-уровни (map-abs-z{13..16}-{360,720}.{avif,webp}),
   поэтому зум работает без внешних API, ключей и сетевых запросов к картографиям:
   меняется только src/srcset выбранного уровня. Рамка у всех уровней одна, точка
   в центре — при смене масштаба маркер остаётся на месте.

   Без JS ползунок остаётся скрытым (в разметке hidden), карта показывает уровень
   по умолчанию: страница не ломается. */

(() => {
  const fig = document.querySelector('.ct__map');
  if (!fig) return;

  const range = fig.querySelector('.ct__map-zoom-range');
  const out = fig.querySelector('.ct__map-zoom-out');
  const img = fig.querySelector('#ct-map-img');
  const layers = [...fig.querySelectorAll('source[data-map]')];
  if (!range || !img) return;

  const NAMES = { 13: 'Район', 14: 'Кварталы', 15: 'Улицы', 16: 'Дома' };
  // База картинок — рядом с самим map-zoom.js, а не с текущей страницей:
  // на /diagnostika/ относительный assets/img превратился бы в /diagnostika/assets/img.
  const script = document.currentScript;
  const imageBase = new URL('assets/img/', script ? script.src : document.baseURI);
  const file = (z, kind) => new URL(`map-abs-z${z}-${kind.includes('mobile') ? 360 : 720}.${kind.split('-')[0]}`, imageBase).href;
  const clamp = (z) => Math.min(16, Math.max(13, z));
  // Уровни старта: на десктопе «Кварталы», на телефоне «Улицы» — на узком экране
  // район виден и так, а подписи улиц иначе слишком мелкие.
  const startDesktop = clamp(Number(fig.dataset.zoom) || 16);
  const startMobile = clamp(Number(fig.dataset.zoomMobile) || startDesktop);
  // Chrome восстанавливает значение range после перезагрузки — берём уровень из
  // разметки, иначе ползунок может показать «Дома», а карта остаться на «Кварталах».
  let current = matchMedia('(max-width: 600px)').matches ? startMobile : startDesktop;
  let prefetched = false;

  const apply = (z) => {
    current = z;
    layers.forEach((s) => { s.srcset = file(z, s.dataset.map); });
    img.src = file(z, 'webp-desktop');
    img.srcset = img.src;
    range.value = String(z);
    range.setAttribute('aria-valuetext', NAMES[z] || String(z));
    if (out) out.value = NAMES[z] || '';
  };

  const show = (z) => {
    if (z === current) return;
    img.classList.add('is-swapping');
    apply(z);
  };

  // Первая загрузка нового уровня — с мягким проявлением, без «прыжка» пустого блока.
  img.addEventListener('load', () => img.classList.remove('is-swapping'));

  // Остальные уровни догружаем один раз после первого действия: дальше зум мгновенный.
  const prefetch = () => {
    if (prefetched) return;
    prefetched = true;
    [13, 14, 15, 16].forEach((z) => {
      if (z === current) return;
      const pic = new Image();
      pic.src = file(z, matchMedia('(max-width: 600px)').matches ? 'webp-mobile' : 'webp-desktop');
    });
  };

  range.addEventListener('input', () => {
    show(Number(range.value));
    prefetch();
  });

  // Ползунок нужен только работающему JS: без него карта показывает уровень из разметки.
  apply(current);
  const box = range.closest('.ct__map-zoom');
  if (box) box.hidden = false;
})();
