import {indiaMonthWindow} from './reportingPeriod';
import { randomBytes, randomUUID } from 'crypto';
import { db } from '../db';
import {assertBookingWindow,releaseHold,availability} from './v5Bookings';

export type TestOrder = { account_name?:string|null; account_email?:string|null; customer_key?:string|null; payment_provider?:string; cashfree_session_id?:string|null; cashfree_environment?:'sandbox'|'production'|null; id:string; chat_id:string; username:string; hours:number; amount:number; status:string; account_id:string|null; created_at:string; claimed_at:string|null; approved_at:string|null; expires_at:string|null; delivered_at:string|null; error:string|null; source:string; access_token:string|null; customer_contact:string|null; payment_reference:string|null; proof_data_url:string|null; has_proof?:number; coupon_booking?:number; coupon_id?:string|null; duration_minutes?:number|null; history_hidden:number };
export const PRICES: Record<number,number> = {0.5:70,1:100,2:150,3:200,168:750,720:1800};
export const directPlans = [
 {hours:24,label:'1 day',amount:null},
 {hours:168,label:'1 week',amount:PRICES[168]},
 {hours:720,label:'1 month',amount:PRICES[720]},
];
export const directOnly=(hours:number)=>directPlans.some(plan=>plan.hours===hours);
export const directMessage='Contact the admin to check availability before paying. Pay the admin directly after confirmation.';
export const onlinePrices=Object.fromEntries(Object.entries(PRICES).filter(([h])=>!directOnly(Number(h))));

db.exec(`CREATE TABLE IF NOT EXISTS test_orders (
 id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, username TEXT NOT NULL, hours INTEGER NOT NULL,
 amount INTEGER NOT NULL, status TEXT NOT NULL, account_id TEXT,
 created_at TEXT NOT NULL, claimed_at TEXT, approved_at TEXT, expires_at TEXT,
 delivered_at TEXT, error TEXT
);
CREATE INDEX IF NOT EXISTS idx_test_orders_status ON test_orders(status);
CREATE INDEX IF NOT EXISTS idx_test_orders_account ON test_orders(account_id);
CREATE INDEX IF NOT EXISTS idx_test_orders_created ON test_orders(created_at DESC);
`);
for (const [name, definition] of [
 ['source', "TEXT NOT NULL DEFAULT 'telegram'"],
 ['access_token', 'TEXT'],
 ['customer_contact', 'TEXT'],
 ['payment_reference', 'TEXT'],
 ['proof_data_url', 'TEXT'],
 ['end_notified_at', 'TEXT'],
 ['payment_provider',"TEXT NOT NULL DEFAULT 'imb'"],
 ['cashfree_session_id','TEXT'],
 ['cashfree_environment','TEXT'],
 ['gateway_payment_url','TEXT'],
 ['gateway_phonepe_link','TEXT'],
 ['gateway_paytm_link','TEXT'],
 ['gateway_bhim_link','TEXT'],
 ['gateway_check_link','TEXT'],
 ['order_type', "TEXT NOT NULL DEFAULT 'booking'"],
 ['parent_order_id', 'TEXT'],
 ['duration_minutes','INTEGER'],
 ['reminder_notified_at','TEXT'],
 ['customer_key','TEXT'],
 ['coupon_id','TEXT'],
] as const) {
 const columns=db.prepare('PRAGMA table_info(test_orders)').all() as Array<{name:string}>;
 if(!columns.some(column=>column.name===name))db.exec(`ALTER TABLE test_orders ADD COLUMN ${name} ${definition}`);
}
export function saveGatewayLinks(id:string,links:{payment_url?:string;phonepe_link?:string;paytm_link?:string;bhim_link?:string;check_link?:string}){
 db.prepare('UPDATE test_orders SET gateway_payment_url=?,gateway_phonepe_link=?,gateway_paytm_link=?,gateway_bhim_link=?,gateway_check_link=? WHERE id=?').run(links.payment_url||null,links.phonepe_link||null,links.paytm_link||null,links.bhim_link||null,links.check_link||null,id);
}
export function markGatewayError(id:string,message:string){releaseHold(id);db.prepare("UPDATE test_orders SET status='payment_gateway_error',error=? WHERE id=? AND status='awaiting_payment_claim'").run(message.slice(0,300),id);}
export function claimGatewayPayment(id:string,utr:string|null){
 return db.prepare("UPDATE test_orders SET status='payment_claimed',claimed_at=?,payment_reference=? WHERE id=? AND source='web' AND status='awaiting_payment_claim'").run(new Date().toISOString(),utr,id).changes>0;
}
export function getOrder(id:string):TestOrder|undefined {return db.prepare('SELECT * FROM test_orders WHERE id = ?').get(id) as TestOrder|undefined;}
export function recentOrders():TestOrder[]{return db.prepare(`SELECT o.id,o.chat_id,o.username,o.hours,o.amount,o.status,o.account_id,a.name AS account_name,a.email AS account_email,o.created_at,o.claimed_at,o.approved_at,o.expires_at,o.delivered_at,o.error,o.source,o.customer_contact,o.payment_reference,o.order_type,o.parent_order_id,o.coupon_id IS NOT NULL AS coupon_booking,o.history_hidden,CASE WHEN o.proof_data_url IS NOT NULL AND length(o.proof_data_url)>0 THEN 1 ELSE 0 END AS has_proof FROM test_orders o LEFT JOIN accounts a ON a.id=o.account_id WHERE o.history_hidden=0 ORDER BY o.created_at DESC LIMIT 200`).all() as TestOrder[];}
if(!(db.prepare('PRAGMA table_info(test_orders)').all() as Array<{name:string}>).some(column=>column.name==='history_hidden'))db.exec('ALTER TABLE test_orders ADD COLUMN history_hidden INTEGER NOT NULL DEFAULT 0');
export function hideOrderHistory(ids:string[]):number {
 if(!Array.isArray(ids)||!ids.length||ids.length>200||ids.some(id=>typeof id!=='string'||!/^(?:BOT|WEB|MAN|EXT|MAN-EXT)-[A-F0-9]{8}$/.test(id)))throw new Error('Select valid booking history entries');
 return db.transaction(()=>{
  const unique=[...new Set(ids)];
  const orders=unique.map(id=>getOrder(id));
  if(orders.some(order=>!order||order.history_hidden))throw new Error('Refresh history and select existing entries');
  for(const order of orders){
   if(!['expired','rejected','payment_gateway_error','reset_failed','cancelled'].includes(order!.status)||
     (order!.account_id&& (db.prepare('SELECT sold FROM accounts WHERE id=?').get(order!.account_id) as {sold:number}|undefined)?.sold))
     throw new Error('Only finished bookings with released accounts can be removed from history');
  }
  const update=db.prepare('UPDATE test_orders SET history_hidden=1 WHERE id=? AND history_hidden=0');
  for(const id of unique)update.run(id);
  return unique.length;
 })();
}
db.exec(`CREATE TABLE IF NOT EXISTS booking_blocks (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, identity TEXT NOT NULL,
 order_id TEXT NOT NULL, account_id TEXT NOT NULL, customer_name TEXT NOT NULL,
 reason TEXT NOT NULL, blocked_at TEXT NOT NULL, approved_at TEXT,
 UNIQUE(kind,identity)
);
CREATE TABLE IF NOT EXISTS booking_block_migrations (version INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS booking_block_approvals (
 id TEXT PRIMARY KEY, block_id TEXT NOT NULL, order_id TEXT NOT NULL,
 account_id TEXT NOT NULL, customer_name TEXT NOT NULL,
 approval_override INTEGER NOT NULL, approved_at TEXT NOT NULL
);`);
if(!(db.prepare('PRAGMA table_info(booking_blocks)').all() as Array<{name:string}>).some(column=>column.name==='approval_override'))
 db.exec('ALTER TABLE booking_blocks ADD COLUMN approval_override INTEGER NOT NULL DEFAULT 0');
function holdCustomer(order:TestOrder,reason:string):void {
 const kind=/^\d{1,20}$/.test(order.chat_id)?'telegram':'web';
 const identity=kind==='web'?order.customer_key:order.chat_id;
 if(!identity||(kind==='telegram'&&!/^\d{1,20}$/.test(identity)))return;
 db.prepare(`INSERT INTO booking_blocks(id,kind,identity,order_id,account_id,customer_name,reason,blocked_at,approved_at)
 VALUES (?,?,?,?,?,?,?,?,NULL) ON CONFLICT(kind,identity) DO UPDATE SET
 order_id=excluded.order_id,account_id=excluded.account_id,customer_name=excluded.customer_name,
 reason=excluded.reason,blocked_at=excluded.blocked_at,approved_at=NULL`)
 .run(randomUUID(),kind,identity,order.id,order.account_id,order.username,reason.slice(0,300),new Date().toISOString());
}
// Preserve holds from failed bookings that predate this table, once only.
if(!db.prepare('SELECT 1 FROM booking_block_migrations WHERE version=1').get())db.transaction(()=>{
 const legacy=db.prepare("SELECT * FROM test_orders WHERE status='reset_failed' AND COALESCE(order_type,'booking')='booking' ORDER BY approved_at").all() as TestOrder[];
 for(const order of legacy)holdCustomer(order,order.error||'Previous password reset failed');
 db.prepare('INSERT INTO booking_block_migrations(version) VALUES (1)').run();
})();
export function customerIsBlocked(kind:'telegram'|'web',identity:string):boolean {
 return !!identity&&!!db.prepare('SELECT 1 FROM booking_blocks WHERE kind=? AND identity=? AND approved_at IS NULL').get(kind,identity);
}
export function customerHasFailedReset(chatId:string):boolean {return customerIsBlocked('telegram',chatId);}
export function blockCustomerForAccount(accountId:string,reason:string):void {
 const order=db.prepare("SELECT * FROM test_orders WHERE account_id=? AND COALESCE(order_type,'booking')='booking' AND status IN ('approved','delivered','delivery_failed','reset_failed','cancelled') ORDER BY approved_at DESC LIMIT 1").get(accountId) as TestOrder|undefined;
 if(order)holdCustomer(order,reason);
}
export type BookingBlock={id:string;kind:string;order_id:string;account_id:string;customer_name:string;reason:string;blocked_at:string;account_name:string|null;account_sold:number|null;reset_status:string|null};
export function listBookingBlocks():BookingBlock[]{return db.prepare(`SELECT b.id,b.kind,b.order_id,b.account_id,b.customer_name,b.reason,b.blocked_at,a.name AS account_name,a.sold AS account_sold,s.status AS reset_status FROM booking_blocks b LEFT JOIN accounts a ON a.id=b.account_id LEFT JOIN auto_reset_schedule s ON s.account_id=b.account_id WHERE b.approved_at IS NULL ORDER BY b.blocked_at DESC LIMIT 200`).all() as BookingBlock[];}
export function approveCustomerBlock(id:string,override=false):void {
 const block=db.prepare('SELECT account_id,order_id,customer_name FROM booking_blocks WHERE id=? AND approved_at IS NULL').get(id) as {account_id:string;order_id:string;customer_name:string}|undefined;
 if(!block)throw new Error('Customer hold is no longer active');
 const account=db.prepare('SELECT sold FROM accounts WHERE id=?').get(block.account_id) as {sold:number}|undefined;
 const reset=db.prepare('SELECT status FROM auto_reset_schedule WHERE account_id=?').get(block.account_id) as {status:string}|undefined;
 if(!override&&(account?.sold||['pending','running','failed'].includes(reset?.status||'')))throw new Error('Recover or retire the affected ID before approving this customer');
 db.transaction(()=>{
  const approvedAt=new Date().toISOString();
  db.prepare('UPDATE booking_blocks SET approved_at=?,approval_override=? WHERE id=? AND approved_at IS NULL').run(approvedAt,override?1:0,id);
  db.prepare('INSERT INTO booking_block_approvals VALUES (?,?,?,?,?,?,?)').run(randomUUID(),id,block.order_id,block.account_id,block.customer_name,override?1:0,approvedAt);
 })();
}
export function createOrder(chatId:string,username:string,hours:number):TestOrder {
 if(customerHasFailedReset(chatId))throw new Error('Your booking is paused until the admin approves you. Please contact the admin.');
 if (!PRICES[hours] || !/^\d{1,20}$/.test(chatId) || username.length > 64) throw new Error('Invalid order');
 if(!availability(hours).some(a=>!a.used&&!a.resetPending)) throw new Error('No IDs are available right now. Please try again later or contact support.');
 const id='BOT-'+randomUUID().slice(0,8).toUpperCase(),accessToken=randomBytes(24).toString('base64url'),now=new Date().toISOString();
 db.prepare("INSERT INTO test_orders (id,chat_id,username,hours,amount,status,created_at,source,access_token) VALUES (?,?,?,?,?,?,?,'telegram',?)").run(id,chatId,username,hours,PRICES[hours],'awaiting_payment_claim',now,accessToken);
 return getOrder(id)!;
}
export function createWebOrder(name:string,contact:string,hours:number,customerKey=randomBytes(24).toString('base64url'),chatId='web',couponId:string|null=null,bonusMinutes=0,hour80=false):{order:TestOrder;accessToken:string}{
 name=name.trim();contact=contact.trim();
 if(!PRICES[hours]||name.length<2||name.length>64||contact.length>100||!customerKey)throw new Error('Enter a valid name');
 if(customerIsBlocked('web',customerKey)||(/^\d{1,20}$/.test(chatId)&&customerHasFailedReset(chatId)))throw new Error('Booking paused. Please contact the admin for approval before booking again.');
 if(hour80 && (!couponId || hours!==1 || bonusMinutes!==0))throw new Error('Invalid one-hour offer');
 const free=!!couponId&&!bonusMinutes&&!hour80;
 const amount=free?0:hour80?80:PRICES[hours];
 if(!availability(hours,bonusMinutes).some(a=>!a.used&&!a.resetPending))throw new Error('Currently unavailable. Please try again later.');
 const id='WEB-'+randomUUID().slice(0,8).toUpperCase(),accessToken=randomBytes(24).toString('base64url'),now=new Date().toISOString();
 db.prepare("INSERT INTO test_orders (id,chat_id,username,hours,amount,status,created_at,source,access_token,customer_contact,customer_key,coupon_id,claimed_at,duration_minutes) VALUES (?,?,?,?,?,?,?,'web',?,?,?,?,?,?)").run(id,chatId,name,hours,amount,free?'payment_claimed':'awaiting_payment_claim',now,accessToken,contact,customerKey,couponId,free?now:null,bonusMinutes?hours*60+bonusMinutes:null);
 return {order:getOrder(id)!,accessToken};
}
export function createManualBooking(name:string,contact:string,hours:number,amount:number,accountId:string,chatId:string):TestOrder {
 name=name.trim();contact=contact.trim();
 if(name.length<2||name.length>64||contact.length>100||!(hours===24||PRICES[hours])||!Number.isSafeInteger(amount)||amount<0||amount>100000)throw new Error('Enter a valid customer, duration and amount');
 if(chatId&&customerHasFailedReset(chatId))throw new Error('This customer needs admin approval before another booking');
 if(chatId||process.env.V3_PREVIEW==='true'){
  if(!/^\d{1,20}$/.test(chatId)||!db.prepare('SELECT chat_id FROM bot_visitors WHERE chat_id=?').get(chatId))throw new Error('Ask the customer to start the Telegram bot and send you their /id number');
  if(!process.env.TELEGRAM_BOT_TOKEN)throw new Error('Telegram bot is not configured');
 }
 const id='MAN-'+randomUUID().slice(0,8).toUpperCase(),now=new Date(),ends=new Date(now.getTime()+hours*3600000).toISOString();
 return db.transaction(()=>{
  if(!availableAccounts().some(account=>account.id===accountId))throw new Error('Account is unavailable');
  assertBookingWindow(accountId,now.toISOString(),new Date(Date.parse(ends)+120000).toISOString());
  const sold=db.prepare('UPDATE accounts SET sold=1,sold_until=? WHERE id=? AND sold=0').run(ends,accountId);
  if(!sold.changes)throw new Error('Account is already in use');
  db.prepare("INSERT INTO auto_reset_schedule(account_id,run_at,status,created_at) VALUES (?,?,'pending',?) ON CONFLICT(account_id) DO UPDATE SET run_at=excluded.run_at,status='pending',created_at=excluded.created_at").run(accountId,ends,now.toISOString());
  db.prepare("INSERT INTO test_orders(id,chat_id,username,hours,amount,status,account_id,created_at,approved_at,expires_at,source,customer_contact) VALUES (?,?,?,?,?,?,?,?,?,?, 'manual',?)").run(id,chatId||'manual',name,hours,amount,chatId?'approved':'delivered',accountId,now.toISOString(),now.toISOString(),ends,contact||null);
  return getOrder(id)!;
 })();
}
export function activeAccounts():Array<{id:string;name:string;soldUntil:string}>{
 return db.prepare("SELECT id,name,sold_until AS soldUntil FROM accounts WHERE sold=1 AND sold_until IS NOT NULL AND sold_until > ? ORDER BY sold_until ASC").all(new Date().toISOString()) as Array<{id:string;name:string;soldUntil:string}>;
}
export function createManualExtension(name:string,contact:string,amount:number,accountId:string):TestOrder {
 name=name.trim();contact=contact.trim();
 if(name.length<2||name.length>64||contact.length>100||amount!==50)throw new Error('Enter a valid customer and the fixed extension amount of ₹50');
 const id='MAN-EXT-'+randomUUID().slice(0,8).toUpperCase(),now=new Date();
 return db.transaction(()=>{
  const account=db.prepare('SELECT id,sold,sold_until FROM accounts WHERE id=?').get(accountId) as {id:string;sold:number;sold_until:string|null}|undefined;
  if(!account||!account.sold||!account.sold_until||new Date(account.sold_until).getTime()<=Date.now())throw new Error('Select an active booking to extend');
  const parent=db.prepare("SELECT id,username,chat_id,customer_contact FROM test_orders WHERE account_id=? AND COALESCE(order_type,'booking')='booking' AND status IN ('approved','delivered','delivery_failed') ORDER BY approved_at DESC LIMIT 1").get(accountId) as {id:string;username:string;chat_id:string;customer_contact:string|null}|undefined;
  if(!parent)throw new Error('No active customer booking is linked to this account');
  const reset=db.prepare('SELECT status FROM auto_reset_schedule WHERE account_id=?').get(accountId) as {status:string}|undefined;
  if(reset?.status!=='pending')throw new Error('Account reset has started or failed; cannot extend');
  if(parent.username.trim().toLowerCase()!==name.toLowerCase())throw new Error('Customer name must match the active booking');
  const original=getOrder(parent.id)!;if(original.hours===0.5)throw new Error('30-minute bookings cannot be extended');
  const newExpiry=new Date(new Date(account.sold_until).getTime()+60*60*1000).toISOString(),created=now.toISOString();
  assertBookingWindow(accountId,account.sold_until,new Date(Date.parse(newExpiry)+120000).toISOString());
  db.prepare('UPDATE accounts SET sold=1,sold_until=? WHERE id=? AND sold=1').run(newExpiry,accountId);
  db.prepare("INSERT INTO auto_reset_schedule(account_id,run_at,status,created_at) VALUES (?,?,'pending',?) ON CONFLICT(account_id) DO UPDATE SET run_at=excluded.run_at,status='pending',created_at=excluded.created_at").run(accountId,newExpiry,created);
  db.prepare('UPDATE test_orders SET expires_at=?,reminder_notified_at=NULL WHERE id=?').run(newExpiry,parent.id);
  db.prepare("INSERT INTO test_orders(id,chat_id,username,hours,amount,status,account_id,created_at,approved_at,expires_at,source,customer_contact,order_type,parent_order_id) VALUES (?,?,?,?,?,'delivered',?,?,?,?, 'manual',?, 'extension',?)").run(id,'manual',name,1,50,accountId,created,created,newExpiry,contact||null,parent?.id||null);
  return getOrder(id)!;
 })();
}
export function submitWebProof(id:string,accessToken:string,paymentReference:string,proofDataUrl:string):TestOrder{
 const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(proofDataUrl);
 if(!match)throw new Error('Upload a PNG, JPEG or WebP payment screenshot');
 const bytes=Buffer.from(match[2],'base64');
 if(bytes.length<12||bytes.length>3*1024*1024)throw new Error('Payment screenshot must be under 3 MB');
 const mime=match[1],valid=mime==='png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):mime==='jpeg'?bytes[0]===255&&bytes[1]===216:bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
 if(!valid)throw new Error('The uploaded file does not match its format');
 paymentReference=paymentReference.trim();
 if(paymentReference.length>80)throw new Error('Payment reference is too long');
 const result=db.prepare("UPDATE test_orders SET status='payment_claimed',claimed_at=?,payment_reference=?,proof_data_url=? WHERE id=? AND access_token=? AND source IN ('web','telegram') AND status='awaiting_payment_claim'").run(new Date().toISOString(),paymentReference||null,proofDataUrl,id,accessToken);
 if(!result.changes)throw new Error('Order not found or payment proof already submitted');
 return getOrder(id)!;
}
export function publicWebOrder(id:string,accessToken:string){
 const order=db.prepare("SELECT id,username,hours,duration_minutes,amount,status,created_at,claimed_at,approved_at,expires_at,error,order_type,parent_order_id,(SELECT starts_at FROM booking_slots WHERE order_id=test_orders.id) AS starts_at,(SELECT hold_until FROM booking_slots WHERE order_id=test_orders.id) AS payment_deadline,payment_provider,cashfree_session_id AS payment_session_id,cashfree_environment,gateway_payment_url AS payment_url,gateway_phonepe_link AS phonepe_link,gateway_paytm_link AS paytm_link,gateway_bhim_link AS bhim_link FROM test_orders WHERE id=? AND access_token=? AND source IN ('web','telegram')").get(id,accessToken) as (Partial<TestOrder>&{payment_session_id?:string|null;payment_url?:string;phonepe_link?:string;paytm_link?:string;bhim_link?:string})|undefined;
 if(!order)throw new Error('Order not found');
 let credentials:null|{email:string;password:string}=null;
 if(['approved','delivered','delivery_failed'].includes(String(order.status))&&order.expires_at&&new Date(order.expires_at).getTime()>Date.now()){
  credentials=db.prepare('SELECT a.email,a.password FROM accounts a JOIN test_orders o ON o.account_id=a.id WHERE o.id=? AND o.access_token=? AND a.sold=1').get(id,accessToken) as {email:string;password:string}|undefined||null;
 }
 return {...order,credentials};
}
export function claimPayment(id:string,chatId:string):TestOrder {
 const result=db.prepare("UPDATE test_orders SET status='payment_claimed', claimed_at=? WHERE id=? AND chat_id=? AND status='awaiting_payment_claim'").run(new Date().toISOString(),id,chatId);
 if(!result.changes) throw new Error('Order not found or already claimed');
 return getOrder(id)!;
}
export function rejectOrder(id:string):TestOrder {
 const result=db.prepare("UPDATE test_orders SET status='rejected' WHERE id=? AND status='payment_claimed'").run(id);
 if(!result.changes) throw new Error('This order cannot be rejected');
 releaseHold(id);
 return getOrder(id)!;
}
export function availableAccounts():Array<{id:string;name:string}>{
 return db.prepare(`SELECT id,name FROM accounts WHERE sold=0 AND id NOT IN
 (SELECT account_id FROM auto_reset_schedule WHERE status IN ('pending','running','failed'))
 AND id NOT IN (SELECT account_id FROM test_orders WHERE status IN ('approved','delivered','delivery_failed','reset_failed')) ORDER BY created_at ASC`).all() as Array<{id:string;name:string}>;
}
export function approveOrder(id:string,accountId:string):{order:TestOrder;email:string;password:string} {
 return db.transaction(()=>assignOrder(id,accountId))();
}

// Call inside the transaction that owns the booking.
export function assignOrder(id:string,accountId:string):{order:TestOrder;email:string;password:string} {
  const order=getOrder(id);if(!order||order.status!=='payment_claimed')throw new Error('Order is not awaiting approval');
  if(db.prepare('SELECT 1 FROM booking_slots WHERE order_id=?').get(id))throw new Error('Use the slot payment confirmation flow for this order');
  if((/^\d{1,20}$/.test(order.chat_id)&&customerHasFailedReset(order.chat_id))||(order.source==='web'&&customerIsBlocked('web',order.customer_key||'')))throw new Error('Customer needs admin approval before another booking');
  if(!availableAccounts().some(a=>a.id===accountId))throw new Error('Account is unavailable');
  const account=db.prepare('SELECT email,password FROM accounts WHERE id=?').get(accountId) as {email:string;password:string}|undefined;
  if(!account)throw new Error('Account missing');
  const now=new Date(), ends=new Date(now.getTime()+(order.duration_minutes ?? order.hours*60)*60_000).toISOString();
  assertBookingWindow(accountId,now.toISOString(),new Date(Date.parse(ends)+120000).toISOString());
  const sold=db.prepare('UPDATE accounts SET sold=1,sold_until=? WHERE id=? AND sold=0').run(ends,accountId);
  if(!sold.changes)throw new Error('Account is already in use');
  db.prepare("INSERT INTO auto_reset_schedule (account_id,run_at,status,created_at) VALUES (?,?,'pending',?) ON CONFLICT(account_id) DO UPDATE SET run_at=excluded.run_at,status='pending',created_at=excluded.created_at").run(accountId,ends,now.toISOString());
  db.prepare("UPDATE test_orders SET status='approved',account_id=?,approved_at=?,expires_at=? WHERE id=? AND status='payment_claimed'").run(accountId,now.toISOString(),ends,id);
  if (order.coupon_id && order.amount > 0) {
   db.prepare('UPDATE checkout_coupons SET redeemed_at = COALESCE(redeemed_at, ?) WHERE order_id = ?').run(now.toISOString(),id);
  }
  return {order:getOrder(id)!,email:account.email,password:account.password};
}
export function markDelivered(id:string){db.prepare("UPDATE test_orders SET status='delivered',delivered_at=? WHERE id=? AND status='approved'").run(new Date().toISOString(),id);}
export function markDeliveryFailed(id:string,error:string){db.prepare("UPDATE test_orders SET status='delivery_failed',error=? WHERE id=? AND status='approved'").run(error.slice(0,300),id);}
export function markReset(accountId:string,success:boolean,error?:string){
 if(!success)blockCustomerForAccount(accountId,error||'Password reset failed');
 db.prepare("UPDATE test_orders SET status=?,error=? WHERE account_id=? AND status IN ('approved','delivered','delivery_failed','reset_failed')").run(success?'expired':'reset_failed',success?null:error||'Reset failed',accountId);
 if(success)db.prepare('UPDATE accounts SET sold=0,sold_until=NULL WHERE id=?').run(accountId);
}
export function sandboxReset(accountId:string):{success:boolean;newPassword?:string;error?:string}{
 const account=db.prepare('SELECT id FROM accounts WHERE id=?').get(accountId);
 if(!account)return {success:false,error:'Missing account'};
 const newPassword=randomBytes(18).toString('base64url');
 db.prepare('UPDATE accounts SET password=?,last_reset_at=?,reset_candidate_password=NULL WHERE id=?').run(newPassword,new Date().toISOString(),accountId);
 return {success:true,newPassword};
}
export function summary(now = new Date()){
 const {start,end}=indiaMonthWindow(now);
 const paid=db.prepare("SELECT COUNT(CASE WHEN coupon_id IS NULL OR amount > 0 THEN 1 END) as sales,COALESCE(SUM(amount),0) as revenue FROM test_orders WHERE history_hidden=0 AND status IN ('payment_late','reserved','reservation_failed','approved','delivered','expired','delivery_failed','reset_failed','cancelled') AND approved_at >= ? AND approved_at < ?").get(start,end) as {sales:number;revenue:number};
 return {...paid,bookings:(db.prepare("SELECT COUNT(*) as n FROM test_orders WHERE history_hidden=0").get() as {n:number}).n,customers:(db.prepare("SELECT COUNT(DISTINCT chat_id) as n FROM test_orders WHERE history_hidden=0").get() as {n:number}).n,pending:db.prepare("SELECT COUNT(*) as n FROM test_orders WHERE history_hidden=0 AND status='payment_claimed'").get() as {n:number},available:availableAccounts().length};
}
export function finance(now = new Date()){
 const {start,end,recentStart,cutoff,until}=indiaMonthWindow(now);
 const rows=db.prepare("SELECT date(approved_at,'+330 minutes') AS day, COUNT(*) AS bookings, SUM(amount) AS amount FROM test_orders WHERE history_hidden=0 AND status IN ('payment_late','reserved','reservation_failed','approved','delivered','expired','delivery_failed','reset_failed','cancelled') AND approved_at >= ? AND approved_at < ? GROUP BY day ORDER BY day DESC").all(start < recentStart ? start : recentStart,end) as Array<{day:string;bookings:number;amount:number}>;
 return {days:rows,cutoff,until};
}

