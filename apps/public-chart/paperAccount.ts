import type { OHLCV } from '../../src/core/model/ohlcv';
import type { PaperSide } from './paperMath';

export interface PaperOrder {
  id: string; symbol: string; currency: string; side: PaperSide; quantity: number;
  type: 'market' | 'limit' | 'stop'; triggerPrice: number; feeBps: number;
  stopLoss: number | null; takeProfit: number | null; createdAt: number;
}
export interface PaperPosition extends PaperOrder {
  entryPrice: number; entryRate: number; openedAt: number; margin: number; entryFee: number;
}
export interface PendingOrder extends PaperOrder { reservedMargin: number; }
export interface ClosedTrade extends PaperPosition {
  exitPrice: number; exitRate: number; closedAt: number; exitFee: number; pnl: number; reason: string;
}
export interface PaperAccount {
  version: 2; initialBalance: number; balance: number; leverage: number;
  positions: PaperPosition[]; pending: PendingOrder[]; history: ClosedTrade[];
}
export interface PaperMark { price: number; rate: number; }
export type PaperMarks = ReadonlyMap<string, PaperMark>;
const positive = (v: number) => Number.isFinite(v) && v > 0;
const fee = (qty: number, price: number, rate: number, bps: number) => qty * price * rate * bps / 10_000;

export function newPaperAccount(initialBalance = 10_000, leverage = 10): PaperAccount {
  if (!positive(initialBalance) || initialBalance > 1e9 || !Number.isInteger(leverage) || leverage < 1 || leverage > 100) throw new Error('Invalid virtual account settings');
  return {version:2, initialBalance, balance:initialBalance, leverage, positions:[], pending:[], history:[]};
}
export function positionPnl(p: PaperPosition, mark: PaperMark): number {
  return (p.side === 'long' ? mark.price - p.entryPrice : p.entryPrice - mark.price) * p.quantity * mark.rate;
}
export function accountMetrics(account: PaperAccount, marks: PaperMarks) {
  const usedMargin = account.positions.reduce((s,p)=>s+p.margin,0);
  const reservedMargin = account.pending.reduce((s,p)=>s+p.reservedMargin,0);
  let unrealized: number | null = 0;
  for (const p of account.positions) {
    const m=marks.get(p.id);
    if (!m || !positive(m.price) || !positive(m.rate)) { unrealized=null; break; }
    unrealized+=positionPnl(p,m);
  }
  if (unrealized !== null && !Number.isFinite(unrealized)) unrealized = null;
  const safeEquity = unrealized == null ? null : account.balance + unrealized;
  const valuedEquity = safeEquity == null || !Number.isFinite(safeEquity) ? null : safeEquity;
  return { balance:account.balance, realized:account.balance-account.initialBalance, unrealized, equity: valuedEquity, usedMargin, reservedMargin,
    freeMargin:valuedEquity==null?null:valuedEquity-usedMargin-reservedMargin,
    marginLevel:valuedEquity==null||usedMargin===0?null:valuedEquity/usedMargin*100 };
}
function validOrder(o:PaperOrder) {
  return typeof o.id==='string' && o.id.length>0 && typeof o.symbol==='string' && o.symbol.length>0 && /^[A-Z]{3,5}$/.test(o.currency) &&
    ['market','limit','stop'].includes(o.type) && ['long','short'].includes(o.side) && positive(o.quantity) && o.quantity<=1e9 &&
    Number.isFinite(o.feeBps) && o.feeBps>=0 && o.feeBps<=1000 && Number.isFinite(o.createdAt) &&
    (o.stopLoss===null||positive(o.stopLoss)) && (o.takeProfit===null||positive(o.takeProfit));
}
export function validBrackets(order:PaperOrder, price:number) {
  return (order.stopLoss===null||(order.side==='long'?order.stopLoss<price:order.stopLoss>price)) &&
    (order.takeProfit===null||(order.side==='long'?order.takeProfit>price:order.takeProfit<price));
}
function hasId(a:PaperAccount,id:string) {return a.positions.some(p=>p.id===id)||a.pending.some(p=>p.id===id)||a.history.some(p=>p.id===id);}
export function openPosition(a:PaperAccount,o:PaperOrder,price:number,rate:number,markPrice:number,time:number,marks:PaperMarks):boolean {
  if (!validOrder(o)||hasId(a,o.id)||!positive(price)||!positive(rate)||!positive(markPrice)||!Number.isFinite(time)||!validBrackets(o,price)) return false;
  const m=accountMetrics(a,marks);
  const margin=o.quantity*price*rate/a.leverage;
  const entryFee=fee(o.quantity,price,rate,o.feeBps);
  const initialLoss=Math.max(0,(o.side==='long'?price-markPrice:markPrice-price)*o.quantity*rate);
  if(m.freeMargin==null||!Number.isFinite(margin+entryFee+initialLoss)||m.freeMargin+1e-8<margin+entryFee+initialLoss) return false;
  a.balance-=entryFee;
  a.positions.push({...o,entryPrice:price,entryRate:rate,openedAt:time,margin,entryFee});
  return true;
}
export function reserveOrder(a:PaperAccount,o:PaperOrder,rate:number,marks:PaperMarks):boolean {
  if(!validOrder(o)||hasId(a,o.id)||o.type==='market'||!positive(o.triggerPrice)||!positive(rate)||!validBrackets(o,o.triggerPrice)) return false;
  const reserve=o.quantity*o.triggerPrice*rate/a.leverage+fee(o.quantity,o.triggerPrice,rate,o.feeBps);
  const free=accountMetrics(a,marks).freeMargin;
  if(free==null||!Number.isFinite(reserve)||free+1e-8<reserve)return false;
  a.pending.push({...o,reservedMargin:reserve});return true;
}
export function cancelPending(a:PaperAccount,id:string):boolean {
  const index=a.pending.findIndex(p=>p.id===id);if(index<0)return false;a.pending.splice(index,1);return true;
}
/** CHUI-17: Update SL/TP brackets on an open position or pending order with full validation. */
export function updateBrackets(a:PaperAccount,id:string,stopLoss:number|null,takeProfit:number|null):boolean {
  const sl=stopLoss===null?null:(positive(stopLoss)?stopLoss:NaN);
  const tp=takeProfit===null?null:(positive(takeProfit)?takeProfit:NaN);
  if((sl!==null&&!Number.isFinite(sl))||(tp!==null&&!Number.isFinite(tp)))return false;
  const pos=a.positions.find(p=>p.id===id);
  if(pos){
    const candidate={...pos,stopLoss:sl,takeProfit:tp};
    if(!validBrackets(candidate,pos.entryPrice))return false;
    pos.stopLoss=sl;pos.takeProfit=tp;return true;
  }
  const pend=a.pending.find(p=>p.id===id);
  if(pend){
    const candidate={...pend,stopLoss:sl,takeProfit:tp};
    if(!validBrackets(candidate,pend.triggerPrice))return false;
    pend.stopLoss=sl;pend.takeProfit=tp;return true;
  }
  return false;
}
/** CHUI-17: Calculate position unit quantity from account equity, risk%, entry, SL, and FX rate. */
export function calculateRiskQuantity(equity:number,riskPercent:number,entryPrice:number,stopLoss:number,rate:number):number|null {
  if(!positive(equity)||!positive(riskPercent)||riskPercent>100||!positive(entryPrice)||!positive(stopLoss)||!positive(rate))return null;
  const stopDist=Math.abs(entryPrice-stopLoss);
  if(!positive(stopDist))return null;
  const qty=(equity*(riskPercent/100))/(stopDist*rate);
  return positive(qty)&&qty<=1e9?qty:null;
}
/** An executable pending order is cancelled if fresh execution conditions fail margin/bracket validation. */
export function fillPending(a:PaperAccount,id:string,price:number,rate:number,markPrice:number,time:number,marks:PaperMarks):boolean {
  const o=a.pending.find(p=>p.id===id); if(!o)return false;
  cancelPending(a,id);return openPosition(a,o,price,rate,markPrice,time,marks);
}
export function closePosition(a:PaperAccount,id:string,price:number,rate:number,time:number,reason:string):ClosedTrade|null {
  const i=a.positions.findIndex(p=>p.id===id);if(i<0||!positive(price)||!positive(rate)||!Number.isFinite(time))return null;
  const p=a.positions[i]!;
  const exitFee=fee(p.quantity,price,rate,p.feeBps);const gross=positionPnl(p,{price,rate});
  if(!Number.isFinite(gross-exitFee)||!Number.isFinite(a.balance+gross-exitFee)||time<p.openedAt)return null;
  a.positions.splice(i,1); a.balance+=gross-exitFee;
  const trade={...p,exitPrice:price,exitRate:rate,closedAt:time,exitFee,pnl:gross-exitFee-p.entryFee,reason};
  a.history.unshift(trade);return trade;
}
/**
 * Liquidate worst unrealized loss first at marked execution prices once margin
 * level reaches 50%. All marks must be available; don't liquidate on stale data.
 */
export function applyMarginStopOut(a: PaperAccount, marks: PaperMarks, time: number): ClosedTrade[] {
  const level = accountMetrics(a, marks).marginLevel;
  if (level == null || level > 50 || !Number.isFinite(time)) return [];
  a.pending.length = 0;
  const ranked = a.positions.map(p => ({ p, mark: marks.get(p.id)! }))
    .sort((x,y) => positionPnl(x.p,x.mark) - positionPnl(y.p,y.mark));
  const trades: ClosedTrade[] = [];
  for (const {p, mark} of ranked) {
    const trade = closePosition(a,p.id,mark.price,mark.rate,time,'margin-stop-out');
    if (trade) trades.push(trade);
    const remaining = accountMetrics(a,marks).marginLevel;
    if (remaining == null || remaining > 50) break;
  }
  return trades;
}
const currencies=new Set(['USD','EUR','GBP','JPY','CHF','CAD','AUD','NZD','SGD','HKD','CNY','CNH','SEK','NOK','DKK','PLN','TRY','MXN','ZAR','HUF','CZK','THB','ILS','AED','SAR','INR','RUB','BRL','KRW','TWD']);
const indexCurrencies: Record<string,string>={US30:'USD',NAS100:'USD',SPX500:'USD',US500:'USD',US2000:'USD',VIX:'USD',GER40:'EUR',DE40:'EUR',FRA40:'EUR',UK100:'GBP',JP225:'JPY',JPN225:'JPY',NI225:'JPY',NIKKEI:'JPY',HK50:'HKD',AUS200:'AUD',EU50:'EUR',EUSTX50:'EUR',STOXX50:'EUR'};
/** The public catalog does not supply contract multipliers or quote-currency metadata.
 * Only unambiguous currency pairs, US stocks and explicitly modeled indexes are eligible. */
export function quoteCurrency(symbol:string,assetClass:string,exchange:string):string|null {
  if(['forex','crypto','metals'].includes(assetClass)) { if(assetClass==='crypto'&&symbol.endsWith('USDT'))return 'USDT'; const suffix=symbol.slice(-3); if(currencies.has(suffix))return suffix; }
  if(assetClass==='stocks'&&exchange.toUpperCase()==='US STOCKS')return 'USD';
  if(assetClass==='indices')return indexCurrencies[symbol]??null;
  return null;
}
export function usdRate(currency:string,pair:string,price:number):number|null {
  const c = String(currency || '').trim().toUpperCase();
  const p = String(pair || '').trim().toUpperCase();
  if(c==='USD')return 1;
  // CE24: Explicit USDT handling so BTCUSDT with catalog & quote never deadlocks on missing USDTUSD pair.
  if(c==='USDT' && (p==='USDT' || p==='USDTUSD' || p==='USDUSDT')) {
    if(p==='USDT') return positive(price) ? price : 1;
    if(!positive(price)) return null;
    return p==='USDTUSD' ? price : 1/price;
  }
  if(!positive(price))return null;
  if(p===c+'USD')return price;
  if(p==='USD'+c)return 1/price;
  return null;
}
/** Candle execution: a gap at the open fills at the open; otherwise use the trigger.
 * No entry on the same revealed bar as order creation. Intrabar brackets on a newly
 * filled order are evaluated from the next candle because the price path is unknown. */
export function replayEntry(order:PaperOrder,bar:OHLCV):number|null {
  if(order.createdAt>=bar.time||order.type==='market')return null;
  const p=order.triggerPrice;
  if(order.type==='limit') {
    if(order.side==='long'&&bar.low<=p)return Math.min(bar.open,p);
    if(order.side==='short'&&bar.high>=p)return Math.max(bar.open,p);
  } else {
    if(order.side==='long'&&bar.high>=p)return Math.max(bar.open,p);
    if(order.side==='short'&&bar.low<=p)return Math.min(bar.open,p);
  }
  return null;
}
export function restorePaperAccount(value: unknown): PaperAccount {
  if (!value || typeof value !== 'object') return newPaperAccount();
  const a=value as PaperAccount;
  if(a.version!==2||!positive(a.initialBalance)||a.initialBalance>1e9||!Number.isFinite(a.balance)||!Number.isInteger(a.leverage)||a.leverage<1||a.leverage>100||!Array.isArray(a.positions)||!Array.isArray(a.pending)||!Array.isArray(a.history))return newPaperAccount();
  const validPosition=(p:PaperPosition)=>p&&validOrder(p)&&positive(p.entryPrice)&&positive(p.entryRate)&&positive(p.margin)&&Number.isFinite(p.entryFee)&&p.entryFee>=0&&Number.isFinite(p.openedAt);
  if(a.positions.length+a.pending.length>20||!a.positions.every(validPosition)||!a.pending.every(p=>p&&validOrder(p)&&positive(p.triggerPrice)&&positive(p.reservedMargin))||!a.history.every(p=>validPosition(p)&&positive(p.exitPrice)&&positive(p.exitRate)&&Number.isFinite(p.exitFee)&&Number.isFinite(p.pnl)&&Number.isFinite(p.closedAt)))return newPaperAccount();
  const ids=[...a.positions,...a.pending,...a.history].map(p=>p.id);
  if(new Set(ids).size!==ids.length)return newPaperAccount();
  // CE21: Verify balance reconciles with initialBalance + realized history PnL - open position entry fees.
  const expectedBalance=a.initialBalance+a.history.reduce((sum,t)=>sum+t.pnl,0)-a.positions.reduce((sum,p)=>sum+p.entryFee,0);
  if(!Number.isFinite(expectedBalance)||Math.abs(a.balance-expectedBalance)>Math.max(0.01,Math.abs(expectedBalance)*1e-6))return newPaperAccount();
  return a;
}
