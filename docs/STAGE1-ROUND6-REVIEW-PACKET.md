# Пакет ревью Sol: этап 1, раунд 6 — полнота проверки сборки

Ветка `site/demo-errors-2026-12-07`, worktree
`/srv/projects/clients/abs-avtoservis/worktrees/site-demo-errors`.
Ревью — **read-only**: без правок, коммитов, push, слияний, запросов к production и к `05-site`.

Предмет: коммит, закрывающий замечание Sol к `136fc17`. Точный SHA — в карточке приёмки.
Проверяется одно замечание и сохранность прежних критериев этапа 1. Полный аудит проекта
**не нужен**: этап 1 — это canonical, `meta robots`, страница-переезд, `sitemap.xml` и
полнота публикуемой сборки.

## Что проверяется (одно замечание)

| # | Замечание Sol | Ожидаемое поведение после правки | Где |
|---|---|---|---|
| 1 | аудит сборки проверял не публикацию: обходил дерево исходника, страницы `dist` мимо своего списка и лишний HTML не видел, `404.html`/демо/презентации в подкаталогах в проверку не попадали, отсутствующий `dist/sitemap.xml` молча подменялся картой из исходников | (а) ожидаемый состав HTML — `DEPLOY-MANIFEST.txt` плюс `404.html`, который сборщик генерирует из `tools/seo/404.template.html`; сравнение с рекурсивным обходом `dist`; отсутствующий или неожиданный HTML — FAIL; (б) проверяется каждый опубликованный HTML по назначению: `index_pages` при `index_allowed` открыты, служебные, демо, презентации и 404 закрыты `noindex`; canonical требуется там, где его ставит сборщик, `404.html` и переезд его намеренно не несут; (в) в режиме сборки карта берётся только из `dist/`, подмены исходником нет — включая явный `--sitemap=`, который обязан указывать внутрь `dist/` | `tools/seo/canonical-audit.mjs`, `docs/SITEMAP-CONTRACT.md` |

## Регрессии (и где их смотреть)

`tools/seo/canonical-audit.test.mjs`, блок «Раунд 6» в конце файла:

1. позитив: чистая сборка (индексируемые, служебные, демо, презентация, 404, карта) — PASS,
   в отчёте 8 страниц, `404.html` помечен «canonical не нужен»;
2. страница из манифеста отсутствует в сборке, в подкаталоге — FAIL;
3. лишний HTML в сборке — FAIL, ровно одно расхождение;
4. `404.html` предусмотрен шаблоном, но не выпущен — FAIL;
5. манифеста нет в режиме сборки — FAIL;
6. демо и презентация уехали открытыми — FAIL политики индексации;
7. служебная страница открыта в сборке — FAIL;
8. в сборке нет `dist/sitemap.xml`, в исходниках есть — FAIL, подмены нет;
9. `--dist --sitemap=<карта из исходников>` — FAIL (найдено ревью раунда 6, закрыто в
   `f`-коммите этого же раунда);
10. `--dist --sitemap=<карта из dist>` — PASS: разрешённый путь не сломан.

Прогон этих же тестов на `136fc17` — 8 падений, на исправленном коде — 47 / 47:
`docs/evidence/2026-12-08-round6/regressions-before-after.txt`.
Отрицательные сценарии на копиях дерева — `docs/evidence/2026-12-08-round6/negatives.log`.

## Сохранность прежних критериев

Полный diff раунда — только эти файлы (проверяется `git diff --name-status 136fc17..HEAD`):

```
M docs/SITEMAP-CONTRACT.md
M tools/seo/canonical-audit.mjs
M tools/seo/canonical-audit.test.mjs
A docs/STAGE1-ROUND6-2026-12-08.md
A docs/STAGE1-ROUND6-REVIEW-PACKET.md
A docs/evidence/2026-12-08-round6/…            (логи, сценарий, README)
```

Не менялись: `tools/lib/canonical.mjs`, `tools/lib/sitemap.mjs`, `tools/site-gate.mjs`,
`tools/site-build.mjs`, `package.json`, `package-lock.json` (парсеры те же — `parse5@8.1.1`,
`saxes@6.0.0`), разметка и стили сайта, `content/`, аналитика
(`docs/analytics-plan-anonymized.md`), `automation/`, `05-site`.

## Как проверить самому

```bash
cd /srv/projects/clients/abs-avtoservis/worktrees/site-demo-errors
git log --oneline -3
node --test --test-concurrency=1 tools/demo-errors/ tools/seo/   # ожидается 116 / 116, 0 fail
rm -rf dist && node tools/site-build.mjs                          # 149 файлов, 12 HTML
node tools/seo/canonical-audit.mjs --dist --sitemap=dist/sitemap.xml   # PASS, 13 HTML, 6 адресов
node tools/site-gate.mjs                                          # «приёмка пройдена», 0 ошибок
bash docs/evidence/2026-12-08-round6/negatives.sh                 # 6 х FAIL
git diff --name-status 136fc17..HEAD                              # только файлы выше
```

Вручную: удалить `dist/presentation/index.html` (страница из манифеста) — FAIL; положить в
`dist` любой лишний HTML — FAIL; удалить `dist/404.html` — FAIL; переписать `demo/index.html`
на `index, follow` — FAIL; скопировать `dist/sitemap.xml` в корень сайта и удалить его из
`dist` — FAIL «карта из исходников сборку не заменяет».

## Что нужно от ревьюера

1. Вердикт `PASS`/`FAIL` строго по замечанию и сохранности прежних критериев этапа 1.
2. Для `FAIL` — файл и строка, что именно не закрыто, минимальное исправление.
3. Отдельно: не появилось ли новой дыры — аудит молча пропускает страницу, требует canonical
   там, где его намеренно нет, ложно валит чистую сборку, подменяет сборку исходником.
4. Замечания вне контракта этапа 1 не расширяют этап: они уходят в backlog.

Для PASS последней строкой ровно:

```
REVIEW-VERDICT: PASS review=rv_<id> cycle=<epoch> commit=<40 hex>
```

`review_id` и `epoch` выдаёт `review-proof.py --begin-review` в начале ревью; `commit` — полный
SHA-1 предмета приёмки из карточки. При найденном дефекте PASS не ставить.
