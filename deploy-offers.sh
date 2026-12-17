#!/bin/bash
set -euo pipefail
cd /root/flingroulette-v4-prod/client
test -s dist/index.html && test -f src/MiniApp.tsx || { echo "Missing live files"; exit 1; }
work=$(mktemp -d /root/offers.XXXXXXXX)
echo "Backup: $work"
cp -a dist src/MiniApp.tsx "$work/"
mkdir "$work/build"
tar --exclude='./node_modules' --exclude='./dist' --exclude='./.git' -cf - . | tar -xf - -C "$work/build"
ln -s "$PWD/node_modules" "$work/build/node_modules"
(
cd "$work/build"
python3 - <<'PY'
from pathlib import Path
p=Path('src/MiniApp.tsx')
s=p.read_text()
import re
s=re.sub(r'\n    <section className="mini-feature mini-support">\s*<h2>FlingRoulette offers</h2>\s*<p>Get booking deals in our Telegram group\.</p>\s*<a className="mini-extend" href="https://t.me/flingsterid">Join offers group ↗</a>\s*</section>', '', s)
for before,after in [["'history'|'help'","'history'|'offers'|'help'"],["'history','help'","'history','offers','help'"],["const NAV_ICONS={","const NAV_ICONS={offers:'M3 3h9l9 9-9 9-9-9z M8 7a1 1 0 1 0 0 2 1 1 0 1 0 0-2',"],["<nav ref={mainNavRef}","<nav style={{gridTemplateColumns:'repeat(5,minmax(0,1fr))'}} ref={mainNavRef}"],["{tab==='help'&&","{tab==='offers'&&<section className=\"mini-page\">\n    <h1>Offers</h1>\n    <article className=\"mini-feature mini-support\">\n     <svg width=\"48\" height=\"48\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" strokeWidth=\"1.5\" strokeLinejoin=\"round\" aria-hidden=\"true\"><path d={NAV_ICONS.offers}/></svg>\n     <h2>FlingRoulette deals</h2>\n     <p>Join our Telegram group for the latest booking offers. Check each post for eligible plans and expiry dates.</p>\n     <a className=\"mini-extend\" href=\"https://t.me/flingsterid\">Join offers group ↗</a>\n    </article>\n   </section>}\n   {tab==='help'&&"]]:
    if s.count(before)!=1: raise SystemExit("Unexpected layout or already updated. No deployment.")
    s=s.replace(before,after)
p.write_text(s)
PY
npm run build
test -s dist/index.html
grep -qF 'https://t.me/flingsterid' dist/assets/*.js
)
cmp "$work/MiniApp.tsx" src/MiniApp.tsx
cp -a "$work/build/dist/assets/." dist/assets/
cp "$work/build/src/MiniApp.tsx" src/MiniApp.tsx
cp "$work/build/dist/index.html" dist/.offers-new.html
mv dist/.offers-new.html dist/index.html
if ! curl -fsS --max-time 8 http://127.0.0.1:4000/miniapp | cmp -s - dist/index.html; then
  cp "$work/dist/index.html" dist/index.html
  cp "$work/MiniApp.tsx" src/MiniApp.tsx
  echo "Local check failed. Restored original page."
  exit 1
fi
echo 'Offers page deployed locally. No messages sent.'
