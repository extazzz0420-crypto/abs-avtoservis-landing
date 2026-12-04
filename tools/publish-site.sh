#!/usr/bin/env bash
# publish-site.sh — сборка и публикация сайта АБС на GitHub Pages (abs.maveno.ru).
#
# Зачем: домен отдаётся статикой с GitHub Pages, потому что Cloudflare Tunnel
# не проходит через канал студии (см. docs/STATE.md). Публикация — одна команда,
# без ручного копирования dist и без правок canonical руками.
#
# Что делает:
#   1) выставляет в site-config.json состояние запуска (домен, индексация, адрес API);
#   2) собирает dist (site-build ставит canonical/OG и ?v=<hash> на CSS/JS);
#   3) прогоняет приёмку по собранному dist, а не по исходникам;
#   4) публикует dist в ветку gh-pages того же репозитория;
#   5) проверяет живой домен: код, canonical, отсутствие noindex, хэш CSS.
#
# Запуск:
#   tools/publish-site.sh                                  # домен + API по умолчанию
#   tools/publish-site.sh --api-base=                      # форма в режиме «соберите текст»
#   tools/publish-site.sh --base=https://abs.maveno.ru --repo=owner/repo --dry-run

set -euo pipefail

SITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASE="https://abs.maveno.ru"
API_BASE="https://hub.tail0bf343.ts.net:8443/api/abs/v1"
REPO="extazzz0420-crypto/abs-avtoservis-landing"
DRY_RUN=0
COPY_MD="${SITE_DIR}/../03-copy/copy.md"
[ -f "$COPY_MD" ] || COPY_MD="/srv/projects/clients/abs-avtoservis/03-copy/copy.md"

for a in "$@"; do
  case "$a" in
    --base=*) BASE="${a#*=}" ;;
    --api-base=*) API_BASE="${a#*=}" ;;
    --repo=*) REPO="${a#*=}" ;;
    --copy=*) COPY_MD="${a#*=}" ;;
    --dry-run) DRY_RUN=1 ;;
    *) echo "неизвестный аргумент: $a" >&2; exit 2 ;;
  esac
done

cd "$SITE_DIR"

echo "== 1/5 состояние запуска"
node - "$BASE" "$API_BASE" <<'NODE'
const [base, apiBase] = process.argv.slice(2);
const fs = require('node:fs');
const p = 'site-config.json';
const cfg = JSON.parse(fs.readFileSync(p, 'utf8'));
cfg.base_url = base;
cfg.index_allowed = true;
cfg.lead_mode = 'api';
cfg.api_base = apiBase;
fs.writeFileSync(p, JSON.stringify(cfg, null, 2) + '\n');
console.log(`   base_url=${cfg.base_url} index_allowed=true api_base=${cfg.api_base || 'same-origin'}`);
NODE

echo "== 2/5 сборка"
node tools/site-build.mjs | tail -3

echo "== 3/5 приёмка по dist"
node tools/site-gate.mjs --site=dist --copy="$COPY_MD" --base="$BASE" 2>&1 | tail -8

echo "== 4/5 публикация в gh-pages"
if [ "$DRY_RUN" = 1 ]; then
  echo "   --dry-run: пропущено"
else
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  git clone -q --depth 1 --branch gh-pages "https://github.com/${REPO}.git" "$TMP/repo"
  ( cd "$TMP/repo"
    git rm -rqf . || true
    cp -a "$SITE_DIR/dist/." .
    printf '%s\n' "$(printf '%s' "$BASE" | sed 's|https\?://||')" > CNAME
    touch .nojekyll
    git add -A
    if git diff --cached --quiet; then
      echo "   изменений нет — публикация не нужна"
    else
      git -c user.email=studio@maveno.ru -c user.name='ABS Studio' commit -qm "publish: $(date +%Y-%m-%dT%H:%M%z) ${BASE}"
      git push -q origin gh-pages
      echo "   запушено: $(git log --oneline -1)"
    fi )
fi

echo "== 5/5 проверка живого домена"
HOST="${BASE#https://}"; HOST="${HOST%/}"
code=$(curl -sS -m 20 -o /tmp/publish-check.html -w '%{http_code}' "https://${HOST}/")
grep -q "canonical\" href=\"https://${HOST}/" /tmp/publish-check.html && canon=ok || canon=BROKEN
grep -q 'noindex' /tmp/publish-check.html && noindex=PRESENT || noindex=absent
css=$(grep -oE 'v21\.css\?v=[a-f0-9]+' /tmp/publish-check.html | head -1)
echo "   https://${HOST}/ → ${code}, canonical=${canon}, noindex=${noindex}, ${css:-css-hash-НЕТ}"
[ "$code" = 200 ] && [ "$canon" = ok ] && [ "$noindex" = absent ] || exit 1
echo "готово"
