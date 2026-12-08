# Доказательства раунда 8 (этап 1): пять замечаний вердикта Sol на `8c3b7c4`

База — `8c3b7c465605ee26d52b65ffd4abaf9e63be7c02`; коммит правки — в пакете ревью.
Окружение: Node `v26.12.1`, Linux `7.0.0-44-generic`, `parse5@8.1.1`, `saxes@6.0.0`
(не менялись). Прогон 08.12.2026, перед прогонами — чистая сборка.

## Что здесь лежит

| Файл | Что это | Команда |
|---|---|---|
| `tests.log` | **140 тестов, 140 pass, 0 fail, 0 skip** (`tools/demo-errors/` 69 + `tools/seo/` 71) | `node --test --test-concurrency=1 tools/demo-errors/ tools/seo/` |
| `build.log` | чистая сборка: 144 файла из манифеста, 12 HTML, `dist/` 149 | `rm -rf dist && node tools/site-build.mjs` |
| `gate.log` | приёмка исходников: 3148 проверок, 8 страниц, 0 ошибок, 5 прежних предупреждений | `node tools/site-gate.mjs` |
| `audit-dist.log` | аудит сборки: PASS, 13 HTML, карта 6 адресов | `node tools/seo/canonical-audit.mjs --dist` |
| `audit-live.log` | аудит с сетью: PASS, обе карты (`dist/sitemap.xml + https://…/sitemap.xml (200)`) | `node tools/seo/canonical-audit.mjs --dist --live` |
| `negatives.log` | **14** сценариев A–N, каждый FAIL со своим сообщением (M — protocol-relative переезд, N — опечатка верхнего ключа конфига) | `bash docs/evidence/2026-12-08-round8/negatives.sh` |
| `negatives.sh` | сами сценарии на копиях дерева | — |
| `regressions-before-after.txt` | тот же тест-файл на базе `8c3b7c4` — **63 pass / 8 fail**, на исправленном — **71 / 71** | см. шапку файла |

## Контрольные суммы

```
f72b0a1bafdd56c6ed194de94b5f1206ab937dd34e9e56250346ad26c25a04e9  audit-dist.log
bc9363f0dd1b78c746b75de4e6d1c724cc6d73d85659d97281353446fcd7d6c7  audit-live.log
2fafa4bc2d182bdf0a2c5310d6a8f68ce4117881bf0ac715f5070168c6307c30  build.log
83dc4fba27b68064cfe53aa997b59a7685079b1883f028c87168ac74f6dddc3c  gate.log
13e32ddbccac39924323bba8db766e5461ef489cd3bde26aba80e08cca0b0903  negatives.log
e7cf59ca535c0724110c8487c4e65a9103931b4694fc804ba4727629360fceb0  tests.log
1f6d64ade799d4f8a19f43c83a2cc44e4009fb2803ff0500a8233f31c96b7867  regressions-before-after.txt
```

`build.log`, `gate.log` и `audit-dist.log` совпадают по сумме с прежними раундами: сборка,
гейт и состав публикации правкой не менялись — менялись проверки аудита.

Реальных заявок, телефонов, имён и адресов здесь нет: тесты на синтетической фикстуре,
аудит — на собственном домене проекта. Секретов и `.env` нет.
