# Пакет ревью Sol: этап 1, раунд 5 — только три дефекта

Ветка `site/demo-errors-2026-12-07`, worktree
`/srv/projects/clients/abs-avtoservis/worktrees/site-demo-errors`.
Ревью — **read-only**: без правок, коммитов, push, слияний, запросов к production и к `05-site`.

Предмет: коммит, которым закрыты три дефекта вердикта Sol по `933df1f`. Точный SHA — в карточке
приёмки. Полный аудит проекта **не нужен**: проверяется закрытие трёх дефектов и то, что прежние
критерии не сломаны.

## Что проверяется (три дефекта)

| # | Дефект (вердикт Sol) | Ожидаемое поведение после правки | Где |
|---|---|---|---|
| 1 | `tools/lib/sitemap.mjs:42,99-100` — ошибка saxes `unexpected end` подавлена, оборванная XML-конструкция после `</urlset>` проходит | любая синтаксическая ошибка saxes — провал. Карта с корректным корнем и оборванным хвостом (`<!-- хвост`, `<!-`, `<url`) не проходит. Подавлены только `unclosed tag` и второй корень — их разбор дерева называет точнее | `tools/lib/sitemap.mjs` (`HANDLED_BY_TREE`, `xmlProblemText`, `parseTree`) |
| 2 | `tools/lib/sitemap.mjs:90-117` — `<!DOCTYPE …>` без сущностей не отклоняется | любой `DOCTYPE` — провал по событию парсера, независимо от сущностей: без подмножества, с внутренним подмножеством, с внешним DTD | `tools/lib/sitemap.mjs` (`parser.on('doctype')`) |
| 3 | `tools/seo/canonical-audit.mjs:73-96,183-192` — canonical в режиме сборки читается из исходников; конфликт в `dist` и отсутствующий `dist/<страница>` из `index_pages` не ловятся | в режиме сборки (`dist/` существует или задан `--dist`) canonical, `meta robots` и `meta refresh` читаются только из `dist/`; отсутствующий файл сборки — FAIL, без подмены исходником | `tools/seo/canonical-audit.mjs`, `docs/SITEMAP-CONTRACT.md` |

## Регрессии (и где их смотреть)

`tools/seo/canonical-audit.test.mjs`, блок «Раунд 5» в конце файла:

1. оборванный комментарий/тег после закрытого корня — провал;
2. любой `DOCTYPE`, включая вариант без сущностей — провал;
3. правильный исходник + ошибочный canonical в `dist` — провал;
4. страницы нет в `dist` — провал без подмены исходником;
5. `--dist` без каталога сборки — провал.

Прогон этих же тестов на `933df1f` — 5 падений; на исправленном коде — все проходят:
`docs/evidence/2026-12-08-round5/regressions-before-after.txt`.

## Сохранность прежних критериев

Полный diff раунда — только эти файлы (проверяется `git diff --name-status 933df1f..HEAD`):

```
M docs/SITEMAP-CONTRACT.md
A docs/STAGE1-ROUND5-2026-12-08.md
A docs/evidence/2026-12-08-round5/…            (9 файлов доказательств)
M tools/lib/sitemap.mjs
M tools/seo/canonical-audit.mjs
M tools/seo/canonical-audit.test.mjs
```

Не менялись: `tools/lib/canonical.mjs`, `package.json`, `package-lock.json` (парсеры те же —
`parse5@8.1.1`, `saxes@6.0.0`), `tools/site-gate.mjs`, `tools/site-build.mjs`, разметка и стили
сайта, `content/`, аналитика (`docs/analytics-plan-anonymized.md`), `automation/`, `05-site`.

## Как проверить самому

```bash
cd /srv/projects/clients/abs-avtoservis/worktrees/site-demo-errors
git log --oneline -3
node --test --test-concurrency=1 tools/demo-errors/ tools/seo/   # ожидается 108 / 108, 0 fail
rm -rf dist && node tools/site-build.mjs                          # 149 файлов, 12 HTML
node tools/seo/canonical-audit.mjs --dist --sitemap=dist/sitemap.xml   # PASS, 6 адресов
node tools/site-gate.mjs                                          # «приёмка пройдена», 0 ошибок
git diff --name-status 933df1f..HEAD                              # только файлы выше
```

Отрицательные сценарии можно воспроизвести вручную на копии дерева: дописать `<!-- хвост` или
`<!-` после `</urlset>` в `dist/sitemap.xml`; вставить `<!DOCTYPE urlset>`; подменить canonical в
`dist/kuzov/index.html`; удалить `dist/kuzov/index.html`. Ожидание — FAIL в каждом случае.

## Что нужно от ревьюера

1. Вердикт `PASS`/`FAIL` строго по трём дефектам и сохранности прежних критериев.
2. Для `FAIL` — файл и строка, что именно не закрыто, минимальное исправление.
3. Отдельно: не появилось ли **новой** дыры — аудит молча пропускает страницу, `DOCTYPE` ловится
   только при наличии сущностей, режим сборки подменяется исходником, ложные провалы на чистой
   сборке проекта.
4. Остаточные риски, которые в этапе 1 не закрываются.

Для PASS последней строкой ровно:

```
REVIEW-VERDICT: PASS review=rv_<id> cycle=<epoch> commit=<40 hex>
```

`review_id` и `epoch` выдаёт `review-proof.py --begin-review` в начале ревью; `commit` — полный
SHA-1 предмета приёмки из карточки. При найденном дефекте PASS не ставить.
