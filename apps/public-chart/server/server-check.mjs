import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as reserve } from 'node:net';
import { openStore,token } from './store.mjs';
import { createChartServer } from './http.mjs';
import { createAlertWorker,makeMarketSource } from './market.mjs';
import { createPaperService } from './paper.mjs';

async function port(){
  const s=reserve();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;
}
const catalog=new Map([['EURUSD',{symbol:'EURUSD',assetClass:'forex',exchange:'FOREX'}],['USDJPY',{symbol:'USDJPY',assetClass:'forex',exchange:'FOREX'}]]);
function marketFixture(){
  let quote={symbol:'EURUSD',bid:1.10,ask:1.11,last:1.10,updatedAt:Date.now(),freshness:'LIVE',source:'fixture',provider:'fixture'};
  return {catalog:async()=>catalog,quote:async symbol=>symbol===quote.symbol?quote:null,
    sample:async symbol=>symbol===quote.symbol?{price:quote.last,time:quote.updatedAt}:null,
    set(value){quote={...quote,...value};}};
}

test('actual HTTP login flow, CSRF, account switches, cloud CAS, alert and paper API',async()=>{
  const store=openStore(':memory:'),market=marketFixture(),paper=createPaperService(store,market);
  const issuerSecret=token(),clientSecret=token(),origin='http://127.0.0.1:'+await port(),tradeOrigin='http://127.0.0.1:9999';
  const revoked=new Set();
  const server=createChartServer({store,market,paper,issuerSecret,clientSecret,chartOrigin:origin,tradeOrigin,allowInsecureLoopback:true,
    fetcher:async(url,options)=>{
      assert.equal(url,tradeOrigin+'/api/v1/chart-sso');assert.equal(options.headers.authorization,'Bearer '+clientSecret);
      const data=JSON.parse(options.body);return Response.json({valid:!revoked.has(data.sessionId)},{status:revoked.has(data.sessionId)?401:200});
    }});
  await new Promise(r=>server.listen(Number(origin.split(':').at(-1)),'127.0.0.1',r));
  const req=(path,method='GET',cookie='',user='',body,headers={})=>fetch(origin+'/api/chart'+path,{method,redirect:'manual',headers:{origin,cookie,...(user?{'x-chart-account':user}:{}),...(body?{'content-type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
  const login=async(user)=>{
    const start=await req('/auth/start','POST','','',{});assert.equal(start.status,200);
    const flow=start.headers.get('set-cookie').split(';')[0],url=new URL((await start.json()).url),state=url.searchParams.get('state');
    assert.equal(url.origin,tradeOrigin);
    const code=token(),payload={state,userId:user,sessionId:'session-'+user,completionCode:code};
    assert.equal((await req('/internal/sso/complete','POST','','',payload,{authorization:'Bearer wrong'})).status,401);
    assert.equal((await req('/internal/sso/complete','POST','','',payload,{authorization:'Bearer '+issuerSecret})).status,200);
    assert.equal((await req('/internal/sso/complete','POST','','',payload,{authorization:'Bearer '+issuerSecret})).status,409);
    const forged=await req('/auth/callback?state='+state+'&code='+token(),'GET',flow);assert.match(forged.headers.get('location'),/failed$/);
    const noCode=await req('/auth/callback?state='+state,'GET',flow);assert.match(noCode.headers.get('location'),/failed$/);
    const wrong=await req('/auth/callback?state='+state+'&code='+code,'GET','chartise_test_flow='+token());assert.match(wrong.headers.get('location'),/failed$/);
    const callback=await req('/auth/callback?state='+state+'&code='+code,'GET',flow);assert.match(callback.headers.get('location'),/connected$/);
    const cookie=callback.headers.getSetCookie().find(c=>c.startsWith('chartise_test_session=')).split(';')[0];
    assert.match(callback.headers.get('cache-control'),/no-store/);
    const again=await req('/auth/callback?state='+state+'&code='+code,'GET',flow);assert.match(again.headers.get('location'),/failed$/);
    assert.equal((await(await req('/session','GET',cookie)).json()).userId,user);
    return cookie;
  };
  try{
    assert.equal((await req('/auth/start','POST','','',{}, {origin:'https://evil.example'})).status,403);
    assert.equal((await req('/cloud')).status,401);
    const a=await login('a'),b=await login('b');
    const doc={key:'chartise-public-v1',value:'{"charts":[]}',version:0};
    assert.equal((await req('/cloud','PUT',a,'a',doc,{origin:'https://evil.example'})).status,403);
    assert.equal((await req('/cloud','PUT',b,'a',doc)).status,409);
    assert.equal((await req('/cloud','PUT',a,'a',doc)).status,200);
    assert.equal((await req('/cloud','PUT',a,'a',doc)).status,409);
    assert.deepEqual((await(await req('/cloud','GET',b,'b')).json()).items,[]);
    assert.equal((await(await req('/cloud','GET',a,'a')).json()).items[0].version,1);
    const alert=await req('/alerts','POST',a,'a',{symbol:'EURUSD',condition:'above',threshold:1.2});assert.equal(alert.status,201);
    const alertId=(await alert.json()).alert.id;
    assert.equal((await req('/alerts/'+alertId,'PATCH',b,'b')).status,404);
    assert.equal((await req('/alerts','POST',a,'a',{symbol:'FAKE',condition:'above',threshold:1})).status,400);
    const initial=await(await req('/paper','GET',a,'a')).json();
    const order={version:initial.version,commandId:token(),action:'open',symbol:'EURUSD',side:'long',type:'market',quantity:100,feeBps:0,stopLoss:1.05,takeProfit:1.2,entryPrice:0.01};
    const opened=await req('/paper','POST',a,'a',order);assert.equal(opened.status,200);
    const first=await opened.json();assert.equal(first.account.positions.length,1);assert.equal(first.account.positions[0].entryPrice,1.11);
    assert.equal((await(await req('/paper','POST',a,'a',order)).json()).account.positions.length,1);
    assert.equal((await req('/paper','POST',a,'a',{...order,quantity:200})).status,409);
    assert.equal((await(await req('/paper','GET',b,'b')).json()).account.positions.length,0);
    market.set({bid:1.21,ask:1.22,last:1.21,updatedAt:Date.now()+1000});
    const worker=createAlertWorker(store,market,{paper});
    await worker.tick();await worker.tick();
    const triggered=(await(await req('/alerts','GET',a,'a')).json()).items;
    assert.equal(triggered.length,1);assert.equal(triggered[0].state,'triggered');
    const settled=await(await req('/paper','GET',a,'a')).json();
    assert.equal(settled.account.positions.length,0);assert.equal(settled.account.history.length,1);assert.equal(settled.account.history[0].reason,'take-profit');
    assert.ok(Math.abs(settled.account.history[0].pnl-10)<1e-8);
    assert.equal((await req('/alerts/'+alertId+'/read','PATCH',a,'a')).status,200);
    revoked.add('session-a');
    assert.equal((await req('/cloud','PUT',a,'a',{...doc,version:1})).status,401);
    assert.equal((await req('/session','GET',a)).status,401);
    assert.equal((await req('/auth/logout','POST',b,'b',{})).status,200);
    assert.equal((await req('/session','GET',b)).status,401);
  }finally{await new Promise(r=>server.close(r));store.close();}
});

test('durable alerts: crossings, stale/out-of-order quotes, restart and isolation',()=>{
  const dir=mkdtempSync(join(tmpdir(),'chartise-server-test-'));const path=join(dir,'chart.db');
  let s=openStore(path);
  try{
    const alert=s.createAlert('a',{symbol:'EURUSD',condition:'cross_up',threshold:1.2},100000);
    assert.equal(s.observe('EURUSD',{price:1.1,time:100001},100002),0);
    assert.equal(s.observe('EURUSD',{price:2,time:99999},100003),0);
    assert.equal(s.observe('EURUSD',{price:2,time:100002},200000),0);
    s.saveCloud('a','chartise-public-v1','{"charts":[]}',0,100000);
    s.close();s=openStore(path);
    assert.equal(s.listCloud('a').length,1);assert.equal(s.listCloud('b').length,0);
    assert.equal(s.observe('EURUSD',{price:1.21,time:200001},200002),1);
    assert.equal(s.observe('EURUSD',{price:1.22,time:200003},200004),0);
    assert.equal(s.listAlerts('a')[0].id,alert.id);assert.equal(s.listAlerts('a')[0].state,'triggered');
    assert.deepEqual(s.listAlerts('b'),[]);
  }finally{s.close();rmSync(dir,{recursive:true,force:true});}
});

test('market source rejects unavailable, mismatched and stale quotes',async()=>{
  const market=makeMarketSource('https://app.chartise.com',async url=>{
    const symbol=new URL(url).searchParams.get('symbol');
    return Response.json({success:true,symbol:symbol==='WRONG'?'OTHER':symbol,bid:1,ask:1.01,last:1,updatedAt:symbol==='STALE'?Date.now()-40000:Date.now(),freshness:'LIVE'});
  });
  assert.equal(await market.quote('WRONG'),null);
  assert.equal(await market.quote('STALE'),null);
  assert.ok(await market.quote('EURUSD'));
});

test('paper service rejects missing quotes and insufficient margin; persists cancel and stop orders',async()=>{
  const store=openStore(':memory:'),market=marketFixture(),paper=createPaperService(store,market);
  try{
    let row=await paper.read('a');
    const o={version:row.version,action:'open',commandId:token(),symbol:'EURUSD',side:'long',type:'market',quantity:1e9,feeBps:0,stopLoss:null,takeProfit:null};
    await assert.rejects(paper.command('a',o),e=>e.code==='INSUFFICIENT_MARGIN_OR_INVALID_BRACKETS');
    market.set({freshness:'DELAYED'});await assert.rejects(paper.command('a',{...o,commandId:token(),quantity:100}),e=>e.code==='FRESH_QUOTE_REQUIRED');
    market.set({freshness:'LIVE',updatedAt:Date.now()});
    const pending=await paper.command('a',{...o,commandId:token(),quantity:100,type:'stop',triggerPrice:1.2});
    assert.equal(pending.account.pending.length,1);
    const cancel=await paper.command('a',{version:pending.version,commandId:token(),action:'cancel',orderId:pending.account.pending[0].id});
    assert.equal(cancel.account.pending.length,0);
    row=await paper.read('a');
    const stop=await paper.command('a',{...o,version:row.version,commandId:token(),quantity:100,type:'stop',triggerPrice:1.2});
    market.set({bid:1.2,ask:1.21,last:1.2,updatedAt:Date.now()+500});
    await paper.tick();const filled=await paper.read('a');
    assert.equal(stop.account.pending.length,1);assert.equal(filled.account.pending.length,0);assert.equal(filled.account.positions.length,1);
  }finally{store.close();}
});
