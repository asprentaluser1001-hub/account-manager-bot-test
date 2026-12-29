import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const token='123456:test-mini-app-token';
function signed(id,authDate=Math.floor(Date.now()/1000),withSignature=false,profile={first_name:'Preview',last_name:'Customer'}){
 const fields={auth_date:String(authDate),user:JSON.stringify({...profile,id}),...(withSignature?{signature:'telegram-ed25519-signature'}:{})};
 const check=Object.entries(fields).sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>`${key}=${value}`).join('\n');
 const secret=createHmac('sha256','WebAppData').update(token).digest();
 const hash=createHmac('sha256',secret).update(check).digest('hex');
 return new URLSearchParams({...fields,hash}).toString();
}


test('verified Telegram names satisfy booking validation without changing identity',()=>{
 const {verifyMiniAppData}=require('../dist/lib/miniAppAuth.js');
 const profiles=[
  [{first_name:'.'},'Telegram customer'],
  [{first_name:'A'},'Telegram customer'],
  [{first_name:'李'},'Telegram customer'],
  [{first_name:'   '},'Telegram customer'],
  [{},'Telegram customer'],
  [{first_name:'🙂'},'🙂'],
  [{first_name:'A',last_name:'B'},'A B'],
  [{first_name:'  Priya  '},'Priya'],
  [{first_name:'X'.repeat(80)},'X'.repeat(64)],
 ];
 for(const [index,[profile,name]] of profiles.entries()){
  const id=String(80000+index);
  const raw=signed(id,Math.floor(Date.now()/1000),false,profile);
  assert.deepEqual(verifyMiniAppData(raw,token),{id,name});
  assert.throws(()=>verifyMiniAppData(raw.replace(id,'99999'),token),/Invalid/);
 }
});

test('Mini App verifies Telegram identity and keeps customers separated',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'flingroulette-v3-miniapp-'));
 process.env.DB_PATH=join(dir,'v3-preview.db');process.env.V3_PREVIEW='true';process.env.SANDBOX_MODE='true';process.env.PAYMENT_MODE='mock';process.env.TELEGRAM_BOT_TOKEN=token;process.env.TELEGRAM_ADMIN_ID='';
 const express=require('express');
 const {miniAppRouter}=require('../dist/routes/miniApp.js');
 const {db}=require('../dist/db.js');
 const {verifyMiniAppData}=require('../dist/lib/miniAppAuth.js');
  const {createWebOrder,markReset,customerHasFailedReset}=require('../dist/lib/testOrders.js');
  const {saveSetting}=require('../dist/lib/telegramBot.js');
 let server;
 try{
  const alice=signed('12345'),bob=signed('67890');
  assert.equal(verifyMiniAppData(alice,token).id,'12345');
  const signedWithSignature=signed('12345',Math.floor(Date.now()/1000),true);
  assert.equal(verifyMiniAppData(signedWithSignature,token).id,'12345');
  assert.throws(()=>verifyMiniAppData(signedWithSignature.replace('telegram-ed25519-signature','tampered'),token),/Invalid/);
  assert.throws(()=>verifyMiniAppData(signed('12345',Math.floor(Date.now()/1000)-86401),token),/expired/);
  assert.throws(()=>verifyMiniAppData(alice.replace('12345','67890'),token),/Invalid/);
  assert.throws(()=>verifyMiniAppData(alice,token+'other'),/Invalid/);
  db.prepare('INSERT INTO accounts(id,name,email,password,created_at) VALUES (?,?,?,?,?)').run('sample','Sample account','sample@example.invalid','sample-password',new Date().toISOString());
  db.prepare('INSERT INTO accounts(id,name,email,password,created_at) VALUES (?,?,?,?,?)').run('spare','Spare account','spare@example.invalid','spare-password',new Date().toISOString());
  const app=express();app.use('/api/miniapp',miniAppRouter);
  server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const call=async(path,init,method='GET',body)=>{const r=await fetch(base+path,{method,headers:{'X-Telegram-Init-Data':init,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()}};
  for(const hours of [24,168,720]) for(const advance of [true,false]){
   const r=await call('/api/miniapp/book',alice,'POST',{hours,advance});
   assert.equal(r.status,409);assert.match(r.data.error,/admin/);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM test_orders').get().n,0);
  // Reproduce the customer report through both quick and advance booking APIs.
  for(const [index,first_name] of ['.','A','李'].entries()){
   const id=String(91000+index),init=signed(id,Math.floor(Date.now()/1000),false,{first_name});
   const profile=await call('/api/miniapp/me',init);
   assert.equal(profile.status,200);
   assert.deepEqual(profile.data.user,{id,name:'Telegram customer'});
   const quick=await call('/api/miniapp/book',init,'POST',{hours:1});
   assert.equal(quick.status,201,JSON.stringify(quick.data));
   const quickId=new URL(quick.data.checkoutUrl,'http://local').searchParams.get('order');
   const stored=db.prepare('SELECT username,chat_id,customer_key FROM test_orders WHERE id=?').get(quickId);
   assert.deepEqual({...stored},{username:'Telegram customer',chat_id:id,customer_key:id});
   const accountId='short-name-'+index;
   db.prepare('INSERT INTO accounts(id,name,email,password,created_at) VALUES (?,?,?,?,?)').run(accountId,'Sample short name',accountId+'@example.invalid','sample-password',new Date().toISOString());
   const advance=await call('/api/miniapp/book',init,'POST',{hours:1,advance:true,accountId,startsAt:new Date(Date.now()+3600000).toISOString()});
   assert.equal(advance.status,201,JSON.stringify(advance.data));
   const advanceId=new URL(advance.data.checkoutUrl,'http://local').searchParams.get('order');
   assert.deepEqual({...db.prepare('SELECT username,chat_id FROM test_orders WHERE id=?').get(advanceId)},{username:'Telegram customer',chat_id:id});
   assert.equal((await call('/api/miniapp/me',init)).data.active,null);
  }
  assert.equal((await call('/api/miniapp/me','')).status,401);
  assert.equal((await call('/api/miniapp/me',alice.replace('12345','67890'))).status,401);
  assert.equal((await call('/api/miniapp/me',alice)).data.supportUsername,null);
  saveSetting('support_username','AdminSupport42');
  assert.equal((await call('/api/miniapp/me',alice)).data.supportUsername,'AdminSupport42');
  saveSetting('support_username','invalid/name');
  assert.equal((await call('/api/miniapp/me',alice)).data.supportUsername,null);
  const created=await call('/api/miniapp/book',alice,'POST',{hours:1});
  assert.equal(created.status,201,JSON.stringify(created.data));assert.match(created.data.checkoutUrl,/^\/checkout\?order=/);
  const account=await call('/api/miniapp/me',alice);assert.equal(account.status,200);assert.equal(account.data.recent.length,0);
  const orderId=new URL(created.data.checkoutUrl,'http://local').searchParams.get('order');
  db.prepare("UPDATE test_orders SET status='delivered',account_id='sample',expires_at=?,approved_at=? WHERE id=?").run(new Date(Date.now()+3600000).toISOString(),new Date().toISOString(),orderId);
  db.prepare('UPDATE accounts SET sold=1,sold_until=(SELECT expires_at FROM test_orders WHERE id=?) WHERE id=?').run(orderId,'sample');
  db.prepare("INSERT INTO auto_reset_schedule VALUES (?,(SELECT expires_at FROM test_orders WHERE id=?),'pending',?)").run('sample',orderId,new Date().toISOString());
  assert.equal((await call('/api/miniapp/me',alice)).data.active.id,orderId);
  assert.equal((await call('/api/miniapp/me',alice)).data.active.credentials.password,'sample-password');
  const other=await call('/api/miniapp/me',bob);assert.equal(other.data.active,null);assert.equal(other.data.recent.length,0);
  assert.equal((await call('/api/miniapp/book',alice,'POST',{hours:1})).status,409);
  assert.equal((await call('/api/miniapp/extend',bob,'POST',{orderId})).status,404);
  const extension=await call('/api/miniapp/extend',alice,'POST',{orderId});assert.equal(extension.status,201);
  assert.match(extension.data.checkoutUrl,/^\/checkout\?order=/);
  db.prepare('UPDATE test_orders SET hours=0.5 WHERE id=?').run(orderId);
  const blocked=await call('/api/miniapp/extend',alice,'POST',{orderId});assert.equal(blocked.status,409);assert.match(blocked.data.error,/30-minute/);
  assert.equal((await call('/api/miniapp/me',alice)).data.active.extensionRequested,false);
  saveSetting('support_username','AdminSupport42');
  markReset('sample',false,'External password verification failed');
  assert.equal(customerHasFailedReset('12345'),true);
  const held=await call('/api/miniapp/me',alice);
  assert.equal(held.data.blocked,true);
  assert.equal(held.data.supportUsername,'AdminSupport42');
  assert.equal(held.data.recent.find(item=>item.id===orderId).status,'reset_failed');
  const retry=await call('/api/miniapp/book',alice,'POST',{hours:1});
  assert.equal(retry.status,400);
  assert.match(retry.data.error,/Booking paused/);
  assert.equal(createWebOrder('Regular Customer','',1).order.chat_id,'web');
 }finally{if(server)await new Promise(resolve=>server.close(resolve));db.close();rmSync(dir,{recursive:true,force:true})}
});


