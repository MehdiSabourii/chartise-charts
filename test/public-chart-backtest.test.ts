import { describe, it, expect, vi, afterEach } from 'vitest';
import { aggregateOhlcvBars } from '../apps/public-chart/ohlcvAggregation';
import { runDeterministicBacktest } from '../apps/public-chart/backtestEngine';
import { createPublicScriptingSeam } from '../apps/public-chart/scriptingSeam';
import { ChartisePublicProvider } from '../apps/public-chart/chartiseProvider';
import type { OHLCV } from '../src/core/model/ohlcv';

describe('Public Chart OHLCV Aggregation', () => {
  it('aggregates 1D bars into Monday-aligned 1W bars without lookahead', () => {
    // 2026-12-07 is Monday, 2026-12-08 is Tuesday, 2026-12-14 is next Monday
    const bars: OHLCV[] = [
      { time: Date.UTC(2026, 11, 7), open: 100, high: 105, low: 98, close: 103, volume: 10 },
      { time: Date.UTC(2026, 11, 8), open: 103, high: 108, low: 101, close: 107, volume: 15 },
      { time: Date.UTC(2026, 11, 14), open: 107, high: 112, low: 106, close: 110, volume: 20 }
    ];
    const weekly = aggregateOhlcvBars(bars, '1W');
    expect(weekly).toHaveLength(2);
    expect(weekly[0]).toEqual({
      time: Date.UTC(2026, 11, 7),
      open: 100,
      high: 108,
      low: 98,
      close: 107,
      volume: 25
    });
    expect(weekly[1]).toEqual({
      time: Date.UTC(2026, 11, 14),
      open: 107,
      high: 112,
      low: 106,
      close: 110,
      volume: 20
    });
  });

  it('aggregates 1D bars into 1st-of-month UTC 1M bars', () => {
    const bars: OHLCV[] = [
      { time: Date.UTC(2026, 10, 29), open: 10, high: 12, low: 9, close: 11, volume: 5 },
      { time: Date.UTC(2026, 10, 30), open: 11, high: 14, low: 10, close: 13, volume: 6 },
      { time: Date.UTC(2026, 11, 1), open: 13, high: 15, low: 12, close: 14, volume: 7 }
    ];
    const monthly = aggregateOhlcvBars(bars, '1M');
    expect(monthly).toHaveLength(2);
    expect(monthly[0]!.time).toBe(Date.UTC(2026, 10, 1));
    expect(monthly[0]!.open).toBe(10);
    expect(monthly[0]!.high).toBe(14);
    expect(monthly[0]!.low).toBe(9);
    expect(monthly[0]!.close).toBe(13);
    expect(monthly[1]!.time).toBe(Date.UTC(2026, 11, 1));
  });
});

describe('Public Chart Deterministic Backtest Engine', () => {
  const makeTrendBars = (count: number): OHLCV[] => {
    const out: OHLCV[] = [];
    const baseTime = Date.UTC(2026, 0, 1);
    for (let i = 0; i < count; i++) {
      // Oscillate up and down to trigger EMA crossovers deterministically
      const wave = Math.sin(i / 4) * 10 + 100 + i * 0.1;
      out.push({
        time: baseTime + i * 3_600_000,
        open: wave,
        high: wave + 1.5,
        low: wave - 1.5,
        close: wave + (Math.cos(i / 4) > 0 ? 0.8 : -0.8),
        volume: 100
      });
    }
    return out;
  };

  it('is deterministic and produces reproducible trades and metrics', () => {
    const bars = makeTrendBars(120);
    const params = {
      symbol: 'XAUUSD',
      timeframe: '1h',
      source: 'Chartise Reference Feed',
      timezone: 'America/New_York',
      strategy: 'ema-cross' as const,
      initialCapital: 10_000,
      positionSizePct: 20,
      commissionBps: 2,
      slippageBps: 1,
      fastPeriod: 5,
      slowPeriod: 12
    };
    const r1 = runDeterministicBacktest(bars, params);
    const r2 = runDeterministicBacktest(bars, params);
    expect(r1).toEqual(r2);
    expect(r1.ok).toBe(true);
    expect(r1.totalTrades).toBeGreaterThan(0);
    expect(r1.winRate).not.toBeNull();
    expect(r1.expectancy).not.toBeNull();
    expect(r1.coverage.warmupBars).toBe(13);
  });

  it('returns null for winRate, expectancy, and profitFactor when no trades occur (never fake 0)', () => {
    // Flat bars -> no EMA crossover -> 0 trades
    const flat: OHLCV[] = Array.from({ length: 50 }, (_, i) => ({
      time: Date.UTC(2026, 0, 1) + i * 3_600_000,
      open: 100,
      high: 100,
      low: 100,
      close: 100,
      volume: 10
    }));
    const report = runDeterministicBacktest(flat, {
      symbol: 'EURUSD',
      timeframe: '1h',
      source: 'test',
      timezone: 'Etc/UTC',
      strategy: 'ema-cross',
      initialCapital: 10_000,
      positionSizePct: 10,
      commissionBps: 0,
      slippageBps: 0,
      fastPeriod: 5,
      slowPeriod: 12
    });
    expect(report.ok).toBe(true);
    expect(report.totalTrades).toBe(0);
    expect(report.winRate).toBeNull();
    expect(report.expectancy).toBeNull();
    expect(report.profitFactor).toBeNull();
  });

  it('rejects insufficient bars for warm-up without fabricating results', () => {
    const few = makeTrendBars(5);
    const report = runDeterministicBacktest(few, {
      symbol: 'XAUUSD',
      timeframe: '1h',
      source: 'test',
      timezone: 'Etc/UTC',
      strategy: 'rsi-reversion',
      initialCapital: 10_000,
      positionSizePct: 10,
      commissionBps: 0,
      slippageBps: 0,
      rsiPeriod: 14
    });
    expect(report.ok).toBe(false);
    expect(report.totalTrades).toBe(0);
    expect(report.winRate).toBeNull();
  });
});

describe('Public Chart Provider Fallbacks & Scripting Seam', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('falls back to latest bar close when /quote returns 404', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/quote')) {
        return Promise.resolve({ ok: false, status: 404, json: async () => ({ success: false }) });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          freshness: 'LIVE',
          bars: [{ timestamp: 1733568000000, open: 2650, high: 2655, low: 2648, close: 2653.5 }]
        })
      });
    }) as any;

    const provider = new ChartisePublicProvider({ apiBase: 'https://app.chartise.com' });
    const quote = await provider.getReferenceQuote('XAUUSD', 0);
    expect(quote).not.toBeNull();
    expect(quote?.price).toBe(2653.5);
    expect(quote?.source).toBe('bar-close');
  });

  it('aggregates from 1D when remote /bars rejects 1W with 400 UNSUPPORTED_TIMEFRAME', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('timeframe=1W')) {
        return Promise.resolve({
          ok: false,
          status: 400,
          json: async () => ({ success: false, error: 'UNSUPPORTED_TIMEFRAME' })
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          freshness: 'LIVE',
          bars: [
            { timestamp: Date.UTC(2026, 11, 7), open: 100, high: 105, low: 99, close: 104 },
            { timestamp: Date.UTC(2026, 11, 8), open: 104, high: 109, low: 103, close: 108 }
          ]
        })
      });
    }) as any;

    const provider = new ChartisePublicProvider({ apiBase: 'https://app.chartise.com' });
    const bars = await provider.getBars('XAUUSD', 'W', { limit: 100 });
    expect(bars).toHaveLength(1);
    expect(bars[0]!.open).toBe(100);
    expect(bars[0]!.high).toBe(109);
    expect(bars[0]!.close).toBe(108);
  });

  it('keeps Pine scripting seam disabled without AGPL dependency', async () => {
    const seam = createPublicScriptingSeam();
    expect(seam.enabled).toBe(false);
    const engine = seam.createEngine();
    await expect(engine.prepare('//@version=5', 'ind-1')).rejects.toThrow(/No "pine" scripting engine/);
  });
});
