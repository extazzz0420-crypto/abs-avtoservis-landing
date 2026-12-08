# Пакет ревью Sol: этап 1, раунд 7 — два дефекта вердикта на `becac7d`

Ветка `site/demo-errors-2026-12-07`, worktree
`/srv/projects/clients/abs-avtoservis/worktrees/site-demo-errors`.
Ревью — **read-only**: без правок, коммитов, push, слияний, запросов к production и к `05-site`.

Предмет — коммит, закрывающий два дефекта вердикта Sol на `becac7d`
(`review=rv_6e1fbc74…`, `cycle=1`). Точный SHA — в карточке приёмки.
Проверяются ровно два дефекта и сохранность прежних критериев этапа 1. Полный аудит проекта
**не нужен**.

## Что проверяется (два замечания)

| # | Замечание Sol | Ожидаемое поведение после правки | Где |
|---|---|---|---|
| 1 | `--dist --live` без `dist/sitemap.xml` давал PASS (exit 0) и не читал даже явную битую локальную карту — сеть подменяла сборку | локальная карта проверяется **всегда**, `--live` добавляет сетевую проверку, а не заменяет её: без карты в сборке — FAIL; битая локальная карта — FAIL даже при здоровой сети; при обеих корректных — PASS, в отчёте названы обе карты, сетевые проблемы помечены `--live: ` | `tools/seo/canonical-audit.mjs` |
| 2 | переезд проверялся только при найденном `meta refresh`: `kuzov.html`, заменённый обычной `noindex`-страницей с self-canonical, давал PASS | назначение берётся из контракта `site-config.json → redirect_pages`: объявленная страница обязана нести `meta refresh`, цель обязана совпасть с объявленной; прежние проверки переезда сохранены | `tools/seo/canonical-audit.mjs`, `site-config.json` |

## Регрессии (где смотреть)

`tools/seo/canonical-audit.test.mjs`, блок «Раунд 6, правка 3» в конце файла — 8 проверок:

1. `--dist --live` без локальной карты — FAIL, сеть не заменяет;
2. `--dist --live` с испорченной локальной картой при здоровой сети — FAIL по локальной карте;
3. `--dist --live` с исправной локальной картой — PASS, проверены обе;
4. объявленный переезд заменён обычной страницей без `meta refresh` — FAIL;
5. объявленный переезд ведёт не туда — FAIL;
6. объявленный переезд убран из сборки и манифеста — FAIL (ключ конфига не может молча исчезнуть);
7. опечатка в ключе `redirect_pages` — FAIL, а не тихое отключение проверки;
8. `--live` без сборки и без локальной карты — PASS (ложного провала нет; на старом коде тоже
   PASS — это защита от повторения уже найденного дефекта).

Пункты 6–8 закрыты после предварительного ревью (Flash) и до предъявления Sol.

Прогон того же тест-файла на `becac7d`: **55 pass / 7 fail** (падают ровно 1–7), на
исправленном дереве — **62 / 62**: `docs/evidence/2026-12-08-round7/regressions-before-after.txt`.
Отрицательные сценарии A–L (12 штук) — `docs/evidence/2026-12-08-round7/negatives.log`
(J — переезд заменён, K — `--dist --live` без карты в сборке, L — переезд убран из сборки и
манифеста).

## Сохранность прежних критериев

Полный diff раунда — только эти файлы (`git diff --name-status becac7d..HEAD`):

```
M site-config.json                 (новый ключ redirect_pages; остальные значения те же)
M tools/seo/canonical-audit.mjs
M tools/seo/canonical-audit.test.mjs
A docs/STAGE1-ROUND7-2026-12-08.md
A docs/STAGE1-ROUND7-REVIEW-PACKET.md
A docs/evidence/2026-12-08-round7/…
```

Не менялись: `tools/lib/*`, `tools/site-build.mjs`, `tools/site-gate.mjs`, `package.json`,
`package-lock.json` (парсеры те же — `parse5@8.1.1`, `saxes@6.0.0`), разметка и стили сайта,
`content/`, аналитика, `automation/`, `05-site`.

## Как проверить самому

```bash
cd /srv/projects/clients/abs-avtoservis/worktrees/site-demo-errors
git log --oneline -3
node --test --test-concurrency=1 tools/demo-errors/ tools/seo/     # 131 / 131, 0 fail
rm -rf dist && node tools/site-build.mjs                           # 149 файлов, 12 HTML
node tools/seo/canonical-audit.mjs --dist                          # PASS, 13 HTML, 6 адресов
node tools/seo/canonical-audit.mjs --dist --live                   # PASS, обе карты
node tools/site-gate.mjs                                           # «приёмка пройдена», 0 ошибок
bash docs/evidence/2026-12-08-round7/negatives.sh                  # 12 × FAIL
git diff --name-status becac7d..HEAD                               # только файлы выше
```

Вручную: убрать `dist/sitemap.xml` и запустить `--dist --live` — FAIL, сеть не спасает;
положить в `dist` карту с чужим хостом при здоровой сети — FAIL; заменить `dist/kuzov.html` на
`noindex`-страницу с self-canonical (без `meta refresh`) — FAIL про `redirect_pages`;
увести переезд на `ceny/` — FAIL про несовпадение цели.

## Что нужно от ревьюера

1. Вердикт `PASS`/`FAIL` строго по двум замечаниям и сохранности прежних критериев этапа 1.
2. Для `FAIL` — файл и строка, что именно не закрыто, минимальное исправление.
3. Отдельно: не появилось ли новой дыры — локальная или сетевая карта молча пропускается,
   двойной отчёт маскирует ошибку, переезд снова обходится, ложный провал на чистой сборке.
4. Замечания вне контракта этапа 1 не расширяют этап: они уходят в backlog.

Для PASS последней строкой ровно:

```
REVIEW-VERDICT: PASS review=rv_<id> cycle=<epoch> commit=<40 hex>
```

`review_id` и `epoch` выдаёт `review-proof.py --begin-review`; `commit` — полный SHA-1 предмета
приёмки из карточки. При найденном дефекте PASS не ставить.
