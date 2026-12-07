import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  ChartisePublicProvider,
  toChartiseTimeframe,
  toVelaTimeframe
} from '../apps/public-chart/chartiseProvider';

describe('ChartisePublicProvider', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('maps Vela and Chartise timeframes deterministically', () => {
    expect(toChartiseTimeframe('15')).toBe('15m');
    expect(toChartiseTimeframe('60')).toBe('1h');
    expect(toChartiseTimeframe('240')).toBe('4h');
    expect(toChartiseTimeframe('D')).toBe('1D');

    expect(toVelaTimeframe('15m')).toBe('15');
    expect(toVelaTimeframe('1h')).toBe('60');
    expect(toVelaTimeframe('4h')).toBe('240');
    expect(toVelaTimeframe('1D')).toBe('D');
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
        freshness: 'LIVE',
        bars: [{ timestamp: 1733568000000, open: 2650, high: 2655, low: 2648, close: 2652, volume: 50 }]
      })
    });

    const [goldBars, eurBars] = await Promise.all([reqGold, reqEur]);
    expect(goldBars).toHaveLength(1);
    expect(goldBars[0]!.close).toBe(2652);
    expect(eurBars).toHaveLength(1);
    expect(eurBars[0]!.close).toBe(1.051);
    expect(provider.getStatus('XAUUSD', '15m')?.symbol).toBe('XAUUSD');
    expect(provider.getStatus('EURUSD', '15m')?.symbol).toBe('EURUSD');
  });

  it('ignores stale responses when the same series is re-requested rapidly', async () => {
    let resolveFirst!: (v: any) => void;
    let resolveSecond!: (v: any) => void;

    const firstPromise = new Promise((res) => {
      resolveFirst = res;
    });
    const secondPromise = new Promise((res) => {
      resolveSecond = res;
    });

    let callIndex = 0;
    globalThis.fetch = vi.fn().mockImplementation(() => {
      callIndex++;
      return callIndex === 1 ? firstPromise : secondPromise;
    }) as any;

    const provider = new ChartisePublicProvider({ apiBase: 'https://app.chartise.com' });

    const req1 = provider.getBars('XAUUSD', '15', { limit: 100 });
    const req2 = provider.getBars('XAUUSD', '15', { limit: 100 });

    resolveSecond({
      ok: true,
      json: async () => ({
        success: true,
        symbol: 'XAUUSD',
        timeframe: '15m',
        source: 'Chartise Reference MT5',
        freshness: 'LIVE',
        bars: [{ timestamp: 1733568000000, open: 2660, high: 2665, low: 2658, close: 2662, volume: 20 }]
      })
    });

    resolveFirst({
      ok: true,
      json: async () => ({
        success: true,
        symbol: 'XAUUSD',
        timeframe: '15m',
        source: 'Chartise Reference MT5',
        freshness: 'LIVE',
        bars: [{ timestamp: 1733568000000, open: 2650, high: 2655, low: 2648, close: 2652, volume: 50 }]
      })
    });

    const [bars1, bars2] = await Promise.all([req1, req2]);
    expect(bars1).toEqual([]);
    expect(bars2).toHaveLength(1);
    expect(bars2[0]!.close).toBe(2662);
  });
});
