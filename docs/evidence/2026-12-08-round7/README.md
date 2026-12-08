# Доказательства раунда 7 (этап 1): два дефекта вердикта Sol на `becac7d`

Коммит кода и тестов — в пакете ревью (`docs/STAGE1-ROUND7-REVIEW-PACKET.md`), точный SHA
предмета приёмки — в карточке `t_ef8abcd0`.
Папка в git: открывается по ссылке на GitHub. Логи предыдущего раунда — в
`docs/evidence/2026-12-08-round6/`.

Окружение: Node `v26.12.1`, Linux `7.0.0-44-generic`, зависимости `parse5@8.1.1`,
`saxes@6.0.0` (не менялись). Прогон: 08.12.2026. Перед прогонами — чистая сборка.

## Что здесь лежит

| Файл | Что это | Команда |
|---|---|---|
| `tests.log` | полный вывод: **131 тест, 131 pass, 0 fail, 0 skip** (`tools/demo-errors/` 69 + `tools/seo/` 62) | `node --test --test-concurrency=1 tools/demo-errors/ tools/seo/` |
| `build.log` | чистая сборка: 144 файла из манифеста, 12 HTML, в `dist/` 149 | `rm -rf dist && node tools/site-build.mjs` |
| `gate.log` | приёмка исходников: 3148 проверок, 8 страниц, 0 ошибок, 5 прежних предупреждений | `node tools/site-gate.mjs` |
| `audit-dist.log` | аудит сборки: PASS, 13 HTML, карта `dist/sitemap.xml`, 6 адресов | `node tools/seo/canonical-audit.mjs --dist` |
| `audit-live.log` | аудит с сетью: PASS, `sitemap: dist/sitemap.xml + https://abs.maveno.ru/sitemap.xml (200)`, 6 адресов — локальная и сетевая карты проверены обе | `node tools/seo/canonical-audit.mjs --dist --live` |
| `negatives.log` | **12** отрицательных сценариев A–L на копиях дерева, каждый FAIL со своим сообщением (J — переезд заменён обычной страницей; K — `--dist --live` без карты в сборке; L — объявленный переезд убран из сборки и манифеста) | `bash docs/evidence/2026-12-08-round7/negatives.sh` |
| `negatives.sh` | сам сценарий: копии `dist` + конфиг + манифест + шаблон 404; для K — локальный HTTP-сервер | — |
| `regressions-before-after.txt` | тот же тест-файл на коде `becac7d` — **55 pass / 7 fail** (падают ровно новые проверки), на текущем — **62 / 62** | см. шапку файла |

## Контрольные суммы

```
f72b0a1bafdd56c6ed194de94b5f1206ab937dd34e9e56250346ad26c25a04e9  audit-dist.log
bc9363f0dd1b78c746b75de4e6d1c724cc6d73d85659d97281353446fcd7d6c7  audit-live.log
2fafa4bc2d182bdf0a2c5310d6a8f68ce4117881bf0ac715f5070168c6307c30  build.log
83dc4fba27b68064cfe53aa997b59a7685079b1883f028c87168ac74f6dddc3c  gate.log
ed76964b863e3710f28b856bd9febee2efc487a8069ddb5c30ac115d32dbbd0a  negatives.log
ca1569d859390d729d6b1a8f0e5598ebf73f4452792b896aa3763d50613aab23  tests.log
2a93f26c8d798079b37a28dc8f9db5705b5ddcb520924bb1070dd5ae1b190e7e  regressions-before-after.txt
```

`build.log`, `gate.log`, `audit-dist.log` совпадают по сумме с предыдущими раундами: сборка,
гейт и состав сборки правкой ничего не меняли — менялись проверки аудита.

## Чего здесь нет и почему

- `reports/qa/*.log` — рабочие логи студии, в `.gitignore`, на GitHub не попадают.
- Реальных заявок, телефонов, имён, адресов нет: тесты на синтетической фикстуре, аудит —
  на собственном домене проекта.
- Секретов и `.env` нет: инструменты читают только файлы сайта.
