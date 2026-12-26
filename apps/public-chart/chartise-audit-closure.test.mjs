import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeBars, decodeQuote, validateBarCadence } from './marketData.ts';
import { quoteCurrency, newPaperAccount, openPosition } from './paperAccount.ts';

test('CHX-01 & CHX-03: decodeBars rejects negative prices by default and preserves priceBasis/provider', () => {
  const neg = decodeBars([
    { timestamp: 1700000000000, open: -1.1, high: -1.0, low: -1.2, close: -1.15 },
    { timestamp: 1700000060000, open: 1.1, high: 1.12, low: 1.09, close: 1.11, priceBasis: 'BID', provider: 'mt5' },
  ]);
  assert.equal(neg.length, 1);
  assert.equal(neg[0].priceBasis, 'BID');
  assert.equal(neg[0].provider, 'mt5');
});

test('CHX-04: decodeQuote requires explicit matching symbol identity', () => {
  const missingSymbol = decodeQuote('EURUSD', { success: true, bid: 1.1, ask: 1.1002, updatedAt: Date.now(), freshness: 'LIVE' });
  assert.equal(missingSymbol, null);

  const valid = decodeQuote('EURUSD', { success: true, symbol: 'EURUSD', bid: 1.1, ask: 1.1002, updatedAt: Date.now(), freshness: 'LIVE' });
  assert.equal(valid?.symbol, 'EURUSD');
});

test('CHX-02: validateBarCadence rejects 5m bars under 1m timeframe', () => {
  const t0 = 1700000000000;
  const fiveMinBars = [0, 1, 2, 3].map((i) => ({ time: t0 + i * 300_000, open: 1.1, high: 1.2, low: 1.0, close: 1.15 }));
  assert.equal(validateBarCadence(fiveMinBars, '1m'), false);
  assert.equal(validateBarCadence(fiveMinBars, '5m'), true);
});

test('CHX-09: quoteCurrency resolves BTCUSDT as USDT and paperAccount accepts 4-char currency', () => {
  const curr = quoteCurrency('BTCUSDT', 'crypto', 'BINANCE');
  assert.equal(curr, 'USDT');
  const acc = newPaperAccount(10000, 10);
  const ok = openPosition(
    acc,
    { id: 'ord1', symbol: 'BTCUSDT', currency: 'USDT', side: 'long', quantity: 0.1, type: 'market', triggerPrice: 50000, feeBps: 5, stopLoss: 49000, takeProfit: 52000, createdAt: 1700000000000 },
    50000,
    1,
    50000,
    1700000000000,
    new Map(),
  );
  assert.equal(ok, true);
});
