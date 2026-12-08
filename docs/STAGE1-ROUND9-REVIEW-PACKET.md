# Пакет ревью Sol: раунд 9 — HTTP 203 у карты

База `a20d684`, ветка `site/demo-errors-2026-12-07`. Ревью только чтение.
Точный SHA предмета — в карточке.

**Замечание (вердикт `rv_f4c895dd…`):** `tools/seo/canonical-audit.mjs:453` проверял
`res.ok`, поэтому HTTP **203** с валидным телом карты давал exit 0 без диагностики.

**Правка:** `res.status !== 200` — карта считается здоровой только при ровно 200; любой
другой 2xx — FAIL с `--live: … отвечает <код>`; 200 — PASS как раньше.

**Регрессии (блок «Раунд 9»):** 203 с валидной картой и здоровыми страницами — FAIL, exit 1,
`--live:` в тексте; 200 — PASS.

Прогон того же тест-файла: на `a20d684` — 72 pass / 1 fail (ровно новый тест 203), на
исправленном — 73 / 73: `docs/evidence/2026-12-08-round9/regressions-before-after.txt`.
Штатное: 142/142 теста, сборка 149/12, гейт 3148/0/5, аудит сборки и `--live` PASS,
14 прежних сценариев A–N FAIL (`negatives.log`).

Diff: только `tools/seo/canonical-audit.mjs` (одна строка + комментарий),
`tools/seo/canonical-audit.test.mjs` (+2 теста), `docs/STAGE1-ROUND9-REVIEW-PACKET.md`,
`docs/evidence/2026-12-08-round9/`. `site-config.json`, `tools/lib/*`, `site-build`,
`site-gate`, `package*.json`, разметка, стили, аналитика, `automation/`, `05-site` не менялись.

Проверить: `node --test --test-concurrency=1 tools/demo-errors/ tools/seo/` (142 / 142),
`node tools/seo/canonical-audit.mjs --dist --live` (PASS), `bash docs/evidence/2026-12-08-round8/negatives.sh`
(14 × FAIL), локальный сервер с ответом 203 на `/sitemap.xml` — FAIL с `--live: … отвечает 203`.

Для PASS последней строкой ровно: `REVIEW-VERDICT: PASS review=rv_<id> cycle=<epoch> commit=<40 hex>`.
