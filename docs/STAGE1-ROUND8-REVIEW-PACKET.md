# Пакет ревью Sol: этап 1, раунд 8 — пять замечаний к `8c3b7c4`

Ветка `site/demo-errors-2026-12-07`, worktree
`/srv/projects/clients/abs-avtoservis/worktrees/site-demo-errors`.
Ревью — **только чтение**: без правок, коммитов, push, слияний, production и `05-site`.

Предмет — коммит, закрывающий пять замечаний вердикта `rv_8c12d6ba…` (база `8c3b7c4`).
Точный SHA — в карточке приёмки. Полный аудит проекта не нужен; новые некритичные
улучшения — в backlog, блокирующие дефекты — FAIL.

## Что проверяется (пять замечаний)

| # | Замечание | Ожидание | Где |
|---|---|---|---|
| 1 | `meta refresh` на `//kuzov/index.html` давал PASS | адрес разрешается по стандарту URL с проверкой origin; protocol-relative — чужой хост, FAIL; цель сверяется с контрактом по разрешённому пути | `tools/seo/canonical-audit.mjs` |
| 2 | отказ сети обрывал отчёт исключением | `fetchText()` с таймаутом 15 с и перехватом отказа соединения и ошибки чтения ответа; локальный диагноз печатается всегда | там же |
| 3 | «карта отвечает 404» без префикса | все сетевые проблемы с `--live: ` | там же |
| 4 | ложный FAIL `--live` в режиме исходников | проверка «noindex у цели переезда» строгая только в сборке, по исходнику не судит | там же |
| 5 | опечатка/неверный тип `redirect_pages` отключали контракт | ключ обязателен; отсутствие, похожий ключ, не-объект, пустая/нестроковая цель — FAIL | там же |

## Регрессии

`tools/seo/canonical-audit.test.mjs`, блок «Раунд 7, правка 2» — 9 проверок:
protocol-relative — FAIL; относительный `./kuzov/` — PASS; нет `redirect_pages` — FAIL;
опечатка верхнего ключа — FAIL; массив вместо объекта — FAIL; отказ соединения — FAIL с
локальным диагнозом; 404 карты — FAIL с `--live: `; noindex исходника вне сборки — PASS;
noindex цели в сборке — FAIL. Плюс адаптированы три прежних теста noindex (теперь в сборке).

Прогон того же тест-файла на `8c3b7c4`: **63 pass / 8 fail** (падают ровно новые), на
исправленном — **71 / 71**: `docs/evidence/2026-12-08-round8/regressions-before-after.txt`.
Отрицательные сценарии A–N (14) — `docs/evidence/2026-12-08-round8/negatives.log`.

## Сохранность критериев этапа 1

`git diff --name-status 8c3b7c4..HEAD` — только `tools/seo/canonical-audit.mjs`,
`tools/seo/canonical-audit.test.mjs`, `docs/STAGE1-ROUND8-*`, `docs/evidence/2026-12-08-round8/`.
Не менялись: `site-config.json`, `tools/lib/*`, `site-build`, `site-gate`, `package*.json`,
разметка, стили, `content/`, аналитика, `automation/`, `05-site`.

## Как проверить самому

```bash
cd /srv/projects/clients/abs-avtoservis/worktrees/site-demo-errors
node --test --test-concurrency=1 tools/demo-errors/ tools/seo/   # 140 / 140
rm -rf dist && node tools/site-build.mjs                         # 149 файлов, 12 HTML
node tools/seo/canonical-audit.mjs --dist                        # PASS, 13 HTML, 6 адресов
node tools/seo/canonical-audit.mjs --dist --live                 # PASS, обе карты
node tools/site-gate.mjs                                         # 3148 / 0 ошибок
bash docs/evidence/2026-12-08-round8/negatives.sh                # 14 × FAIL
```

Вручную: `url=//kuzov/index.html` в `dist/kuzov.html` — FAIL «чужой хост»; `url=./kuzov/` —
PASS; убрать `redirect_pages` из копии конфига — FAIL; переименовать в `redirect_page` — FAIL;
указать незанятый порт в `base_url` с `--dist --live` — FAIL с `--live: … не открывается` и
локальным диагнозом; исходник с `noindex` у цели переезда без `--dist --live` — PASS.

## Что нужно от ревьюера

Вердикт `PASS`/`FAIL` по пяти замечаниям и сохранности критериев этапа 1; для FAIL — файл и
строка плюс минимальное исправление. Отдельно: не появилось ли новой дыры (переезд обходится,
сеть маскирует локальную ошибку, конфиг молча отключает проверку, ложный провал на чистой
сборке). Замечания вне контракта — в backlog.

Для PASS последней строкой ровно:

```
REVIEW-VERDICT: PASS review=rv_<id> cycle=<epoch> commit=<40 hex>
```
