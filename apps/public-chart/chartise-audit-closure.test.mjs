import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeBars, decodeQuote, validateBarCadence } from './marketData.ts';
import { quoteCurrency, newPaperAccount, openPosition, restorePaperAccount } from './paperAccount.ts';
import { barBracketExit } from './paperMath.ts';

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

test('CE01/CE02/CE03/CE04: validateBarCadence rejects 2-bar 5m, 90s off-grid, and 2-day monthly gap; allows sparse 1m', () => {
  const t0 = 1700000000000;
  // CE01: 2-bar 5m mislabeled 1m rejected
  assert.equal(validateBarCadence([{ time: t0 }, { time: t0 + 300_000 }], '1m'), false);
  // CE02: off-grid 90s labeled 1m rejected
  assert.equal(validateBarCadence([{ time: t0 }, { time: t0 + 90_000 }, { time: t0 + 180_000 }], '1m'), false);
  // CE03: sparse legitimate 1m series with irregular gap accepted
  assert.equal(validateBarCadence([{ time: t0 }, { time: t0 + 60_000 }, { time: t0 + 660_000 }], '1m'), true);
  // CE04: monthly bars with malformed later 2-day gap rejected
  assert.equal(validateBarCadence([{ time: t0 }, { time: t0 + 30 * 86_400_000 }, { time: t0 + 32 * 86_400_000 }], '1M'), false);
});

test('CE18/CE21: canonical index currencies (EUSTX50/NIKKEI) and restorePaperAccount balance reconciliation', () => {
  assert.equal(quoteCurrency('EUSTX50', 'indices', 'INDEX'), 'EUR');
  assert.equal(quoteCurrency('NIKKEI', 'indices', 'INDEX'), 'JPY');
  const tampered = restorePaperAccount({
    version: 2,
    initialBalance: 10000,
    balance: 9999999,
    leverage: 10,
    positions: [],
    pending: [],
    history: [],
  });
  assert.equal(tampered.balance, 10000);
});

test('CE22/CE23: barBracketExit honors conservative ambiguous stop and long gap-down worse open', () => {
  const ambig = barBracketExit(
    { side: 'long', stopLoss: 95, takeProfit: 110 },
    { time: 1, open: 100, high: 115, low: 90, close: 105 }
  );
  assert.equal(ambig?.reason, 'stop');
  assert.equal(ambig?.price, 95);
  const gapDown = barBracketExit(
    { side: 'long', stopLoss: 0.95, takeProfit: 1.15 },
    { time: 2, open: 0.9, high: 0.92, low: 0.89, close: 0.91 }
  );
  assert.equal(gapDown?.reason, 'stop');
  assert.equal(gapDown?.price, 0.9);
});
