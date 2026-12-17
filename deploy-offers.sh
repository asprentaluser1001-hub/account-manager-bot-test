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
anchor='<section className="mini-intro">'
if s.count(anchor)!=1 or 'Join offers group' in s: raise SystemExit("Unexpected layout or already updated. No deployment.")
end=s.index('</section>',s.index(anchor))+len('</section>')
p.write_text(s[:end]+"""
    <section className="mini-feature mini-support">
      <h2>FlingRoulette offers</h2>
      <p>Get booking deals in our Telegram group.</p>
      <a className="mini-extend" href="https://t.me/flingsterid">Join offers group ↗</a>
    </section>"""+s[end:])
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
cd ../server
cat > "$work/notify-reopening.mjs" <<'JS'
// Run in server/ with Node 24: node --env-file=.env notify-reopening.mjs [--send]
import {DatabaseSync} from 'node:sqlite';
import {existsSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';

const path = process.env.DB_PATH || './data.db';
const token = process.env.TELEGRAM_BOT_TOKEN;
const live = process.argv[2] === '--send';
const url = 'https://ipji1.aiccloud.online/miniapp';
const message = {
  text: '✅ FlingRoulette bookings are back online! Tap below to check availability and book. If an older button gets stuck, send /start for a fresh one. You can keep your chat history.',
  disable_notification: false,
  reply_markup: {inline_keyboard: [[{text:'Open Mini App', web_app:{url}}]]}
};
if (!existsSync(path)) throw Error('Cannot find the bot database. Check DB_PATH.');
const db = new DatabaseSync(path,{readOnly:!live});
const ids = db.prepare('SELECT DISTINCT chat_id FROM bot_visitors').all()
  .map(row=>String(row.chat_id)).filter(id=>/^[1-9]\d*$/.test(id) && id!==process.env.TELEGRAM_ADMIN_ID);
console.log(message.text, url, 'Eligible private bot chats:', ids.length);
if (!live) process.exit(0);
if (!token) throw Error('Missing TELEGRAM_BOT_TOKEN');
async function telegram(method,body) {
  try {
    const response = await fetch('https://api.telegram.org/bot'+token+'/'+method,{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
      signal:AbortSignal.timeout(15000)
    });
    return await response.json();
  } catch {throw Error('Unconfirmed Telegram response. Pausing to avoid duplicates.');}
}
const bot = await telegram('getMe',{});
if (bot.result?.username?.toLowerCase() !== 'cb8355_bot') throw Error('Unexpected bot. Stopped.');
const page = await fetch(url,{redirect:'error',signal:AbortSignal.timeout(10000)});
if (!page.ok || !(await page.text()).includes('FlingRoulette')) throw Error('Check Mini App URL');
db.exec('CREATE TABLE IF NOT EXISTS miniapp_reopening_dec26 (chat_id TEXT PRIMARY KEY,status TEXT NOT NULL)');
const claim = db.prepare("INSERT OR IGNORE INTO miniapp_reopening_dec26 VALUES (?, 'pending')");
const mark = db.prepare('UPDATE miniapp_reopening_dec26 SET status=? WHERE chat_id=?');
for (const chat_id of ids) {
  if (!claim.run(chat_id).changes) continue;
  let result = await telegram('sendMessage',{chat_id,...message});
  if (result.error_code===429) {
    await sleep(1000*(1+Number(result.parameters?.retry_after||30)));
    result = await telegram('sendMessage',{chat_id,...message});
  }
  if (result.error_code===429) {
    db.prepare('DELETE FROM miniapp_reopening_dec26 WHERE chat_id=?').run(chat_id);
    throw Error('Rate limited. Resume later.');
  }
  mark.run(result.ok?'sent':'failed',chat_id);
  if (!result.ok && result.error_code!==403 && result.description!=='Bad Request: chat not found')
    throw Error('Telegram rejected a message. Stopped. Code '+result.error_code);
  await sleep(100);
}
console.table(db.prepare('SELECT status,count(*) AS total FROM miniapp_reopening_dec26 GROUP BY status').all());
db.close();

JS
DB_PATH=/root/account-manager-bot-test/server/test.db node --env-file-if-exists=.env "$work/notify-reopening.mjs"
