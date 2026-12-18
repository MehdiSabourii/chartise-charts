import { describe, expect, it, vi } from 'vitest';
import { decodeQuote, isFreshQuote, updateFormingBar } from '../apps/public-chart/marketData';
import { PublicRequestBudget } from '../apps/public-chart/requestBudget';
import { paperPnl, replayExit } from '../apps/public-chart/paperMath';

describe('public chart market and paper safety', () => {
  const now = 1760000000000;
  it('requires explicit fresh timestamp and validates quote sides', () => {
    const raw = { success: true, symbol: 'XAUUSD', bid: 100, ask: 101, last: 100.5, updatedAt: now, freshness: 'LIVE' };
    const quote = decodeQuote('XAUUSD', raw);
    expect(isFreshQuote(quote, now)).toBe(true);
    expect(isFreshQuote(quote, now + 31_000)).toBe(false);
    expect(isFreshQuote(decodeQuote('XAUUSD', {...raw, freshness: 'HISTORICAL'}), now)).toBe(false);
    expect(decodeQuote('XAUUSD', {...raw, ask: 99})).toBeNull();
    expect(decodeQuote('XAUUSD', {...raw, symbol: 'EURUSD'})).toBeNull();
  });
  it('never creates a new weekly candle from the quote clock', () => {
    const bar = {time: Date.now() - 7 * 86400000, open: 100, high: 110, low: 90, close: 101};
    const q = decodeQuote('XAUUSD', {success:true,bid:100,ask:101,updatedAt:Date.now(),freshness:'LIVE'})!;
    expect(updateFormingBar(bar, q, '1W')).toBeNull();
  });
  it('includes both commissions and uses conservative stop priority in replay', () => {
    expect(paperPnl('long', 2, 100, 110, 10)).toBeCloseTo(19.58);
    expect(paperPnl('short', 2, 110, 100, 10)).toBeCloseTo(19.58);
    expect(replayExit('long', {time:now,open:90,high:130,low:80,close:115}, 95, 120)).toEqual({price:90,reason:'stop-loss'});
    expect(replayExit('short', {time:now,open:100,high:125,low:70,close:90}, 110, 80)).toEqual({price:110,reason:'stop-loss'});
  });
  it('rejects background traffic beyond the shared budget', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    try {
      const budget = new PublicRequestBudget(2, 1, 60_000);
      expect(await budget.request('/one',true)).not.toBeNull();
      expect(await budget.request('/two',true)).not.toBeNull();
      expect(await budget.request('/three',true)).toBeNull();
      expect(spy).toHaveBeenCalledTimes(2);
    } finally { spy.mockRestore(); }
  });
});
