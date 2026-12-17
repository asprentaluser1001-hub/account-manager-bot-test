#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
live=/root/flingroulette-v4-prod
unit=account-manager-test.service
base=48a747061960a2e5b588a615376b952dde4395fa
head=ae9efd09db1f7c39533c4ebf761752a7be577b3f
check_service(){
  local pid
  pid=$(systemctl show -p MainPID --value "$unit")
  [[ "$pid" -gt 1 && $(readlink -f "/proc/$pid/cwd") == "$live/server" ]] || { echo 'Service mismatch. Stopping.'; exit 1; }
  ss -ltnp 'sport = :4000' | grep -F "pid=$pid," >/dev/null
  curl -fsS --max-time 5 http://127.0.0.1:4000/api/health | grep -F '"ok":true' >/dev/null
}
check_service
work=$(mktemp -d /root/glass.XXXXXXXX)
echo "Workspace: $work"
trap 'echo "Check failed at line $LINENO. Staging stopped."' ERR
git init -q "$work/repo"
git -C "$work/repo" fetch -q --depth=3 https://github.com/asprentaluser1001-hub/account-manager-bot-test.git "$head"
git -C "$work/repo" diff "$base" "$head" -- client server/routes/appearance.ts > "$work/change.diff"
mkdir "$work/stage" "$work/backup"
cd "$live"
# Keep credentials and live databases out of staging.
tar --exclude=node_modules --exclude=dist --exclude='.env*' --exclude='*.db*' --exclude='.git' -cf - client server/*.ts server/lib server/routes server/package.json server/tsconfig.json | tar -xf - -C "$work/stage"
cd "$work/stage"
git apply --check "$work/change.diff"
git apply "$work/change.diff"
for part in client server; do
  ln -s "$live/$part/node_modules" "$part/node_modules"
  (cd "$part"; npm run build)
done
test -s server/dist/routes/appearance.js
grep -F 'api/appearance/glass' client/dist/assets/*.js >/dev/null
test -s client/dist/backgrounds/sapphire.svg
echo 'Build passed. No live changes yet.'
if [[ ${1:-} != --install ]]; then exit 0; fi
check_service
cd "$live"
# No partial updates over an unknown release.
files=(client/src/App.tsx client/src/MiniApp.tsx client/src/main.tsx server/routes/appearance.ts server/dist/routes/appearance.js client/dist/index.html)
for f in "${files[@]}"; do
  test -f "$f"
  cp --parents -p "$f" "$work/backup"
done
new=(client/public/backgrounds/sapphire.svg client/dist/backgrounds/sapphire.svg client/src/Glass.tsx client/src/glass.css)
for f in "${new[@]}"; do
  if [[ -e $f ]]; then echo "Existing file $f. Stopping."; exit 1; fi
done
git apply --check "$work/change.diff"
rollback(){
  trap - ERR INT TERM
  echo 'Restoring previous files'
  cp -a "$work/backup/." "$live/"
  for f in "${new[@]}"; do if [[ -f "$f" ]]; then mv "$f" "$work/$(echo "$f"|tr / _)"; fi; done
  systemctl restart "$unit"
  exit 1
}
trap rollback ERR INT TERM
cp -a "$work/stage/client/dist/assets/." client/dist/assets/
for f in "${new[@]}" "${files[@]}"; do
  install -m 644 "$work/stage/$f" "$f.next"
  mv "$f.next" "$f"
done
systemctl restart "$unit"
curl -fsS --retry 8 --retry-connrefused --retry-delay 1 --max-time 5 http://127.0.0.1:4000/api/appearance/glass | grep -F '"revision"' >/dev/null
curl -fsS --max-time 5 http://127.0.0.1:4000/miniapp | cmp - client/dist/index.html
curl -fsS --max-time 5 http://127.0.0.1:4000/api/health | grep -F '"ok":true' >/dev/null
trap - ERR INT TERM
echo "Installed. Previous files in $work/backup. Open More > Mini App glass."
