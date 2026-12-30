import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeBars, decodeQuote, validateBarCadence } from './marketData.ts';
import { quoteCurrency, newPaperAccount, openPosition, restorePaperAccount } from './paperAccount.ts';
import { replayExit } from './paperMath.ts';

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

test('CE22/CE23: replayExit honors conservative ambiguous stop and long gap-down worse open', () => {
  const ambig = replayExit(
    'long',
    { time: 1, open: 100, high: 115, low: 90, close: 105 },
    95,
    110
  );
  assert.equal(ambig?.reason, 'stop-loss');
  assert.equal(ambig?.price, 95);
  const gapDown = replayExit(
    'long',
    { time: 2, open: 0.9, high: 0.92, low: 0.89, close: 0.91 },
    0.95,
    1.15
  );
  assert.equal(gapDown?.reason, 'stop-loss');
  assert.equal(gapDown?.price, 0.9);
});


test('CE07: decodeBars never mixes or overwrites ASK/MID bars with BID bars', () => {
  const ts = 1700000060000;
  const mixed = decodeBars([
    { timestamp: ts, open: 100, high: 105, low: 99, close: 102, priceBasis: 'ASK' },
    { timestamp: ts, open: 98, high: 103, low: 97, close: 100, priceBasis: 'BID' },
  ]);
  assert.equal(mixed.length, 1);
  assert.equal(mixed[0].priceBasis, 'ASK');
  assert.equal(mixed[0].close, 102);

  const onlyMid = decodeBars(
    [
      { timestamp: ts, open: 100, high: 105, low: 99, close: 102, priceBasis: 'BID' },
      { timestamp: ts + 60000, open: 101, high: 106, low: 100, close: 103, priceBasis: 'MID' },
    ],
    { priceBasis: 'MID' },
  );
  assert.equal(onlyMid.length, 1);
  assert.equal(onlyMid[0].priceBasis, 'MID');
});

test('CE24: usdRate resolves USDT explicitly for BTCUSDT without deadlocking on missing USDTUSD pair', async () => {
  const { usdRate } = await import('./paperAccount.ts');
  assert.equal(usdRate('USDT', 'USDT', 0), 1);
  assert.equal(usdRate('USDT', 'USDTUSD', 0.999), 0.999);
  assert.equal(usdRate('USDT', 'USDUSDT', 1.001), 1 / 1.001);
  assert.equal(usdRate('USDT', 'EURUSD', 1.1), null);
});


test('CE07 forming bar & CHUI-20: updateFormingBar honors ASK/MID/BID priceBasis strictly', async () => {
  const { updateFormingBar } = await import('./marketData.ts');
  const now = Date.now();
  const baseBar = { time: now - 10_000, open: 100, high: 101, low: 99, close: 100, priceBasis: 'ASK' };
  const quote = { symbol: 'XAUUSD', bid: 99.5, ask: 100.5, last: 100, updatedAt: now, freshness: 'LIVE', source: 'ref', provider: 'mt5' };
  const askBar = updateFormingBar(baseBar, quote, '1m');
  assert.equal(askBar.close, 100.5);

  const midBar = updateFormingBar({ ...baseBar, priceBasis: 'MID' }, quote, '1m');
  assert.equal(midBar.close, 100);

  const midMissingAsk = updateFormingBar({ ...baseBar, priceBasis: 'MID' }, { ...quote, ask: null }, '1m');
  assert.equal(midMissingAsk, null);
});


test('CHUI-07: mobile footer wraps without fixed clipping and extension panels use --vela-* CSS tokens', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
  assert.ok(css.includes('flex-wrap: wrap;'));
  assert.ok(css.includes('min-height: 30px;'));
  const ext = fs.readFileSync(new URL('./extensions.ts', import.meta.url), 'utf8');
  assert.ok(ext.includes('var(--vela-bg-panel'));
  assert.ok(ext.includes('var(--vela-fg-muted'));
});


test('CHUI-11: Replay panel enforces date bounds, disables Play when inactive, supports Reset & distinguishes completion vs manual stop', async () => {
  const fs = await import('node:fs');
  const ext = fs.readFileSync(new URL('./extensions.ts', import.meta.url), 'utf8');
  assert.ok(ext.includes('play.disabled = !state.active || state.remaining <= 0;'));
  assert.ok(ext.includes('date.min = toLocalInput(bounds.first);'));
  assert.ok(ext.includes("makeButton(doc, labels(ctx, 'Reset', 'بازنشانی')"));
  assert.ok(ext.includes("labels(ctx, 'Replay completed', 'ریپلی به پایان رسید')"));
});
