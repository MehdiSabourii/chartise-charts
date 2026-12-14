import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  ChartisePublicProvider,
  mapFreshnessToStatus,
  parseChartiseTimeframe,
  toChartiseTimeframe,
  toVelaTimeframe
} from '../apps/public-chart/chartiseProvider';
import { isDataUnavailableError } from '../src/core/data-unavailable';

describe('ChartisePublicProvider', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('parses supported timeframes strictly and rejects unsupported ones', async () => {
    expect(parseChartiseTimeframe('15')).toBe('15m');
    expect(parseChartiseTimeframe('60')).toBe('1h');
    expect(parseChartiseTimeframe('240')).toBe('4h');
    expect(parseChartiseTimeframe('D')).toBe('1D');
    expect(parseChartiseTimeframe('1W')).toBe('1W');
    expect(parseChartiseTimeframe('1M')).toBe('1M');
    expect(parseChartiseTimeframe('3m')).toBe('3m');
    expect(parseChartiseTimeframe('2h')).toBe('2h');
    expect(parseChartiseTimeframe('7m')).toBeNull();
    expect(parseChartiseTimeframe('2D')).toBeNull();

    expect(toChartiseTimeframe('15')).toBe('15m');
    expect(toVelaTimeframe('1h')).toBe('60');
    expect(toVelaTimeframe('1D')).toBe('D');
    expect(toVelaTimeframe('1W')).toBe('W');
    expect(toVelaTimeframe('1M')).toBe('1M');

    const provider = new ChartisePublicProvider({ apiBase: 'https://app.chartise.com' });
    await expect(provider.getBars('XAUUSD', '7m', { limit: 100 })).rejects.toSatisfy(isDataUnavailableError);
  });

  it('maps freshness consistently across initial load and periodic updates', () => {
    expect(mapFreshnessToStatus('LIVE', true)).toBe('live');
    expect(mapFreshnessToStatus('FRESH', true)).toBe('live');
    expect(mapFreshnessToStatus('DELAYED', true)).toBe('delayed');
    expect(mapFreshnessToStatus('STALE', true)).toBe('delayed');
    expect(mapFreshnessToStatus('HISTORICAL', true)).toBe('historical');
    expect(mapFreshnessToStatus('STALE', false)).toBe('unavailable');
  });

  it('resolves aliases like XAU/USD and GOLD to XAUUSD', () => {
    const provider = new ChartisePublicProvider({ apiBase: 'https://app.chartise.com' });
    expect(provider.resolveAlias('XAUUSD')).toBe('XAUUSD');
    expect(provider.resolveAlias('XAU/USD')).toBe('XAUUSD');
    expect(provider.resolveAlias('GOLD')).toBe('XAUUSD');
    expect(provider.resolveAlias('EUR/USD')).toBe('EURUSD');
  });

  it('allows concurrent multi-chart getBars for different symbols without aborting each other', async () => {
    let resolveGold!: (v: any) => void;
    let resolveEur!: (v: any) => void;

    const goldPromise = new Promise((res) => {
      resolveGold = res;
    });
    const eurPromise = new Promise((res) => {
      resolveEur = res;
    });

    let callIndex = 0;
    globalThis.fetch = vi.fn().mockImplementation(() => {
      callIndex++;
      return callIndex === 1 ? goldPromise : eurPromise;
    }) as any;

    const provider = new ChartisePublicProvider({ apiBase: 'https://app.chartise.com' });

    const reqGold = provider.getBars('XAUUSD', '15', { limit: 100 });
    const reqEur = provider.getBars('EURUSD', '15', { limit: 100 });

    resolveEur({
      ok: true,
      json: async () => ({
        success: true,
        symbol: 'EURUSD',
        timeframe: '15m',
        source: 'Chartise Reference MT5',
        freshness: 'LIVE',
        bars: [{ timestamp: 1733568000000, open: 1.05, high: 1.052, low: 1.049, close: 1.051, volume: 10 }]
      })
    });

    resolveGold({
      ok: true,
      json: async () => ({
        success: true,
        symbol: 'XAUUSD',
        timeframe: '15m',
        source: 'Chartise Reference MT5',
        freshness: 'STALE',
        bars: [{ timestamp: 1733568000000, open: 2650, high: 2655, low: 2648, close: 2652, volume: 50 }]
      })
    });

    const [goldBars, eurBars] = await Promise.all([reqGold, reqEur]);
    expect(goldBars).toHaveLength(1);
    expect(goldBars[0]!.close).toBe(2652);
    expect(eurBars).toHaveLength(1);
    expect(eurBars[0]!.close).toBe(1.051);
    expect(provider.getStatus('XAUUSD', '15m')?.status).toBe('delayed');
    expect(provider.getStatus('EURUSD', '15m')?.status).toBe('live');
  });

  it('shares identical in-flight getBars requests across two charts on the same symbol+timeframe', async () => {
    let resolveShared!: (v: any) => void;
    const sharedPromise = new Promise((res) => {
      resolveShared = res;
    });

    const fetchMock = vi.fn().mockReturnValue(sharedPromise);
    globalThis.fetch = fetchMock as any;

    const provider = new ChartisePublicProvider({ apiBase: 'https://app.chartise.com' });

    const req1 = provider.getBars('XAUUSD', '15', { limit: 100 });
    const req2 = provider.getBars('XAUUSD', '15', { limit: 100 });

    resolveShared({
      ok: true,
      json: async () => ({
        success: true,
        symbol: 'XAUUSD',
        timeframe: '15m',
        source: 'Dukascopy Historical Feed',
        freshness: 'STALE',
        bars: [{ timestamp: 1733568000000, open: 2660, high: 2665, low: 2658, close: 2662, volume: 20 }]
      })
    });

    const [bars1, bars2] = await Promise.all([req1, req2]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bars1).toHaveLength(1);
    expect(bars2).toHaveLength(1);
    expect(bars1[0]!.close).toBe(2662);
    expect(bars2[0]!.close).toBe(2662);
  });
});
