import { accountMetrics,applyMarginStopOut,cancelPending,closePosition,fillPending,newPaperAccount,openPosition,quoteCurrency,reserveOrder,usdRate,validBrackets } from '../paperAccount.ts';
import { isFreshQuote } from '../marketData.ts';
import { digest,HttpError,validToken } from './store.mjs';

const MAX_OPEN=20,MAX_HISTORY=1000;
const positive=x=>typeof x==='number'&&Number.isFinite(x)&&x>0;
const listOrders=a=>[...a.positions,...a.pending];
function fxPair(currency,symbol,catalog) {
  if(currency==='USD'||symbol==='USD'+currency)return null;
  return [currency+'USD','USD'+currency].find(s=>catalog.get(s)?.assetClass==='forex')??null;
}
function symbolsFor(orders,catalog) {
  const result=new Set();
  for(const order of orders){
    result.add(order.symbol);
    const fx=fxPair(order.currency,order.symbol,catalog);
    if(fx)result.add(fx);
  }
  return [...result];
}
async function valuation(a,market,catalog,extra=[]){
  const wanted=symbolsFor([...listOrders(a),...extra],catalog);
  const quotes=new Map();
  for(let i=0;i<wanted.length;i+=4)await Promise.all(wanted.slice(i,i+4).map(async s=>{
    try{const quote=await market.quote(s);if(isFreshQuote(quote))quotes.set(s,quote);}catch{/* missing price */}
  }));
  function rate(currency,symbol,price){
    const direct=usdRate(currency,symbol,price);
    if(direct!==null)return direct;
    const pair=fxPair(currency,symbol,catalog),q=quotes.get(pair);
    return pair&&q&&isFreshQuote(q)&&q.bid!==null&&q.ask!==null?usdRate(currency,pair,(q.bid+q.ask)/2):null;
  }
  function mark(order,side=order.side==='long'?'bid':'ask'){
    const q=quotes.get(order.symbol);
    if(!isFreshQuote(q)||q.bid===null||q.ask===null)return null;
    const price=q[side],r=rate(order.currency,order.symbol,price);
    return r!==null?{price,rate:r,time:q.updatedAt}:null;
  }
  function marks(){const m=new Map();for(const p of a.positions){const q=mark(p);if(q)m.set(p.id,q);}return m;}
  return {mark,marks,rate};
}
function marketError(){return new HttpError(503,'FRESH_QUOTE_REQUIRED');}
function state(store,user){const row=store.paperAccount(user);return {version:row.version,account:row.account??newPaperAccount()};}
export function createPaperService(store,market) {
  return {
    async read(user){
      const row=state(store,user);
      let marks=new Map();
      try{if(row.account.positions.length)marks=(await valuation(row.account,market,await market.catalog())).marks();}catch{/* metrics remain unknown */}
      return {...row,metrics:accountMetrics(row.account,marks)};
    },
    async command(user,body){
      if(!validToken(body.commandId)||!Number.isSafeInteger(body.version)||body.version<0||!['open','close','cancel','reset'].includes(body.action))throw new HttpError(400,'INVALID_PAPER_COMMAND');
      const hash=digest(JSON.stringify(body));
      if(store.paperCommand(user,body.commandId,hash))return this.read(user);
      const row=state(store,user);
      if(row.version!==body.version)throw new HttpError(409,'PAPER_CONFLICT');
      let a=row.account,catalog;
      if(body.action==='reset'){
        if(!positive(body.initialBalance)||!Number.isInteger(body.leverage)||body.confirm!==true)throw new HttpError(400,'INVALID_ACCOUNT_SETTINGS');
        try{a=newPaperAccount(body.initialBalance,body.leverage);}catch{throw new HttpError(400,'INVALID_ACCOUNT_SETTINGS');}
        catalog=new Map();
      }else if(body.action==='cancel'){
        if(typeof body.orderId!=='string'||!cancelPending(a,body.orderId))throw new HttpError(404,'ORDER_NOT_FOUND');
        // Keep exact stored FX dependencies for surviving positions. Catalog
        // is required only when there are orders left to value.
        // CE25: Canceling a pending order reduces risk and must succeed even when catalog is temporarily unavailable.
        try{catalog=listOrders(a).length?await market.catalog():new Map();}catch{catalog=new Map();}
      }else{
        try{catalog=await market.catalog();}catch{throw new HttpError(503,'MARKET_UNAVAILABLE');}
        if(body.action==='open'){
          if(listOrders(a).length>=MAX_OPEN||a.history.length+listOrders(a).length>=MAX_HISTORY)throw new HttpError(409,'PAPER_HISTORY_OR_ORDER_LIMIT');
          const meta=catalog.get(body.symbol),currency=meta?quoteCurrency(meta.symbol,meta.assetClass,meta.exchange):null;
          if(!currency||!['long','short'].includes(body.side)||!['market','limit','stop'].includes(body.type)||!positive(body.quantity)||body.quantity>1e9||typeof body.feeBps!=='number'||!Number.isFinite(body.feeBps)||body.feeBps<0||body.feeBps>1000||!(body.stopLoss===null||positive(body.stopLoss))||!(body.takeProfit===null||positive(body.takeProfit)))throw new HttpError(400,'INVALID_ORDER');
          const o={id:body.commandId,symbol:meta.symbol,currency,side:body.side,type:body.type,quantity:body.quantity,feeBps:body.feeBps,stopLoss:body.stopLoss,takeProfit:body.takeProfit,triggerPrice:0,createdAt:Date.now()};
          const v=await valuation(a,market,catalog,[o]);
          const entry=v.mark(o,o.side==='long'?'ask':'bid'),mark=v.mark(o);
          if(!entry||!mark)throw marketError();
          o.createdAt=Date.now();
          if(o.type==='market'){
            o.triggerPrice=entry.price;
            if(!openPosition(a,o,entry.price,entry.rate,mark.price,o.createdAt,v.marks()))throw new HttpError(409,'INSUFFICIENT_MARGIN_OR_INVALID_BRACKETS');
          }else{
            if(!positive(body.triggerPrice))throw new HttpError(400,'INVALID_TRIGGER');
            o.triggerPrice=body.triggerPrice;
            const proper=o.type==='limit'?(o.side==='long'?o.triggerPrice<entry.price:o.triggerPrice>entry.price):(o.side==='long'?o.triggerPrice>entry.price:o.triggerPrice<entry.price);
            const rate=v.rate(currency,o.symbol,o.triggerPrice);
            if(!proper||rate===null||!reserveOrder(a,o,rate,v.marks()))throw new HttpError(409,'INVALID_TRIGGER_OR_MARGIN');
          }
        }else{
          const position=a.positions.find(p=>p.id===body.orderId);
          if(!position)throw new HttpError(404,'POSITION_NOT_FOUND');
          const v=await valuation(a,market,catalog),mark=v.mark(position);
          if(!mark)throw marketError();
          if(!closePosition(a,position.id,mark.price,mark.rate,Date.now(),'manual'))throw new HttpError(409,'CLOSE_REJECTED');
        }
      }
      const nextSymbols=body.action==='cancel'&&catalog.size===0
        ? [...new Set([...(store.paperAccount(user).symbols||[]),...symbolsFor(listOrders(a),catalog)])]
        : symbolsFor(listOrders(a),catalog);
      store.savePaper(user,row.version,a,nextSymbols,{id:body.commandId,hash});
      return this.read(user);
    },
    async tick(){
      const users=store.paperUsers();if(!users.length)return;
      let catalog;try{catalog=await market.catalog();}catch{return;}
      for(let i=0;i<users.length;i+=8)await Promise.all(users.slice(i,i+8).map(async user=>{
        try{
          const row=state(store,user),a=row.account,before=JSON.stringify(a);
          const v=await valuation(a,market,catalog);
          // Stops are checked before filling new orders. A quote from before an
          // entry or a pending order's creation cannot execute that order.
          for(const p of [...a.positions]){
            const mark=v.mark(p);if(!mark||mark.time<=p.openedAt)continue;
            const stopped=p.stopLoss!==null&&(p.side==='long'?mark.price<=p.stopLoss:mark.price>=p.stopLoss);
            const target=p.takeProfit!==null&&(p.side==='long'?mark.price>=p.takeProfit:mark.price<=p.takeProfit);
            if(stopped||target)closePosition(a,p.id,mark.price,mark.rate,Date.now(),stopped?'stop-loss':'take-profit');
          }
          applyMarginStopOut(a,v.marks(),Date.now());
          for(const o of [...a.pending]){
            const entry=v.mark(o,o.side==='long'?'ask':'bid'),mark=v.mark(o);
            if(!entry||!mark||entry.time<=o.createdAt)continue;
            const hit=o.type==='limit'?(o.side==='long'?entry.price<=o.triggerPrice:entry.price>=o.triggerPrice):(o.side==='long'?entry.price>=o.triggerPrice:entry.price<=o.triggerPrice);
            if(hit&&accountMetrics(a,v.marks()).freeMargin===null)continue;
            if(hit&&validBrackets(o,entry.price))fillPending(a,o.id,entry.price,entry.rate,mark.price,Date.now(),v.marks());
            else if(hit)cancelPending(a,o.id);
          }
          if(JSON.stringify(a)!==before)store.savePaper(user,row.version,a,symbolsFor(listOrders(a),catalog));
        }catch(e){if(!(e instanceof HttpError&&e.code==='PAPER_CONFLICT'))console.error('Paper worker failure:',e?.code??'INTERNAL');}
      }));
    }
  };
}
