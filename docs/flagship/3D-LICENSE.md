# ABS FLAGSHIP — лицензии 3D и ассетов

## 3D-модель автомобиля
- Файл: `assets/3d/abs-car.glb` (2 242 180 байт, 117 110 треугольников).
- Источник: собственная процедурная модель, построена студией Maveno в Blender 5.3.0 скриптом `blender/build-car.py`.
- Внешние модели, библиотечные ассеты, скачанные текстуры и HDR не использовались. Материалы процедурные (Paint_Graphite, Glass_Tinted, Chrome, Trim_Dark, Grille_Dark, DRL, Lamp_Glass, Tail_Red, Tyre_Rubber, Rim_Alu, Brake_Steel, Caliper_Red).
- Права: модель и рендеры принадлежат студии/клиенту, могут использоваться в проекте АБС-Автосервис без ограничений. Третьим лицам как отдельный ассет не передавалась.
- Узлы зон в GLB: `HOTSPOT_engine`, `HOTSPOT_suspension`, `HOTSPOT_brakes`, `HOTSPOT_wheels`, `HOTSPOT_body`, `HOTSPOT_climate`.
- Исходник: `blender/abs-car.blend`; сборка воспроизводится командой
  `blender --background --factory-startup --python blender/build-car.py -- --final`.
- Рендеры: `blender/render-hero-1920.png`, `render-mobile-900.png`, `render-detail-wheel.png`; веб-комплект — `assets/img/car/`.
- Подпись на сайте обязательна: «3D-модель — иллюстрация, не фотография сервиса».

## Фотографии
- `assets/img/abs-facade-*` — реальный фасад АБС-Автосервис, предоставлен клиентом. Других фотографий сервиса нет.
- Фото Яндекс Карт, кузовные «до/после» и иные изображения неустановленного происхождения не использовались.

## Библиотеки
- three.js r180 (npm `three@0.180.0`) — MIT, файл `assets/vendor/three/LICENSE`, локальная сборка `three.module.min.js` + `three.core.min.js`, аддоны GLTFLoader / RoomEnvironment / BufferGeometryUtils.
- Шрифты Onest, Unbounded, IBM Plex Mono — SIL Open Font License, файлы лицензий в `assets/fonts/`.
- Иконки и схемы (карта авто, кузовные панели, стрелки) — собственные SVG студии, нарисованы для проекта.

## Что не использовалось
- Ferrari/BMW и любые брендовые модели из примеров three.js.
- Скачанные CC0/low-poly модели (рассматривались как резерв, в финал не пошли).
- Стоковые фото, AI-фото «сервиса», отзывы и имена, которых нет в источниках.
