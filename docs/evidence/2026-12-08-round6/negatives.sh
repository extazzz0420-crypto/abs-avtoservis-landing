#!/usr/bin/env bash
# Отрицательные сценарии полноты сборки: каждый прогон — в отдельной копии дерева,
# сам worktree не правится. Копия содержит только то, что читает аудит: сборку,
# конфиг, манифест и шаблон 404.
set -u
SRC="$(cd "$(dirname "$0")/../../.." && pwd)"
AUDIT="$SRC/tools/seo/canonical-audit.mjs"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

prep() { # $1 — имя сценария
  local d="$WORK/$1"
  mkdir -p "$d/tools/seo"
  cp -a "$SRC/dist" "$d/dist"
  cp "$SRC/site-config.json" "$SRC/DEPLOY-MANIFEST.txt" "$d/"
  cp "$SRC/tools/seo/404.template.html" "$d/tools/seo/"
  echo "$d"
}

run() { # $1 — заголовок, $2 — каталог
  echo "── $1"
  node "$AUDIT" --site="$2" 2>&1 | grep -E "^(  · |ИТОГ)" || true
  echo
}

d=$(prep a); rm "$d/dist/presentation/index.html"
run "A. страница из манифеста удалена из сборки (presentation/index.html)" "$d"

d=$(prep b); mkdir -p "$d/dist/extra"; cp "$d/dist/zapis.html" "$d/dist/extra/index.html"
run "B. в сборке лишний HTML, которого нет в манифесте (extra/index.html)" "$d"

d=$(prep c); cp "$d/dist/sitemap.xml" "$d/sitemap.xml"; rm "$d/dist/sitemap.xml"
run "C. в сборке нет карты: карта из исходников рядом с сайтом не подменяет её" "$d"

d=$(prep d); rm "$d/dist/404.html"
run "D. сборщик предусматривает 404.html (шаблон на месте), а в сборке его нет" "$d"

d=$(prep e); sed -i 's/content="noindex, nofollow"/content="index, follow"/' "$d/dist/demo/index.html"
run "E. демо уехало в публикацию открытым (index, follow)" "$d"

d=$(prep f); rm "$d/DEPLOY-MANIFEST.txt"
run "F. манифеста нет — состав сборки не с чем сверять" "$d"

d=$(prep g); cp "$d/dist/sitemap.xml" "$d/sitemap.xml"; rm "$d/dist/sitemap.xml"
echo "── G. --sitemap указывает на карту из исходников в режиме сборки"
( cd "$d" && node "$AUDIT" --site="$d" --dist --sitemap=sitemap.xml 2>&1 | grep -E "^(  · |ИТОГ)" ) || true
echo

d=$(prep h); cp "$d/dist/sitemap.xml" "$d/sitemap.xml"; rm "$d/dist/sitemap.xml"
ln -s "$d/sitemap.xml" "$d/dist/sitemap.xml"
echo "── H. dist/sitemap.xml — символическая ссылка на карту из исходников"
node "$AUDIT" --site="$d" --dist 2>&1 | grep -E "^(  · |ИТОГ)" || true
echo

d=$(prep i); cp "$d/dist/sitemap.xml" "$d/dist/sitemap-alt.xml"
echo "── I. --sitemap указывает на альтернативную карту внутри сборки (dist/sitemap-alt.xml)"
( cd "$d" && node "$AUDIT" --site="$d" --dist --sitemap=dist/sitemap-alt.xml 2>&1 | grep -E "^(  · |ИТОГ)" ) || true
echo
