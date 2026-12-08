# Доказательства раунда 4 (этап 1): тесты, гейт, сборка, аудит

Коммит кода и документов: **`2aff1a9760e4a746476319fe465c96dd0bd27fa4`** (`2aff1a9`).
Папка лежит в git — не в `reports/` и не в `.gitignore`, то есть открывается по ссылке на
GitHub, а не только на машине студии.

Окружение прогона: Node `v26.12.1`, Linux `7.0.0-44-generic`, зависимости `parse5@8.1.1` и
`saxes@6.0.0` (ставятся `npm ci`). Прогон: 08.12.2026.

## Что здесь лежит

| Файл | Что это | Команда |
|---|---|---|
| `tests.log` | полный вывод тестов: **103 теста, 103 pass, 0 fail** | `node --test --test-concurrency=1 tools/demo-errors/ tools/seo/` |
| `gate.log` | приёмка исходников: 3148 проверок, 8 страниц, 0 ошибок, 5 прежних предупреждений, манифест 144 / 0 расхождений | `node tools/site-gate.mjs` |
| `build.log` | чистая сборка: 144 файла из манифеста, 12 HTML, в `dist/` 149 | `rm -rf dist && node tools/site-build.mjs` |
| `audit-dist.log` | canonical и карта в сборке: PASS, 6 адресов | `node tools/seo/canonical-audit.mjs --sitemap=dist/sitemap.xml` |
| `audit-src.log` | тот же аудит по дереву сайта: PASS | `node tools/seo/canonical-audit.mjs` |
| `audit-live.log` | проверка опубликованной версии (чтение): PASS | `node tools/seo/canonical-audit.mjs --live` |
| `kuzov.txt` | `/kuzov/`: исходник против сборки, robots по всем `index_pages`, служебные страницы закрыты | `grep` + `diff` (см. шапку файла) |
| `parser-regressions.mjs` | скрипт сравнения «старый шаблон / новый парсер» — лежит, чтобы вывод можно было перепроверить | `node docs/evidence/2026-12-08-round4/parser-regressions.mjs` |
| `parser-regressions.txt` | его вывод: пять регрессий из ревью плюс DTD | — |
| `05-site-compare.txt` | сверка с `05-site` без слияния (merge base, грязные файлы, пересечение) | `git` (только чтение) |

## Контрольные суммы

```
b8b5c81b6fc2db8abf67a4e281897702b2cd94fd421ce9f51c7cdebb933732fe  05-site-compare.txt
b43821ce22bb0e5ec94b8fb262194865ae66794ad2922f59b0aa0674864a1a31  audit-dist.log
042132d3c93b7fbb11a5b22b8976e52258e4ff00312642ff47e5338c52d42b5e  audit-live.log
e895513741777d712365d9d9f19d7e31077b9708ca96f4c456013e8c0d461165  audit-src.log
aeafc3e3e88fdbc531c6ee15b1f4bee625ed74e65e3c02ad831d58ed109793c0  build.log
ab4532f0dfb374f3dea7bbd38da6d4daf279f83eca2ceecdff93339acf1c6712  gate.log
c168bb8e1e283566ddab27833a3ad4cb03c8f01ef9be4a368fbbeb89858fc136  kuzov.txt
1f589ffcd55980f3d1673f4b9b4ca0a0ed632838470a0f5065bd6c6f6d6a8ebd  parser-regressions.mjs
be8c381f28cc57753620e4d7aae0e5044ffa0a54c77d4b8d61a27ff8d3a5d47a  parser-regressions.txt
5e92f32087dbffe2823e761bdd4b2cd3f4b1a4a00b327a46fabbae230f1227bb  tests.log
```

Файлы — обычный `stdout` команд, без правки результатов. Если прогон повторить, числа должны
совпасть; отличаться могут только `duration_ms` и время в шапке.

## Чего здесь нет и почему

- `reports/qa/*.log` — рабочие логи студии, они в `.gitignore` и на GitHub не попадают. В
  отчётах они не выдаются за опубликованные; доказательства — эта папка.
- Реальных заявок, телефонов, имён, адресов посетителей и сырых журналов здесь нет. Сайт в
  тестах — синтетическая фикстура (`https://abs.example`), в аудите — собственный домен проекта.
- Секретов, токенов и `.env` нет: инструменты читают только файлы сайта.
