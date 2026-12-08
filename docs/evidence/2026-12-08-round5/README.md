# Доказательства раунда 5 (этап 1): три дефекта ревью

Коммит кода и документов: **`35f848a004dbba8b2807bdd860bde42d77c6cd20`** (`35f848a`).
Папка лежит в git — не в `reports/` и не в `.gitignore`, то есть открывается по ссылке на
GitHub, а не только на машине студии.

Окружение прогона: Node `v26.12.1`, Linux `7.0.0-44-generic`, зависимости `parse5@8.1.1` и
`saxes@6.0.0` (ставятся `npm ci`, в этом раунде не менялись). Прогон: 08.12.2026.
Перед прогонами — чистая сборка: `rm -rf dist && node tools/site-build.mjs`.

## Что здесь лежит

| Файл | Что это | Команда |
|---|---|---|
| `tests.log` | полный вывод тестов: **108 тестов, 108 pass, 0 fail, 0 skip** | `node --test --test-concurrency=1 tools/demo-errors/ tools/seo/` |
| `gate.log` | приёмка исходников: 3148 проверок, 8 страниц, 0 ошибок, 5 прежних предупреждений, манифест 144 / 0, «приёмка пройдена» | `node tools/site-gate.mjs` |
| `build.log` | чистая сборка: 144 файла из манифеста, 12 HTML, в `dist/` 149 | `rm -rf dist && node tools/site-build.mjs` |
| `audit-dist.log` | canonical и карта в сборке: PASS, 6 адресов, режим «сборка dist/» | `node tools/seo/canonical-audit.mjs --sitemap=dist/sitemap.xml` |
| `audit-dist-mode.log` | тот же аудит, режим сборки выбран по наличию `dist/`: PASS | `node tools/seo/canonical-audit.mjs` |
| `audit-dist-flag.log` | то же с явным `--dist`: PASS | `node tools/seo/canonical-audit.mjs --dist --sitemap=dist/sitemap.xml` |
| `audit-live.log` | опубликованная версия (только чтение): PASS, карта с живой страницы (200), 6 адресов | `node tools/seo/canonical-audit.mjs --live` |
| `regressions-before-after.txt` | новые регрессии на коде `933df1f` (5 падают) и на исправленном (все проходят) | см. шапку файла |

## Контрольные суммы

```
bb132b71a0d6792401656b99904f967a62756283c5616a17c1f59bd36fbe56ce  tests.log
83dc4fba27b68064cfe53aa997b59a7685079b1883f028c87168ac74f6dddc3c  gate.log
2fafa4bc2d182bdf0a2c5310d6a8f68ce4117881bf0ac715f5070168c6307c30  build.log
333549de2b687c5f01dd2afc8fe1a284a4007a930086c04625864a1246806457  audit-dist.log
333549de2b687c5f01dd2afc8fe1a284a4007a930086c04625864a1246806457  audit-dist-mode.log
333549de2b687c5f01dd2afc8fe1a284a4007a930086c04625864a1246806457  audit-dist-flag.log
578cf275c9fadac2a1c1093f0927f78a66d07a26250a52b891391b527c55f594  audit-live.log
ea86c16c50a212737bbda03145ebd541e5824894abb45cc464ce148d50f0f572  regressions-before-after.txt
```

Три журнала аудита побайтно совпадают: все три запуска идут в режиме сборки и видят один и тот
же `dist/`. Это ожидаемо, а не копия одного файла вместо трёх прогонов.

Файлы — обычный `stdout` команд, без правки результатов. Если прогон повторить, числа должны
совпасть; отличаться могут только `duration_ms` и время в шапке.

## Чего здесь нет и почему

- `reports/qa/*.log` — рабочие логи студии, они в `.gitignore` и на GitHub не попадают; в
  отчётах не выдаются за опубликованные.
- Реальных заявок, телефонов, имён, адресов посетителей и сырых журналов здесь нет: сайт в
  тестах — синтетическая фикстура (`https://abs.example`), в аудите — собственный домен проекта.
- Секретов, токенов и `.env` нет: инструменты читают только файлы сайта.
