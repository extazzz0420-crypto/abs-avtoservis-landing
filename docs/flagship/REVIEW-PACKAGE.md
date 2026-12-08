# ABS FLAGSHIP — пакет на визуальную приёмку

Статус: **ожидает GPT/Sol-приёмки**. Действующий permit не подтверждён, поэтому Sol не вызывался; `review-proof.py` не запускался, `done` не ставился. Материалы готовы к одному вызову.

## Что смотреть
Ветка `site/abs-flagship`, HEAD `8281800` (код `40e718b` + правки `ffe36e0`, `8281800`).
Ссылки: [ветка](https://github.com/extazzz0420-crypto/abs-avtoservis-landing/tree/site/abs-flagship) · [REPORT](https://github.com/extazzz0420-crypto/abs-avtoservis-landing/blob/site/abs-flagship/docs/flagship/REPORT.md).

## Минимальный пакет (читать по порядку)
1. `docs/flagship/evidence/desktop-fold-1440.png` — первый экран desktop.
2. `docs/flagship/evidence/mobile-fold-390.png` — первый экран mobile.
3. `docs/flagship/evidence/abs-flagship-demo.mp4` — 28 с: 3D, drag, зоны, цены, кузов, демо-заявка, помощник.
4. `docs/flagship/evidence/desktop-1440.png` и `mobile-390.png` — полные страницы.
5. `docs/flagship/evidence/perf.json`, `audit-report.json` — замеры и проверки.
6. `docs/flagship/REPORT.md` — что сделано, ограничения, откат.

## Что уже проверено
- 6 ширин 360–1920: overflow 0; консоль 0; упавших запросов 0; 3D ready 6/6; 47 позиций прайса; 6 зон.
- LCP медиана 984 мс desktop / 484 мс mobile, CLS 0 (3 прогона, локальный стенд, SwiftShader); полевой INP не измерялся.
- Форма: 2 шага, демо-подтверждение, реальные POST не уходят; помощник отвечает по фактам.
- Без WebGL: постер + список зон; reduced-motion: контент виден, авто-вращение off.
- Alt/лейблы/aria, заголовки H1→H2→H3. Полный axe-аудит не проводился.

## Что оценивать как арт-директор
- Держит ли первый экран флагманский уровень при тёмной 3D-модели (это иллюстрация, не фото сервиса).
- Достаточно ли ясна связка «машина → зона → работа → цена → заявка».
- Нет ли ощущения шаблонного AI-дизайна, лишних карточек/эффектов.
- Уместна ли плотность прайса и кузовной схемы для реального клиента сервиса.
- Мобильная композиция: оффер, CTA и сцена не конкурируют.

## Ограничения, которые не являются дефектами
- `data-preview="1"`, `noindex`, CSP `connect-src 'self'`, `form-action 'none'` — предпросмотр без реальных отправок.
- 3D-модель — собственная стилизованная иллюстрация; подпись на сайте обязательна.
- Вторичные страницы V21; их редизайн — отдельный этап.
- Публикации/деплоя нет.

## Команда приёмки (когда будет permit)
1. `tools/review-proof.py --begin-review --review <t_*>` (снять прежний PASS).
2. Ревьюер заканчивает с вердиктом.
3. `tools/review-proof.py --review <t_*> --artifact docs/flagship/evidence/desktop-fold-1440.png --record-db`.
4. `tools/review-proof.py --verify-db --review <t_*>`.
5. Только после PASS разрешать `done`; без PASS карточку не закрывать.
