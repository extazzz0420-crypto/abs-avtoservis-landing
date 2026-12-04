/* АБС-Автосервис — подключение чата на главной.
 *
 * Почему отдельный файл: главная v12 собирается form.js + motion.js, а app.js
 * (где раньше жили показ виджета и ленивый импорт chat.js) в неё не подключён.
 * Здесь только то, что относится к чату, — без заявки, событий и старого кода:
 *   1) виджет появляется после прокрутки и уступает место форме заявки;
 *   2) chat.js грузится по первому клику в любой вход, страница без него
 *      работает как раньше;
 *   3) клик по hero, блоку «разговор» и чипу-примеру открывает панель и уходит
 *      в chat.js одним вызовом openChatEntry — без перещёлкивания кнопки.
 * Своих запросов к API не делает: всё внутри chat.js.
 */
(() => {
  'use strict';

  const widget = document.getElementById('chat-widget');
  const toggle = document.getElementById('chat-toggle');
  if (!widget || !toggle) return;

  /* ── 1. Появление ─────────────────────────────────────────────────────
     Показываем после 55 % первого экрана и только когда форма заявки осталась
     выше: у формы главное действие — заявка, а не переписка. Вход в разговор
     на первом экране и в блоке «Что случилось?» живёт отдельно и от этой
     кнопки не зависит. */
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
    // Пока панель открыта, кнопка скрыта через display:none и её прямоугольник
    // нулевой: пересчёт «карточка заявки выше кнопки» по нулевому rect даёт
    // false и закрывал бы чат на каждом остаточном кадре прокрутки — человек
    // тапал кнопку, а панель мгновенно гасла. Видимость вернём после закрытия.
    if (widget.classList.contains('is-open')) return;
    const pastFold = window.scrollY > window.innerHeight * 0.55;
    // Кнопка — не второй главный CTA: она появляется только после того, как
    // карточка заявки ушла выше, и не накрывает ни форму, ни строки ситуаций,
    // ни блок «разговор». До формы в чат ведут hero и блок.
    const toggleRect = toggle.getBoundingClientRect();
    const pastForm = formCards.every((node) => node.getBoundingClientRect().bottom < toggleRect.top);
    const next = pastFold && pastForm;
    if (next === wasVisible) return;
    wasVisible = next;
    setVisible(next);
  };

  window.addEventListener('scroll', reveal, { passive: true });
  window.addEventListener('resize', reveal);
  reveal();

  /* ── 2. Ленивая инициализация ─────────────────────────────────────────
     chat.js вешает свои обработчики только после первого клика, поэтому
     загрузка и initChat живут здесь, а поведение открытия — в модуле. */
  let initialized = false;
  let loading = null;

  const ensureChat = () => {
    if (!loading) {
      // initChat теперь асинхронный (читает api_base из site-config.json).
      // Ждём инициализацию: иначе openChatEntry вызывается, пока ui ещё null,
      // и панель не открывается (поймано на живом домене 04.12).
      loading = import('./chat.js?v=4785b356f7').then(async (mod) => {
        if (!initialized) {
          await mod.initChat();
          initialized = true;
        }
        return mod;
      });
      // Неудачная загрузка не должна залипнуть навсегда: следующий клик повторит.
      loading.catch(() => {
        loading = null;
        initialized = false;
      });
    }
    return loading;
  };

  /* ── 3. Своя кнопка: открытие и закрытие как раньше ───────────────────
     Первый клик — загрузка модуля и тот же клик по кнопке, дальше событие
     обрабатывает chat.js (открыть/закрыть). */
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
      await ensureChat();
      resetToggle();
      // Модуль готов — открываем панель тем же кликом, что и раньше.
      toggle.click();
    } catch {
      resetToggle();
      toggle.textContent = 'Чат недоступен — позвоните 8-937-085-48-88';
    }
  });

  /* ── 4. Входы hero / блок «разговор» / чипы ───────────────────────────
     Клик перехватываем до инициализации: грузим модуль, затем одним вызовом
     openChatEntry(source, preset) открываем панель, синхронизируем
     aria-expanded и — для чипа — сразу отправляем его текст сообщением.

     Почему не toggle.click(): у входа свой источник в метрике (hero/block/slug)
     и своё действие — чип отправляет вопрос, а не просто открывает панель.
     Правило видимости кнопки при этом не трогается: входы работают и на
     первом экране, где плавающая кнопка ещё скрыта. */
  const onEntryClick = async (event) => {
    if (!event.target || typeof event.target.closest !== 'function') return;

    const chip = event.target.closest('[data-chat-preset]');
    const door = chip || event.target.closest('[data-chat-open]');
    if (!door) return;

    const preset = chip ? chip.getAttribute('data-chat-preset') || '' : '';
    const source = chip ? preset : door.getAttribute('data-chat-open') || 'block';

    try {
      const mod = await ensureChat();
      mod.openChatEntry(source, preset);
    } catch {
      // Модуль не загрузился: страница остаётся рабочей, телефон — в форме
      // заявки и в шапке. Пустую панель не показываем.
    }
  };

  document.addEventListener('click', (event) => {
    void onEntryClick(event);
  });
})();
