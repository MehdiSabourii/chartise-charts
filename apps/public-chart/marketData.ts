import type { OHLCV } from '../../src/core/model/ohlcv';

export function epochMs(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n < 100_000_000_000 ? n * 1000 : n;
}

function number(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export interface DecodedBar extends OHLCV {
  priceBasis?: string;
  provider?: string;
}

export function decodeBars(raw: unknown, options?: { allowNegativePrices?: boolean; priceBasis?: 'BID' | 'ASK' | 'MID' }): DecodedBar[] {
  if (!Array.isArray(raw)) return [];
  const allowNeg = options?.allowNegativePrices === true;
  const expectedBasis = options?.priceBasis;
  const bars = new Map<number, DecodedBar>();
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const time = epochMs((row as any).timestamp);
    const open = number((row as any).open), high = number((row as any).high), low = number((row as any).low), close = number((row as any).close);
    const volume = (row as any).volume == null ? undefined : number((row as any).volume);
    if (time == null || open == null || high == null || low == null || close == null || volume === null || (volume !== undefined && volume < 0)) continue;
    if (!allowNeg && (open <= 0 || high <= 0 || low <= 0 || close <= 0)) continue;
    if (high < Math.max(open, close) || low > Math.min(open, close) || high < low) continue;
    const rawBasis = typeof (row as any).priceBasis === 'string' ? (row as any).priceBasis.trim().toUpperCase() : undefined;
    // CE07: Never silently replace an ASK/MID bar with a BID bar (or mix price bases).
    if (expectedBasis && rawBasis && rawBasis !== expectedBasis) continue;
    const existing = bars.get(time);
    if (existing && existing.priceBasis && rawBasis && existing.priceBasis !== rawBasis) continue;
    const priceBasis = rawBasis;
    const provider = typeof (row as any).provider === 'string' ? (row as any).provider : undefined;
    bars.set(time, { time, open, high, low, close, ...(volume === undefined ? {} : { volume }), ...(priceBasis ? { priceBasis } : {}), ...(provider ? { provider } : {}) });
  }
  return [...bars.values()].sort((a, b) => a.time - b.time);
}

const TF_DURATION_MS: Record<string, number> = {
  '1m': 60_000, '3m': 180_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000,
  '1h': 3_600_000, '2h': 7_200_000, '4h': 14_400_000, '1D': 86_400_000, '1W': 604_800_000
};

export function validateBarCadence(bars: OHLCV[], timeframe: string): boolean {
  if (bars.length < 2) return true;
  const diffs: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const d = bars[i]!.time - bars[i - 1]!.time;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return true;
  diffs.sort((a, b) => a - b);
  const minDiff = diffs[0]!;
  if (timeframe === '1M') {
    const MIN_MONTH_MS = 25 * 86_400_000;
    const MAX_MONTH_MS = 65 * 86_400_000;
    return minDiff >= MIN_MONTH_MS && minDiff <= MAX_MONTH_MS;
  }
  const expected = TF_DURATION_MS[timeframe];
  if (!expected) return true;
  // Reject smaller timeframe relabeled as larger timeframe (e.g. 1m bars labeled 5m)
  if (minDiff <= expected * 0.5) return false;
  // CE02: Reject off-grid intraday bar spacing (e.g. 90s series labeled 1m)
  if (expected < 86_400_000 && diffs.some((d) => d % expected !== 0)) return false;
  // CE03: Reject uniform larger timeframe relabeled as smaller (e.g. 5m bars labeled 1m), while allowing sparse legitimate gaps
  if (diffs.length >= 1 && minDiff >= expected * 2 && diffs.every((d) => d === diffs[0] && d % expected === 0)) return false;
  return true;
}

export interface PublicQuote {
  symbol: string;
  bid: number | null;
  ask: number | null;
  last: number | null;
  updatedAt: number;
  freshness: string;
  source: string;
  provider: string;
}

export function decodeQuote(symbol: string, raw: unknown): PublicQuote | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Record<string, unknown>;
  if (q.success !== true || typeof q.symbol !== 'string' || !q.symbol.trim() || q.symbol.toUpperCase() !== symbol.toUpperCase()) return null;
  const updatedAt = epochMs(q.updatedAt);
  const price = (value: unknown) => { const n = number(value); return n != null && n > 0 ? n : null; };
  const bid = price(q.bid), ask = price(q.ask), last = price(q.last);
  if (updatedAt == null || (bid == null && ask == null && last == null) || (bid != null && ask != null && bid > ask)) return null;
  return { symbol, bid, ask, last, updatedAt, freshness: String(q.freshness ?? 'UNKNOWN').toUpperCase(), source: String(q.source ?? 'Chartise Reference Feed'), provider: String(q.provider ?? 'chartise') };
}

export function isFreshQuote(quote: PublicQuote | null, now = Date.now()): quote is PublicQuote {
  return !!quote && ['LIVE', 'FRESH'].includes(quote.freshness) && quote.updatedAt <= now + 5_000 && now - quote.updatedAt <= 30_000;
}

/** Never invent a new candle from a polled quote. Only extend the source's confirmed forming candle. */
export function updateFormingBar(bar: DecodedBar, quote: PublicQuote, timeframe: string): DecodedBar | null {
  if (!isFreshQuote(quote) || quote.updatedAt < bar.time) return null;
  if (bar.provider && quote.provider && bar.provider.toLowerCase() !== quote.provider.toLowerCase()) return null;
  const d = new Date(bar.time);
  const durations: Record<string, number> = { '1m': 60_000, '3m': 180_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000, '1h': 3_600_000, '2h': 7_200_000, '4h': 14_400_000, '1D': 86_400_000, '1W': 604_800_000 };
  const end = timeframe === '1M' ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) : bar.time + (durations[timeframe] ?? 0);
  if (quote.updatedAt >= end) return null;
  // CE07: Honor forming bar priceBasis instead of mixing BID into ASK/MID candles.
  const basis = bar.priceBasis?.toUpperCase();
  const price =
    basis === 'ASK'
      ? quote.ask
      : basis === 'MID'
        ? quote.bid != null && quote.ask != null
          ? (quote.bid + quote.ask) / 2
          : null
        : quote.bid ?? quote.last;
  if (price == null) return null;
  return { ...bar, high: Math.max(bar.high, price), low: Math.min(bar.low, price), close: price };
}
