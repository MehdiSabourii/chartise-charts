import type { OHLCV } from '../../src/core/model/ohlcv';

export type AggregatableTimeframe = '3m' | '2h' | '1W' | '1M';

export interface AggregationSpec {
  baseTf: '1m' | '1h' | '1D';
  multiplier: number;
}

const AGGREGATION_SPECS: Record<AggregatableTimeframe, AggregationSpec> = {
  '3m': { baseTf: '1m', multiplier: 3 },
  '2h': { baseTf: '1h', multiplier: 2 },
  '1W': { baseTf: '1D', multiplier: 7 },
  '1M': { baseTf: '1D', multiplier: 30 }
};

export function getAggregationSpec(tf: string): AggregationSpec | null {
  return (AGGREGATION_SPECS as Record<string, AggregationSpec | undefined>)[tf] ?? null;
}

/**
 * Computes the UTC bucket open timestamp (epoch ms) for an aggregated timeframe.
 * - Fixed intervals ('3m', '2h'): floor to UTC epoch multiple.
 * - Weekly ('1W'): Monday 00:00:00.000 UTC.
 * - Monthly ('1M'): 1st day of the UTC month 00:00:00.000 UTC.
 */
export function bucketOpenTimeUtc(timestampMs: number, targetTf: AggregatableTimeframe): number {
  if (targetTf === '3m') {
    const step = 3 * 60_000;
    return Math.floor(timestampMs / step) * step;
  }
  if (targetTf === '2h') {
    const step = 2 * 3_600_000;
    return Math.floor(timestampMs / step) * step;
  }
  const d = new Date(timestampMs);
  if (targetTf === '1W') {
    const day = d.getUTCDay(); // 0 = Sun, 1 = Mon, ...
    const diffToMon = (day + 6) % 7;
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMon);
  }
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

/**
 * Deterministically aggregates chronological OHLCV bars into a higher timeframe
 * without lookahead. Incomplete or invalid bars are skipped.
 */
export function aggregateOhlcvBars(
  bars: readonly OHLCV[],
  targetTf: AggregatableTimeframe
): OHLCV[] {
  if (!bars.length) return [];

  const sorted = [...bars]
    .filter(
      (b) =>
        Number.isFinite(b.time) &&
        Number.isFinite(b.open) &&
        Number.isFinite(b.high) &&
        Number.isFinite(b.low) &&
        Number.isFinite(b.close)
    )
    .sort((a, b) => a.time - b.time);

  const buckets = new Map<number, OHLCV>();
  for (const bar of sorted) {
    const bucketTime = bucketOpenTimeUtc(bar.time, targetTf);
    const existing = buckets.get(bucketTime);
    const vol = Number.isFinite(bar.volume) ? (bar.volume ?? 0) : 0;
    if (!existing) {
      buckets.set(bucketTime, {
        time: bucketTime,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: vol
      });
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume = (existing.volume ?? 0) + vol;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}
