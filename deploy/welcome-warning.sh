#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
live=/root/flingroulette-v4-prod
unit=account-manager-test.service


check_service(){
  local pid
  pid=$(systemctl show -p MainPID --value "$unit")
  [[ "$pid" -gt 1 && $(readlink -f "/proc/$pid/cwd") == "$live/server" ]] || { echo 'Service mismatch. Stopping.'; exit 1; }
  ss -ltnp 'sport = :4000' | grep -F "pid=$pid," >/dev/null
  curl -fsS --max-time 5 http://127.0.0.1:4000/api/health | grep -F '"ok":true' >/dev/null
}
check_service
work=$(mktemp -d /root/warning.XXXXXXXX)
mkdir "$work/stage" "$work/backup"
echo "Workspace: $work"
cat >"$work/update.diff" <<'PATCH'
diff --git a/server/lib/telegramBot.ts b/server/lib/telegramBot.ts
index 21ce1eb..6992f60 100644
--- a/server/lib/telegramBot.ts
+++ b/server/lib/telegramBot.ts
@@ -80,6 +80,25 @@ async function showProofs(chatId:string){
 }
-function welcomeText(){return `Welcome!\n\n${availabilityText()}\n\n${rateList()}\n\n${miniAppPrompt()?.text||''}\n\nTime starts at approval.\n${sandboxMode?'Test only · No payment collected.':'Payment is verified by the admin before access is sent.'}`;}
-async function showWelcome(chatId:string,firstVisit:boolean){
+const paymentWarning = [
+ '🚨 SCAM ALERT · FlingRoulette',
+ 'Someone is pretending to be the bot owner. Pay only through this bot or directly to @cb8355.',
+ 'Check the exact username before paying. Ignore payment links and QR codes from anyone else. Never share your OTP or UPI PIN.',
+].join('\n');
+
+db.exec('CREATE TABLE IF NOT EXISTS bot_warning_pins (chat_id TEXT PRIMARY KEY, message_id INTEGER NOT NULL)');
+async function pinWelcomeOnce(chatId:string,messageId:number){
+ if(!Number.isSafeInteger(messageId))return;
+ try{
+  if(db.prepare('SELECT 1 FROM bot_warning_pins WHERE chat_id=?').get(chatId))return;
+  const pinned=await api('pinChatMessage',{chat_id:chatId,message_id:messageId,disable_notification:true});
+  if(pinned===true)db.prepare('INSERT OR IGNORE INTO bot_warning_pins(chat_id,message_id) VALUES (?,?)').run(chatId,messageId);
+ }catch{
+  console.warn('[Bot] Welcome delivered but pin failed. Will retry on the next /start.');
+ }
+}
+
+function welcomeText(){return `${paymentWarning}\n\nWelcome!\n\nAvailability when sent: ${availabilityText()}\n\n${rateList()}\n\n${miniAppPrompt()?.text||''}\n\nTime starts at approval.\n${sandboxMode?'Test only · No payment collected.':'Payment is verified by the admin before access is sent.'}`;}
+async function showWelcome(chatId:string,firstVisit:boolean,pin=false){
  if(firstVisit)await sendProofPhotos(chatId);
- await say(chatId,welcomeText(),menu());
+ const sent=await say(chatId,welcomeText(),menu());
+ if(pin)await pinWelcomeOnce(chatId,sent?.message_id);
 }
@@ -175,3 +194,3 @@ async function handleMessage(m:any){
   const seen=db.prepare('SELECT chat_id FROM bot_visitors WHERE chat_id=?').get(chatId);
-  await showWelcome(chatId,!seen);
+  await showWelcome(chatId,!seen,/^\/start(?:@\w+)?(?:\s|$)/.test(text));
   if(!seen)db.prepare('INSERT OR IGNORE INTO bot_visitors VALUES (?,?)').run(chatId,new Date().toISOString());
PATCH
cd "$live"
tar -cf - server/*.ts server/lib server/routes server/package.json server/tsconfig.json | tar -xf - -C "$work/stage"
cd "$work/stage"
git apply --check "$work/update.diff"
git apply "$work/update.diff"
ln -s "$live/server/node_modules" server/node_modules
(cd server && npm run build)
grep -F 'pinChatMessage' server/dist/lib/telegramBot.js >/dev/null
echo "Build passed."
if [[ ${1:-} != --install ]]; then exit 0; fi
cd "$live"
check_service
git apply --check "$work/update.diff"
files=(server/lib/telegramBot.ts server/dist/lib/telegramBot.js)
cp --parents -p "${files[@]}" "$work/backup/"
rollback(){
 trap - ERR INT TERM
 echo 'Restoring previous bot files'
 cp -a "$work/backup/." "$live/"
 systemctl restart "$unit"
 exit 1
}
trap rollback ERR INT TERM
for file in "${files[@]}"; do
 install -m 644 "$work/stage/$file" "$file.next"
 mv "$file.next" "$file"
done
systemctl restart "$unit"
curl -fsS --retry 8 --retry-connrefused --retry-delay 1 --max-time 5 http://127.0.0.1:4000/api/health | grep -F '"ok":true' >/dev/null
check_service
trap - ERR INT TERM
echo "Installed. Send /start in your private bot chat. Backup: $work/backup"
