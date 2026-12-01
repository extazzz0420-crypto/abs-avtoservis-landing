/* АБС-Автосервис — подключение чата на главной.
 *
 * Почему отдельный файл: главная v12 собирается form.js + motion.js, а app.js
 * (где раньше жили показ виджета и ленивый импорт chat.js) в неё не подключён.
 * Здесь только то, что относится к чату, — без заявки, событий и старого кода:
 *   1) виджет появляется после прокрутки и уступает место форме заявки;
 *   2) chat.js грузится по первому клику, страница без него работает как раньше.
 * Своих запросов к API не делает: всё внутри chat.js.
 */
(() => {
  'use strict';

  const widget = document.getElementById('chat-widget');
  const toggle = document.getElementById('chat-toggle');
  if (!widget || !toggle) return;

  /* ── 1. Появление ─────────────────────────────────────────────────────
     Показываем после 55 % первого экрана и прячем над формами: у формы
     главное действие — заявка, а не переписка. */
  const formCards = ['lead-card', 'estimate']
    .map((id) => document.getElementById(id))
    .filter(Boolean);

  const setVisible = (on) => {
    widget.classList.toggle('is-visible', on);
    // Если человек дошёл до формы с открытой панелью — закрываем её,
    // иначе диалог висит поверх полей карточки.
    if (!on && toggle.getAttribute('aria-expanded') === 'true') toggle.click();
  };

  let wasVisible = null;
  const reveal = () => {
    const pastFold = window.scrollY > window.innerHeight * 0.55;
    const overForm = formCards.some((node) => {
      const rect = node.getBoundingClientRect();
      return rect.top < window.innerHeight * 0.85 && rect.bottom > window.innerHeight * 0.15;
    });
    const next = pastFold && !overForm;
    if (next === wasVisible) return;
    wasVisible = next;
    setVisible(next);
  };

  window.addEventListener('scroll', reveal, { passive: true });
  window.addEventListener('resize', reveal);
  reveal();

  /* ── 2. Ленивая инициализация ─────────────────────────────────────────
     chat.js вешает свой обработчик уже после первого клика, поэтому здесь
     первый клик превращается в загрузку, а дальнейшие события отдаём модулю. */
  let initialized = false;
  let loading = null;
  const label = toggle.textContent.trim();

  const resetToggle = () => {
    toggle.disabled = false;
    toggle.removeAttribute('aria-busy');
    toggle.textContent = label;
  };

  toggle.addEventListener('click', async () => {
    if (initialized) return;
    if (toggle.getAttribute('aria-expanded') === 'true') return;

    toggle.disabled = true;
    toggle.setAttribute('aria-busy', 'true');
    toggle.textContent = 'Открываем чат…';

    try {
      if (!loading) loading = import('./chat.js?v=4');
      const { initChat } = await loading;
      initChat();
      initialized = true;
      resetToggle();
      // Модуль отрисовался — открываем панель тем же кликом, что и раньше.
      toggle.click();
    } catch {
      loading = null;
      resetToggle();
      toggle.textContent = 'Чат недоступен — позвоните 8-937-085-48-88';
    }
  });
})();
