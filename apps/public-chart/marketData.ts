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

export function decodeBars(raw: unknown): OHLCV[] {
  if (!Array.isArray(raw)) return [];
  const bars = new Map<number, OHLCV>();
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const time = epochMs(row.timestamp);
    const open = number(row.open), high = number(row.high), low = number(row.low), close = number(row.close);
    const volume = row.volume == null ? undefined : number(row.volume);
    if (time == null || open == null || high == null || low == null || close == null || volume === null || (volume !== undefined && volume < 0)) continue;
    if (high < Math.max(open, close) || low > Math.min(open, close) || high < low) continue;
    bars.set(time, { time, open, high, low, close, ...(volume === undefined ? {} : { volume }) });
  }
  return [...bars.values()].sort((a, b) => a.time - b.time);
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
  if (q.success !== true || (typeof q.symbol === 'string' && q.symbol.toUpperCase() !== symbol)) return null;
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
export function updateFormingBar(bar: OHLCV, quote: PublicQuote, timeframe: string): OHLCV | null {
  if (!isFreshQuote(quote) || quote.updatedAt < bar.time) return null;
  const d = new Date(bar.time);
  const durations: Record<string, number> = { '1m': 60_000, '3m': 180_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000, '1h': 3_600_000, '2h': 7_200_000, '4h': 14_400_000, '1D': 86_400_000, '1W': 604_800_000 };
  const end = timeframe === '1M' ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) : bar.time + (durations[timeframe] ?? 0);
  if (quote.updatedAt >= end) return null;
  const price = quote.bid ?? quote.last;
  if (price == null) return null;
  return { ...bar, high: Math.max(bar.high, price), low: Math.min(bar.low, price), close: price };
}
