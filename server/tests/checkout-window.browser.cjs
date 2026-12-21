const assert=require('node:assert/strict'),path=require('node:path');
const express=require('express'),{chromium}=require('playwright');
(async()=>{
 const app=express(),dist=path.resolve(__dirname,'../../client/dist');
 app.use(express.static(dist));
 app.get('/checkout',(_,res)=>res.sendFile(path.join(dist,'index.html')));
 app.get('/api/checkout/config',(_,res)=>res.json({plans:[],paymentProvider:'cashfree'}));
 let reads=0,checks=0;
 const order={id:'WEB-12345678',status:'awaiting_payment_claim',payment_provider:'cashfree',payment_session_id:'sample',order_type:'extension',payment_deadline:new Date(Date.now()-19000).toISOString()};
 app.get('/api/checkout/orders/:id',(_,res)=>{reads++;res.json(order)});
 app.post('/api/checkout/orders/:id/verify',(_,res)=>{checks++;res.json(order)});
 const server=await new Promise(resolve=>{const server=app.listen(0,'127.0.0.1',()=>resolve(server))});
 const browser=await chromium.launch({executablePath:process.env.BROWSER_TEST_EXECUTABLE});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(6000);
  await page.addInitScript(()=>sessionStorage.setItem('flingroulette_checkout_order',JSON.stringify({orderId:'WEB-12345678',accessToken:'test',amount:50,hours:1})));
  await page.goto('http://127.0.0.1:'+server.address().port+'/checkout');
  await page.getByText('Payment window closed').waitFor();
  assert.equal(await page.getByText('Open Cashfree payment').count(),0);
  order.status='payment_late';
  await page.getByText('Check payment status').click();
  await page.getByText(/Payment has been recorded/).waitFor();
  assert.equal(reads,1);assert.equal(checks,2);
  Object.assign(order,{payment_provider:'imb',payment_url:'https://example.invalid',order_type:'booking',status:'awaiting_payment_claim',payment_deadline:new Date(Date.now()+2500).toISOString()});
  await page.reload();
  await page.getByText('Open payment in browser').waitFor();
  await page.getByText('Payment window closed').waitFor();
  assert.equal(await page.getByText('Copy payment link').count(),0);
  assert.equal(reads,2);
  console.log('Checkout expiry, single initial read and post-expiry verification passed');
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
