import { describe, expect, it } from 'vitest';
import { newPaperAccount, applyMarginStopOut, restorePaperAccount, openPosition, closePosition, accountMetrics, reserveOrder, fillPending, cancelPending, quoteCurrency, usdRate, replayEntry, type PaperOrder } from '../apps/public-chart/paperAccount';
const order: PaperOrder = {id:'1',symbol:'EURUSD',currency:'USD',side:'long',quantity:1000,triggerPrice:1.1,type:'limit',feeBps:10,stopLoss:1,takeProfit:1.2,createdAt:100};

describe('paper ledger', () => {
  it('charges commissions exactly once and reconciles balance, equity and margin', () => {
    const a = newPaperAccount(1000, 10);
    expect(openPosition(a,order,1.1,1,1.09,100,new Map())).toBe(true);
    expect(a.balance).toBeCloseTo(998.9);
    const m=accountMetrics(a,new Map([['1',{price:1.09,rate:1}]]));
    expect(m.equity).toBeCloseTo(988.9);
    expect(m.usedMargin).toBeCloseTo(110);
    expect(m.freeMargin).toBeCloseTo(878.9);
    expect(closePosition(a,'1',1.2,1,200,'manual')?.pnl).toBeCloseTo(97.7);
    expect(a.balance).toBeCloseTo(1097.7);
    expect(closePosition(a,'1',1.2,1,201,'manual')).toBeNull();
  });
  it('reserves pending margin, releases it on cancel and rejects a gap fill without funds', () => {
    const a=newPaperAccount(120,10);
    expect(reserveOrder(a,order,1,new Map())).toBe(true);
    expect(accountMetrics(a,new Map()).reservedMargin).toBeCloseTo(111.1);
    expect(reserveOrder(a,{...order,id:'2'},1,new Map())).toBe(false);
    expect(cancelPending(a,'1')).toBe(true);
    expect(accountMetrics(a,new Map()).reservedMargin).toBe(0);
    expect(reserveOrder(a,{...order,type:'stop'},1,new Map())).toBe(true);
    expect(fillPending(a,'1',2,1,1.99,300,new Map())).toBe(false);
    expect(a.positions).toHaveLength(0);
    expect(a.pending).toHaveLength(0);
  });
  it('does not make available equity up when any mark is missing',()=>{
    const a=newPaperAccount(1000,10);
    expect(openPosition(a,order,1.1,1,1.09,100,new Map())).toBe(true);
    expect(accountMetrics(a,new Map()).equity).toBeNull();
    expect(openPosition(a,{...order,id:'2'},1.1,1,1.09,101,new Map())).toBe(false);
  });
  it('converts quote-currency gains and costs to USD at actual execution rates',()=>{
    const a=newPaperAccount(1000,10);
    const o={...order,symbol:'USDJPY',currency:'JPY',quantity:100,feeBps:0,stopLoss:null,takeProfit:null};
    expect(openPosition(a,o,150,1/150,149.9,100,new Map())).toBe(true);
    expect(closePosition(a,'1',155,1/155,200,'manual')?.pnl).toBeCloseTo(500/155);
    expect(usdRate('JPY','USDJPY',150)).toBeCloseTo(1/150);
    expect(quoteCurrency('USDJPY','forex','FX')).toBe('JPY');
    expect(quoteCurrency('UNKNOWN','indices','INDICES')).toBeNull();
  });
  it('stops out worst losses when margin level is below 50%, never on unknown quotes', () => {
    const a = newPaperAccount(1000,10);
    const o={...order,quantity:4000,stopLoss:null,takeProfit:null,feeBps:0};
    expect(openPosition(a,o,1,1,1,100,new Map())).toBe(true);
    expect(openPosition(a,{...o,id:'2'},1,1,1,101,new Map([['1',{price:1,rate:1}]]))).toBe(true);
    expect(applyMarginStopOut(a,new Map([['1',{price:.81,rate:1}]]),200)).toEqual([]);
    const closed=applyMarginStopOut(a,new Map([['1',{price:.81,rate:1}],['2',{price:1,rate:1}]]),200);
    expect(closed.map(t=>t.id)).toEqual(['1']);
    expect(a.balance).toBeCloseTo(240);
    expect(a.positions).toHaveLength(1);
  });
  it('restores a valid ledger and rejects invalid stored objects', () => {
    const a=newPaperAccount(1000,10);
    expect(openPosition(a,order,1.1,1,1.09,100,new Map())).toBe(true);
    expect(restorePaperAccount(JSON.parse(JSON.stringify(a)))).toEqual(a);
    expect(restorePaperAccount({...a,leverage:0}).positions).toEqual([]);
  });
  it('fills only on revealed candles and models limit/stop gaps',()=>{
    const bar={time:200,open:1.05,high:1.25,low:1.01,close:1.21};
    expect(replayEntry(order,bar)).toBe(1.05);
    expect(replayEntry({...order,type:'stop'},bar)).toBe(1.1);
    expect(replayEntry({...order,createdAt:200},bar)).toBeNull();
  });
});
