# Доказательства раунда 9: карта считается здоровой только при HTTP 200

База `a20d684`, предмет — одна строка `canonical-audit.mjs` и одна регрессия.
Node `v26.12.1`, `parse5@8.1.1`, `saxes@6.0.0`. Прогон 08.12.2026.

| Файл | Что это |
|---|---|
| `tests.log` | **142 теста, 142 pass, 0 fail** (69 + 73) |
| `build.log` | сборка: 144 файла из манифеста, 12 HTML, `dist/` 149 |
| `gate.log` | гейт: 3148 проверок, 0 ошибок, 5 прежних предупреждений |
| `audit-dist.log` / `audit-live.log` | PASS / PASS (обе карты, 13 HTML, 6 адресов) |
| `negatives.log` | 14 прежних сценариев A–N из раунда 8, каждый FAIL |
| `regressions-before-after.txt` | тест 203: на `a20d684` — **72 pass / 1 fail**, на исправленном — **73 / 73** |

```
f72b0a1bafdd56c6ed194de94b5f1206ab937dd34e9e56250346ad26c25a04e9  audit-dist.log
bc9363f0dd1b78c746b75de4e6d1c724cc6d73d85659d97281353446fcd7d6c7  audit-live.log
2fafa4bc2d182bdf0a2c5310d6a8f68ce4117881bf0ac715f5070168c6307c30  build.log
83dc4fba27b68064cfe53aa997b59a7685079b1883f028c87168ac74f6dddc3c  gate.log
28360d35369f3a1423f88682fc4f4d30fde8ed2a01e0be9f6a74777750aadb93  negatives.log
7f6b9be53bca73034e30188540320aec80d40f256c4238c85bc0f1f036efaaa1  tests.log
06932bd29a385bed5b65bddaa2ab4aebbe96e4a7e0cb38c749001afc674bcf6e  regressions-before-after.txt
```

`build.log`, `gate.log`, `audit-dist.log` побайтно те же, что в раунде 8: сборка, гейт и
состав публикации не менялись. Реальных данных, секретов и `.env` здесь нет.
