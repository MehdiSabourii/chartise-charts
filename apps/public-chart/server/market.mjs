// The server observes only fresh quotes from the same authoritative public feed.
import { decodeQuote, isFreshQuote } from '../marketData.ts';
export function makeMarketSource(tradeOrigin, fetcher=fetch) {
  let catalog=null,catalogTask=null,catalogUntil=0,blockedUntil=0;
  const quotes=new Map(),pending=new Map(),latest=new Map();let calls=[];
  async function request(url) {
    const now=Date.now();
    calls=calls.filter(t=>now-t<60000);
    if(now<blockedUntil||calls.length>=96)throw new Error('MARKET_RATE_LIMIT');
    calls.push(now);
    const response=await fetcher(url,{signal:AbortSignal.timeout(6000),redirect:'error',headers:{accept:'application/json'}});
    if(response.status===429) {
      const retry=Number(response.headers.get('retry-after')) || 60;
      blockedUntil=Date.now()+Math.max(30,Math.min(600,retry))*1000;
    }
    if(!response.ok) throw new Error('MARKET_UNAVAILABLE');
    return response.json();
  }
  return {
    async catalog() {
      if(catalog && Date.now()<catalogUntil) return catalog;
      if(catalogTask)return catalogTask;
      catalogTask=(async()=>{
        const body=await request(tradeOrigin+'/api/v1/public/market-data/symbols');
        if(!body?.success||!Array.isArray(body.items))throw new Error('MARKET_UNAVAILABLE');
        catalog=new Map(body.items.filter(x=>x&&typeof x.symbol==='string'&&typeof x.assetClass==='string'&&typeof x.exchange==='string').map(x=>[x.symbol,x]));
        catalogUntil=Date.now()+300000;return catalog;
      })();
      try{return await catalogTask;}finally{catalogTask=null;}
    },
    async quote(symbol) {
      const cached=quotes.get(symbol);
      if(cached&&Date.now()-cached.at<5000)return isFreshQuote(cached.quote)?cached.quote:null;
      if(pending.has(symbol))return pending.get(symbol);
      const task=(async()=>{
        let q=null;
        try{
          const payload=await request(tradeOrigin+'/api/v1/public/market-data/quote?symbol='+encodeURIComponent(symbol));
          if(payload?.symbol===symbol)q=decodeQuote(symbol,payload);
        }catch{/* never substitute another quote */}
        if(isFreshQuote(q)){
          if(q.updatedAt<(latest.get(symbol)??0))q=null;
          else {if(!latest.has(symbol)&&latest.size>=1500)latest.delete(latest.keys().next().value);latest.set(symbol,q.updatedAt);}
        }
        if(quotes.size>=1500)quotes.clear();
        quotes.set(symbol,{at:Date.now(),quote:q});
        return isFreshQuote(q)?q:null;
      })();
      pending.set(symbol,task);
      try{return await task;}finally{pending.delete(symbol);}
    },
    async sample(symbol) {
      const q=await this.quote(symbol);
      // Last traded price is preferred; a bid is used only if last is absent.
      return q && (q.last??q.bid)!==null ? {price:q.last??q.bid,time:q.updatedAt} : null;
    }
  };
}
export function createAlertWorker(store,market,{periodMs=20000,now=Date.now,paper=null}={}) {
  let running=false,timer=null,stopped=true;
  async function tick() {
    if(running) return;
    running=true;
    try {
      const symbols=store.activeSymbols();
      for(let i=0;i<symbols.length;i+=4) await Promise.all(symbols.slice(i,i+4).map(async symbol=>{
        let q=null; try {q=await market.sample(symbol);} catch { /* missing prices never trigger an alert */ }
        store.observe(symbol,q,now());
      }));
      if(paper)await paper.tick();
      store.cleanup(now());
    } finally {running=false;}
  }
  async function loop() {
    if(stopped)return;
    try {await tick();} catch (error) {console.error('Alert cycle failed:',error?.code??'INTERNAL');}
    if(!stopped)timer=setTimeout(loop,periodMs);
  }
  return {tick,start(){if(!stopped)return;stopped=false;void loop();},stop(){stopped=true;clearTimeout(timer);}};
}
