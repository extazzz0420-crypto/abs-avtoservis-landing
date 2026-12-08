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

d=$(prep j)
python3 - "$d" <<'PY'
import sys, pathlib
p = pathlib.Path(sys.argv[1])/'dist/kuzov.html'
p.write_text('<!DOCTYPE html>\n<html lang="ru"><head><meta charset="utf-8"><title>kuzov</title>\n'
             '<meta name="robots" content="noindex, nofollow">\n'
             '<link rel="canonical" href="https://abs.maveno.ru/kuzov.html">\n'
             '</head><body><h1>kuzov</h1></body></html>\n', encoding='utf-8')
PY
run "J. legacy-переезд kuzov.html заменён обычной noindex-страницей с self-canonical" "$d"

d=$(prep k)
PORT=$((21000 + RANDOM % 900))
# Карта остаётся рядом с сайтом и на сервере, но из сборки убрана: сеть не подмена.
cp "$d/dist/sitemap.xml" "$d/sitemap.xml"
grep -rl "https://abs.maveno.ru" "$d" | while read -r f; do
  sed -i "s#https://abs.maveno.ru#http://127.0.0.1:$PORT#g" "$f"
done
rm "$d/dist/sitemap.xml"
# Сервер отдаёт здоровую публикацию (сборка + карта): сеть в порядке, а в самой
# сборке карты нет. Именно это и должно валить аудит, а не сеть.
mkdir -p "$d/live" && cp -a "$d/dist/." "$d/live/" && cp "$d/sitemap.xml" "$d/live/sitemap.xml"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$d/live" >/dev/null 2>&1 &
SRV=$!
sleep 1
echo "── K. --dist --live без карты в сборке: сеть её не заменяет"
node "$AUDIT" --site="$d" --dist --live 2>&1 | grep -E "^(sitemap:|  · |ИТОГ)" | head -4 || true
echo
kill "$SRV" 2>/dev/null

d=$(prep l)
# Страница-переезд убрана из сборки и манифеста: ключ конфига обязан это заметить.
rm "$d/dist/kuzov.html"
grep -v '^kuzov.html$' "$d/DEPLOY-MANIFEST.txt" > "$d/DEPLOY-MANIFEST.txt.tmp"
mv "$d/DEPLOY-MANIFEST.txt.tmp" "$d/DEPLOY-MANIFEST.txt"
run "L. объявленный переезд kuzov.html убран из сборки и манифеста" "$d"

d=$(prep m)
python3 - "$d" <<'PY'
import sys, pathlib
p = pathlib.Path(sys.argv[1])/'dist/kuzov.html'
p.write_text('<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow">'
             '<meta http-equiv="refresh" content="0; url=//kuzov/index.html"></head><body>x</body></html>', encoding='utf-8')
PY
run "M. переезд на protocol-relative адрес (//kuzov/index.html) — чужой хост" "$d"

d=$(prep n)
sed -i 's/"redirect_pages"/"redirect_page"/' "$d/site-config.json"
run "N. опечатка верхнего ключа redirect_pages молча отключала контракт" "$d"
