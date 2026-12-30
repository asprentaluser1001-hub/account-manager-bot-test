import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
test('private /start pins the warning and booking menu once, retrying a failed pin',async()=>{
 Object.assign(process.env,{DB_PATH:':memory:',TELEGRAM_BOT_TOKEN:'mock',TELEGRAM_ADMIN_ID:'999',TELEGRAM_MINI_APP_URL:'https://example.invalid/miniapp',V3_PREVIEW:'false'});
 const bot=require('../dist/lib/telegramBot.js');
 const {db}=require('../dist/db.js');
 const original=globalThis.fetch, messages=[],pins=[];
 const commands=[[1,'/start'],[1,'/start again'],[2,'/home'],[2,'/start'],[2,'/start'],[3,'/start','group']];
 let finish;
 const done=new Promise(resolve=>{finish=resolve});
 globalThis.fetch=async(url,opts)=>{
  const method=url.split('/').pop(),data=JSON.parse(opts.body);
  let result=true;
  if(method==='getUpdates'){
   if(data.offset){finish();return new Promise(()=>{})}
   result=commands.map(([id,text,type='private'],i)=>({update_id:i+1,message:{chat:{id,type},text}}));
  }
  if(method==='sendMessage'){messages.push(data);result={message_id:messages.length}}
  if(method==='pinChatMessage'){
   pins.push(data);
   if(data.message_id===4)return Response.json({ok:false,description:'mock failure'});
  }
  return Response.json({ok:true,result});
 };
 try{
  bot.startTestBot();await done;
  assert.equal(messages.length,5);
  for(const m of messages){
   assert.match(m.text,/SCAM ALERT.*@cb8355.*₹100/s);
   assert.match(JSON.stringify(m.reply_markup),/Open Mini App.*Show Proofs/);
  }
  assert.deepEqual(pins.map(p=>[p.chat_id,p.message_id,p.disable_notification]),[['1',1,true],['2',4,true],['2',5,true]]);
  assert.equal(db.prepare('SELECT count(*) n FROM bot_warning_pins').get().n,2);
 }finally{globalThis.fetch=original;db.close()}
});
